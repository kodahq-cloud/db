package sqlite

import (
	"context"
	"database/sql"
	sqldriver "database/sql/driver"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	"modernc.org/sqlite"
)

type SQLiteDriver struct {
	db       *sql.DB
	metaDB   *sql.DB
	filePath string
}

func NewSQLiteDriver(filePath string) (*SQLiteDriver, error) {
	return NewSQLiteDriverWithOptions(filePath, false)
}

type sqliteConnector struct {
	d   *sqlite.Driver
	dsn string
}

func (c sqliteConnector) Connect(context.Context) (sqldriver.Conn, error) { return c.d.Open(c.dsn) }
func (c sqliteConnector) Driver() sqldriver.Driver                        { return c.d }

var readOnlyInfoPragmas = map[string]bool{
	"table_info": true, "table_xinfo": true, "table_list": true, "index_list": true,
	"index_info": true, "index_xinfo": true, "foreign_key_list": true,
	"foreign_key_check": true, "integrity_check": true, "quick_check": true,
	"database_list": true, "compile_options": true, "collation_list": true,
	"function_list": true, "module_list": true, "pragma_list": true,
}

func readOnlyAuthorizer(action sqlite.AuthorizerActionCode, a1, a2, db, tv string) sqlite.AuthorizerReturnCode {
	switch action {
	case sqlite.AuthSelect, sqlite.AuthRead, sqlite.AuthFunction,
		sqlite.AuthTransaction, sqlite.AuthSavepoint, sqlite.AuthRecursive:
		return sqlite.AuthorizerOK
	case sqlite.AuthPragma:
		name := strings.ToLower(a1)
		if a2 == "" {
			return sqlite.AuthorizerOK
		}
		if readOnlyInfoPragmas[name] {
			return sqlite.AuthorizerOK
		}
		return sqlite.AuthorizerDeny
	}
	return sqlite.AuthorizerDeny
}

// buildFileURI converts a local filesystem path into a file: URI so SQLite honors query params like mode=ro.
func buildFileURI(path string, params url.Values) (string, error) {
	if strings.HasPrefix(path, "file:") {
		sep := "?"
		if strings.Contains(path, "?") {
			sep = "&"
		}
		encoded := params.Encode()
		if encoded == "" {
			return path, nil
		}
		return path + sep + encoded, nil
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	p := filepath.ToSlash(abs)
	if runtime.GOOS == "windows" && !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	u := url.URL{Scheme: "file", Path: p, RawQuery: params.Encode()}
	return u.String(), nil
}

func openReadOnlySQLiteDB(cleanPath string, isMemory bool) (*sql.DB, error) {
	params := url.Values{}
	if !isMemory && !strings.Contains(cleanPath, "mode=") {
		params.Set("mode", "ro")
	}
	params.Add("_pragma", "query_only(ON)")
	params.Add("_pragma", "busy_timeout(10000)")
	var dsn string
	if isMemory {
		sep := "?"
		if strings.Contains(cleanPath, "?") {
			sep = "&"
		}
		dsn = cleanPath + sep + params.Encode()
	} else {
		var err error
		dsn, err = buildFileURI(cleanPath, params)
		if err != nil {
			return nil, err
		}
	}
	d := &sqlite.Driver{}
	d.RegisterConnectionHook(func(c sqlite.ExecQuerierContext, _ string) error {
		return c.(sqlite.AuthorizerRegisterer).RegisterAuthorizer(readOnlyAuthorizer)
	})
	return sql.OpenDB(sqliteConnector{d: d, dsn: dsn}), nil
}

func NewSQLiteDriverWithOptions(filePath string, readOnly bool) (*SQLiteDriver, error) {
	cleanPath := strings.TrimSpace(filePath)
	if cleanPath == "" {
		return nil, fmt.Errorf("sqlite database file path cannot be empty")
	}

	isMemory := cleanPath == ":memory:" || strings.HasPrefix(cleanPath, "file::memory:")
	isFileURI := strings.HasPrefix(cleanPath, "file:")
	if readOnly && !isMemory && !isFileURI {
		if _, err := os.Stat(cleanPath); err != nil {
			if os.IsNotExist(err) {
				return nil, fmt.Errorf("sqlite database file does not exist: %s", cleanPath)
			}
			return nil, fmt.Errorf("sqlite database file %s: %w", cleanPath, err)
		}
	}

	var db *sql.DB
	var err error
	if readOnly {
		db, err = openReadOnlySQLiteDB(cleanPath, isMemory)
		if err != nil {
			return nil, err
		}
	} else {
		dsn := cleanPath
		if !isMemory {
			if !strings.Contains(cleanPath, "?") {
				dsn = cleanPath + "?_pragma=busy_timeout(10000)&_pragma=foreign_keys(ON)"
			} else if !strings.Contains(cleanPath, "busy_timeout") {
				dsn = cleanPath + "&_pragma=busy_timeout(10000)"
			}
		}
		db, err = sql.Open("sqlite", dsn)
		if err != nil {
			return nil, err
		}
	}
	// SQLite embedded single-file storage requires serializing transactions on a single connection to eliminate SQLITE_BUSY
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	db.SetConnMaxLifetime(0)

	var metaDB *sql.DB
	if !isMemory {
		metaDB, err = openReadOnlySQLiteDB(cleanPath, false)
		if err != nil {
			_ = db.Close()
			return nil, err
		}
		metaDB.SetMaxOpenConns(2)
		metaDB.SetMaxIdleConns(2)
		metaDB.SetConnMaxLifetime(0)
	}

	return &SQLiteDriver{db: db, metaDB: metaDB, filePath: cleanPath}, nil
}

func (s *SQLiteDriver) Ping(ctx context.Context) error {
	if err := s.db.PingContext(ctx); err != nil {
		return fmt.Errorf("cannot open sqlite database at %q: %w", s.filePath, err)
	}
	return nil
}

func (s *SQLiteDriver) Close() error {
	var err error
	if s.metaDB != nil {
		err = s.metaDB.Close()
	}
	if s.db != nil {
		if dbErr := s.db.Close(); dbErr != nil && err == nil {
			err = dbErr
		}
	}
	return err
}

func resolveSQLiteDB(database, schema string) string {
	if db := strings.TrimSpace(database); db != "" {
		return db
	}
	if sc := strings.TrimSpace(schema); sc != "" {
		return sc
	}
	return "main"
}

func quoteSQLiteIdent(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

const sqliteBusyTimeout = 2 * time.Second

func isMainSQLiteDB(targetDB string) bool {
	return targetDB == "" || strings.EqualFold(targetDB, "main")
}

func (s *SQLiteDriver) metadataDB(targetDB string) (*sql.DB, bool) {
	if isMainSQLiteDB(targetDB) && s.metaDB != nil {
		return s.metaDB, false
	}
	return s.db, !isMainSQLiteDB(targetDB)
}

func withMainDBTimeout(ctx context.Context, useShortTimeout bool) (context.Context, context.CancelFunc) {
	if !useShortTimeout {
		return ctx, func() {}
	}
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) <= sqliteBusyTimeout {
		return ctx, func() {}
	}
	return context.WithTimeout(ctx, sqliteBusyTimeout)
}

func mapSQLiteBusyError(parentCtx context.Context, err error, usedMainPool bool) error {
	if err == nil {
		return nil
	}
	if usedMainPool && parentCtx.Err() == nil && errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("connection busy: a transaction is open in another tab")
	}
	return err
}

func (s *SQLiteDriver) ListDatabases(ctx context.Context) ([]string, error) {
	qdb := s.metaDB
	if qdb == nil {
		qdb = s.db
	}
	rows, err := qdb.QueryContext(ctx, `PRAGMA database_list`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var dbs []string
	for rows.Next() {
		var seq int
		var name, file string
		if err := rows.Scan(&seq, &name, &file); err != nil {
			return nil, fmt.Errorf("scan database_list: %w", err)
		}
		if name != "" {
			dbs = append(dbs, name)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(dbs) == 0 {
		return []string{"main"}, nil
	}
	return dbs, nil
}

// ListSchemas returns the target database name as a single-element slice.
// SQLite does not have separate schemas within a database; attached databases serve as schemas
// for driver interface compatibility.
func (s *SQLiteDriver) ListSchemas(ctx context.Context, database string) ([]string, error) {
	return []string{resolveSQLiteDB(database, "")}, nil
}

func (s *SQLiteDriver) ListObjects(ctx context.Context, database, schema string) ([]driver.ObjectSummary, error) {
	targetDB := resolveSQLiteDB(database, schema)
	qdb, useShortTimeout := s.metadataDB(targetDB)
	queryCtx, cancel := withMainDBTimeout(ctx, useShortTimeout)
	defer cancel()

	query := fmt.Sprintf(`
		SELECT name, type FROM pragma_table_list
		WHERE schema = ? AND type IN ('table', 'view', 'virtual')
		  AND name NOT LIKE 'sqlite\_%%' ESCAPE '\'
		UNION ALL
		SELECT name, 'trigger' FROM %s.sqlite_master
		WHERE type = 'trigger'
		ORDER BY name`, quoteSQLiteIdent(targetDB))
	rows, err := qdb.QueryContext(queryCtx, query, targetDB)
	if err != nil {
		return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
	}
	defer rows.Close()

	var objects []driver.ObjectSummary
	for rows.Next() {
		var name, objType string
		if err := rows.Scan(&name, &objType); err != nil {
			return nil, fmt.Errorf("scan object list: %w", err)
		}
		comment := ""
		if objType == "virtual" {
			objType = "table"
			comment = "virtual"
		}
		objects = append(objects, driver.ObjectSummary{
			Schema:      targetDB,
			Name:        name,
			Type:        objType,
			RowEstimate: -1,
			Comment:     comment,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
	}
	return objects, nil
}

func isSQLiteNoSuchErr(ctx context.Context, err error) bool {
	if err == nil || ctx.Err() != nil {
		return false
	}
	return strings.Contains(strings.ToLower(err.Error()), "no such")
}

func (s *SQLiteDriver) GetTableStructure(ctx context.Context, database, schema, table string) (*driver.TableStructure, error) {
	targetDB := resolveSQLiteDB(database, schema)
	qdb, useShortTimeout := s.metadataDB(targetDB)
	queryCtx, cancel := withMainDBTimeout(ctx, useShortTimeout)
	defer cancel()

	quotedDB := quoteSQLiteIdent(targetDB)
	structure := &driver.TableStructure{
		Schema:      targetDB,
		Name:        table,
		Columns:     []driver.ColumnMeta{},
		PrimaryKeys: []string{},
		ForeignKeys: []driver.ForeignKeyMeta{},
		Indexes:     []driver.IndexMeta{},
	}

	quotedTable := quoteLiteral(table)

	// 1. Get Columns via PRAGMA table_xinfo (supports generated columns; hidden=2 virtual, hidden=3 stored)
	rows, err := qdb.QueryContext(queryCtx, fmt.Sprintf("PRAGMA %s.table_xinfo(%s)", quotedDB, quotedTable))
	if err != nil {
		return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
	}
	defer rows.Close()

	type pkCol struct {
		order int
		name  string
	}
	var pkCols []pkCol

	for rows.Next() {
		var cid, notnull, pk, hidden int
		var name, typeStr string
		var dfltValue *string
		if err := rows.Scan(&cid, &name, &typeStr, &notnull, &dfltValue, &pk, &hidden); err != nil {
			return nil, fmt.Errorf("scan table_xinfo: %w", err)
		}
		if hidden == 1 {
			continue
		}
		dflt := ""
		if dfltValue != nil {
			dflt = *dfltValue
		}
		isPk := pk > 0
		if isPk {
			pkCols = append(pkCols, pkCol{order: pk, name: name})
		}
		colMeta := driver.ColumnMeta{
			Name:         name,
			DataType:     typeStr,
			RawType:      strings.ToLower(typeStr),
			IsNullable:   notnull == 0,
			IsPrimaryKey: isPk,
			DefaultValue: dflt,
		}
		switch hidden {
		case 2:
			colMeta.ColumnKind = "VIRTUAL"
			colMeta.DefaultKind = "GENERATED_VIRTUAL"
		case 3:
			colMeta.ColumnKind = "STORED"
			colMeta.DefaultKind = "GENERATED_STORED"
		}
		structure.Columns = append(structure.Columns, colMeta)
	}
	if err := rows.Err(); err != nil {
		return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
	}
	if len(structure.Columns) == 0 {
		return nil, fmt.Errorf("table %q not found in %q", table, targetDB)
	}

	sort.Slice(pkCols, func(i, j int) bool {
		return pkCols[i].order < pkCols[j].order
	})
	for _, p := range pkCols {
		structure.PrimaryKeys = append(structure.PrimaryKeys, p.name)
	}

	// 2. Get Foreign Keys via PRAGMA foreign_key_list
	fkRows, err := qdb.QueryContext(queryCtx, fmt.Sprintf("PRAGMA %s.foreign_key_list(%s)", quotedDB, quotedTable))
	if err != nil {
		if !isSQLiteNoSuchErr(ctx, err) {
			return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
		}
	} else {
		defer fkRows.Close()
		for fkRows.Next() {
			var id, seq int
			var refTable, fromCol, toCol, onUpdate, onDelete, match string
			if err := fkRows.Scan(&id, &seq, &refTable, &fromCol, &toCol, &onUpdate, &onDelete, &match); err != nil {
				return nil, fmt.Errorf("scan foreign_key_list: %w", err)
			}
			structure.ForeignKeys = append(structure.ForeignKeys, driver.ForeignKeyMeta{
				ConstraintName: fmt.Sprintf("fk_%s_%s", table, fromCol),
				ColumnName:     fromCol,
				RefSchema:      targetDB,
				RefTable:       refTable,
				RefColumn:      toCol,
				OnUpdate:       onUpdate,
				OnDelete:       onDelete,
			})
		}
		if err := fkRows.Err(); err != nil {
			return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
		}
	}

	// 2c. Get Indexes via PRAGMA index_list + index_xinfo + sqlite_master DDL
	idxRows, idxErr := qdb.QueryContext(queryCtx, fmt.Sprintf("PRAGMA %s.index_list(%s)", quotedDB, quotedTable))
	if idxErr != nil {
		if !isSQLiteNoSuchErr(ctx, idxErr) {
			return nil, mapSQLiteBusyError(ctx, idxErr, useShortTimeout)
		}
	} else {
		type rawIdx struct {
			name   string
			unique bool
			origin string
		}
		var rawIdxs []rawIdx
		for idxRows.Next() {
			var seq, unique, partial int
			var name, origin string
			if err := idxRows.Scan(&seq, &name, &unique, &origin, &partial); err != nil {
				idxRows.Close()
				return nil, fmt.Errorf("scan index_list: %w", err)
			}
			rawIdxs = append(rawIdxs, rawIdx{name: name, unique: unique == 1, origin: origin})
		}
		if err := idxRows.Err(); err != nil {
			idxRows.Close()
			return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
		}
		idxRows.Close()

		indexDDLs := make(map[string]string)
		ddlIdxRows, ddlIdxErr := qdb.QueryContext(queryCtx,
			fmt.Sprintf("SELECT name, COALESCE(sql, '') FROM %s.sqlite_master WHERE type='index' AND tbl_name=?", quotedDB),
			table,
		)
		if ddlIdxErr != nil {
			if !isSQLiteNoSuchErr(ctx, ddlIdxErr) {
				return nil, mapSQLiteBusyError(ctx, ddlIdxErr, useShortTimeout)
			}
		} else {
			for ddlIdxRows.Next() {
				var idxName, idxSQL string
				if err := ddlIdxRows.Scan(&idxName, &idxSQL); err != nil {
					ddlIdxRows.Close()
					return nil, fmt.Errorf("scan index ddl: %w", err)
				}
				indexDDLs[idxName] = idxSQL
			}
			if err := ddlIdxRows.Err(); err != nil {
				ddlIdxRows.Close()
				return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
			}
			ddlIdxRows.Close()
		}

		for _, ri := range rawIdxs {
			def := indexDDLs[ri.name]
			keyItems, filter := parseSQLiteIndexDDL(def)
			cols := []string{}
			var descending []bool
			var exprs []string
			infoRows, err := qdb.QueryContext(queryCtx, fmt.Sprintf("PRAGMA %s.index_xinfo(%s)", quotedDB, quoteLiteral(ri.name)))
			if err != nil {
				if !isSQLiteNoSuchErr(ctx, err) {
					return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
				}
			} else {
				for infoRows.Next() {
					var seqno, cid, desc, key int
					var colName *string
					var coll string
					if err := infoRows.Scan(&seqno, &cid, &colName, &desc, &coll, &key); err != nil {
						infoRows.Close()
						return nil, fmt.Errorf("scan index_xinfo: %w", err)
					}
					if key != 1 {
						continue
					}
					keyIdx := len(descending)
					descending = append(descending, desc == 1)
					if cid >= 0 && colName != nil {
						cols = append(cols, *colName)
					} else if cid == -2 {
						expr := ""
						if keyIdx < len(keyItems) {
							expr = stripSQLiteIndexOrder(keyItems[keyIdx])
						}
						if expr != "" {
							cols = append(cols, expr)
							exprs = append(exprs, expr)
						}
					}
				}
				if err := infoRows.Err(); err != nil {
					infoRows.Close()
					return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
				}
				infoRows.Close()
			}
			structure.Indexes = append(structure.Indexes, driver.IndexMeta{
				Name:       ri.name,
				Columns:    cols,
				IsUnique:   ri.unique,
				IsPrimary:  ri.origin == "pk",
				Definition: def,
				Expression: strings.Join(exprs, ", "),
				Descending: descending,
				Filter:     filter,
			})
		}
	}

	// 2d. Get Triggers from sqlite_master
	trgRows, trgErr := qdb.QueryContext(queryCtx, fmt.Sprintf("SELECT name, COALESCE(sql, '') FROM %s.sqlite_master WHERE type='trigger' AND tbl_name=? ORDER BY name", quotedDB), table)
	if trgErr != nil {
		if !isSQLiteNoSuchErr(ctx, trgErr) {
			return nil, mapSQLiteBusyError(ctx, trgErr, useShortTimeout)
		}
	} else {
		defer trgRows.Close()
		for trgRows.Next() {
			var tName, tSQL string
			if err := trgRows.Scan(&tName, &tSQL); err != nil {
				return nil, fmt.Errorf("scan triggers: %w", err)
			}
			timing, event, body := parseSQLiteTriggerSQL(tSQL)
			structure.Triggers = append(structure.Triggers, driver.TriggerMeta{
				Name:       tName,
				Timing:     timing,
				Event:      event,
				Statement:  body,
				Definition: tSQL,
			})
		}
		if err := trgRows.Err(); err != nil {
			return nil, mapSQLiteBusyError(ctx, err, useShortTimeout)
		}
	}

	// 3. Get DDL (tables and views)
	var ddl string
	ddlErr := qdb.QueryRowContext(queryCtx, fmt.Sprintf("SELECT COALESCE(sql, '') FROM %s.sqlite_master WHERE type IN ('table', 'view') AND name=?", quotedDB), table).Scan(&ddl)
	if ddlErr != nil && !errors.Is(ddlErr, sql.ErrNoRows) {
		if !isSQLiteNoSuchErr(ctx, ddlErr) {
			return nil, mapSQLiteBusyError(ctx, ddlErr, useShortTimeout)
		}
	}
	structure.DDL = ddl
	structure.CheckConstraints = extractSQLiteCheckConstraints(ddl)

	// 4. Detect IsAutoIncr: true for a single INTEGER PRIMARY KEY on a rowid table (no origin='pk' index)
	// or explicit AUTOINCREMENT; false for WITHOUT ROWID, INTEGER PRIMARY KEY DESC, and non-INTEGER types.
	hasPKIndex := false
	for _, idx := range structure.Indexes {
		if idx.IsPrimary {
			hasPKIndex = true
			break
		}
	}
	if len(structure.PrimaryKeys) == 1 && !hasPKIndex {
		for i := range structure.Columns {
			c := &structure.Columns[i]
			if c.IsPrimaryKey && (strings.EqualFold(c.DataType, "INTEGER") || (ddl != "" && hasSQLiteAutoIncrement(ddl, c.Name))) {
				c.IsAutoIncr = true
			}
		}
	}

	// 5. For regular rowid tables without an explicit primary key, expose an available
	// rowid alias (rowid, _rowid_, oid) so single-row updates/deletes can target rows safely.
	if len(structure.PrimaryKeys) == 0 {
		isTable, hasRowid, rlErr := querySQLiteTableRowidInfo(queryCtx, qdb, targetDB, table)
		if rlErr == nil && isTable && hasRowid {
			if alias := pickSQLiteRowidAlias(structure.Columns); alias != "" {
				structure.PrimaryKeys = []string{alias}
			}
		}
	}

	return structure, nil
}

// skipSQLiteNonCode advances past quoted strings/identifiers and SQL comments starting at index i.
// It returns the index of the last byte of the skipped construct and true if anything was skipped.
func skipSQLiteNonCode(s string, i int) (int, bool) {
	n := len(s)
	switch s[i] {
	case '\'', '"', '`':
		return skipSQLiteQuoted(s, i, s[i]), true
	case '[':
		if end := strings.IndexByte(s[i+1:], ']'); end >= 0 {
			return i + end + 1, true
		}
		return i, false
	case '-':
		if i+1 < n && s[i+1] == '-' {
			if nl := strings.IndexByte(s[i+2:], '\n'); nl >= 0 {
				return i + nl + 2, true
			}
			return n - 1, true
		}
	case '/':
		if i+1 < n && s[i+1] == '*' {
			if end := strings.Index(s[i+2:], "*/"); end >= 0 {
				return i + end + 3, true
			}
			return n - 1, true
		}
	}
	return i, false
}

// parseSQLiteIndexDDL extracts the indexed key items and optional WHERE filter from a CREATE INDEX DDL.
func parseSQLiteIndexDDL(def string) (keyItems []string, filter string) {
	if def == "" {
		return nil, ""
	}
	n := len(def)
	openIdx := -1
	for i := 0; i < n; i++ {
		if next, skipped := skipSQLiteNonCode(def, i); skipped {
			i = next
			continue
		}
		if def[i] == '(' {
			openIdx = i
			break
		}
	}
	if openIdx < 0 {
		return nil, ""
	}

	keyItems = splitSQLiteCreateItems(def[openIdx+1:])

	depth := 1
	closeIdx := -1
	for i := openIdx + 1; i < n; i++ {
		if next, skipped := skipSQLiteNonCode(def, i); skipped {
			i = next
			continue
		}
		switch def[i] {
		case '(':
			depth++
		case ')':
			depth--
			if depth == 0 {
				closeIdx = i
			}
		}
		if closeIdx >= 0 {
			break
		}
	}
	if closeIdx < 0 {
		return keyItems, ""
	}

	tail := strings.TrimSpace(def[closeIdx+1:])
	if len(tail) >= 5 && strings.EqualFold(tail[:5], "WHERE") && (len(tail) == 5 || tail[5] == ' ' || tail[5] == '\t' || tail[5] == '\n' || tail[5] == '\r' || tail[5] == '(') {
		filter = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(tail[5:]), ";"))
	}
	return keyItems, filter
}

func stripSQLiteIndexOrder(item string) string {
	s := strings.TrimSpace(item)
	for _, kw := range []string{"DESC", "ASC"} {
		if len(s) > len(kw) && strings.EqualFold(s[len(s)-len(kw):], kw) {
			prev := s[len(s)-len(kw)-1]
			if prev == ' ' || prev == '\t' || prev == '\n' || prev == '\r' || prev == ')' {
				s = strings.TrimSpace(s[:len(s)-len(kw)])
				break
			}
		}
	}
	return s
}

// hasSQLiteAutoIncrement reports whether the CREATE TABLE DDL defines colName with the AUTOINCREMENT keyword.
func hasSQLiteAutoIncrement(ddl, colName string) bool {
	openIdx := strings.IndexByte(ddl, '(')
	if openIdx < 0 {
		return false
	}
	for _, item := range splitSQLiteCreateItems(ddl[openIdx+1:]) {
		name, rest := parseSQLiteLeadingIdent(item)
		if name == "" || !strings.EqualFold(name, colName) {
			continue
		}
		if containsSQLiteKeyword(rest, "AUTOINCREMENT") {
			return true
		}
	}
	return false
}

// splitSQLiteCreateItems splits the body of a CREATE TABLE (...) at top-level commas,
// stopping at the matching closing parenthesis.
func splitSQLiteCreateItems(body string) []string {
	var items []string
	depth := 1
	start := 0
	for i := 0; i < len(body); i++ {
		ch := body[i]
		switch ch {
		case '\'', '"', '`':
			i = skipSQLiteQuoted(body, i, ch)
		case '[':
			if end := strings.IndexByte(body[i+1:], ']'); end >= 0 {
				i += end + 1
			}
		case '-':
			if i+1 < len(body) && body[i+1] == '-' {
				if nl := strings.IndexByte(body[i+2:], '\n'); nl >= 0 {
					i += nl + 2
				} else {
					i = len(body) - 1
				}
			}
		case '/':
			if i+1 < len(body) && body[i+1] == '*' {
				if end := strings.Index(body[i+2:], "*/"); end >= 0 {
					i += end + 3
				} else {
					i = len(body) - 1
				}
			}
		case '(':
			depth++
		case ')':
			depth--
			if depth == 0 {
				if item := strings.TrimSpace(body[start:i]); item != "" {
					items = append(items, item)
				}
				return items
			}
		case ',':
			if depth == 1 {
				if item := strings.TrimSpace(body[start:i]); item != "" {
					items = append(items, item)
				}
				start = i + 1
			}
		}
	}
	return items
}

func skipSQLiteQuoted(s string, start int, quote byte) int {
	for i := start + 1; i < len(s); i++ {
		if s[i] == quote {
			if i+1 < len(s) && s[i+1] == quote {
				i++
				continue
			}
			return i
		}
	}
	return len(s) - 1
}

func parseSQLiteLeadingIdent(item string) (name, rest string) {
	s := strings.TrimSpace(item)
	if s == "" {
		return "", ""
	}
	switch s[0] {
	case '"', '`':
		q := s[0]
		var sb strings.Builder
		for i := 1; i < len(s); i++ {
			if s[i] == q {
				if i+1 < len(s) && s[i+1] == q {
					sb.WriteByte(q)
					i++
					continue
				}
				return sb.String(), s[i+1:]
			}
			sb.WriteByte(s[i])
		}
		return "", ""
	case '[':
		if end := strings.IndexByte(s[1:], ']'); end >= 0 {
			return s[1 : 1+end], s[2+end:]
		}
		return "", ""
	default:
		end := 0
		for end < len(s) {
			c := s[end]
			if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '$' {
				end++
				continue
			}
			break
		}
		if end == 0 {
			return "", s
		}
		return s[:end], s[end:]
	}
}

func containsSQLiteKeyword(s, kw string) bool {
	kwLen := len(kw)
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '\'', '"', '`':
			i = skipSQLiteQuoted(s, i, s[i])
			continue
		case '[':
			if end := strings.IndexByte(s[i+1:], ']'); end >= 0 {
				i += end + 1
			}
			continue
		case '-':
			if i+1 < len(s) && s[i+1] == '-' {
				if nl := strings.IndexByte(s[i+2:], '\n'); nl >= 0 {
					i += nl + 2
				} else {
					return false
				}
				continue
			}
		case '/':
			if i+1 < len(s) && s[i+1] == '*' {
				if end := strings.Index(s[i+2:], "*/"); end >= 0 {
					i += end + 3
				} else {
					return false
				}
				continue
			}
		}
		if i+kwLen <= len(s) && strings.EqualFold(s[i:i+kwLen], kw) {
			prevOK := i == 0 || !isSQLiteIdentChar(s[i-1])
			nextOK := i+kwLen == len(s) || !isSQLiteIdentChar(s[i+kwLen])
			if prevOK && nextOK {
				return true
			}
		}
	}
	return false
}

func isSQLiteIdentChar(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '$'
}

func extractSQLiteCheckConstraints(ddl string) []driver.CheckConstraintMeta {
	if ddl == "" {
		return nil
	}
	var out []driver.CheckConstraintMeta
	n := len(ddl)
	anonIdx := 1
	for i := 0; i < n; i++ {
		if next, skipped := skipSQLiteNonCode(ddl, i); skipped {
			i = next
			continue
		}
		if i+5 > n || !strings.EqualFold(ddl[i:i+5], "CHECK") {
			continue
		}
		if (i > 0 && isSQLiteIdentChar(ddl[i-1])) || (i+5 < n && isSQLiteIdentChar(ddl[i+5])) {
			continue
		}
		openIdx := i + 5
		for openIdx < n && (ddl[openIdx] == ' ' || ddl[openIdx] == '\t' || ddl[openIdx] == '\n' || ddl[openIdx] == '\r') {
			openIdx++
		}
		if openIdx >= n || ddl[openIdx] != '(' {
			continue
		}
		depth := 1
		endIdx := -1
		for j := openIdx + 1; j < n; j++ {
			if next, skipped := skipSQLiteNonCode(ddl, j); skipped {
				j = next
				continue
			}
			if ddl[j] == '(' {
				depth++
			} else if ddl[j] == ')' {
				depth--
				if depth == 0 {
					endIdx = j
					break
				}
			}
		}
		if endIdx < 0 {
			break
		}
		clause := strings.TrimSpace(ddl[openIdx+1 : endIdx])
		name := fmt.Sprintf("chk_%d", anonIdx)
		prefix := strings.TrimSpace(ddl[:i])
		pUpper := strings.ToUpper(prefix)
		if cPos := strings.LastIndex(pUpper, "CONSTRAINT"); cPos >= 0 {
			cand := strings.TrimSpace(prefix[cPos+len("CONSTRAINT"):])
			if cand != "" && !strings.ContainsAny(cand, ",()\n\r") {
				name = strings.Trim(cand, "\"`[]")
			}
		}
		if name == fmt.Sprintf("chk_%d", anonIdx) {
			anonIdx++
		}
		out = append(out, driver.CheckConstraintMeta{
			Name:   name,
			Clause: clause,
		})
		i = endIdx
	}
	return out
}

var (
	_ driver.RowStreamer        = (*SQLiteDriver)(nil)
	_ driver.ServerInfoProvider = (*SQLiteDriver)(nil)
)

func (s *SQLiteDriver) ServerInfo(ctx context.Context) (*driver.ServerInfo, error) {
	var ver string
	var err error
	if s.metaDB != nil {
		err = s.metaDB.QueryRowContext(ctx, "SELECT sqlite_version()").Scan(&ver)
	}
	if s.metaDB == nil || err != nil {
		queryCtx, cancel := withMainDBTimeout(ctx, s.metaDB != nil)
		defer cancel()
		err = s.db.QueryRowContext(queryCtx, "SELECT sqlite_version()").Scan(&ver)
		if err != nil {
			return nil, mapSQLiteBusyError(ctx, err, s.metaDB != nil)
		}
	}
	maj, min, pat := driver.ParseVersionTriplet(ver)
	return &driver.ServerInfo{
		Flavor:                   "sqlite",
		Version:                  ver,
		Major:                    maj,
		Minor:                    min,
		Patch:                    pat,
		SupportsCheckConstraints: true,
		SupportsReturning:        maj > 3 || (maj == 3 && min >= 35),
	}, nil
}

func (s *SQLiteDriver) Execute(ctx context.Context, req driver.QueryRequest) (*driver.QueryResult, error) {
	res, err := driver.ExecuteStatementsWithDialect(ctx, s.db, req, "sqlite")
	if err != nil || res == nil || res.Error != "" || len(res.Columns) == 0 {
		return res, err
	}
	s.annotateEditableResult(ctx, req, res)
	return res, nil
}

func (s *SQLiteDriver) StreamQuery(ctx context.Context, req driver.QueryRequest, onRow func(cols []driver.ColumnMeta, row []any) error) error {
	return driver.StreamQueryWithDialect(ctx, s.db, req, "sqlite", onRow)
}

func (s *SQLiteDriver) BeginTx(ctx context.Context, database string) (*sql.Tx, error) {
	return s.db.BeginTx(ctx, nil)
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func qualifySQLiteTable(schema, table string) string {
	schema = strings.TrimSpace(schema)
	if schema != "" && !strings.EqualFold(schema, "main") {
		return quoteSQLiteIdent(schema) + "." + quoteSQLiteIdent(table)
	}
	return quoteSQLiteIdent(table)
}

func buildSQLitePreviewWhere(pk map[string]any) string {
	where := make([]string, 0, len(pk))
	for _, k := range sortedKeys(pk) {
		colName := k
		if colName == "__dhub_rowid" {
			colName = "rowid"
		}
		if pk[k] == nil {
			where = append(where, fmt.Sprintf(`%s IS NULL`, quoteSQLiteIdent(colName)))
		} else {
			where = append(where, fmt.Sprintf(`%s = %s`, quoteSQLiteIdent(colName), formatSQLVal(pk[k])))
		}
	}
	return strings.Join(where, " AND ")
}

func (s *SQLiteDriver) GenerateDMLPreview(database, schema, table string, changes []driver.RowChange) ([]string, error) {
	var statements []string
	qTable := qualifySQLiteTable(schema, table)
	for _, c := range changes {
		switch c.Type {
		case "insert":
			cols := []string{}
			vals := []string{}
			for _, k := range sortedKeys(c.Changes) {
				cols = append(cols, quoteSQLiteIdent(k))
				vals = append(vals, formatSQLVal(c.Changes[k]))
			}
			stmt := fmt.Sprintf(`INSERT INTO %s (%s) VALUES (%s);`, qTable, strings.Join(cols, ", "), strings.Join(vals, ", "))
			if len(cols) == 0 {
				stmt = fmt.Sprintf(`INSERT INTO %s DEFAULT VALUES;`, qTable)
			}
			statements = append(statements, stmt)
		case "update":
			if len(c.PrimaryKey) == 0 {
				return nil, fmt.Errorf("cannot update row without primary key")
			}
			if len(c.Changes) == 0 {
				return nil, fmt.Errorf("update has no column changes")
			}
			sets := []string{}
			for _, k := range sortedKeys(c.Changes) {
				sets = append(sets, fmt.Sprintf(`%s = %s`, quoteSQLiteIdent(k), formatSQLVal(c.Changes[k])))
			}
			statements = append(statements, fmt.Sprintf(`UPDATE %s SET %s WHERE %s;`, qTable, strings.Join(sets, ", "), buildSQLitePreviewWhere(c.PrimaryKey)))
		case "delete":
			if len(c.PrimaryKey) == 0 {
				return nil, fmt.Errorf("cannot delete row without primary key")
			}
			statements = append(statements, fmt.Sprintf(`DELETE FROM %s WHERE %s;`, qTable, buildSQLitePreviewWhere(c.PrimaryKey)))
		}
	}
	return statements, nil
}

func coerceSQLiteBindValue(colType string, val any) (any, error) {
	if val == nil {
		return nil, nil
	}
	s, ok := val.(string)
	if !ok {
		return val, nil
	}
	upperType := strings.ToUpper(colType)
	if strings.Contains(upperType, "BLOB") || strings.Contains(upperType, "BINARY") || strings.Contains(upperType, "BYTEA") {
		trimmed := strings.TrimSpace(s)
		if strings.HasPrefix(trimmed, "0x") || strings.HasPrefix(trimmed, "0X") {
			b, err := hex.DecodeString(trimmed[2:])
			if err != nil {
				return nil, fmt.Errorf("invalid hex literal: %w", err)
			}
			return b, nil
		}
	}
	return val, nil
}

func (s *SQLiteDriver) ApplyChanges(ctx context.Context, database, schema, table string, changes []driver.RowChange) (int64, error) {
	// Best-effort column type & structure lookup before opening write tx.
	colTypes := make(map[string]string)
	st, stErr := s.GetTableStructure(ctx, database, schema, table)
	if stErr == nil && st != nil {
		for _, col := range st.Columns {
			colTypes[strings.ToLower(col.Name)] = col.DataType
		}
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	qTable := qualifySQLiteTable(schema, table)
	var totalAffected int64
	for _, c := range changes {
		switch c.Type {
		case "insert":
			cols := []string{}
			placeholders := []string{}
			vals := []any{}
			for _, k := range sortedKeys(c.Changes) {
				coerced, cErr := coerceSQLiteBindValue(colTypes[strings.ToLower(k)], c.Changes[k])
				if cErr != nil {
					return 0, fmt.Errorf("column %q: %w", k, cErr)
				}
				cols = append(cols, quoteSQLiteIdent(k))
				placeholders = append(placeholders, "?")
				vals = append(vals, coerced)
			}
			stmt := fmt.Sprintf(`INSERT INTO %s (%s) VALUES (%s)`, qTable, strings.Join(cols, ", "), strings.Join(placeholders, ", "))
			if len(cols) == 0 {
				stmt = fmt.Sprintf(`INSERT INTO %s DEFAULT VALUES`, qTable)
			}
			res, err := tx.ExecContext(ctx, stmt, vals...)
			if err != nil {
				return 0, err
			}
			ra, _ := res.RowsAffected()
			if ra != 1 {
				return 0, fmt.Errorf("insert affected %d rows (expected 1)", ra)
			}
			totalAffected += ra
		case "update":
			if len(c.PrimaryKey) == 0 {
				return 0, fmt.Errorf("cannot update row without primary key")
			}
			if len(c.Changes) == 0 {
				return 0, fmt.Errorf("update has no column changes")
			}
			sets := []string{}
			vals := []any{}
			for _, k := range sortedKeys(c.Changes) {
				coerced, cErr := coerceSQLiteBindValue(colTypes[strings.ToLower(k)], c.Changes[k])
				if cErr != nil {
					return 0, fmt.Errorf("column %q: %w", k, cErr)
				}
				sets = append(sets, fmt.Sprintf(`%s = ?`, quoteSQLiteIdent(k)))
				vals = append(vals, coerced)
			}
			where, whereVals, wErr := s.buildSQLiteWhereClause(ctx, st, database, schema, table, c.PrimaryKey)
			if wErr != nil {
				return 0, wErr
			}
			vals = append(vals, whereVals...)
			stmt := fmt.Sprintf(`UPDATE %s SET %s WHERE %s`, qTable, strings.Join(sets, ", "), strings.Join(where, " AND "))
			res, err := tx.ExecContext(ctx, stmt, vals...)
			if err != nil {
				return 0, err
			}
			ra, _ := res.RowsAffected()
			if ra != 1 {
				return 0, fmt.Errorf("update affected %d rows (expected 1); row may have changed or been deleted", ra)
			}
			totalAffected += ra
		case "delete":
			if len(c.PrimaryKey) == 0 {
				return 0, fmt.Errorf("cannot delete row without primary key")
			}
			where, whereVals, wErr := s.buildSQLiteWhereClause(ctx, st, database, schema, table, c.PrimaryKey)
			if wErr != nil {
				return 0, wErr
			}
			stmt := fmt.Sprintf(`DELETE FROM %s WHERE %s`, qTable, strings.Join(where, " AND "))
			res, err := tx.ExecContext(ctx, stmt, whereVals...)
			if err != nil {
				return 0, err
			}
			ra, _ := res.RowsAffected()
			if ra != 1 {
				return 0, fmt.Errorf("delete affected %d rows (expected 1); row may have changed or been deleted", ra)
			}
			totalAffected += ra
		}
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return totalAffected, nil
}

func parseSQLiteTriggerSQL(sqlStr string) (timing, event, body string) {
	upper := strings.ToUpper(sqlStr)
	for _, t := range []string{"INSTEAD OF", "BEFORE", "AFTER"} {
		if strings.Contains(upper, " "+t+" ") {
			timing = t
			break
		}
	}
	if timing == "" {
		timing = "AFTER"
	}
	for _, ev := range []string{"INSERT", "UPDATE", "DELETE"} {
		if strings.Contains(upper, " "+ev+" ") {
			event = ev
			break
		}
	}
	if event == "" {
		event = "INSERT"
	}
	if idx := strings.Index(upper, "BEGIN"); idx != -1 {
		body = strings.TrimSpace(sqlStr[idx:])
	} else {
		body = strings.TrimSpace(sqlStr)
	}
	return timing, event, body
}

// quoteLiteral returns s as a single-quoted SQL string literal with quotes escaped.
func quoteLiteral(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

func formatSQLVal(v any) string {
	if v == nil {
		return "NULL"
	}
	switch val := v.(type) {
	case string:
		return quoteLiteral(val)
	case []byte:
		return "X'" + strings.ToUpper(hex.EncodeToString(val)) + "'"
	case bool:
		if val {
			return "1"
		}
		return "0"
	case time.Time:
		return quoteLiteral(val.Format("2006-01-02 15:04:05"))
	case float64:
		return strconv.FormatFloat(val, 'g', -1, 64)
	case float32:
		return strconv.FormatFloat(float64(val), 'g', -1, 32)
	default:
		return fmt.Sprintf("%v", val)
	}
}

// querySQLiteTableRowidInfo reports whether target is a regular table and has a rowid (wr == 0).
func querySQLiteTableRowidInfo(ctx context.Context, qdb *sql.DB, targetDB, table string) (isTable bool, hasRowid bool, err error) {
	var tblType string
	var withoutRowid int
	err = qdb.QueryRowContext(ctx,
		"SELECT type, wr FROM pragma_table_list WHERE schema = ? AND name = ?",
		targetDB, table,
	).Scan(&tblType, &withoutRowid)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, false, nil
		}
		return false, false, err
	}
	isTable = tblType == "table"
	hasRowid = isTable && withoutRowid == 0
	return isTable, hasRowid, nil
}

func hasSQLiteColumn(cols []driver.ColumnMeta, name string) bool {
	for _, c := range cols {
		if strings.EqualFold(c.Name, name) {
			return true
		}
	}
	return false
}

func isSQLiteRowidAlias(name string) bool {
	switch strings.ToLower(name) {
	case "rowid", "_rowid_", "oid":
		return true
	}
	return false
}

// pickSQLiteRowidAlias returns the first SQLite rowid alias not shadowed by a declared column.
func pickSQLiteRowidAlias(cols []driver.ColumnMeta) string {
	for _, cand := range []string{"rowid", "_rowid_", "oid"} {
		if !hasSQLiteColumn(cols, cand) {
			return cand
		}
	}
	return ""
}

func (s *SQLiteDriver) buildSQLiteWhereClause(ctx context.Context, st *driver.TableStructure, database, schema, table string, pkMap map[string]any) ([]string, []any, error) {
	where := make([]string, 0, len(pkMap))
	vals := make([]any, 0, len(pkMap))
	targetDB := resolveSQLiteDB(database, schema)
	qdb, useShortTimeout := s.metadataDB(targetDB)

	checkRowidSupported := func() error {
		qCtx, cancel := withMainDBTimeout(ctx, useShortTimeout)
		defer cancel()
		isTable, hasRowid, err := querySQLiteTableRowidInfo(qCtx, qdb, targetDB, table)
		if err != nil {
			return mapSQLiteBusyError(ctx, err, useShortTimeout)
		}
		if !isTable || !hasRowid {
			return fmt.Errorf("table %q does not support rowid editing (WITHOUT ROWID or non-rowid table)", table)
		}
		return nil
	}

	for _, k := range sortedKeys(pkMap) {
		colName := k
		if k == "__dhub_rowid" {
			if err := checkRowidSupported(); err != nil {
				return nil, nil, err
			}
			if st != nil {
				alias := pickSQLiteRowidAlias(st.Columns)
				if alias == "" {
					return nil, nil, fmt.Errorf("table %q has no accessible rowid alias", table)
				}
				colName = alias
			} else {
				colName = "rowid"
			}
		} else if isSQLiteRowidAlias(k) && (st == nil || !hasSQLiteColumn(st.Columns, k)) {
			if err := checkRowidSupported(); err != nil {
				return nil, nil, err
			}
		}

		if pkMap[k] == nil {
			where = append(where, fmt.Sprintf(`%s IS NULL`, quoteSQLiteIdent(colName)))
		} else {
			where = append(where, fmt.Sprintf(`%s = ?`, quoteSQLiteIdent(colName)))
			vals = append(vals, pkMap[k])
		}
	}
	return where, vals, nil
}

func (s *SQLiteDriver) annotateEditableResult(ctx context.Context, req driver.QueryRequest, res *driver.QueryResult) {
	stmts := driver.SplitStatementsForDialect(req.SQL, "sqlite")
	if len(stmts) != 1 {
		return
	}
	schemaQual, tableName, ok := parseSimpleSQLiteSingleTableSelect(stmts[0])
	if !ok {
		return
	}
	effectiveSchema := req.Schema
	if schemaQual != "" {
		effectiveSchema = schemaQual
	}
	st, err := s.GetTableStructure(ctx, req.Database, effectiveSchema, tableName)
	if err != nil || st == nil || len(st.PrimaryKeys) == 0 {
		return
	}

	resColByLower := make(map[string]string, len(res.Columns))
	for _, col := range res.Columns {
		lower := strings.ToLower(col.Name)
		if _, exists := resColByLower[lower]; !exists {
			resColByLower[lower] = col.Name
		}
	}

	// Synthetic rowid key when the table has no explicit primary key.
	if len(st.PrimaryKeys) == 1 && !hasSQLiteColumn(st.Columns, st.PrimaryKeys[0]) {
		for _, cand := range []string{"__dhub_rowid", "rowid", "_rowid_", "oid"} {
			if matched, exists := resColByLower[cand]; exists {
				if cand == "__dhub_rowid" || !hasSQLiteColumn(st.Columns, cand) {
					res.IsEditable = true
					res.SourceSchema = st.Schema
					res.SourceTable = st.Name
					res.PrimaryKeys = []string{matched}
					return
				}
			}
		}
		// SQLite reports _rowid_ and oid in sqlite3_column_name as "rowid", which can
		// collide with a user column named "rowid" in resColByLower.
		if rowidCount := countSQLiteResultCol(res.Columns, "rowid"); rowidCount > 1 ||
			(rowidCount == 1 && strings.Contains(strings.ToLower(stmts[0]), strings.ToLower(st.PrimaryKeys[0]))) {
			res.IsEditable = true
			res.SourceSchema = st.Schema
			res.SourceTable = st.Name
			res.PrimaryKeys = []string{st.PrimaryKeys[0]}
			return
		}
		return
	}

	matchedPKs := make([]string, 0, len(st.PrimaryKeys))
	for _, pk := range st.PrimaryKeys {
		matched, exists := resColByLower[strings.ToLower(pk)]
		if !exists {
			return
		}
		matchedPKs = append(matchedPKs, matched)
	}
	res.IsEditable = true
	res.SourceSchema = st.Schema
	res.SourceTable = st.Name
	res.PrimaryKeys = matchedPKs
}

func countSQLiteResultCol(cols []driver.ColumnMeta, name string) int {
	n := 0
	for _, c := range cols {
		if strings.EqualFold(c.Name, name) {
			n++
		}
	}
	return n
}

// parseSimpleSQLiteSingleTableSelect extracts an optional schema qualifier and table name
// from a simple single-table SELECT without JOINs, CTEs, set operations, DISTINCT, or GROUP BY.
func parseSimpleSQLiteSingleTableSelect(sqlStr string) (schema, table string, ok bool) {
	tokens := scanSQLiteTopLevelTokens(sqlStr)
	if len(tokens) < 4 {
		return "", "", false
	}
	if !strings.EqualFold(tokens[0].text, "SELECT") || tokens[0].quoted {
		return "", "", false
	}
	if strings.EqualFold(tokens[1].text, "DISTINCT") && !tokens[1].quoted {
		return "", "", false
	}

	fromIdx := -1
	for i := 1; i < len(tokens); i++ {
		if tokens[i].quoted {
			continue
		}
		upper := strings.ToUpper(tokens[i].text)
		switch upper {
		case "UNION", "INTERSECT", "EXCEPT", "GROUP", "HAVING", "JOIN":
			return "", "", false
		case "FROM":
			if fromIdx == -1 {
				fromIdx = i
			}
		}
	}
	if fromIdx == -1 || fromIdx+1 >= len(tokens) {
		return "", "", false
	}

	idx := fromIdx + 1
	if tokens[idx].text == "(" {
		return "", "", false
	}
	firstIdent, isIdent := unquoteSQLiteToken(tokens[idx])
	if !isIdent {
		return "", "", false
	}
	idx++
	if idx+1 < len(tokens) && tokens[idx].text == "." {
		secondIdent, isSecond := unquoteSQLiteToken(tokens[idx+1])
		if !isSecond {
			return "", "", false
		}
		schema = firstIdent
		table = secondIdent
		idx += 2
	} else {
		table = firstIdent
	}

	// Skip optional table alias: [AS] alias
	if idx < len(tokens) && !tokens[idx].quoted {
		upper := strings.ToUpper(tokens[idx].text)
		if upper == "AS" {
			idx += 2
		} else if !isSQLiteClauseStopWord(upper) && tokens[idx].text != "," && tokens[idx].text != ";" {
			idx++
		}
	}

	if idx < len(tokens) && tokens[idx].text == "," {
		return "", "", false
	}
	if idx < len(tokens) && !tokens[idx].quoted && !isSQLiteClauseStopWord(strings.ToUpper(tokens[idx].text)) && tokens[idx].text != ";" {
		return "", "", false
	}
	return schema, table, true
}

type sqliteToken struct {
	text   string
	quoted bool
}

func isSQLiteClauseStopWord(upper string) bool {
	switch upper {
	case "WHERE", "ORDER", "LIMIT", "OFFSET", "WINDOW":
		return true
	}
	return false
}

func unquoteSQLiteToken(tok sqliteToken) (string, bool) {
	if tok.text == "" {
		return "", false
	}
	if tok.quoted {
		return tok.text, true
	}
	c := tok.text[0]
	if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' {
		return tok.text, true
	}
	return "", false
}

func scanSQLiteTopLevelTokens(s string) []sqliteToken {
	var tokens []sqliteToken
	depth := 0
	n := len(s)
	for i := 0; i < n; {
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
			i += 2
			continue
		}
		if c == '(' {
			depth++
			if depth == 1 {
				tokens = append(tokens, sqliteToken{text: "("})
			}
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
		if depth > 0 {
			if c == '\'' || c == '"' || c == '`' {
				q := c
				i++
				for i < n {
					if s[i] == q {
						if i+1 < n && s[i+1] == q {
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
			i++
			continue
		}

		if c == '"' || c == '`' || c == '\'' {
			q := c
			i++
			var b strings.Builder
			for i < n {
				if s[i] == q {
					if i+1 < n && s[i+1] == q {
						b.WriteByte(q)
						i += 2
						continue
					}
					i++
					break
				}
				b.WriteByte(s[i])
				i++
			}
			if q != '\'' {
				tokens = append(tokens, sqliteToken{text: b.String(), quoted: true})
			} else {
				tokens = append(tokens, sqliteToken{text: "''"})
			}
			continue
		}
		if c == '[' {
			i++
			start := i
			for i < n && s[i] != ']' {
				i++
			}
			tok := s[start:i]
			if i < n {
				i++
			}
			tokens = append(tokens, sqliteToken{text: tok, quoted: true})
			continue
		}
		if c == '.' || c == ',' || c == ';' {
			tokens = append(tokens, sqliteToken{text: string(c)})
			i++
			continue
		}
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || (c >= '0' && c <= '9') {
			start := i
			for i < n {
				ch := s[i]
				if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '$' {
					i++
				} else {
					break
				}
			}
			tokens = append(tokens, sqliteToken{text: s[start:i]})
			continue
		}
		i++
	}
	return tokens
}

// RebuildTempTableName returns the name newCreateSQL must create for RebuildTable.
func RebuildTempTableName(table string) string {
	return "_dhub_new_" + table
}

// RebuildTable applies the SQLite 12-step ALTER procedure
// (https://www.sqlite.org/lang_altertable.html#otheralter).
//
// newCreateSQL must be a CREATE TABLE statement (qualified with db when db is not
// main) that creates RebuildTempTableName(table). columnMap maps each new column
// name to the SQL expression (usually a quoted old column) that fills it; new
// columns not in columnMap get their default. Indexes and triggers of the table
// are recreated; those that no longer apply (e.g. reference a dropped column)
// are returned in skipped. On any failure the transaction is rolled back and the
// old table stays intact.
func (s *SQLiteDriver) RebuildTable(ctx context.Context, db, table, newCreateSQL string, columnMap map[string]string) (skipped []string, err error) {
	table = strings.TrimSpace(table)
	if table == "" {
		return nil, fmt.Errorf("table name cannot be empty")
	}
	if strings.TrimSpace(newCreateSQL) == "" {
		return nil, fmt.Errorf("new CREATE TABLE statement cannot be empty")
	}
	if len(columnMap) == 0 {
		return nil, fmt.Errorf("column map cannot be empty")
	}
	targetDB := resolveSQLiteDB(db, "")
	qdb := quoteSQLiteIdent(targetDB)
	tmpName := RebuildTempTableName(table)

	conn, err := s.db.Conn(ctx)
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	// Step 1: foreign_keys=OFF outside the transaction, remember the old value.
	oldFK := 0
	if err := conn.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&oldFK); err != nil {
		return nil, fmt.Errorf("read foreign_keys: %w", err)
	}
	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys=OFF`); err != nil {
		return nil, fmt.Errorf("disable foreign_keys: %w", err)
	}
	defer func() {
		restore := "OFF"
		if oldFK != 0 {
			restore = "ON"
		}
		if _, rerr := conn.ExecContext(context.Background(), "PRAGMA foreign_keys="+restore); rerr != nil && err == nil {
			err = fmt.Errorf("restore foreign_keys: %w", rerr)
		}
	}()

	// Step 2.
	if _, err := conn.ExecContext(ctx, `BEGIN IMMEDIATE`); err != nil {
		return nil, err
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = conn.ExecContext(context.Background(), `ROLLBACK`)
		}
	}()

	// Step 3: remember indexes and triggers of the table.
	type schemaObj struct{ typ, name, sql string }
	var objs []schemaObj
	rows, err := conn.QueryContext(ctx,
		`SELECT type, name, sql FROM `+qdb+`.sqlite_master WHERE tbl_name = ? AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY CASE type WHEN 'index' THEN 0 ELSE 1 END, rowid`,
		table)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var o schemaObj
		if err := rows.Scan(&o.typ, &o.name, &o.sql); err != nil {
			rows.Close()
			return nil, err
		}
		objs = append(objs, o)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	// Step 4.
	if _, err := conn.ExecContext(ctx, newCreateSQL); err != nil {
		return nil, fmt.Errorf("create new table: %w", err)
	}
	var found int
	if err := conn.QueryRowContext(ctx, `SELECT count(*) FROM `+qdb+`.sqlite_master WHERE type='table' AND name = ?`, tmpName).Scan(&found); err != nil {
		return nil, err
	}
	if found == 0 {
		return nil, fmt.Errorf("new CREATE TABLE statement must create table %q", tmpName)
	}

	// Step 5.
	newCols := make([]string, 0, len(columnMap))
	for c := range columnMap {
		newCols = append(newCols, c)
	}
	sort.Strings(newCols)
	quoted := make([]string, len(newCols))
	exprs := make([]string, len(newCols))
	for i, c := range newCols {
		quoted[i] = quoteSQLiteIdent(c)
		exprs[i] = columnMap[c]
	}
	if _, err := conn.ExecContext(ctx, fmt.Sprintf(`INSERT INTO %s.%s (%s) SELECT %s FROM %s.%s`,
		qdb, quoteSQLiteIdent(tmpName), strings.Join(quoted, ", "), strings.Join(exprs, ", "), qdb, quoteSQLiteIdent(table))); err != nil {
		return nil, fmt.Errorf("copy data: %w", err)
	}

	// Step 6: legacy_alter_table avoids the rename failing on views/triggers
	// that still mention the dropped table.
	var oldLegacy int
	_ = conn.QueryRowContext(ctx, `PRAGMA legacy_alter_table`).Scan(&oldLegacy)
	if _, err := conn.ExecContext(ctx, `PRAGMA legacy_alter_table=ON`); err != nil {
		return nil, err
	}
	if _, err := conn.ExecContext(ctx, fmt.Sprintf(`DROP TABLE %s.%s`, qdb, quoteSQLiteIdent(table))); err != nil {
		return nil, fmt.Errorf("drop old table: %w", err)
	}
	_, renameErr := conn.ExecContext(ctx, fmt.Sprintf(`ALTER TABLE %s.%s RENAME TO %s`, qdb, quoteSQLiteIdent(tmpName), quoteSQLiteIdent(table)))
	legacyRestore := "OFF"
	if oldLegacy != 0 {
		legacyRestore = "ON"
	}
	_, _ = conn.ExecContext(ctx, `PRAGMA legacy_alter_table=`+legacyRestore)
	if renameErr != nil {
		return nil, fmt.Errorf("rename new table: %w", renameErr)
	}

	// Step 7: recreate indexes and triggers.
	for _, o := range objs {
		if _, err := conn.ExecContext(ctx, o.sql); err != nil {
			skipped = append(skipped, fmt.Sprintf("%s %s: %v", o.typ, o.name, err))
		}
	}

	// Step 8.
	fkRows, err := conn.QueryContext(ctx, fmt.Sprintf(`PRAGMA %s.foreign_key_check(%s)`, qdb, quoteSQLiteIdent(table)))
	if err != nil {
		return nil, fmt.Errorf("foreign_key_check: %w", err)
	}
	var violations []string
	for fkRows.Next() {
		var tbl, parent string
		var rowid sql.NullInt64
		var fkid int
		if err := fkRows.Scan(&tbl, &rowid, &parent, &fkid); err != nil {
			fkRows.Close()
			return nil, err
		}
		violations = append(violations, fmt.Sprintf("%s rowid %d -> %s (fk %d)", tbl, rowid.Int64, parent, fkid))
	}
	if err := fkRows.Err(); err != nil {
		fkRows.Close()
		return nil, err
	}
	fkRows.Close()
	if len(violations) > 0 {
		return nil, fmt.Errorf("foreign key violations after rebuild: %s", strings.Join(violations, "; "))
	}

	// Step 9.
	if _, err := conn.ExecContext(ctx, `COMMIT`); err != nil {
		return nil, err
	}
	committed = true
	return skipped, nil
}
