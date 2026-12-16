package clickhouse

import (
	"context"
	"crypto/tls"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net"
	"net/url"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	chdriver "github.com/ClickHouse/clickhouse-go/v2"
	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

const maxExtraPools = 8

type chExecEntry struct {
	queryID string
	db      string
}

type retiredPoolEntry struct {
	dbName string
	timer  *time.Timer
}

type ClickHouseDriver struct {
	db        *sql.DB
	connStr   string
	defaultDB string
	tlsCfg    *tls.Config
	readOnly  bool

	mu          sync.Mutex
	pools       map[string]*sql.DB
	poolOrder   []string
	retired     map[*sql.DB]*retiredPoolEntry
	retireDelay time.Duration
	closed      bool

	execMu      sync.Mutex
	activeExecs map[string]chExecEntry
}

func openPool(connStr string, tlsCfg *tls.Config) (*sql.DB, error) {
	var db *sql.DB
	var err error
	if tlsCfg != nil {
		opts, perr := chdriver.ParseDSN(connStr)
		if perr != nil {
			return nil, fmt.Errorf("invalid ClickHouse DSN for TLS connection: %w", perr)
		}
		opts.TLS = tlsCfg
		db = chdriver.OpenDB(opts)
	} else {
		db, err = sql.Open("clickhouse", connStr)
	}
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(1)
	db.SetConnMaxIdleTime(2 * time.Minute)
	db.SetConnMaxLifetime(30 * time.Minute)
	return db, nil
}

func NewClickHouseDriver(connStr string) (*ClickHouseDriver, error) {
	return NewClickHouseDriverWithTLS(connStr, nil)
}

func NewClickHouseDriverWithTLS(connStr string, tlsCfg *tls.Config) (*ClickHouseDriver, error) {
	return NewClickHouseDriverWithOptions(connStr, tlsCfg, false)
}

func NewClickHouseDriverWithOptions(connStr string, tlsCfg *tls.Config, readOnly bool) (*ClickHouseDriver, error) {
	db, err := openPool(connStr, tlsCfg)
	if err != nil {
		return nil, err
	}

	defaultDB := ""
	if u, perr := url.Parse(connStr); perr == nil {
		defaultDB = strings.TrimPrefix(u.Path, "/")
	}
	if defaultDB == "" {
		defaultDB = "default"
	}

	return &ClickHouseDriver{
		db:        db,
		connStr:   connStr,
		defaultDB: defaultDB,
		tlsCfg:    tlsCfg,
		readOnly:  readOnly,
		pools:     make(map[string]*sql.DB),
	}, nil
}

func (c *ClickHouseDriver) dbFor(database string) (*sql.DB, error) {
	database = strings.TrimSpace(database)
	if database == "" || database == "main" || database == c.defaultDB {
		return c.db, nil
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.closed {
		return nil, fmt.Errorf("driver is closed")
	}

	if pool, ok := c.pools[database]; ok {
		for i, name := range c.poolOrder {
			if name == database {
				c.poolOrder = append(c.poolOrder[:i], c.poolOrder[i+1:]...)
				break
			}
		}
		c.poolOrder = append(c.poolOrder, database)
		return pool, nil
	}

	u, err := url.Parse(c.connStr)
	if err != nil {
		return nil, fmt.Errorf("invalid connection string: %w", err)
	}
	u.Path = "/" + database

	pool, err := openPool(u.String(), c.tlsCfg)
	if err != nil {
		return nil, err
	}
	for i := 0; i < len(c.poolOrder) && len(c.poolOrder) >= maxExtraPools; {
		evict := c.poolOrder[i]
		oldPool, exists := c.pools[evict]
		if !exists {
			c.poolOrder = append(c.poolOrder[:i], c.poolOrder[i+1:]...)
			continue
		}
		if oldPool.Stats().InUse > 0 {
			i++
			continue
		}
		c.poolOrder = append(c.poolOrder[:i], c.poolOrder[i+1:]...)
		c.retirePoolLocked(evict, oldPool)
		delete(c.pools, evict)
	}
	c.pools[database] = pool
	c.poolOrder = append(c.poolOrder, database)
	return pool, nil
}

func (c *ClickHouseDriver) retirePoolLocked(dbName string, pool *sql.DB) {
	if pool == nil {
		return
	}
	if c.closed {
		_ = pool.Close()
		return
	}
	if c.retired == nil {
		c.retired = make(map[*sql.DB]*retiredPoolEntry)
	}
	delay := c.retireDelay
	if delay <= 0 {
		delay = 30 * time.Second
	}
	entry := &retiredPoolEntry{dbName: dbName}
	c.retired[pool] = entry
	entry.timer = time.AfterFunc(delay, func() {
		c.mu.Lock()
		if c.closed {
			c.mu.Unlock()
			return
		}
		cur, ok := c.retired[pool]
		if !ok || cur != entry {
			c.mu.Unlock()
			return
		}
		if pool.Stats().InUse > 0 {
			if cur.timer != nil {
				cur.timer.Reset(delay)
			}
			c.mu.Unlock()
			return
		}
		delete(c.retired, pool)
		c.mu.Unlock()
		_ = pool.Close()
	})
}

// CloseDatabasePool closes and evicts any cached connection pool for the given database
// so administrative operations such as DROP DATABASE do not leave stale pools behind.
func (c *ClickHouseDriver) CloseDatabasePool(database string) {
	database = strings.TrimSpace(database)
	if database == "" || database == "main" || database == c.defaultDB {
		return
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if pool, ok := c.pools[database]; ok {
		if pool != nil {
			_ = pool.Close()
		}
		delete(c.pools, database)
	}
	for pool, entry := range c.retired {
		if entry.dbName == database {
			if entry.timer != nil {
				entry.timer.Stop()
			}
			_ = pool.Close()
			delete(c.retired, pool)
		}
	}
	for i := 0; i < len(c.poolOrder); i++ {
		if c.poolOrder[i] == database {
			c.poolOrder = append(c.poolOrder[:i], c.poolOrder[i+1:]...)
			break
		}
	}
}

// DropDatabase closes cached pools for database and drops the database on ClickHouse.
func (c *ClickHouseDriver) DropDatabase(ctx context.Context, database string, _ bool) error {
	if c.readOnly {
		return fmt.Errorf("connection is in read-only mode")
	}
	database = strings.TrimSpace(database)
	if database == "" {
		return fmt.Errorf("database name is required")
	}
	c.CloseDatabasePool(database)
	_, err := c.db.ExecContext(ctx, fmt.Sprintf("DROP DATABASE %s", quoteIdent(database)))
	return err
}

func (c *ClickHouseDriver) Ping(ctx context.Context) error {
	return c.db.PingContext(ctx)
}

func (c *ClickHouseDriver) ServerVersion(ctx context.Context) (string, error) {
	var ver string
	if err := c.db.QueryRowContext(ctx, "SELECT version()").Scan(&ver); err != nil {
		return "", err
	}
	return strings.TrimSpace(ver), nil
}

func (c *ClickHouseDriver) Close() error {
	c.mu.Lock()
	c.closed = true
	for name, pool := range c.pools {
		_ = pool.Close()
		delete(c.pools, name)
	}
	for pool, entry := range c.retired {
		if entry.timer != nil {
			entry.timer.Stop()
		}
		_ = pool.Close()
		delete(c.retired, pool)
	}
	c.poolOrder = nil
	c.mu.Unlock()

	if c.db != nil {
		return c.db.Close()
	}
	return nil
}

func quoteIdent(s string) string {
	return "`" + strings.ReplaceAll(s, "`", "``") + "`"
}

func (c *ClickHouseDriver) ListDatabases(ctx context.Context) ([]string, error) {
	query := `SELECT name FROM system.databases ORDER BY name;`
	rows, err := c.db.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var dbs []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		dbs = append(dbs, name)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return dbs, nil
}

func (c *ClickHouseDriver) ListSchemas(ctx context.Context, database string) ([]string, error) {
	if database == "" || database == "main" {
		database = c.defaultDB
	}
	return []string{database}, nil
}

func formatBytesPretty(b uint64) string {
	const unit = 1024
	if b < unit {
		return fmt.Sprintf("%d B", b)
	}
	div, exp := uint64(unit), 0
	for n := b / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(b)/float64(div), "KMGTPE"[exp])
}

func (c *ClickHouseDriver) ListObjects(ctx context.Context, database, schema string) ([]driver.ObjectSummary, error) {
	if database == "" || database == "main" {
		database = c.defaultDB
	}
	db, err := c.dbFor(database)
	if err != nil {
		return nil, err
	}

	query := `
		SELECT 
			name,
			engine,
			total_rows,
			total_bytes,
			comment,
			arrayStringConcat(dependencies_table, ', ') AS deps,
			create_table_query
		FROM system.tables 
		WHERE database = ?
		ORDER BY name;`

	rows, err := db.QueryContext(ctx, query, database)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var objects []driver.ObjectSummary
	for rows.Next() {
		var name, engine string
		var totalRows, totalBytes sql.NullInt64
		var comment, deps, createTableQuery sql.NullString

		if err := rows.Scan(&name, &engine, &totalRows, &totalBytes, &comment, &deps, &createTableQuery); err != nil {
			return nil, err
		}

		lowerEngine := strings.ToLower(engine)
		collType := "table"
		switch {
		case lowerEngine == "materializedview":
			collType = "materialized_view"
		case strings.Contains(lowerEngine, "view"):
			collType = "view"
		case lowerEngine == "dictionary":
			collType = "dictionary"
		}

		var rowEst int64
		if totalRows.Valid {
			rowEst = totalRows.Int64
		}

		var totalBytesPtr *uint64
		sizePretty := ""
		if totalBytes.Valid && totalBytes.Int64 >= 0 {
			ub := uint64(totalBytes.Int64)
			totalBytesPtr = &ub
			sizePretty = formatBytesPretty(ub)
		}

		isInternal := strings.HasPrefix(name, ".inner.") || strings.HasPrefix(name, ".inner_id.")
		targetTable := deps.String
		if collType == "materialized_view" {
			if mvTarget := extractClickHouseMVTarget(createTableQuery.String); mvTarget != "" {
				targetTable = mvTarget
			}
		}

		objects = append(objects, driver.ObjectSummary{
			Schema:      database,
			Name:        name,
			Type:        collType,
			RowEstimate: rowEst,
			SizePretty:  sizePretty,
			Comment:     comment.String,
			Engine:      engine,
			TargetTable: targetTable,
			TotalBytes:  totalBytesPtr,
			IsInternal:  isInternal,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Also fetch SQL user-defined functions
	fnRows, fnErr := db.QueryContext(ctx, `SELECT name FROM system.functions WHERE origin = 'SQLUserDefined' ORDER BY name`)
	if fnErr == nil {
		defer fnRows.Close()
		for fnRows.Next() {
			var fnName string
			if err := fnRows.Scan(&fnName); err != nil {
				return nil, err
			}
			if fnName != "" {
				objects = append(objects, driver.ObjectSummary{
					Schema: database,
					Name:   fnName,
					Type:   "function",
				})
			}
		}
		if err := fnRows.Err(); err != nil {
			return nil, err
		}
	}

	return objects, nil
}

// DictionaryStatus holds metadata from system.dictionaries for a ClickHouse dictionary.
type DictionaryStatus struct {
	Database        string  `json:"database"`
	Name            string  `json:"name"`
	Status          string  `json:"status"`
	Origin          string  `json:"origin"`
	Type            string  `json:"type"`
	ElementCount    uint64  `json:"elementCount"`
	BytesAllocated  string  `json:"bytesAllocated"`
	LoadingDuration float64 `json:"loadingDuration"`
	LastException   string  `json:"lastException"`
}

// GetDictionaryStatus queries system.dictionaries for the status and metrics of a dictionary.
func (c *ClickHouseDriver) GetDictionaryStatus(ctx context.Context, database, name string) (*DictionaryStatus, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("dictionary name is required")
	}
	targetDB := resolveCHDatabase(database, "", c.defaultDB)
	db, err := c.dbFor(targetDB)
	if err != nil {
		return nil, err
	}

	const q = `SELECT status, origin, type, element_count, formatReadableSize(bytes_allocated), loading_duration, last_exception FROM system.dictionaries WHERE database = ? AND name = ?`
	var st DictionaryStatus
	st.Database = targetDB
	st.Name = name
	var origin, dictType, bytesAllocated, lastException sql.NullString
	err = db.QueryRowContext(ctx, q, targetDB, name).Scan(
		&st.Status,
		&origin,
		&dictType,
		&st.ElementCount,
		&bytesAllocated,
		&st.LoadingDuration,
		&lastException,
	)
	if err != nil {
		return nil, err
	}
	st.Origin = origin.String
	st.Type = dictType.String
	st.BytesAllocated = bytesAllocated.String
	st.LastException = lastException.String
	return &st, nil
}

func buildReloadDictionarySQL(database, name, defaultDB string) string {
	return fmt.Sprintf("SYSTEM RELOAD DICTIONARY %s;", qualifiedCHTable(database, "", name, defaultDB))
}

// ReloadDictionary executes SYSTEM RELOAD DICTIONARY for the given dictionary.
func (c *ClickHouseDriver) ReloadDictionary(ctx context.Context, database, name string) error {
	if c.readOnly {
		return fmt.Errorf("connection is in read-only mode")
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return fmt.Errorf("dictionary name is required")
	}
	targetDB := resolveCHDatabase(database, "", c.defaultDB)
	db, err := c.dbFor(targetDB)
	if err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, buildReloadDictionarySQL(targetDB, name, c.defaultDB))
	return err
}

// extractClickHouseMVTarget parses a ClickHouse CREATE MATERIALIZED VIEW statement
// and returns the target table specified in its TO [db.]table clause (unquoted), or "".
func extractClickHouseMVTarget(createQuery string) string {
	s := strings.TrimSpace(createQuery)
	if s == "" {
		return ""
	}
	i, n := 0, len(s)
	depth := 0

	skipSpaceAndComments := func() {
		for i < n {
			c := s[i]
			if c == ' ' || c == '\t' || c == '\n' || c == '\r' {
				i++
				continue
			}
			if c == '-' && i+1 < n && s[i+1] == '-' {
				i += 2
				for i < n && s[i] != '\n' {
					i++
				}
				continue
			}
			if c == '/' && i+1 < n && s[i+1] == '*' {
				i += 2
				for i+1 < n && !(s[i] == '*' && s[i+1] == '/') {
					i++
				}
				if i+1 < n {
					i += 2
				} else {
					i = n
				}
				continue
			}
			break
		}
	}

	readIdent := func() string {
		skipSpaceAndComments()
		if i >= n {
			return ""
		}
		q := s[i]
		if q == '`' || q == '"' {
			i++
			var sb strings.Builder
			for i < n {
				if s[i] == q {
					if i+1 < n && s[i+1] == q {
						sb.WriteByte(q)
						i += 2
						continue
					}
					i++
					break
				}
				sb.WriteByte(s[i])
				i++
			}
			return sb.String()
		}
		start := i
		for i < n && (s[i] == '_' || s[i] == '$' || (s[i] >= 'a' && s[i] <= 'z') || (s[i] >= 'A' && s[i] <= 'Z') || (s[i] >= '0' && s[i] <= '9')) {
			i++
		}
		return s[start:i]
	}

	for i < n {
		skipSpaceAndComments()
		if i >= n {
			break
		}
		c := s[i]
		if c == '(' {
			depth++
			i++
			continue
		}
		if c == ')' {
			if depth > 0 {
				depth--
			}
			i++
			continue
		}
		if c == '\'' {
			i++
			for i < n {
				if s[i] == '\\' && i+1 < n {
					i += 2
					continue
				}
				if s[i] == '\'' {
					if i+1 < n && s[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		if c == '`' || c == '"' {
			_ = readIdent()
			continue
		}
		if depth == 0 && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_') {
			word := readIdent()
			if strings.EqualFold(word, "AS") {
				return ""
			}
			if strings.EqualFold(word, "TO") {
				first := readIdent()
				if first == "" {
					return ""
				}
				skipSpaceAndComments()
				if i < n && s[i] == '.' {
					i++
					second := readIdent()
					if second != "" {
						return first + "." + second
					}
				}
				return first
			}
			continue
		}
		i++
	}
	return ""
}

func unwrapClickHouseType(t string) string {
	s := strings.TrimSpace(t)
	for {
		if strings.HasPrefix(s, "LowCardinality(") && strings.HasSuffix(s, ")") {
			s = strings.TrimSpace(s[len("LowCardinality(") : len(s)-1])
			continue
		}
		if strings.HasPrefix(s, "Nullable(") && strings.HasSuffix(s, ")") {
			s = strings.TrimSpace(s[len("Nullable(") : len(s)-1])
			continue
		}
		break
	}
	return s
}

func rawTypeFromClickHouse(t string) string {
	unwrapped := unwrapClickHouseType(t)
	lower := strings.ToLower(unwrapped)
	if lower == "array(float32)" || lower == "array(float64)" || lower == "array(bfloat16)" {
		return "vector"
	}
	if strings.HasPrefix(lower, "array(") || strings.HasPrefix(lower, "tuple(") || strings.HasPrefix(lower, "map(") || lower == "json" || strings.HasPrefix(lower, "object(") {
		return "json"
	}
	if lower == "bool" || lower == "boolean" {
		return "boolean"
	}
	if lower == "uuid" {
		return "uuid"
	}
	if lower == "ipv4" || lower == "ipv6" {
		return "ip"
	}
	if strings.HasPrefix(lower, "date") || strings.HasPrefix(lower, "time") {
		return "date"
	}
	if strings.HasPrefix(lower, "int") || strings.HasPrefix(lower, "uint") || strings.HasPrefix(lower, "float") || strings.HasPrefix(lower, "bfloat") || strings.HasPrefix(lower, "decimal") {
		return "number"
	}
	return "string"
}

func isMutableClickHouseEngine(engine string) bool {
	lower := strings.ToLower(strings.TrimSpace(engine))
	return strings.Contains(lower, "mergetree") || lower == "materializedpostgresql"
}

func isClickHouseNullable(colType string) bool {
	return strings.HasPrefix(colType, "Nullable(") || strings.HasPrefix(colType, "LowCardinality(Nullable(")
}

func (c *ClickHouseDriver) GetTableStructure(ctx context.Context, database, schema, table string) (*driver.TableStructure, error) {
	database = resolveCHDatabase(database, schema, c.defaultDB)
	db, err := c.dbFor(database)
	if err != nil {
		return nil, err
	}

	structure := &driver.TableStructure{
		Schema:      database,
		Name:        table,
		Columns:     []driver.ColumnMeta{},
		PrimaryKeys: []string{},
		ForeignKeys: []driver.ForeignKeyMeta{},
		Indexes:     []driver.IndexMeta{},
		Projections: []driver.ProjectionMeta{},
	}

	// 1. Columns
	colQuery := `
		SELECT 
			name,
			type,
			default_kind,
			default_expression,
			compression_codec,
			comment,
			is_in_primary_key,
			is_in_sorting_key,
			is_in_partition_key
		FROM system.columns 
		WHERE database = ? AND table = ?
		ORDER BY position;`

	rows, err := db.QueryContext(ctx, colQuery, database, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var colName, colType string
		var defaultKind, defaultExpr, codec, comment sql.NullString
		var isInPK, isInSort, isInPart uint8

		if err := rows.Scan(&colName, &colType, &defaultKind, &defaultExpr, &codec, &comment, &isInPK, &isInSort, &isInPart); err != nil {
			return nil, err
		}

		isPK := isInPK == 1
		if isPK {
			structure.PrimaryKeys = append(structure.PrimaryKeys, colName)
		}

		structure.Columns = append(structure.Columns, driver.ColumnMeta{
			Name:           colName,
			DataType:       colType,
			RawType:        rawTypeFromClickHouse(colType),
			IsNullable:     isClickHouseNullable(colType),
			IsPrimaryKey:   isPK,
			DefaultValue:   defaultExpr.String,
			DefaultKind:    defaultKind.String,
			Codec:          codec.String,
			Comment:        comment.String,
			IsSortingKey:   isInSort == 1,
			IsPartitionKey: isInPart == 1,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// 2. Fetch table-level metadata & DDL from system.tables
	var engine, engineFull, sortingKey, pkExpr, partKey, sampKey, tblComment, ddl sql.NullString
	err = db.QueryRowContext(ctx,
		`SELECT engine, engine_full, sorting_key, primary_key, partition_key, sampling_key, comment, create_table_query
		 FROM system.tables WHERE database = ? AND name = ?`,
		database, table,
	).Scan(&engine, &engineFull, &sortingKey, &pkExpr, &partKey, &sampKey, &tblComment, &ddl)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("table %s.%s not found", database, table)
		}
		return nil, err
	}

	structure.Engine = engine.String
	structure.SortingKey = sortingKey.String
	structure.PrimaryKeyExpr = pkExpr.String
	structure.PartitionKey = partKey.String
	structure.SamplingKey = sampKey.String
	structure.Comment = tblComment.String
	structure.SupportsMutations = isMutableClickHouseEngine(engine.String)

	if ddl.Valid && ddl.String != "" {
		structure.DDL = ddl.String
		structure.TableTTL, structure.Settings = extractClickHouseTableClauses(ddl.String)
	} else {
		structure.DDL = generateClickHouseDDLWithEngine(database, table, structure, engineFull.String)
		if engineFull.Valid && engineFull.String != "" {
			structure.TableTTL, structure.Settings = extractClickHouseTableClauses("CREATE TABLE _ (x Int8) ENGINE = " + engineFull.String)
		}
	}

	// 3. Fetch Data Skipping Indexes
	idxRows, idxErr := db.QueryContext(ctx,
		`SELECT name, expr, type_full, granularity
		 FROM system.data_skipping_indices WHERE database = ? AND table = ?`,
		database, table,
	)
	if idxErr != nil {
		return nil, idxErr
	}
	defer idxRows.Close()
	for idxRows.Next() {
		var idxName, expr, typeFull sql.NullString
		var granularity sql.NullInt64
		if err := idxRows.Scan(&idxName, &expr, &typeFull, &granularity); err != nil {
			return nil, err
		}
		if idxName.String != "" {
			structure.Indexes = append(structure.Indexes, driver.IndexMeta{
				Name:        idxName.String,
				Expression:  expr.String,
				Type:        typeFull.String,
				Granularity: int(granularity.Int64),
				Columns:     []string{expr.String},
			})
		}
	}
	if err := idxRows.Err(); err != nil {
		return nil, err
	}

	// 4. Fetch Projections
	projRows, projErr := db.QueryContext(ctx,
		`SELECT name, query FROM system.projections WHERE database = ? AND table = ?`,
		database, table,
	)
	if projErr != nil {
		return nil, projErr
	}
	defer projRows.Close()
	for projRows.Next() {
		var pName, pQuery sql.NullString
		if err := projRows.Scan(&pName, &pQuery); err != nil {
			return nil, err
		}
		if pName.String != "" {
			structure.Projections = append(structure.Projections, driver.ProjectionMeta{
				Name:  pName.String,
				Query: pQuery.String,
			})
		}
	}
	if err := projRows.Err(); err != nil {
		return nil, err
	}

	// 5. Fetch active parts from system.parts
	partRows, partErr := db.QueryContext(ctx,
		`SELECT partition, name, rows, bytes_on_disk
		 FROM system.parts WHERE database = ? AND table = ? AND active = 1
		 ORDER BY partition, name LIMIT 200`,
		database, table,
	)
	if partErr != nil {
		return nil, partErr
	}
	defer partRows.Close()
	for partRows.Next() {
		var partID, partName sql.NullString
		var pRows, pBytes sql.NullInt64
		if err := partRows.Scan(&partID, &partName, &pRows, &pBytes); err != nil {
			return nil, err
		}
		if partName.String != "" {
			structure.Partitions = append(structure.Partitions, driver.PartitionMeta{
				Name:        partName.String,
				Method:      "MergeTree Part",
				Expression:  partID.String,
				Description: formatBytesPretty(uint64(max(0, pBytes.Int64))),
				RowEstimate: pRows.Int64,
			})
		}
	}
	if err := partRows.Err(); err != nil {
		return nil, err
	}

	return structure, nil
}

func findClickHouseColumnListEnd(ddl string) int {
	depth := 0
	inSingle := false
	inDouble := false
	inBacktick := false
	inLineComment := false
	inBlockComment := false

	for i := 0; i < len(ddl); i++ {
		c := ddl[i]
		if inLineComment {
			if c == '\n' {
				inLineComment = false
			}
			continue
		}
		if inBlockComment {
			if c == '*' && i+1 < len(ddl) && ddl[i+1] == '/' {
				inBlockComment = false
				i++
			}
			continue
		}
		if inSingle {
			if c == '\\' {
				i++
				continue
			}
			if c == '\'' {
				if i+1 < len(ddl) && ddl[i+1] == '\'' {
					i++
					continue
				}
				inSingle = false
			}
			continue
		}
		if inDouble {
			if c == '\\' {
				i++
				continue
			}
			if c == '"' {
				if i+1 < len(ddl) && ddl[i+1] == '"' {
					i++
					continue
				}
				inDouble = false
			}
			continue
		}
		if inBacktick {
			if c == '`' {
				if i+1 < len(ddl) && ddl[i+1] == '`' {
					i++
					continue
				}
				inBacktick = false
			}
			continue
		}

		switch c {
		case '-':
			if i+1 < len(ddl) && ddl[i+1] == '-' {
				inLineComment = true
				i++
			}
		case '/':
			if i+1 < len(ddl) && ddl[i+1] == '*' {
				inBlockComment = true
				i++
			}
		case '\'':
			inSingle = true
		case '"':
			inDouble = true
		case '`':
			inBacktick = true
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
				if depth == 0 {
					return i + 1
				}
			}
		}
	}
	return -1
}

func isCHSpace(b byte) bool {
	return b == ' ' || b == '\t' || b == '\n' || b == '\r'
}

func matchCHKeywordAt(s string, i int, kw string) bool {
	if i+len(kw) > len(s) {
		return false
	}
	if i > 0 && !isCHSpace(s[i-1]) {
		return false
	}
	if i+len(kw) < len(s) && !isCHSpace(s[i+len(kw)]) && s[i+len(kw)] != ';' {
		return false
	}
	return strings.EqualFold(s[i:i+len(kw)], kw)
}

func extractClickHouseTableClauses(ddl string) (ttl string, settings string) {
	tail := ddl
	if endIdx := findClickHouseColumnListEnd(ddl); endIdx >= 0 {
		tail = ddl[endIdx:]
	}

	type clauseSpan struct {
		kw    string
		start int
		val   int
	}
	var clauses []clauseSpan

	depth := 0
	inSingle := false
	inDouble := false
	inBacktick := false
	inLineComment := false
	inBlockComment := false

	keywords := []string{"PARTITION BY", "PRIMARY KEY", "ORDER BY", "SAMPLE BY", "SETTINGS", "COMMENT", "TTL"}

	for i := 0; i < len(tail); i++ {
		c := tail[i]
		if inLineComment {
			if c == '\n' {
				inLineComment = false
			}
			continue
		}
		if inBlockComment {
			if c == '*' && i+1 < len(tail) && tail[i+1] == '/' {
				inBlockComment = false
				i++
			}
			continue
		}
		if inSingle {
			if c == '\\' {
				i++
				continue
			}
			if c == '\'' {
				if i+1 < len(tail) && tail[i+1] == '\'' {
					i++
					continue
				}
				inSingle = false
			}
			continue
		}
		if inDouble {
			if c == '\\' {
				i++
				continue
			}
			if c == '"' {
				if i+1 < len(tail) && tail[i+1] == '"' {
					i++
					continue
				}
				inDouble = false
			}
			continue
		}
		if inBacktick {
			if c == '`' {
				if i+1 < len(tail) && tail[i+1] == '`' {
					i++
					continue
				}
				inBacktick = false
			}
			continue
		}

		switch c {
		case '-':
			if i+1 < len(tail) && tail[i+1] == '-' {
				inLineComment = true
				i++
			}
		case '/':
			if i+1 < len(tail) && tail[i+1] == '*' {
				inBlockComment = true
				i++
			}
		case '\'':
			inSingle = true
		case '"':
			inDouble = true
		case '`':
			inBacktick = true
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		default:
			if depth == 0 {
				for _, kw := range keywords {
					if matchCHKeywordAt(tail, i, kw) {
						clauses = append(clauses, clauseSpan{kw: kw, start: i, val: i + len(kw)})
						i += len(kw) - 1
						break
					}
				}
			}
		}
	}

	for idx, cl := range clauses {
		end := len(tail)
		if idx+1 < len(clauses) {
			end = clauses[idx+1].start
		}
		val := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(tail[cl.val:end]), ";"))
		switch cl.kw {
		case "TTL":
			ttl = val
		case "SETTINGS":
			settings = val
		}
	}
	return ttl, settings
}

func generateClickHouseDDL(database, table string, s *driver.TableStructure) string {
	return generateClickHouseDDLWithEngine(database, table, s, "")
}

func generateClickHouseDDLWithEngine(database, table string, s *driver.TableStructure, engineFull string) string {
	var sb strings.Builder
	prefix := qualifiedCHTable(database, "", table, "default")
	sb.WriteString(fmt.Sprintf("CREATE TABLE %s (\n", prefix))

	var defs []string
	for _, col := range s.Columns {
		def := fmt.Sprintf("  %s %s", quoteIdent(col.Name), col.DataType)
		kind := strings.ToUpper(strings.TrimSpace(col.DefaultKind))
		if kind == "EPHEMERAL" {
			if col.DefaultValue != "" {
				def += " EPHEMERAL " + col.DefaultValue
			} else {
				def += " EPHEMERAL"
			}
		} else if col.DefaultValue != "" {
			switch kind {
			case "MATERIALIZED", "ALIAS", "DEFAULT":
				def += " " + kind + " " + col.DefaultValue
			default:
				def += " DEFAULT " + col.DefaultValue
			}
		}
		if col.Codec != "" {
			codec := strings.TrimSpace(col.Codec)
			if strings.HasPrefix(strings.ToUpper(codec), "CODEC(") {
				def += " " + codec
			} else {
				def += " CODEC(" + codec + ")"
			}
		}
		if col.TTL != "" {
			def += " TTL " + col.TTL
		}
		if col.Comment != "" {
			def += fmt.Sprintf(" COMMENT '%s'", strings.ReplaceAll(col.Comment, "'", "\\'"))
		}
		defs = append(defs, def)
	}
	sb.WriteString(strings.Join(defs, ",\n"))

	engineClause := strings.TrimSpace(engineFull)
	if engineClause == "" {
		if s.Engine != "" {
			if strings.EqualFold(s.Engine, "MergeTree") {
				engineClause = "MergeTree()"
			} else {
				engineClause = s.Engine
			}
		} else {
			engineClause = "MergeTree()"
		}
	}
	sb.WriteString("\n) ENGINE = " + engineClause)

	if strings.Contains(strings.ToUpper(engineClause), "ORDER BY") {
		if !strings.HasSuffix(engineClause, ";") {
			sb.WriteString(";")
		}
		return sb.String()
	}

	if s.SortingKey != "" {
		sb.WriteString(fmt.Sprintf("\nORDER BY (%s);", s.SortingKey))
	} else if len(s.PrimaryKeys) > 0 {
		var pkCols []string
		for _, pk := range s.PrimaryKeys {
			pkCols = append(pkCols, quoteIdent(pk))
		}
		sb.WriteString(fmt.Sprintf("\nORDER BY (%s);", strings.Join(pkCols, ", ")))
	} else {
		sb.WriteString("\nORDER BY tuple();")
	}

	return sb.String()
}

var (
	_ driver.QueryCanceller     = (*ClickHouseDriver)(nil)
	_ driver.ServerInfoProvider = (*ClickHouseDriver)(nil)
	_ driver.RowStreamer        = (*ClickHouseDriver)(nil)
)

func (c *ClickHouseDriver) ServerInfo(ctx context.Context) (*driver.ServerInfo, error) {
	ver, err := c.ServerVersion(ctx)
	if err != nil {
		return nil, err
	}
	maj, min, pat := driver.ParseVersionTriplet(ver)
	return &driver.ServerInfo{
		Flavor:  "clickhouse",
		Version: ver,
		Major:   maj,
		Minor:   min,
		Patch:   pat,
	}, nil
}

const maxClickHouseLogEntries = 100

// ExplainMode identifies a ClickHouse EXPLAIN variant.
type ExplainMode string

const (
	ExplainIndexes  ExplainMode = "indexes"
	ExplainEstimate ExplainMode = "estimate"
	ExplainPipeline ExplainMode = "pipeline"
	ExplainSyntax   ExplainMode = "syntax"
	ExplainAST      ExplainMode = "ast"
)

var explainModePrefixes = map[ExplainMode]string{
	ExplainIndexes:  "EXPLAIN indexes = 1, actions = 1",
	ExplainEstimate: "EXPLAIN ESTIMATE",
	ExplainPipeline: "EXPLAIN PIPELINE",
	ExplainSyntax:   "EXPLAIN SYNTAX",
	ExplainAST:      "EXPLAIN AST",
}

// BuildExplainQuery constructs a ClickHouse EXPLAIN statement for the given mode and SQL query.
func BuildExplainQuery(mode ExplainMode, query string) (string, error) {
	trimmed := strings.TrimSpace(strings.TrimRight(strings.TrimSpace(query), ";"))
	if trimmed == "" {
		return "", errors.New("query cannot be empty for EXPLAIN")
	}
	normalized := ExplainMode(strings.ToLower(strings.TrimSpace(string(mode))))
	prefix, ok := explainModePrefixes[normalized]
	if !ok {
		return "", fmt.Errorf("unsupported ClickHouse EXPLAIN mode %q", mode)
	}
	return prefix + " " + trimmed, nil
}

// Explain executes a ClickHouse EXPLAIN statement in the requested mode.
func (c *ClickHouseDriver) Explain(ctx context.Context, database string, mode ExplainMode, query string) (*driver.QueryResult, error) {
	explainSQL, err := BuildExplainQuery(mode, query)
	if err != nil {
		return nil, err
	}
	return c.Execute(ctx, driver.QueryRequest{
		Database: database,
		SQL:      explainSQL,
	})
}

func formatClickHouseQueryID(executionID string) string {
	sanitized := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, strings.TrimSpace(executionID))
	if strings.HasPrefix(sanitized, "koda-db-") {
		return sanitized
	}
	return "koda-db-" + sanitized
}

func clickHouseLogLevel(priority int8) string {
	switch priority {
	case 1:
		return "FATAL"
	case 2:
		return "CRITICAL"
	case 3:
		return "ERROR"
	case 4:
		return "WARNING"
	case 5:
		return "NOTICE"
	case 6:
		return "INFO"
	case 7:
		return "DEBUG"
	case 8:
		return "TRACE"
	default:
		return fmt.Sprintf("LEVEL(%d)", priority)
	}
}

func formatClickHouseLog(l *chdriver.Log) string {
	if l == nil {
		return ""
	}
	level := clickHouseLogLevel(l.Priority)
	if l.Source != "" {
		return fmt.Sprintf("[%s] %s: %s", level, l.Source, l.Text)
	}
	return fmt.Sprintf("[%s] %s", level, l.Text)
}

func (c *ClickHouseDriver) Execute(ctx context.Context, req driver.QueryRequest) (*driver.QueryResult, error) {
	db, err := c.dbFor(req.Database)
	if err != nil {
		return nil, err
	}

	if req.ExecutionID != "" {
		queryID := formatClickHouseQueryID(req.ExecutionID)
		ctx = chdriver.Context(ctx, chdriver.WithQueryID(queryID))
		c.execMu.Lock()
		if c.activeExecs == nil {
			c.activeExecs = make(map[string]chExecEntry)
		}
		c.activeExecs[req.ExecutionID] = chExecEntry{queryID: queryID, db: req.Database}
		c.execMu.Unlock()
		defer func() {
			c.execMu.Lock()
			delete(c.activeExecs, req.ExecutionID)
			c.execMu.Unlock()
		}()
	}

	var readRows, readBytes, wroteRows, totalRows atomic.Uint64
	var profileRows, profileBytes atomic.Uint64
	ctx = chdriver.Context(ctx,
		chdriver.WithProgress(func(p *chdriver.Progress) {
			if p == nil {
				return
			}
			readRows.Add(p.Rows)
			readBytes.Add(p.Bytes)
			wroteRows.Add(p.WroteRows)
			if p.TotalRows > 0 {
				totalRows.Store(p.TotalRows)
			}
		}),
		chdriver.WithProfileInfo(func(pi *chdriver.ProfileInfo) {
			if pi == nil {
				return
			}
			if pi.Rows > 0 {
				profileRows.Store(pi.Rows)
			}
			if pi.Bytes > 0 {
				profileBytes.Store(pi.Bytes)
			}
		}),
	)

	var logMu sync.Mutex
	var serverLogs []string
	ctx = chdriver.Context(ctx, chdriver.WithLogs(func(l *chdriver.Log) {
		if l == nil {
			return
		}
		formatted := formatClickHouseLog(l)
		if formatted == "" {
			return
		}
		logMu.Lock()
		if len(serverLogs) < maxClickHouseLogEntries {
			serverLogs = append(serverLogs, formatted)
		}
		logMu.Unlock()
	}))

	conn, err := db.Conn(ctx)
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	res, execErr := driver.ExecuteStatementsWithDialect(ctx, conn, req, "clickhouse")
	if res != nil {
		normalizeClickHouseResult(res)
		logMu.Lock()
		if len(serverLogs) > 0 && len(res.Results) > 0 {
			res.Results[len(res.Results)-1].Warnings = append(res.Results[len(res.Results)-1].Warnings, serverLogs...)
		}
		logMu.Unlock()

		rr := readRows.Load()
		if rr == 0 {
			rr = profileRows.Load()
		}
		rb := readBytes.Load()
		if rb == 0 {
			rb = profileBytes.Load()
		}
		wr := wroteRows.Load()
		tr := totalRows.Load()
		if rr > 0 || rb > 0 || wr > 0 || tr > 0 {
			res.Stats = &driver.QueryExecutionStats{
				ReadRows:        rr,
				ReadBytes:       rb,
				WrittenRows:     wr,
				TotalRowsToRead: tr,
			}
		}
	}
	return res, execErr
}

// QueryLogProfile holds execution metrics from ClickHouse system.query_log for a query_id.
type QueryLogProfile struct {
	QueryID          string            `json:"queryId"`
	Type             string            `json:"type,omitempty"`
	QueryDurationMs  uint64            `json:"queryDurationMs"`
	ReadRows         uint64            `json:"readRows"`
	ReadBytes        uint64            `json:"readBytes"`
	ReadBytesHuman   string            `json:"readBytesHuman,omitempty"`
	WrittenRows      uint64            `json:"writtenRows"`
	WrittenBytes     uint64            `json:"writtenBytes"`
	MemoryUsage      uint64            `json:"memoryUsage"`
	MemoryUsageHuman string            `json:"memoryUsageHuman,omitempty"`
	ResultRows       uint64            `json:"resultRows"`
	ResultBytes      uint64            `json:"resultBytes"`
	ProfileEvents    map[string]uint64 `json:"profileEvents,omitempty"`
	Exception        string            `json:"exception,omitempty"`
}

func scanProfileEvents(raw any) map[string]uint64 {
	if raw == nil {
		return nil
	}
	switch v := raw.(type) {
	case map[string]uint64:
		if len(v) == 0 {
			return nil
		}
		out := make(map[string]uint64, len(v))
		for k, val := range v {
			out[k] = val
		}
		return out
	case map[string]any:
		if len(v) == 0 {
			return nil
		}
		out := make(map[string]uint64, len(v))
		for k, val := range v {
			switch n := val.(type) {
			case uint64:
				out[k] = n
			case int64:
				if n >= 0 {
					out[k] = uint64(n)
				}
			case float64:
				if n >= 0 {
					out[k] = uint64(n)
				}
			}
		}
		return out
	case string:
		if strings.TrimSpace(v) == "" {
			return nil
		}
		var out map[string]uint64
		if err := json.Unmarshal([]byte(v), &out); err == nil && len(out) > 0 {
			return out
		}
	case []byte:
		if len(v) == 0 {
			return nil
		}
		var out map[string]uint64
		if err := json.Unmarshal(v, &out); err == nil && len(out) > 0 {
			return out
		}
	}
	return nil
}

// GetQueryLogProfile inspects system.query_log for the given executionID (or koda-db-<executionID>).
func (c *ClickHouseDriver) GetQueryLogProfile(ctx context.Context, database, executionID string) (*QueryLogProfile, error) {
	if strings.TrimSpace(executionID) == "" {
		return nil, errors.New("executionID is required to inspect system.query_log")
	}
	db, err := c.dbFor(database)
	if err != nil {
		return nil, err
	}
	if !c.readOnly {
		_, _ = db.ExecContext(ctx, "SYSTEM FLUSH LOGS")
	}

	queryID := formatClickHouseQueryID(executionID)
	const queryLogSQL = `
		SELECT
			query_id,
			type,
			query_duration_ms,
			read_rows,
			read_bytes,
			formatReadableSize(read_bytes) AS read_bytes_human,
			written_rows,
			written_bytes,
			memory_usage,
			formatReadableSize(memory_usage) AS memory_usage_human,
			result_rows,
			result_bytes,
			ProfileEvents,
			exception
		FROM system.query_log
		WHERE query_id = ?
		  AND type IN ('QueryFinish', 'ExceptionWhileProcessing')
		ORDER BY event_time_microseconds DESC
		LIMIT 1`

	var profile QueryLogProfile
	var rawProfileEvents any
	err = db.QueryRowContext(ctx, queryLogSQL, queryID).Scan(
		&profile.QueryID,
		&profile.Type,
		&profile.QueryDurationMs,
		&profile.ReadRows,
		&profile.ReadBytes,
		&profile.ReadBytesHuman,
		&profile.WrittenRows,
		&profile.WrittenBytes,
		&profile.MemoryUsage,
		&profile.MemoryUsageHuman,
		&profile.ResultRows,
		&profile.ResultBytes,
		&rawProfileEvents,
		&profile.Exception,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("no system.query_log entry found for query_id %q: %w", queryID, err)
		}
		return nil, err
	}
	profile.ProfileEvents = scanProfileEvents(rawProfileEvents)
	return &profile, nil
}

func (c *ClickHouseDriver) TrackExecution(executionID, tabID string) func() {
	return func() {}
}

func (c *ClickHouseDriver) CancelExecution(executionID string) (bool, error) {
	c.execMu.Lock()
	entry, ok := c.activeExecs[executionID]
	c.execMu.Unlock()
	if !ok || entry.queryID == "" {
		return false, nil
	}
	db, err := c.dbFor(entry.db)
	if err != nil {
		return false, err
	}
	cctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := db.ExecContext(cctx, "KILL QUERY WHERE query_id = ?", entry.queryID); err != nil {
		return false, err
	}
	return true, nil
}

func (c *ClickHouseDriver) StreamQuery(ctx context.Context, req driver.QueryRequest, onRow func(cols []driver.ColumnMeta, row []any) error) error {
	db, err := c.dbFor(req.Database)
	if err != nil {
		return err
	}
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()

	return driver.StreamQueryWithDialect(ctx, conn, req, "clickhouse", func(cols []driver.ColumnMeta, row []any) error {
		normalizeClickHouseRow(cols, row)
		return onRow(cols, row)
	})
}

func normalizeClickHouseResult(res *driver.QueryResult) {
	if res == nil {
		return
	}
	for _, row := range res.Rows {
		normalizeClickHouseRow(res.Columns, row)
	}
	for i := range res.Results {
		for _, row := range res.Results[i].Rows {
			normalizeClickHouseRow(res.Results[i].Columns, row)
		}
	}
}

func normalizeClickHouseRow(cols []driver.ColumnMeta, row []any) {
	for i, v := range row {
		colType := ""
		if i < len(cols) {
			colType = cols[i].DataType
		}
		row[i] = normalizeClickHouseValue(v, colType)
	}
}

func unwrapCHType(dataType string) string {
	t := strings.TrimSpace(dataType)
	for {
		lower := strings.ToLower(t)
		switch {
		case strings.HasPrefix(lower, "lowcardinality(") && strings.HasSuffix(t, ")"):
			t = strings.TrimSpace(t[len("LowCardinality(") : len(t)-1])
		case strings.HasPrefix(lower, "nullable(") && strings.HasSuffix(t, ")"):
			t = strings.TrimSpace(t[len("Nullable(") : len(t)-1])
		default:
			return t
		}
	}
}

func splitCHTypeArgs(inner string) []string {
	var args []string
	depth := 0
	start := 0
	for i := 0; i < len(inner); i++ {
		switch inner[i] {
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		case ',':
			if depth == 0 {
				args = append(args, strings.TrimSpace(inner[start:i]))
				start = i + 1
			}
		}
	}
	if start < len(inner) {
		args = append(args, strings.TrimSpace(inner[start:]))
	}
	return args
}

func stripCHTupleFieldName(arg string) string {
	arg = strings.TrimSpace(arg)
	if idx := strings.IndexByte(arg, ' '); idx > 0 {
		prefix := arg[:idx]
		if !strings.ContainsAny(prefix, "(),") {
			return strings.TrimSpace(arg[idx+1:])
		}
	}
	return arg
}

// normalizeClickHouseValue unwraps multi-level pointers (e.g. LowCardinality(Nullable(T))),
// trims trailing NUL bytes on FixedString values, and recursively normalizes nested Array, Map,
// and Tuple elements so *big.Int, time.Time, []byte, and large 64-bit ints serialize cleanly to JSON.
func normalizeClickHouseValue(v any, dataType string) any {
	for {
		if v == nil {
			return nil
		}
		rv := reflect.ValueOf(v)
		if rv.Kind() != reflect.Ptr {
			break
		}
		if rv.IsNil() {
			return nil
		}
		if rv.Elem().Kind() != reflect.Ptr {
			if _, isTime := v.(*time.Time); !isTime {
				if s, ok := v.(fmt.Stringer); ok {
					return s.String()
				}
			}
		}
		v = rv.Elem().Interface()
	}

	unwrappedType := unwrapCHType(dataType)
	lowerType := strings.ToLower(unwrappedType)
	isFixedString := strings.HasPrefix(lowerType, "fixedstring")

	const maxSafeJSInt = int64(9007199254740991)
	const maxSafeJSUint = uint64(9007199254740991)

	switch val := v.(type) {
	case []byte:
		s := string(val)
		if isFixedString {
			return strings.TrimRight(s, "\x00")
		}
		return s
	case string:
		if isFixedString {
			return strings.TrimRight(val, "\x00")
		}
		return val
	case time.Time:
		if val.Nanosecond() != 0 {
			return val.Format("2006-01-02 15:04:05.999999999")
		}
		if val.Hour() == 0 && val.Minute() == 0 && val.Second() == 0 &&
			(lowerType == "date" || strings.HasPrefix(lowerType, "date32")) {
			return val.Format("2006-01-02")
		}
		return val.Format("2006-01-02 15:04:05")
	case int64:
		if val > maxSafeJSInt || val < -maxSafeJSInt {
			return fmt.Sprintf("%d", val)
		}
		return val
	case uint64:
		if val > maxSafeJSUint {
			return fmt.Sprintf("%d", val)
		}
		return val
	case big.Int:
		return val.String()
	case fmt.Stringer:
		return val.String()
	}

	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.Slice:
		var elemType string
		var tupleArgs []string
		if strings.HasPrefix(lowerType, "array(") && strings.HasSuffix(unwrappedType, ")") {
			elemType = unwrappedType[len("Array(") : len(unwrappedType)-1]
		} else if strings.HasPrefix(lowerType, "tuple(") && strings.HasSuffix(unwrappedType, ")") {
			tupleArgs = splitCHTypeArgs(unwrappedType[len("Tuple(") : len(unwrappedType)-1])
		}
		out := make([]any, rv.Len())
		for i := 0; i < rv.Len(); i++ {
			et := elemType
			if i < len(tupleArgs) {
				et = stripCHTupleFieldName(tupleArgs[i])
			}
			out[i] = normalizeClickHouseValue(rv.Index(i).Interface(), et)
		}
		return out
	case reflect.Map:
		if rv.IsNil() {
			return nil
		}
		var keyType, valType string
		if strings.HasPrefix(lowerType, "map(") && strings.HasSuffix(unwrappedType, ")") {
			args := splitCHTypeArgs(unwrappedType[len("Map(") : len(unwrappedType)-1])
			if len(args) == 2 {
				keyType, valType = args[0], args[1]
			}
		}
		out := make(map[string]any, rv.Len())
		iter := rv.MapRange()
		for iter.Next() {
			nk := normalizeClickHouseValue(iter.Key().Interface(), keyType)
			ks, ok := nk.(string)
			if !ok {
				ks = fmt.Sprintf("%v", nk)
			}
			out[ks] = normalizeClickHouseValue(iter.Value().Interface(), valType)
		}
		return out
	}

	return v
}

func (c *ClickHouseDriver) BeginTx(ctx context.Context, database string) (*sql.Tx, error) {
	return nil, fmt.Errorf("manual transactions are not supported by ClickHouse")
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func formatSQLVal(v any) string {
	if v == nil {
		return "NULL"
	}
	switch val := v.(type) {
	case string:
		escaped := strings.ReplaceAll(val, `\`, `\\`)
		escaped = strings.ReplaceAll(escaped, "'", `\'`)
		return "'" + escaped + "'"
	case bool:
		if val {
			return "true"
		}
		return "false"
	case time.Time:
		if val.Nanosecond() != 0 {
			return "'" + val.Format("2006-01-02 15:04:05.000000") + "'"
		}
		return "'" + val.Format("2006-01-02 15:04:05") + "'"
	case []any:
		parts := make([]string, len(val))
		for i, item := range val {
			parts[i] = formatSQLVal(item)
		}
		return "[" + strings.Join(parts, ", ") + "]"
	case map[string]any:
		keys := sortedKeys(val)
		parts := make([]string, len(keys))
		for i, k := range keys {
			parts[i] = formatSQLVal(k) + ": " + formatSQLVal(val[k])
		}
		return "{" + strings.Join(parts, ", ") + "}"
	default:
		return fmt.Sprintf("%v", val)
	}
}

func resolveCHDatabase(database, schema, defaultDB string) string {
	db := strings.TrimSpace(database)
	if db == "" || db == "main" {
		db = strings.TrimSpace(schema)
	}
	if db == "" || db == "main" {
		db = defaultDB
	}
	if db == "" {
		db = "default"
	}
	return db
}

func qualifiedCHTable(database, schema, table, defaultDB string) string {
	db := resolveCHDatabase(database, schema, defaultDB)
	return fmt.Sprintf("%s.%s", quoteIdent(db), quoteIdent(table))
}

func buildClickHouseWhereClause(pk map[string]any, colTypes map[string]string, parameterized bool) (string, []any, error) {
	if len(pk) == 0 {
		return "", nil, fmt.Errorf("missing primary key")
	}
	var parts []string
	var args []any
	for _, k := range sortedKeys(pk) {
		val := pk[k]
		if val == nil {
			parts = append(parts, fmt.Sprintf("%s IS NULL", quoteIdent(k)))
			continue
		}
		if parameterized {
			parts = append(parts, fmt.Sprintf("%s = ?", quoteIdent(k)))
			args = append(args, val)
		} else {
			parts = append(parts, fmt.Sprintf("%s = %s", quoteIdent(k), formatSQLVal(val)))
		}
	}
	return strings.Join(parts, " AND "), args, nil
}

func (c *ClickHouseDriver) GenerateDMLPreview(database, schema, table string, changes []driver.RowChange) ([]string, error) {
	var statements []string
	prefix := qualifiedCHTable(database, schema, table, c.defaultDB)

	for _, ch := range changes {
		switch ch.Type {
		case "insert":
			var cols, vals []string
			for _, k := range sortedKeys(ch.Changes) {
				cols = append(cols, quoteIdent(k))
				vals = append(vals, formatSQLVal(ch.Changes[k]))
			}
			stmt := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s);", prefix, strings.Join(cols, ", "), strings.Join(vals, ", "))
			statements = append(statements, stmt)
		case "update":
			if len(ch.PrimaryKey) == 0 {
				return nil, fmt.Errorf("cannot update row without primary key")
			}
			if len(ch.Changes) == 0 {
				return nil, fmt.Errorf("update has no column changes")
			}
			var sets []string
			for _, k := range sortedKeys(ch.Changes) {
				sets = append(sets, fmt.Sprintf("%s = %s", quoteIdent(k), formatSQLVal(ch.Changes[k])))
			}
			whereSQL, _, err := buildClickHouseWhereClause(ch.PrimaryKey, nil, false)
			if err != nil {
				return nil, err
			}
			stmt := fmt.Sprintf("ALTER TABLE %s UPDATE %s WHERE %s SETTINGS mutations_sync = 1;", prefix, strings.Join(sets, ", "), whereSQL)
			statements = append(statements, stmt)
		case "delete":
			if len(ch.PrimaryKey) == 0 {
				return nil, fmt.Errorf("cannot delete row without primary key")
			}
			whereSQL, _, err := buildClickHouseWhereClause(ch.PrimaryKey, nil, false)
			if err != nil {
				return nil, err
			}
			stmt := fmt.Sprintf("ALTER TABLE %s DELETE WHERE %s SETTINGS mutations_sync = 1;", prefix, whereSQL)
			statements = append(statements, stmt)
		}
	}
	return statements, nil
}

func (c *ClickHouseDriver) ApplyChanges(ctx context.Context, database, schema, table string, changes []driver.RowChange) (int64, error) {
	if c.readOnly {
		return 0, fmt.Errorf("connection is in read-only mode")
	}
	targetDB := resolveCHDatabase(database, schema, c.defaultDB)
	db, err := c.dbFor(targetDB)
	if err != nil {
		return 0, err
	}

	prefix := qualifiedCHTable(targetDB, schema, table, c.defaultDB)
	hasMut := false
	for _, ch := range changes {
		if ch.Type == "update" || ch.Type == "delete" {
			hasMut = true
			break
		}
	}
	if hasMut {
		if st, stErr := c.GetTableStructure(ctx, database, schema, table); stErr == nil && st != nil && !st.SupportsMutations {
			return 0, fmt.Errorf("ClickHouse table %q (engine %s) does not support UPDATE/DELETE mutations", table, st.Engine)
		}
	}
	var totalAffected int64

	// Group consecutive inserts with identical sorted column lists into multi-row INSERTs
	// to avoid ClickHouse TOO_MANY_PARTS errors.
	i := 0
	for i < len(changes) {
		ch := changes[i]
		if ch.Type == "insert" {
			cols := sortedKeys(ch.Changes)
			if len(cols) == 0 {
				i++
				continue
			}
			colSig := strings.Join(cols, "\x00")
			var batch []driver.RowChange
			for i < len(changes) && changes[i].Type == "insert" {
				nextCols := sortedKeys(changes[i].Changes)
				if strings.Join(nextCols, "\x00") != colSig {
					break
				}
				batch = append(batch, changes[i])
				i++
			}
			quotedCols := make([]string, len(cols))
			for ci, col := range cols {
				quotedCols[ci] = quoteIdent(col)
			}
			rowPlaceholder := "(" + strings.TrimSuffix(strings.Repeat("?, ", len(cols)), ", ") + ")"
			allPlaceholders := make([]string, len(batch))
			vals := make([]any, 0, len(batch)*len(cols))
			for bi, bch := range batch {
				allPlaceholders[bi] = rowPlaceholder
				for _, col := range cols {
					vals = append(vals, bch.Changes[col])
				}
			}
			stmt := fmt.Sprintf("INSERT INTO %s (%s) VALUES %s", prefix, strings.Join(quotedCols, ", "), strings.Join(allPlaceholders, ", "))
			if _, err := db.ExecContext(ctx, stmt, vals...); err != nil {
				return totalAffected, err
			}
			totalAffected += int64(len(batch))
			continue
		}

		switch ch.Type {
		case "update":
			if len(ch.PrimaryKey) == 0 {
				return totalAffected, fmt.Errorf("cannot update row without primary key")
			}
			if len(ch.Changes) == 0 {
				return totalAffected, fmt.Errorf("update has no column changes")
			}
			var sets []string
			var vals []any
			for _, k := range sortedKeys(ch.Changes) {
				sets = append(sets, fmt.Sprintf("%s = ?", quoteIdent(k)))
				vals = append(vals, ch.Changes[k])
			}
			whereSQL, whereArgs, err := buildClickHouseWhereClause(ch.PrimaryKey, nil, true)
			if err != nil {
				return totalAffected, err
			}
			vals = append(vals, whereArgs...)
			stmt := fmt.Sprintf("ALTER TABLE %s UPDATE %s WHERE %s SETTINGS mutations_sync = 1", prefix, strings.Join(sets, ", "), whereSQL)
			res, err := db.ExecContext(ctx, stmt, vals...)
			if err != nil {
				return totalAffected, err
			}
			ra, _ := res.RowsAffected()
			if ra == 0 {
				ra = 1
			}
			totalAffected += ra
		case "delete":
			if len(ch.PrimaryKey) == 0 {
				return totalAffected, fmt.Errorf("cannot delete row without primary key")
			}
			whereSQL, vals, err := buildClickHouseWhereClause(ch.PrimaryKey, nil, true)
			if err != nil {
				return totalAffected, err
			}
			stmt := fmt.Sprintf("ALTER TABLE %s DELETE WHERE %s SETTINGS mutations_sync = 1", prefix, whereSQL)
			res, err := db.ExecContext(ctx, stmt, vals...)
			if err != nil {
				return totalAffected, err
			}
			ra, _ := res.RowsAffected()
			if ra == 0 {
				ra = 1
			}
			totalAffected += ra
		}
		i++
	}

	return totalAffected, nil
}

// InsertBatchRows inserts rows into a ClickHouse table using a prepared batch
// transaction (backed by clickhouse-go's native binary PrepareBatch protocol)
// to avoid TOO_MANY_PARTS errors during large imports.
func (c *ClickHouseDriver) InsertBatchRows(ctx context.Context, database, schema, table string, columns []string, rows [][]any) (int64, error) {
	if c.readOnly {
		return 0, fmt.Errorf("connection is in read-only mode")
	}
	if len(rows) == 0 || len(columns) == 0 {
		return 0, nil
	}

	targetDB := resolveCHDatabase(database, schema, c.defaultDB)
	db, err := c.dbFor(targetDB)
	if err != nil {
		return 0, err
	}

	colTypes := c.fetchColumnTypes(ctx, db, targetDB, table)

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("failed to begin batch transaction: %w", err)
	}
	defer func() {
		_ = tx.Rollback()
	}()

	quotedCols := make([]string, len(columns))
	for i, col := range columns {
		quotedCols[i] = quoteIdent(col)
	}
	prefix := qualifiedCHTable(targetDB, schema, table, c.defaultDB)
	stmtSQL := fmt.Sprintf("INSERT INTO %s (%s)", prefix, strings.Join(quotedCols, ", "))

	stmt, err := tx.PrepareContext(ctx, stmtSQL)
	if err != nil {
		return 0, fmt.Errorf("failed to prepare batch insert: %w", err)
	}
	defer stmt.Close()

	args := make([]any, len(columns))
	var inserted int64
	for _, row := range rows {
		for i, col := range columns {
			var raw any
			if i < len(row) {
				raw = row[i]
			}
			args[i] = coerceCHBatchValue(raw, colTypes[col])
		}
		if _, err := stmt.ExecContext(ctx, args...); err != nil {
			return inserted, fmt.Errorf("batch append failed at row %d: %w", inserted+1, err)
		}
		inserted++
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("failed to commit batch insert: %w", err)
	}
	return inserted, nil
}

func (c *ClickHouseDriver) fetchColumnTypes(ctx context.Context, db *sql.DB, database, table string) map[string]string {
	colTypes := make(map[string]string)
	rows, err := db.QueryContext(ctx, "SELECT name, type FROM system.columns WHERE database = ? AND table = ?", database, table)
	if err != nil {
		return colTypes
	}
	defer rows.Close()
	for rows.Next() {
		var name, typ string
		if scanErr := rows.Scan(&name, &typ); scanErr == nil {
			colTypes[name] = typ
		}
	}
	return colTypes
}

func coerceCHBatchValue(val any, chType string) any {
	if val == nil || chType == "" {
		return val
	}
	baseType := unwrapCHType(chType)

	// Normalize json.Number to string for uniform parsing below.
	if jn, ok := val.(json.Number); ok {
		val = jn.String()
	}

	switch {
	case baseType == "Int8":
		if v, ok := toInt64(val); ok {
			return int8(v)
		}
	case baseType == "Int16":
		if v, ok := toInt64(val); ok {
			return int16(v)
		}
	case baseType == "Int32":
		if v, ok := toInt64(val); ok {
			return int32(v)
		}
	case baseType == "Int64":
		if v, ok := toInt64(val); ok {
			return v
		}
	case baseType == "UInt8":
		if v, ok := toUint64(val); ok {
			return uint8(v)
		}
	case baseType == "UInt16":
		if v, ok := toUint64(val); ok {
			return uint16(v)
		}
	case baseType == "UInt32":
		if v, ok := toUint64(val); ok {
			return uint32(v)
		}
	case baseType == "UInt64":
		if v, ok := toUint64(val); ok {
			return v
		}
	case baseType == "Int128" || baseType == "Int256" || baseType == "UInt128" || baseType == "UInt256":
		if bi, ok := val.(*big.Int); ok {
			return bi
		}
		if s, ok := val.(string); ok {
			if bi, ok := new(big.Int).SetString(strings.TrimSpace(s), 10); ok {
				return bi
			}
		}
	case baseType == "Float32":
		if v, ok := toFloat64(val); ok {
			return float32(v)
		}
	case baseType == "Float64":
		if v, ok := toFloat64(val); ok {
			return v
		}
	case baseType == "Bool":
		if v, ok := toBool(val); ok {
			return v
		}
	case baseType == "String" || strings.HasPrefix(baseType, "FixedString("):
		if s, ok := val.(string); ok {
			return s
		}
		return fmt.Sprint(val)
	case baseType == "UUID":
		if u, ok := val.(uuid.UUID); ok {
			return u
		}
		if s, ok := val.(string); ok {
			if u, err := uuid.Parse(strings.TrimSpace(s)); err == nil {
				return u
			}
		}
	case baseType == "IPv4" || baseType == "IPv6":
		if ip, ok := val.(net.IP); ok {
			return ip
		}
		if s, ok := val.(string); ok {
			if ip := net.ParseIP(strings.TrimSpace(s)); ip != nil {
				return ip
			}
		}
	case baseType == "Date" || baseType == "Date32" || baseType == "DateTime" ||
		strings.HasPrefix(baseType, "DateTime(") || strings.HasPrefix(baseType, "DateTime64("):
		if t, ok := val.(time.Time); ok {
			return t
		}
		if s, ok := val.(string); ok {
			if t, ok := parseCHTime(s); ok {
				return t
			}
		}
	case strings.HasPrefix(baseType, "Decimal"):
		if d, ok := val.(decimal.Decimal); ok {
			return d
		}
		if s, ok := val.(string); ok {
			if d, err := decimal.NewFromString(strings.TrimSpace(s)); err == nil {
				return d
			}
		}
		if f, ok := val.(float64); ok {
			return decimal.NewFromFloat(f)
		}
	}
	return val
}

func toInt64(val any) (int64, bool) {
	switch v := val.(type) {
	case int:
		return int64(v), true
	case int8:
		return int64(v), true
	case int16:
		return int64(v), true
	case int32:
		return int64(v), true
	case int64:
		return v, true
	case uint:
		return int64(v), true
	case uint8:
		return int64(v), true
	case uint16:
		return int64(v), true
	case uint32:
		return int64(v), true
	case uint64:
		return int64(v), true
	case float32:
		return int64(v), true
	case float64:
		return int64(v), true
	case string:
		i, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		return i, err == nil
	default:
		return 0, false
	}
}

func toUint64(val any) (uint64, bool) {
	switch v := val.(type) {
	case uint:
		return uint64(v), true
	case uint8:
		return uint64(v), true
	case uint16:
		return uint64(v), true
	case uint32:
		return uint64(v), true
	case uint64:
		return v, true
	case int:
		if v >= 0 {
			return uint64(v), true
		}
	case int64:
		if v >= 0 {
			return uint64(v), true
		}
	case float64:
		if v >= 0 {
			return uint64(v), true
		}
	case string:
		u, err := strconv.ParseUint(strings.TrimSpace(v), 10, 64)
		return u, err == nil
	}
	return 0, false
}

func toFloat64(val any) (float64, bool) {
	switch v := val.(type) {
	case float32:
		return float64(v), true
	case float64:
		return v, true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case uint64:
		return float64(v), true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
		return f, err == nil
	default:
		return 0, false
	}
}

func toBool(val any) (bool, bool) {
	switch v := val.(type) {
	case bool:
		return v, true
	case int:
		return v != 0, true
	case int64:
		return v != 0, true
	case uint8:
		return v != 0, true
	case float64:
		return v != 0, true
	case string:
		b, err := strconv.ParseBool(strings.TrimSpace(v))
		return b, err == nil
	default:
		return false, false
	}
}

var chTimeLayouts = []string{
	time.RFC3339Nano,
	time.RFC3339,
	"2006-01-02 15:04:05.999999999",
	"2006-01-02 15:04:05",
	"2006-01-02T15:04:05.999999999",
	"2006-01-02T15:04:05",
	"2006-01-02",
}

func parseCHTime(s string) (time.Time, bool) {
	s = strings.TrimSpace(s)
	for _, layout := range chTimeLayouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

