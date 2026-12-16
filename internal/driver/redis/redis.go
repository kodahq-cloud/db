package redis

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/kodahq-cloud/db/internal/driver"
	"github.com/redis/go-redis/v9"
)

type RedisDriver struct {
	mu            sync.Mutex
	client        redis.UniversalClient
	opts          *redis.Options
	universalOpts *redis.UniversalOptions
	readOnly      bool
	isCluster     bool
	clients       map[int]redis.UniversalClient
}

func NewRedisDriver(opts *redis.Options) (*RedisDriver, error) {
	return NewRedisDriverWithOptions(opts, false)
}

func NewRedisDriverWithOptions(opts *redis.Options, readOnly bool) (*RedisDriver, error) {
	var cp redis.Options
	if opts != nil {
		cp = *opts
	}
	client := redis.NewClient(&cp)
	return &RedisDriver{
		client:   client,
		opts:     &cp,
		readOnly: readOnly,
		clients:  map[int]redis.UniversalClient{cp.DB: client},
	}, nil
}

// NewRedisDriverWithUniversalOptions creates a RedisDriver backed by
// redis.UniversalClient, supporting standalone, Redis Cluster, and Redis Sentinel.
func NewRedisDriverWithUniversalOptions(opts *redis.UniversalOptions, readOnly bool) (*RedisDriver, error) {
	var cp redis.UniversalOptions
	if opts != nil {
		cp = *opts
		if len(opts.Addrs) > 0 {
			cp.Addrs = append([]string(nil), opts.Addrs...)
		}
	}
	client := redis.NewUniversalClient(&cp)
	_, isCluster := client.(*redis.ClusterClient)
	db := cp.DB
	if isCluster {
		db = 0
	}
	return &RedisDriver{
		client:        client,
		universalOpts: &cp,
		readOnly:      readOnly,
		isCluster:     isCluster,
		clients:       map[int]redis.UniversalClient{db: client},
	}, nil
}

// clientForDB returns a dedicated redis.UniversalClient for the given logical
// database index, avoiding manual SELECT calls on shared pooled connections.
// For Redis Cluster (which only has db0), it returns the cluster client directly.
func (r *RedisDriver) clientForDB(dbNum int) redis.UniversalClient {
	if r.isCluster {
		return r.client
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.clients == nil {
		r.clients = make(map[int]redis.UniversalClient)
	}
	if c, ok := r.clients[dbNum]; ok && c != nil {
		return c
	}
	var c redis.UniversalClient
	if r.universalOpts != nil {
		cp := *r.universalOpts
		if len(r.universalOpts.Addrs) > 0 {
			cp.Addrs = append([]string(nil), r.universalOpts.Addrs...)
		}
		cp.DB = dbNum
		c = redis.NewUniversalClient(&cp)
	} else {
		var cp redis.Options
		if r.opts != nil {
			cp = *r.opts
		}
		cp.DB = dbNum
		c = redis.NewClient(&cp)
	}
	r.clients[dbNum] = c
	return c
}

func (r *RedisDriver) Ping(ctx context.Context) error {
	return r.client.Ping(ctx).Err()
}

func (r *RedisDriver) Close() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	var firstErr error
	seen := make(map[redis.UniversalClient]bool)
	for _, c := range r.clients {
		if c != nil && !seen[c] {
			seen[c] = true
			if err := c.Close(); err != nil && firstErr == nil {
				firstErr = err
			}
		}
	}
	if r.client != nil && !seen[r.client] {
		if err := r.client.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// ParseDB helper to extract database index (e.g. "db0", "3", "main" -> int)
func ParseDB(database string) int {
	trimmed := strings.TrimSpace(strings.ToLower(database))
	trimmed = strings.TrimPrefix(trimmed, "db")
	if idx, err := strconv.Atoi(trimmed); err == nil && idx >= 0 {
		return idx
	}
	return 0
}

var _ driver.ServerInfoProvider = (*RedisDriver)(nil)

func parseInfoServerFields(info string) map[string]string {
	fields := make(map[string]string)
	for _, line := range strings.Split(info, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if idx := strings.IndexByte(line, ':'); idx != -1 {
			k := strings.TrimSpace(line[:idx])
			v := strings.TrimSpace(line[idx+1:])
			fields[k] = v
		}
	}
	return fields
}

func extractModuleNames(raw any) []string {
	var modules []string
	seen := make(map[string]bool)
	addName := func(name string) {
		name = strings.TrimSpace(name)
		if name != "" && !seen[name] {
			seen[name] = true
			modules = append(modules, name)
		}
	}

	items, ok := raw.([]any)
	if !ok {
		return nil
	}
	for _, item := range items {
		switch m := item.(type) {
		case []any:
			for i := 0; i+1 < len(m); i += 2 {
				if strings.EqualFold(fmt.Sprint(m[i]), "name") {
					addName(fmt.Sprint(m[i+1]))
					break
				}
			}
		case map[any]any:
			for k, v := range m {
				if strings.EqualFold(fmt.Sprint(k), "name") {
					addName(fmt.Sprint(v))
					break
				}
			}
		case map[string]any:
			for k, v := range m {
				if strings.EqualFold(k, "name") {
					addName(fmt.Sprint(v))
					break
				}
			}
		}
	}
	return modules
}

func (r *RedisDriver) ServerInfo(ctx context.Context) (*driver.ServerInfo, error) {
	info, err := r.client.Info(ctx, "server").Result()
	if err != nil {
		return nil, err
	}
	fields := parseInfoServerFields(info)

	flavor := ""
	version := ""
	switch {
	case fields["valkey_version"] != "":
		flavor = "Valkey"
		version = fields["valkey_version"]
	case fields["dragonfly_version"] != "":
		flavor = "Dragonfly"
		version = fields["dragonfly_version"]
	case fields["keydb_version"] != "":
		flavor = "KeyDB"
		version = fields["keydb_version"]
	case fields["garnet_version"] != "":
		flavor = "Garnet"
		version = fields["garnet_version"]
	case fields["redis_version"] != "":
		version = fields["redis_version"]
		switch strings.ToLower(fields["server_name"]) {
		case "valkey":
			flavor = "Valkey"
		case "dragonfly":
			flavor = "Dragonfly"
		case "keydb":
			flavor = "KeyDB"
		case "garnet":
			flavor = "Garnet"
		default:
			flavor = "Redis"
		}
	}

	major, minor, patch := driver.ParseVersionTriplet(version)

	var commentParts []string
	if mode := fields["redis_mode"]; mode != "" {
		commentParts = append(commentParts, "mode: "+mode)
	}
	// Best-effort MODULE LIST (ignore errors if disabled by ACL or unsupported)
	if modRes, modErr := r.client.Do(ctx, "MODULE", "LIST").Result(); modErr == nil {
		if mods := extractModuleNames(modRes); len(mods) > 0 {
			commentParts = append(commentParts, "modules: "+strings.Join(mods, ", "))
		}
	}

	return &driver.ServerInfo{
		Flavor:         flavor,
		Version:        version,
		Major:          major,
		Minor:          minor,
		Patch:          patch,
		VersionComment: strings.Join(commentParts, "; "),
	}, nil
}

func (r *RedisDriver) ServerVersion(ctx context.Context) (string, error) {
	info, err := r.ServerInfo(ctx)
	if err != nil {
		return "", err
	}
	if info.Flavor != "" && info.Version != "" {
		return info.Flavor + " " + info.Version, nil
	}
	if info.Version != "" {
		return info.Version, nil
	}
	return info.Flavor, nil
}

func (r *RedisDriver) ListDatabases(ctx context.Context) ([]string, error) {
	if r.isCluster {
		return []string{"db0"}, nil
	}
	count := 16
	if cfg, err := r.client.ConfigGet(ctx, "databases").Result(); err == nil {
		if raw, ok := cfg["databases"]; ok {
			if n, nErr := strconv.Atoi(strings.TrimSpace(raw)); nErr == nil && n > 0 {
				if n > 256 {
					n = 256
				}
				count = n
			}
		}
	} else if info, iErr := r.client.Info(ctx, "cluster").Result(); iErr == nil {
		if strings.Contains(info, "cluster_enabled:1") {
			count = 1
		}
	}
	dbs := make([]string, 0, count)
	for i := 0; i < count; i++ {
		dbs = append(dbs, fmt.Sprintf("db%d", i))
	}
	return dbs, nil
}

func (r *RedisDriver) ListSchemas(ctx context.Context, database string) ([]string, error) {
	return []string{database}, nil
}

func scanKeysSingle(ctx context.Context, conn redis.Cmdable, pattern, typeFilter string, scanCount int64, maxKeys int) ([]string, bool, error) {
	var keys []string
	var cursor uint64
	needsTypeFilter := false
	useScanType := typeFilter != ""
	for {
		var batch []string
		var err error
		if useScanType {
			batch, cursor, err = conn.ScanType(ctx, cursor, pattern, scanCount, typeFilter).Result()
			if err != nil {
				// Fallback for Redis < 6.0 or servers without SCAN TYPE support
				useScanType = false
				needsTypeFilter = true
				cursor = 0
				keys = nil
				continue
			}
		} else {
			batch, cursor, err = conn.Scan(ctx, cursor, pattern, scanCount).Result()
			if err != nil {
				return nil, false, err
			}
		}
		keys = append(keys, batch...)
		if cursor == 0 || (maxKeys > 0 && len(keys) >= maxKeys) {
			break
		}
	}
	return keys, needsTypeFilter, nil
}

func scanKeys(ctx context.Context, conn redis.UniversalClient, pattern, typeFilter string, scanCount int64, maxKeys int) ([]string, bool, error) {
	if cluster, ok := conn.(*redis.ClusterClient); ok {
		var mu sync.Mutex
		var allKeys []string
		seen := make(map[string]struct{})
		needsTypeFilter := false
		err := cluster.ForEachMaster(ctx, func(ctx context.Context, master *redis.Client) error {
			batch, masterNeedsTF, err := scanKeysSingle(ctx, master, pattern, typeFilter, scanCount, maxKeys)
			if err != nil {
				return err
			}
			mu.Lock()
			defer mu.Unlock()
			if masterNeedsTF {
				needsTypeFilter = true
			}
			for _, k := range batch {
				if maxKeys > 0 && len(allKeys) >= maxKeys {
					break
				}
				if _, exists := seen[k]; !exists {
					seen[k] = struct{}{}
					allKeys = append(allKeys, k)
				}
			}
			return nil
		})
		if err != nil {
			return nil, false, err
		}
		return allKeys, needsTypeFilter, nil
	}
	return scanKeysSingle(ctx, conn, pattern, typeFilter, scanCount, maxKeys)
}

func dbSize(ctx context.Context, conn redis.UniversalClient) (int64, error) {
	if cluster, ok := conn.(*redis.ClusterClient); ok {
		var total int64
		err := cluster.ForEachMaster(ctx, func(ctx context.Context, master *redis.Client) error {
			n, err := master.DBSize(ctx).Result()
			if err != nil {
				return err
			}
			atomic.AddInt64(&total, n)
			return nil
		})
		return total, err
	}
	return conn.DBSize(ctx).Result()
}

func (r *RedisDriver) ListObjects(ctx context.Context, database, schema string) ([]driver.ObjectSummary, error) {
	dbNum := ParseDB(database)
	conn := r.clientForDB(dbNum)

	keys, _, err := scanKeys(ctx, conn, "*", "", 250, 1000)
	if err != nil {
		return nil, err
	}
	sort.Strings(keys)

	if len(keys) == 0 {
		ftObjects := r.listRediSearchIndices(ctx, conn, database)
		if len(ftObjects) > 0 {
			return ftObjects, nil
		}
		return []driver.ObjectSummary{}, nil
	}

	pipe := conn.Pipeline()
	typeCmds := make(map[string]*redis.StatusCmd, len(keys))
	ttlCmds := make(map[string]*redis.DurationCmd, len(keys))
	for _, k := range keys {
		typeCmds[k] = pipe.Type(ctx, k)
		ttlCmds[k] = pipe.PTTL(ctx, k)
	}
	_, _ = pipe.Exec(ctx)

	var objects []driver.ObjectSummary
	for _, k := range keys {
		kType := "string"
		if cmd, ok := typeCmds[k]; ok && cmd.Err() == nil && cmd.Val() != "" {
			kType = cmd.Val()
		}

		comment := ""
		if cmd, ok := ttlCmds[k]; ok && cmd.Err() == nil {
			dur := cmd.Val()
			if dur == -1 {
				comment = "no ttl"
			} else if dur == -2 {
				comment = "expired"
			} else {
				comment = fmt.Sprintf("ttl: %s", formatRedisTTL(dur))
			}
		}

		objects = append(objects, driver.ObjectSummary{
			Schema:      database,
			Name:        k,
			Type:        kType,
			RowEstimate: 1,
			Comment:     comment,
		})
	}

	ftObjects := r.listRediSearchIndices(ctx, conn, database)
	objects = append(ftObjects, objects...)

	return objects, nil
}

func (r *RedisDriver) GetTableStructure(ctx context.Context, database, schema, table string) (*driver.TableStructure, error) {
	dbNum := ParseDB(database)
	conn := r.clientForDB(dbNum)

	if table == "keys" || table == "*" {
		return &driver.TableStructure{
			Schema: database,
			Name:   "keys",
			Columns: []driver.ColumnMeta{
				{Name: "key", DataType: "string", RawType: "string", IsPrimaryKey: true},
				{Name: "type", DataType: "string", RawType: "string"},
				{Name: "ttl", DataType: "string", RawType: "string"},
				{Name: "size", DataType: "integer", RawType: "integer"},
				{Name: "value", DataType: "string", RawType: "string"},
			},
			PrimaryKeys: []string{"key"},
			ForeignKeys: []driver.ForeignKeyMeta{},
			Indexes:     []driver.IndexMeta{},
			Comment:     fmt.Sprintf("Redis Keys (%s)", database),
		}, nil
	}

	kType, _ := conn.Type(ctx, table).Result()
	if kType == "" || kType == "none" {
		if ftStruct, ftErr := r.getRediSearchStructure(ctx, conn, database, table); ftErr == nil {
			return ftStruct, nil
		}
		kType = "string"
	}

	structure := &driver.TableStructure{
		Schema:      database,
		Name:        table,
		Columns:     []driver.ColumnMeta{},
		PrimaryKeys: []string{},
		ForeignKeys: []driver.ForeignKeyMeta{},
		Indexes:     []driver.IndexMeta{},
		Comment:     fmt.Sprintf("Redis Key (%s)", kType),
	}

	switch kType {
	case "hash":
		structure.Columns = []driver.ColumnMeta{
			{Name: "field", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "value", DataType: "string", RawType: "string"},
		}
		structure.PrimaryKeys = []string{"field"}
	case "list":
		structure.Columns = []driver.ColumnMeta{
			{Name: "index", DataType: "integer", RawType: "integer", IsPrimaryKey: true},
			{Name: "value", DataType: "string", RawType: "string"},
		}
		structure.PrimaryKeys = []string{"index"}
	case "set":
		structure.Columns = []driver.ColumnMeta{
			{Name: "member", DataType: "string", RawType: "string", IsPrimaryKey: true},
		}
		structure.PrimaryKeys = []string{"member"}
	case "zset":
		structure.Columns = []driver.ColumnMeta{
			{Name: "member", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "score", DataType: "float", RawType: "float"},
		}
		structure.PrimaryKeys = []string{"member"}
	case "stream":
		structure.Columns = []driver.ColumnMeta{
			{Name: "id", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "fields", DataType: "json", RawType: "json"},
		}
		structure.PrimaryKeys = []string{"id"}
	case "ReJSON-RL", "json":
		structure.Columns = []driver.ColumnMeta{
			{Name: "path", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "value", DataType: "json", RawType: "json"},
		}
		structure.PrimaryKeys = []string{"path"}
	default:
		structure.Columns = []driver.ColumnMeta{
			{Name: "key", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "value", DataType: "string", RawType: "string"},
			{Name: "type", DataType: "string", RawType: "string"},
			{Name: "ttl", DataType: "string", RawType: "string"},
		}
		structure.PrimaryKeys = []string{"key"}
	}

	return structure, nil
}

var (
	pseudoSelectPrefixRegex = regexp.MustCompile(`(?i)^\s*SELECT\s+(COUNT\(\*\)|\*)\s+FROM\s+`)
	redisDBPrefixRegex      = regexp.MustCompile(`(?i)^db\d+$`)
)

// scanQuotedSegment reads a leading quoted identifier ("...", `...`, or '...')
// and returns the unquoted content, the remaining string, and whether a valid
// quoted segment was found.
func scanQuotedSegment(s string) (string, string, bool) {
	if s == "" {
		return "", s, false
	}
	quote := s[0]
	if quote != '"' && quote != '`' && quote != '\'' {
		return "", s, false
	}
	var b strings.Builder
	for i := 1; i < len(s); i++ {
		ch := s[i]
		if ch == '\\' && i+1 < len(s) {
			b.WriteByte(s[i+1])
			i++
			continue
		}
		if ch == quote {
			if i+1 < len(s) && s[i+1] == quote {
				b.WriteByte(quote)
				i++
				continue
			}
			return b.String(), s[i+1:], true
		}
		b.WriteByte(ch)
	}
	return "", s, false
}

// parsePseudoSelect parses a pseudo-SQL SELECT * FROM <table> or SELECT COUNT(*) FROM <table>
// while preserving dots, spaces, and semicolons inside quoted table/key identifiers.
func parsePseudoSelect(rawSQL string) (isCount bool, tableExpr string, ok bool) {
	loc := pseudoSelectPrefixRegex.FindStringSubmatchIndex(rawSQL)
	if loc == nil {
		return false, "", false
	}
	isCount = strings.EqualFold(rawSQL[loc[2]:loc[3]], "COUNT(*)")
	rest := strings.TrimSpace(rawSQL[loc[1]:])
	if rest == "" {
		return false, "", false
	}

	var expr strings.Builder
	readSegment := func(s string) (seg string, rem string) {
		if s == "" {
			return "", ""
		}
		if s[0] == '"' || s[0] == '`' || s[0] == '\'' {
			if _, after, closed := scanQuotedSegment(s); closed {
				consumed := len(s) - len(after)
				return s[:consumed], after
			}
		}
		for i := 0; i < len(s); i++ {
			switch s[i] {
			case ' ', '\t', '\r', '\n', ';', '(', '.':
				return s[:i], s[i:]
			}
		}
		return s, ""
	}

	seg, rem := readSegment(rest)
	if seg == "" {
		return false, "", false
	}
	expr.WriteString(seg)
	for strings.HasPrefix(rem, ".") {
		nextSeg, nextRem := readSegment(rem[1:])
		if nextSeg == "" {
			break
		}
		expr.WriteByte('.')
		expr.WriteString(nextSeg)
		rem = nextRem
	}
	return isCount, expr.String(), true
}

func extractKeyName(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if raw[0] == '"' || raw[0] == '`' || raw[0] == '\'' {
		if token, rest, ok := scanQuotedSegment(raw); ok {
			rest = strings.TrimSpace(rest)
			if rest == "" {
				return token
			}
			if strings.HasPrefix(rest, ".") && redisDBPrefixRegex.MatchString(token) {
				rem := strings.TrimSpace(rest[1:])
				if t2, _, ok2 := scanQuotedSegment(rem); ok2 {
					return t2
				}
				return strings.Trim(rem, "\"`'")
			}
			return token
		}
	}
	if dotIdx := strings.IndexByte(raw, '.'); dotIdx != -1 {
		prefix := raw[:dotIdx]
		if redisDBPrefixRegex.MatchString(prefix) {
			rem := strings.TrimSpace(raw[dotIdx+1:])
			if t2, _, ok2 := scanQuotedSegment(rem); ok2 {
				return t2
			}
			return strings.Trim(rem, "\"`'")
		}
	}
	return strings.Trim(raw, "\"`'")
}

func isBlockingConsoleCommand(cmd string) bool {
	switch cmd {
	case "SUBSCRIBE", "PSUBSCRIBE", "SSUBSCRIBE", "MONITOR", "SYNC", "PSYNC":
		return true
	default:
		return false
	}
}

func isStatefulRedisCommand(cmd string) bool {
	switch cmd {
	case "MULTI", "EXEC", "DISCARD", "WATCH", "UNWATCH",
		"SELECT", "AUTH", "HELLO", "CLIENT", "RESET", "READONLY", "READWRITE":
		return true
	default:
		return false
	}
}

func (r *RedisDriver) Execute(ctx context.Context, req driver.QueryRequest) (*driver.QueryResult, error) {
	start := time.Now()
	dbNum := ParseDB(req.Database)
	conn := r.clientForDB(dbNum)

	rawSQL := strings.TrimSpace(req.SQL)
	if rawSQL == "" {
		return &driver.QueryResult{
			ExecutionID: req.ExecutionID,
			Columns:     []driver.ColumnMeta{},
			Rows:        [][]any{},
			ElapsedMs:   0,
		}, nil
	}
	if r.readOnly {
		if unsafeStmt, safe := driver.ValidateReadOnlyScript(rawSQL, "redis"); !safe {
			return nil, fmt.Errorf("connection is in read-only mode (blocked: %s)", driver.TruncateSQL(unsafeStmt, 60))
		}
	}

	// 1. Check for Pseudo-SQL SELECT COUNT(*) FROM <table> or SELECT * FROM <table>
	if isCount, tableExpr, ok := parsePseudoSelect(rawSQL); ok {
		key := extractKeyName(tableExpr)
		if !isCount {
			return r.executeTableQuery(ctx, conn, req, key, start)
		}
		count := int64(0)
		if key == "keys" || key == "*" {
			count, _ = dbSize(ctx, conn)
		} else {
			kType, _ := conn.Type(ctx, key).Result()
			switch kType {
			case "hash":
				count, _ = conn.HLen(ctx, key).Result()
			case "list":
				count, _ = conn.LLen(ctx, key).Result()
			case "set":
				count, _ = conn.SCard(ctx, key).Result()
			case "zset":
				count, _ = conn.ZCard(ctx, key).Result()
			case "stream":
				count, _ = conn.XLen(ctx, key).Result()
			case "string", "ReJSON-RL", "json":
				count = 1
			default:
				if ftCount, ok := r.countRediSearchIndex(ctx, conn, key); ok {
					count = ftCount
				}
			}
		}

		return &driver.QueryResult{
			ExecutionID: req.ExecutionID,
			Columns: []driver.ColumnMeta{
				{Name: "count", DataType: "int8", RawType: "int8"},
			},
			Rows:         [][]any{{count}},
			RowsAffected: 1,
			ElapsedMs:    time.Since(start).Milliseconds(),
		}, nil
	}

	// 3. Otherwise treat as Redis command(s) (split by newlines or semicolons)
	lines := splitRedisStatements(rawSQL)
	if len(lines) == 0 {
		return &driver.QueryResult{
			ExecutionID: req.ExecutionID,
			Columns:     []driver.ColumnMeta{},
			Rows:        [][]any{},
			ElapsedMs:   0,
		}, nil
	}

	var execDo func(context.Context, ...any) *redis.Cmd
	execDo = conn.Do

	type parsedLine struct {
		raw  string
		args []any
	}
	hasStateful := false
	parsed := make([]parsedLine, 0, len(lines))
	for _, line := range lines {
		args := ParseRedisCommandArgs(line)
		if len(args) == 0 {
			continue
		}
		cmdName := strings.ToUpper(fmt.Sprint(args[0]))
		if isBlockingConsoleCommand(cmdName) {
			return nil, fmt.Errorf("command %s is not supported in Query Console (use the Pub/Sub or streaming panel instead)", cmdName)
		}
		if isStatefulRedisCommand(cmdName) {
			hasStateful = true
		}
		parsed = append(parsed, parsedLine{raw: line, args: args})
	}
	if len(parsed) == 0 {
		return &driver.QueryResult{
			ExecutionID: req.ExecutionID,
			Columns:     []driver.ColumnMeta{},
			Rows:        [][]any{},
			ElapsedMs:   0,
		}, nil
	}

	if hasStateful {
		if sc, ok := conn.(*redis.Client); ok {
			// EphemeralConn discards the underlying socket on Close instead of
			// returning it to the pool, preventing MULTI/SELECT/AUTH state leaks.
			eConn := sc.EphemeralConn()
			defer eConn.Close()
			execDo = eConn.Do
		}
	}

	var allResults []driver.StatementResult
	var lastCols []driver.ColumnMeta
	var lastRows [][]any
	var lastAffected int64
	var lastErr string
	inMulti := false

	for _, pl := range parsed {
		line := pl.raw
		args := pl.args

		cmdStart := time.Now()
		cmdName := strings.ToUpper(fmt.Sprint(args[0]))
		if cmdName == "MULTI" {
			inMulti = true
		} else if cmdName == "EXEC" || cmdName == "DISCARD" || cmdName == "RESET" {
			inMulti = false
		}
		if cmdName == "FT.SEARCH" {
			strArgs := make([]string, len(args))
			for i, a := range args {
				strArgs[i] = fmt.Sprint(a)
			}
			args = encodeVectorParamsIfPresent(strArgs)
		}

		res, err := execDo(ctx, args...).Result()
		var cols []driver.ColumnMeta
		var rows [][]any
		var affected int64
		var errMsg string
		if cmdName == "FT.SEARCH" && err == nil {
			idxName := ""
			if len(args) > 1 {
				idxName = fmt.Sprint(args[1])
			}
			qr := ftSearchResultToQueryResult(req.ExecutionID, req.Database, idxName, res, time.Since(cmdStart).Milliseconds())
			cols = qr.Columns
			rows = qr.Rows
			affected = qr.RowsAffected
		} else {
			cols, rows, affected, errMsg = formatRedisResult(args[0].(string), res, err)
		}

		stmtRes := driver.StatementResult{
			SQL:          line,
			Columns:      cols,
			Rows:         rows,
			RowsAffected: affected,
			ElapsedMs:    time.Since(cmdStart).Milliseconds(),
			Error:        errMsg,
		}
		allResults = append(allResults, stmtRes)

		lastCols = cols
		lastRows = rows
		lastAffected = affected
		lastErr = errMsg
	}

	if inMulti {
		warnMsg := "MULTI transaction was not committed (missing EXEC/DISCARD); ephemeral connection closed and queued commands were discarded"
		allResults = append(allResults, driver.StatementResult{
			SQL:   "-- transaction cleanup",
			Error: warnMsg,
		})
	}

	return &driver.QueryResult{
		ExecutionID:  req.ExecutionID,
		Columns:      lastCols,
		Rows:         lastRows,
		RowsAffected: lastAffected,
		ElapsedMs:    time.Since(start).Milliseconds(),
		Error:        lastErr,
		Results:      allResults,
	}, nil
}

func (r *RedisDriver) executeTableQuery(ctx context.Context, conn redis.UniversalClient, req driver.QueryRequest, key string, start time.Time) (*driver.QueryResult, error) {
	if key == "keys" || key == "*" {
		return r.executeKeysListQuery(ctx, conn, req, start)
	}

	kType, _ := conn.Type(ctx, key).Result()
	if kType == "" || kType == "none" {
		if ftRes, ftErr := r.executeRediSearchBrowse(ctx, conn, req, key, start); ftErr == nil {
			return ftRes, nil
		}
	}

	var cols []driver.ColumnMeta
	var rows [][]any
	var pks []string

	limit := req.Limit
	if limit <= 0 {
		limit = 100
	}
	offset := req.Offset
	if offset < 0 {
		offset = 0
	}

	isEditable := true
	switch kType {
	case "hash":
		cols = []driver.ColumnMeta{
			{Name: "field", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "value", DataType: "string", RawType: "string"},
		}
		pks = []string{"field"}
		const maxFullScanThreshold = 1000
		hLen, hLenErr := conn.HLen(ctx, key).Result()
		if hLenErr == nil && hLen > maxFullScanThreshold {
			var cursor uint64
			needed := offset + limit
			type kv struct{ k, v string }
			var collected []kv
			for {
				keysVals, nextCursor, scanErr := conn.HScan(ctx, key, cursor, "*", 250).Result()
				if scanErr != nil {
					break
				}
				for i := 0; i+1 < len(keysVals); i += 2 {
					collected = append(collected, kv{k: keysVals[i], v: keysVals[i+1]})
				}
				cursor = nextCursor
				if cursor == 0 || len(collected) >= needed {
					break
				}
			}
			end := offset + limit
			if end > len(collected) {
				end = len(collected)
			}
			if offset < len(collected) {
				for _, item := range collected[offset:end] {
					fk, _ := safeRedisString(item.k)
					fv, _ := safeRedisString(item.v)
					rows = append(rows, []any{fk, fv})
				}
			}
		} else {
			fields, err := conn.HGetAll(ctx, key).Result()
			if err == nil {
				sortedKeys := make([]string, 0, len(fields))
				for f := range fields {
					sortedKeys = append(sortedKeys, f)
				}
				sort.Strings(sortedKeys)
				end := offset + limit
				if end > len(sortedKeys) {
					end = len(sortedKeys)
				}
				if offset < len(sortedKeys) {
					for _, f := range sortedKeys[offset:end] {
						fk, _ := safeRedisString(f)
						fv, _ := safeRedisString(fields[f])
						rows = append(rows, []any{fk, fv})
					}
				}
			}
		}

	case "list":
		cols = []driver.ColumnMeta{
			{Name: "index", DataType: "integer", RawType: "integer", IsPrimaryKey: true},
			{Name: "value", DataType: "string", RawType: "string"},
		}
		pks = []string{"index"}
		stop := int64(offset + limit - 1)
		items, err := conn.LRange(ctx, key, int64(offset), stop).Result()
		if err == nil {
			for i, val := range items {
				sv, _ := safeRedisString(val)
				rows = append(rows, []any{int64(offset + i), sv})
			}
		}

	case "set":
		cols = []driver.ColumnMeta{
			{Name: "member", DataType: "string", RawType: "string", IsPrimaryKey: true},
		}
		pks = []string{"member"}
		const maxFullSetThreshold = 1000
		sCard, sCardErr := conn.SCard(ctx, key).Result()
		if sCardErr == nil && sCard > maxFullSetThreshold {
			var cursor uint64
			needed := offset + limit
			var collected []string
			for {
				batch, nextCursor, scanErr := conn.SScan(ctx, key, cursor, "*", 250).Result()
				if scanErr != nil {
					break
				}
				collected = append(collected, batch...)
				cursor = nextCursor
				if cursor == 0 || len(collected) >= needed {
					break
				}
			}
			end := offset + limit
			if end > len(collected) {
				end = len(collected)
			}
			if offset < len(collected) {
				for _, m := range collected[offset:end] {
					sm, _ := safeRedisString(m)
					rows = append(rows, []any{sm})
				}
			}
		} else {
			members, err := conn.SMembers(ctx, key).Result()
			if err == nil {
				sort.Strings(members)
				end := offset + limit
				if end > len(members) {
					end = len(members)
				}
				if offset < len(members) {
					for _, m := range members[offset:end] {
						sm, _ := safeRedisString(m)
						rows = append(rows, []any{sm})
					}
				}
			}
		}

	case "zset":
		cols = []driver.ColumnMeta{
			{Name: "member", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "score", DataType: "float", RawType: "float"},
		}
		pks = []string{"member"}
		stop := int64(offset + limit - 1)
		items, err := conn.ZRangeWithScores(ctx, key, int64(offset), stop).Result()
		if err == nil {
			for _, item := range items {
				sm, _ := safeRedisString(fmt.Sprint(item.Member))
				rows = append(rows, []any{sm, formatZSetScore(item.Score)})
			}
		}

	case "stream":
		cols = []driver.ColumnMeta{
			{Name: "id", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "fields", DataType: "json", RawType: "json"},
		}
		pks = []string{"id"}
		msgs, err := conn.XRangeN(ctx, key, "-", "+", int64(offset+limit)).Result()
		if err == nil && offset < len(msgs) {
			for _, msg := range msgs[offset:] {
				fieldsBytes, _ := json.Marshal(msg.Values)
				rows = append(rows, []any{msg.ID, string(fieldsBytes)})
			}
		}

	case "ReJSON-RL", "json":
		cols = []driver.ColumnMeta{
			{Name: "path", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "value", DataType: "json", RawType: "json"},
		}
		pks = []string{"path"}
		jsonVal, err := conn.Do(ctx, "JSON.GET", key, "$").Text()
		if err != nil {
			jsonVal, err = conn.Do(ctx, "JSON.GET", key).Text()
		}
		if err == nil {
			rows = append(rows, []any{"$", jsonVal})
		}

	default: // string or single key view
		cols = []driver.ColumnMeta{
			{Name: "key", DataType: "string", RawType: "string", IsPrimaryKey: true},
			{Name: "value", DataType: "string", RawType: "string"},
			{Name: "type", DataType: "string", RawType: "string"},
			{Name: "ttl", DataType: "string", RawType: "string"},
		}
		pks = []string{"key"}
		val, _ := conn.Get(ctx, key).Result()
		ttl, _ := conn.PTTL(ctx, key).Result()
		ttlStr := "no ttl"
		if ttl > 0 {
			ttlStr = formatRedisTTL(ttl)
		}
		if val != "" || kType != "none" {
			sk, _ := safeRedisString(key)
			sv, isBin := safeRedisString(val)
			if isBin {
				cols[1].RawType = "binary"
				isEditable = false
			}
			rows = append(rows, []any{sk, sv, kType, ttlStr})
		}
	}

	return &driver.QueryResult{
		ExecutionID:  req.ExecutionID,
		Columns:      cols,
		Rows:         rows,
		RowsAffected: int64(len(rows)),
		ElapsedMs:    time.Since(start).Milliseconds(),
		IsEditable:   isEditable,
		SourceSchema: req.Database,
		SourceTable:  key,
		PrimaryKeys:  pks,
	}, nil
}

var (
	keyWherePatternRegex  = regexp.MustCompile(`(?i)\bkey\s+(?:MATCH|LIKE|=)\s*['"]([^'"]+)['"]`)
	typeWherePatternRegex = regexp.MustCompile(`(?i)\btype\s*=\s*['"]([^'"]+)['"]`)
	scanWherePatternRegex = regexp.MustCompile(`(?i)(?:MATCH|LIKE|=)\s*['"]([^'"]+)['"]`)
	bareWherePatternRegex = regexp.MustCompile(`(?i)WHERE\s*\(\s*([^\s)]+)\s*\)`)
)

func normalizeScanGlob(p string) string {
	p = strings.ReplaceAll(p, "%", "*")
	if !strings.ContainsAny(p, "*?[") {
		p = "*" + p + "*"
	}
	return p
}

func extractScanFilters(rawSQL string) (scanPattern string, typeFilter string) {
	scanPattern = "*"
	if !strings.Contains(strings.ToUpper(rawSQL), "WHERE") {
		return scanPattern, ""
	}
	if m := typeWherePatternRegex.FindStringSubmatch(rawSQL); len(m) > 1 && m[1] != "" {
		typeFilter = strings.TrimSpace(m[1])
	}
	if m := keyWherePatternRegex.FindStringSubmatch(rawSQL); len(m) > 1 && m[1] != "" {
		return normalizeScanGlob(m[1]), typeFilter
	}
	if typeFilter == "" {
		if m := scanWherePatternRegex.FindStringSubmatch(rawSQL); len(m) > 1 && m[1] != "" {
			return normalizeScanGlob(m[1]), ""
		}
		if m := bareWherePatternRegex.FindStringSubmatch(rawSQL); len(m) > 1 && m[1] != "" {
			p := strings.Trim(m[1], `"'`)
			if p != "" && !strings.EqualFold(p, "key") && !strings.EqualFold(p, "keys") {
				return normalizeScanGlob(p), ""
			}
		}
	}
	return scanPattern, typeFilter
}

func extractScanPattern(rawSQL string) string {
	p, _ := extractScanFilters(rawSQL)
	return p
}

// matchRedisGlob matches a string against a Redis-style glob pattern (*, ?, [abc], [a-z], [^a-z], \x).
func matchRedisGlob(pattern, s string) bool {
	pRunes := []rune(pattern)
	sRunes := []rune(s)
	return matchRedisGlobRunes(pRunes, sRunes)
}

func matchRedisGlobRunes(p, s []rune) bool {
	for len(p) > 0 {
		switch p[0] {
		case '*':
			for len(p) > 1 && p[1] == '*' {
				p = p[1:]
			}
			if len(p) == 1 {
				return true
			}
			for i := 0; i <= len(s); i++ {
				if matchRedisGlobRunes(p[1:], s[i:]) {
					return true
				}
			}
			return false
		case '?':
			if len(s) == 0 {
				return false
			}
			p = p[1:]
			s = s[1:]
		case '[':
			if len(s) == 0 {
				return false
			}
			end := -1
			for i := 1; i < len(p); i++ {
				if p[i] == '\\' && i+1 < len(p) {
					i++
					continue
				}
				if p[i] == ']' {
					end = i
					break
				}
			}
			if end == -1 {
				if s[0] != '[' {
					return false
				}
				p = p[1:]
				s = s[1:]
				continue
			}
			class := p[1:end]
			negated := false
			if len(class) > 0 && (class[0] == '^' || class[0] == '!') {
				negated = true
				class = class[1:]
			}
			matched := false
			ch := s[0]
			for i := 0; i < len(class); i++ {
				c := class[i]
				if c == '\\' && i+1 < len(class) {
					i++
					c = class[i]
				}
				if i+2 < len(class) && class[i+1] == '-' {
					hi := class[i+2]
					if ch >= c && ch <= hi {
						matched = true
					}
					i += 2
				} else if ch == c {
					matched = true
				}
			}
			if negated {
				matched = !matched
			}
			if !matched {
				return false
			}
			p = p[end+1:]
			s = s[1:]
		case '\\':
			if len(p) > 1 {
				p = p[1:]
			}
			if len(s) == 0 || s[0] != p[0] {
				return false
			}
			p = p[1:]
			s = s[1:]
		default:
			if len(s) == 0 || s[0] != p[0] {
				return false
			}
			p = p[1:]
			s = s[1:]
		}
	}
	return len(s) == 0
}

func (r *RedisDriver) executeKeysListQuery(ctx context.Context, conn redis.UniversalClient, req driver.QueryRequest, start time.Time) (*driver.QueryResult, error) {
	cols := []driver.ColumnMeta{
		{Name: "key", DataType: "string", RawType: "string", IsPrimaryKey: true},
		{Name: "type", DataType: "string", RawType: "string"},
		{Name: "ttl", DataType: "string", RawType: "string"},
		{Name: "size", DataType: "integer", RawType: "integer"},
		{Name: "value", DataType: "string", RawType: "string"},
	}
	pks := []string{"key"}

	limit := req.Limit
	if limit <= 0 {
		limit = 100
	}
	offset := req.Offset
	if offset < 0 {
		offset = 0
	}

	scanPattern, typeFilter := extractScanFilters(req.SQL)
	allKeys, needsTypeFilter, err := scanKeys(ctx, conn, scanPattern, typeFilter, 500, 10000)
	if err != nil {
		return nil, err
	}
	sort.Strings(allKeys)

	// In-memory glob filter (handles case-insensitive LIKE and servers returning a superset)
	if scanPattern != "" && scanPattern != "*" {
		lowerPattern := strings.ToLower(scanPattern)
		filtered := make([]string, 0, len(allKeys))
		for _, k := range allKeys {
			if matchRedisGlob(lowerPattern, strings.ToLower(k)) {
				filtered = append(filtered, k)
			}
		}
		allKeys = filtered
	}
	if needsTypeFilter && len(allKeys) > 0 {
		typePipe := conn.Pipeline()
		tCmds := make(map[string]*redis.StatusCmd, len(allKeys))
		for _, k := range allKeys {
			tCmds[k] = typePipe.Type(ctx, k)
		}
		_, _ = typePipe.Exec(ctx)
		filtered := make([]string, 0, len(allKeys))
		for _, k := range allKeys {
			if cmd, ok := tCmds[k]; ok && cmd.Err() == nil && strings.EqualFold(cmd.Val(), typeFilter) {
				filtered = append(filtered, k)
			}
		}
		allKeys = filtered
	}

	end := offset + limit
	if end > len(allKeys) {
		end = len(allKeys)
	}

	var pageKeys []string
	if offset < len(allKeys) {
		pageKeys = allKeys[offset:end]
	}

	if len(pageKeys) == 0 {
		return &driver.QueryResult{
			ExecutionID:  req.ExecutionID,
			Columns:      cols,
			Rows:         [][]any{},
			RowsAffected: 0,
			ElapsedMs:    time.Since(start).Milliseconds(),
			IsEditable:   true,
			SourceSchema: req.Database,
			SourceTable:  "keys",
			PrimaryKeys:  pks,
		}, nil
	}

	pipe := conn.Pipeline()
	typeCmds := make(map[string]*redis.StatusCmd, len(pageKeys))
	ttlCmds := make(map[string]*redis.DurationCmd, len(pageKeys))
	for _, k := range pageKeys {
		typeCmds[k] = pipe.Type(ctx, k)
		ttlCmds[k] = pipe.PTTL(ctx, k)
	}
	_, _ = pipe.Exec(ctx)

	const keysPreviewBytes = 512

	pipe2 := conn.Pipeline()
	strLenCmds := make(map[string]*redis.IntCmd, len(pageKeys))
	valCmds := make(map[string]*redis.StringCmd, len(pageKeys))
	hLenCmds := make(map[string]*redis.IntCmd, len(pageKeys))
	lLenCmds := make(map[string]*redis.IntCmd, len(pageKeys))
	sCardCmds := make(map[string]*redis.IntCmd, len(pageKeys))
	zCardCmds := make(map[string]*redis.IntCmd, len(pageKeys))
	xLenCmds := make(map[string]*redis.IntCmd, len(pageKeys))
	memCmds := make(map[string]*redis.IntCmd, len(pageKeys))

	for _, k := range pageKeys {
		kType := "string"
		if cmd, ok := typeCmds[k]; ok && cmd.Err() == nil && cmd.Val() != "" {
			kType = cmd.Val()
		}
		switch kType {
		case "string":
			strLenCmds[k] = pipe2.StrLen(ctx, k)
			valCmds[k] = pipe2.GetRange(ctx, k, 0, keysPreviewBytes-1)
		case "hash":
			hLenCmds[k] = pipe2.HLen(ctx, k)
		case "list":
			lLenCmds[k] = pipe2.LLen(ctx, k)
		case "set":
			sCardCmds[k] = pipe2.SCard(ctx, k)
		case "zset":
			zCardCmds[k] = pipe2.ZCard(ctx, k)
		case "stream":
			xLenCmds[k] = pipe2.XLen(ctx, k)
		case "ReJSON-RL", "json":
			memCmds[k] = pipe2.MemoryUsage(ctx, k)
		}
	}
	_, _ = pipe2.Exec(ctx)

	var rows [][]any
	hasBinaryKey := false
	hasBinaryVal := false
	for _, k := range pageKeys {
		kType := "string"
		if cmd, ok := typeCmds[k]; ok && cmd.Err() == nil && cmd.Val() != "" {
			kType = cmd.Val()
		}

		ttlStr := "no ttl"
		if cmd, ok := ttlCmds[k]; ok && cmd.Err() == nil {
			ttlStr = formatRedisTTL(cmd.Val())
		}

		size := int64(0)
		valStr := ""
		switch kType {
		case "string":
			if cmd, ok := strLenCmds[k]; ok && cmd.Err() == nil {
				size = cmd.Val()
			}
			if cmd, ok := valCmds[k]; ok && cmd.Err() == nil {
				preview := cmd.Val()
				if size == 0 && len(preview) > 0 {
					size = int64(len(preview))
				}
				var isBin bool
				valStr, isBin = safeRedisPreview(preview, size, keysPreviewBytes)
				if isBin {
					hasBinaryVal = true
				}
			}
		case "hash":
			if cmd, ok := hLenCmds[k]; ok && cmd.Err() == nil {
				size = cmd.Val()
				valStr = fmt.Sprintf("(%d fields)", size)
			}
		case "list":
			if cmd, ok := lLenCmds[k]; ok && cmd.Err() == nil {
				size = cmd.Val()
				valStr = fmt.Sprintf("(%d items)", size)
			}
		case "set":
			if cmd, ok := sCardCmds[k]; ok && cmd.Err() == nil {
				size = cmd.Val()
				valStr = fmt.Sprintf("(%d members)", size)
			}
		case "zset":
			if cmd, ok := zCardCmds[k]; ok && cmd.Err() == nil {
				size = cmd.Val()
				valStr = fmt.Sprintf("(%d members)", size)
			}
		case "stream":
			if cmd, ok := xLenCmds[k]; ok && cmd.Err() == nil {
				size = cmd.Val()
				valStr = fmt.Sprintf("(%d entries)", size)
			} else {
				valStr = "(stream)"
			}
		case "ReJSON-RL", "json":
			if cmd, ok := memCmds[k]; ok && cmd.Err() == nil {
				size = cmd.Val()
				valStr = fmt.Sprintf("(%s, %d bytes)", kType, size)
			} else {
				valStr = fmt.Sprintf("(%s)", kType)
			}
		default:
			valStr = fmt.Sprintf("(%s)", kType)
		}

		safeKey, keyIsBin := safeRedisString(k)
		if keyIsBin {
			hasBinaryKey = true
		}
		rows = append(rows, []any{safeKey, kType, ttlStr, size, valStr})
	}

	if hasBinaryKey {
		cols[0].RawType = "binary"
	}
	if hasBinaryVal {
		cols[4].RawType = "binary"
	}

	return &driver.QueryResult{
		ExecutionID:  req.ExecutionID,
		Columns:      cols,
		Rows:         rows,
		RowsAffected: int64(len(rows)),
		ElapsedMs:    time.Since(start).Milliseconds(),
		IsEditable:   true,
		SourceSchema: req.Database,
		SourceTable:  "keys",
		PrimaryKeys:  pks,
	}, nil
}

// safeRedisString encodes non-UTF-8 strings as "0x<hex>" so encoding/json does not
// silently corrupt binary data with Unicode replacement characters (\ufffd).
func safeRedisString(s string) (string, bool) {
	if utf8.ValidString(s) {
		return s, false
	}
	return "0x" + hex.EncodeToString([]byte(s)), true
}

// safeRedisPreview formats a truncated GETRANGE preview, trimming an incomplete trailing
// UTF-8 rune caused by a byte-boundary cut while still hex-encoding true binary data.
func safeRedisPreview(preview string, totalLen int64, maxBytes int) (string, bool) {
	truncated := totalLen > int64(maxBytes) || totalLen > int64(len(preview))
	if truncated && !utf8.ValidString(preview) && len(preview) >= maxBytes {
		for trim := 1; trim <= 3 && trim < len(preview); trim++ {
			cand := preview[:len(preview)-trim]
			if utf8.ValidString(cand) {
				return cand + "…", false
			}
		}
	}
	safe, isBin := safeRedisString(preview)
	if truncated {
		return safe + "…", isBin
	}
	return safe, isBin
}

func toJSONSafeRedisValue(v any) any {
	switch val := v.(type) {
	case nil:
		return nil
	case string:
		s, _ := safeRedisString(val)
		return s
	case []byte:
		s, _ := safeRedisString(string(val))
		return s
	case float64:
		if math.IsInf(val, 1) {
			return "+inf"
		}
		if math.IsInf(val, -1) {
			return "-inf"
		}
		if math.IsNaN(val) {
			return "nan"
		}
		return val
	case *big.Int:
		if val == nil {
			return nil
		}
		return val.String()
	case map[any]any:
		out := make(map[string]any, len(val))
		for k, item := range val {
			out[fmt.Sprint(k)] = toJSONSafeRedisValue(item)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(val))
		for k, item := range val {
			out[k] = toJSONSafeRedisValue(item)
		}
		return out
	case []any:
		out := make([]any, len(val))
		for i, item := range val {
			out[i] = toJSONSafeRedisValue(item)
		}
		return out
	default:
		return v
	}
}

func formatNestedRedisValue(v any) string {
	switch val := v.(type) {
	case nil:
		return "(nil)"
	case string:
		s, _ := safeRedisString(val)
		return s
	case []byte:
		s, _ := safeRedisString(string(val))
		return s
	case int, int64, uint64, bool:
		return fmt.Sprint(val)
	case float64:
		if math.IsInf(val, 1) {
			return "+inf"
		}
		if math.IsInf(val, -1) {
			return "-inf"
		}
		if math.IsNaN(val) {
			return "nan"
		}
		return strconv.FormatFloat(val, 'g', -1, 64)
	case *big.Int:
		if val == nil {
			return "(nil)"
		}
		return val.String()
	case []any, map[any]any, map[string]any, map[string]string:
		if b, err := json.Marshal(toJSONSafeRedisValue(val)); err == nil {
			return string(b)
		}
		return fmt.Sprint(val)
	default:
		return fmt.Sprintf("%v", val)
	}
}

func formatRedisResult(cmd string, res any, err error) ([]driver.ColumnMeta, [][]any, int64, string) {
	if err != nil {
		if err == redis.Nil {
			return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{"(nil)"}}, 0, ""
		}
		return []driver.ColumnMeta{{Name: "Error", DataType: "string"}}, nil, 0, err.Error()
	}

	switch v := res.(type) {
	case string:
		if strings.EqualFold(cmd, "INFO") {
			var rows [][]any
			lines := strings.Split(v, "\n")
			currentSection := "General"
			for _, l := range lines {
				l = strings.TrimSpace(l)
				if l == "" {
					continue
				}
				if strings.HasPrefix(l, "#") {
					currentSection = strings.TrimSpace(strings.TrimPrefix(l, "#"))
					continue
				}
				if idx := strings.Index(l, ":"); idx != -1 {
					k := strings.TrimSpace(l[:idx])
					val := strings.TrimSpace(l[idx+1:])
					rows = append(rows, []any{currentSection, k, val})
				}
			}
			return []driver.ColumnMeta{
				{Name: "Section", DataType: "string"},
				{Name: "Property", DataType: "string"},
				{Name: "Value", DataType: "string"},
			}, rows, int64(len(rows)), ""
		}
		safeVal, isBin := safeRedisString(v)
		col := driver.ColumnMeta{Name: "Result", DataType: "string"}
		if isBin {
			col.RawType = "binary"
		}
		return []driver.ColumnMeta{col}, [][]any{{safeVal}}, 1, ""
	case int64:
		return []driver.ColumnMeta{{Name: "Result", DataType: "int64"}}, [][]any{{v}}, v, ""
	case float64:
		if math.IsInf(v, 1) {
			return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{"+inf"}}, 1, ""
		}
		if math.IsInf(v, -1) {
			return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{"-inf"}}, 1, ""
		}
		if math.IsNaN(v) {
			return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{"nan"}}, 1, ""
		}
		return []driver.ColumnMeta{{Name: "Result", DataType: "float64"}}, [][]any{{v}}, 1, ""
	case *big.Int:
		if v == nil {
			return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{"(nil)"}}, 0, ""
		}
		return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{v.String()}}, 1, ""
	case bool:
		return []driver.ColumnMeta{{Name: "Result", DataType: "boolean"}}, [][]any{{v}}, 1, ""
	case []any:
		upperCmd := strings.ToUpper(cmd)
		if (upperCmd == "SCAN" || upperCmd == "HSCAN" || upperCmd == "SSCAN" || upperCmd == "ZSCAN") && len(v) == 2 {
			if items, ok := v[1].([]any); ok {
				cursorStr := fmt.Sprint(v[0])
				rows := make([][]any, 0, len(items))
				for i, item := range items {
					rows = append(rows, []any{cursorStr, i + 1, formatNestedRedisValue(item)})
				}
				return []driver.ColumnMeta{
					{Name: "Cursor", DataType: "string"},
					{Name: "#", DataType: "integer"},
					{Name: "Member/Key", DataType: "string"},
				}, rows, int64(len(rows)), ""
			}
		}

		// If command produces key-value pairs (like HGETALL or CONFIG GET) and even count
		if (upperCmd == "HGETALL" || upperCmd == "CONFIG") && len(v)%2 == 0 {
			var rows [][]any
			for i := 0; i < len(v); i += 2 {
				rows = append(rows, []any{formatNestedRedisValue(v[i]), formatNestedRedisValue(v[i+1])})
			}
			return []driver.ColumnMeta{
				{Name: "Key", DataType: "string"},
				{Name: "Value", DataType: "string"},
			}, rows, int64(len(rows)), ""
		}

		var rows [][]any
		for i, item := range v {
			rows = append(rows, []any{i + 1, formatNestedRedisValue(item)})
		}
		return []driver.ColumnMeta{
			{Name: "#", DataType: "integer"},
			{Name: "Value", DataType: "string"},
		}, rows, int64(len(rows)), ""

	case map[any]any:
		keys := make([]string, 0, len(v))
		strMap := make(map[string]any, len(v))
		for k, val := range v {
			ks := fmt.Sprint(k)
			keys = append(keys, ks)
			strMap[ks] = val
		}
		sort.Strings(keys)
		rows := make([][]any, 0, len(keys))
		for _, k := range keys {
			sk, _ := safeRedisString(k)
			rows = append(rows, []any{sk, formatNestedRedisValue(strMap[k])})
		}
		return []driver.ColumnMeta{
			{Name: "Key", DataType: "string"},
			{Name: "Value", DataType: "string"},
		}, rows, int64(len(rows)), ""

	case map[string]string:
		keys := make([]string, 0, len(v))
		for k := range v {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		rows := make([][]any, 0, len(keys))
		for _, k := range keys {
			sk, _ := safeRedisString(k)
			sv, _ := safeRedisString(v[k])
			rows = append(rows, []any{sk, sv})
		}
		return []driver.ColumnMeta{
			{Name: "Key", DataType: "string"},
			{Name: "Value", DataType: "string"},
		}, rows, int64(len(rows)), ""

	case nil:
		return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{"(nil)"}}, 0, ""
	default:
		return []driver.ColumnMeta{{Name: "Result", DataType: "string"}}, [][]any{{formatNestedRedisValue(v)}}, 1, ""
	}
}

func splitRedisStatements(raw string) []string {
	return driver.SplitRedisStatements(raw)
}

func ParseRedisCommandArgs(cmdStr string) []any {
	rawArgs := driver.ParseRedisArgs(cmdStr)
	args := make([]any, len(rawArgs))
	for i, a := range rawArgs {
		args[i] = a
	}
	return args
}

func formatRedisPreviewArg(s string) string {
	if s == "" || strings.ContainsAny(s, " \t\n\r\"'\\") {
		return fmt.Sprintf("%q", s)
	}
	return s
}

func formatZSetScore(score float64) any {
	if math.IsInf(score, 1) {
		return "+inf"
	}
	if math.IsInf(score, -1) {
		return "-inf"
	}
	if math.IsNaN(score) {
		return "nan"
	}
	return score
}

func formatZSetScoreArg(score float64) string {
	if math.IsInf(score, 1) {
		return "+inf"
	}
	if math.IsInf(score, -1) {
		return "-inf"
	}
	if math.IsNaN(score) {
		return "nan"
	}
	return strconv.FormatFloat(score, 'g', -1, 64)
}

func parseZSetScore(raw any) (float64, error) {
	switch v := raw.(type) {
	case float64:
		if math.IsNaN(v) {
			return 0, fmt.Errorf("zset score cannot be NaN")
		}
		return v, nil
	case float32:
		f := float64(v)
		if math.IsNaN(f) {
			return 0, fmt.Errorf("zset score cannot be NaN")
		}
		return f, nil
	case int:
		return float64(v), nil
	case int64:
		return float64(v), nil
	case uint64:
		return float64(v), nil
	}
	s := strings.TrimSpace(strings.ToLower(fmt.Sprintf("%v", raw)))
	switch s {
	case "+inf", "inf":
		return math.Inf(1), nil
	case "-inf":
		return math.Inf(-1), nil
	case "nan":
		return 0, fmt.Errorf("zset score cannot be NaN")
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, err
	}
	if math.IsNaN(f) {
		return 0, fmt.Errorf("zset score cannot be NaN")
	}
	return f, nil
}

type redisMutationOp int

const (
	redisOpComment redisMutationOp = iota
	redisOpHSet
	redisOpHashRename
	redisOpHDel
	redisOpLSet
	redisOpRPush
	redisOpListDelete
	redisOpZAdd
	redisOpZSetRename
	redisOpZRem
	redisOpSAdd
	redisOpSetRename
	redisOpSRem
	redisOpMemberRem
	redisOpJSONSet
	redisOpJSONDel
	redisOpXAdd
	redisOpXDel
	redisOpSet
	redisOpPersist
	redisOpExpire
	redisOpDel
)

type redisPlannedMutation struct {
	op        redisMutationOp
	key       string
	field     string
	oldField  string
	value     string
	index     int64
	member    string
	oldMember string
	score     float64
	path      string
	streamID  string
	fieldsMap map[string]any
	fieldsRaw string
	ttl       time.Duration
	comment   string
}

type redisMutationResolver struct {
	keyType func(key string) string
	hGet    func(key, field string) (string, error)
	zScore  func(key, member string) (float64, error)
}

func (m redisPlannedMutation) formatPreview() string {
	qKey := formatRedisPreviewArg(m.key)
	switch m.op {
	case redisOpComment:
		return m.comment
	case redisOpHSet:
		return fmt.Sprintf("HSET %s %s %q", qKey, formatRedisPreviewArg(m.field), m.value)
	case redisOpHashRename:
		return fmt.Sprintf("HSET %s %s %q; HDEL %s %s", qKey, formatRedisPreviewArg(m.field), m.value, qKey, formatRedisPreviewArg(m.oldField))
	case redisOpHDel:
		return fmt.Sprintf("HDEL %s %s", qKey, formatRedisPreviewArg(m.field))
	case redisOpLSet:
		return fmt.Sprintf("LSET %s %d %q", qKey, m.index, m.value)
	case redisOpRPush:
		return fmt.Sprintf("RPUSH %s %q", qKey, m.value)
	case redisOpListDelete:
		return fmt.Sprintf("-- remove list item at index %d from %s (atomic Lua LSET + LREM)", m.index, qKey)
	case redisOpZAdd:
		return fmt.Sprintf("ZADD %s %s %s", qKey, formatZSetScoreArg(m.score), formatRedisPreviewArg(m.member))
	case redisOpZSetRename:
		return fmt.Sprintf("ZREM %s %s; ZADD %s %s %s", qKey, formatRedisPreviewArg(m.oldMember), qKey, formatZSetScoreArg(m.score), formatRedisPreviewArg(m.member))
	case redisOpZRem:
		return fmt.Sprintf("ZREM %s %s", qKey, formatRedisPreviewArg(m.member))
	case redisOpSAdd:
		return fmt.Sprintf("SADD %s %s", qKey, formatRedisPreviewArg(m.member))
	case redisOpSetRename:
		return fmt.Sprintf("SREM %s %s; SADD %s %s", qKey, formatRedisPreviewArg(m.oldMember), qKey, formatRedisPreviewArg(m.member))
	case redisOpSRem:
		return fmt.Sprintf("SREM %s %s", qKey, formatRedisPreviewArg(m.member))
	case redisOpMemberRem:
		return fmt.Sprintf("SREM/ZREM %s %s", qKey, formatRedisPreviewArg(m.member))
	case redisOpJSONSet:
		return fmt.Sprintf("JSON.SET %s %s %q", qKey, formatRedisPreviewArg(m.path), m.value)
	case redisOpJSONDel:
		return fmt.Sprintf("JSON.DEL %s %s", qKey, formatRedisPreviewArg(m.path))
	case redisOpXAdd:
		return fmt.Sprintf("XADD %s %s %s", qKey, formatRedisPreviewArg(m.streamID), m.fieldsRaw)
	case redisOpXDel:
		return fmt.Sprintf("XDEL %s %s", qKey, formatRedisPreviewArg(m.streamID))
	case redisOpSet:
		if m.ttl == redis.KeepTTL {
			return fmt.Sprintf("SET %s %q KEEPTTL", qKey, m.value)
		}
		if m.ttl > 0 {
			if m.ttl < time.Second || m.ttl%time.Second != 0 {
				return fmt.Sprintf("SET %s %q PX %d", qKey, m.value, m.ttl.Milliseconds())
			}
			return fmt.Sprintf("SET %s %q EX %d", qKey, m.value, int64(m.ttl.Seconds()))
		}
		return fmt.Sprintf("SET %s %q", qKey, m.value)
	case redisOpPersist:
		return fmt.Sprintf("PERSIST %s", qKey)
	case redisOpExpire:
		if m.ttl < time.Second || m.ttl%time.Second != 0 {
			return fmt.Sprintf("PEXPIRE %s %d", qKey, m.ttl.Milliseconds())
		}
		return fmt.Sprintf("EXPIRE %s %d", qKey, int64(m.ttl.Seconds()))
	case redisOpDel:
		return fmt.Sprintf("DEL %s", qKey)
	default:
		return ""
	}
}

func planRedisMutations(table string, changes []driver.RowChange, resolver *redisMutationResolver) ([]redisPlannedMutation, error) {
	isKeysListView := table == "keys" || table == "*"
	isSingleKeyView := !isKeysListView
	var ops []redisPlannedMutation

	for _, c := range changes {
		targetKey := table
		if isKeysListView {
			if k, ok := c.PrimaryKey["key"]; ok && fmt.Sprintf("%v", k) != "" {
				targetKey = fmt.Sprintf("%v", k)
			} else if k, ok := c.Changes["key"]; ok && fmt.Sprintf("%v", k) != "" {
				targetKey = fmt.Sprintf("%v", k)
			}
		}

		switch c.Type {
		case "insert", "update":
			kType := ""
			if isSingleKeyView && resolver != nil {
				kType = resolver.keyType(targetKey)
			}
			var ttlApplied bool

			if field, okField := c.PrimaryKey["field"]; okField && isSingleKeyView {
				oldField := fmt.Sprintf("%v", field)
				newField := oldField
				if nf, okNew := c.Changes["field"]; okNew && fmt.Sprintf("%v", nf) != "" {
					newField = fmt.Sprintf("%v", nf)
				}
				if newField != oldField {
					var valStr string
					if val, ok := c.Changes["value"]; ok && val != nil {
						valStr = fmt.Sprintf("%v", val)
					} else if resolver != nil {
						curVal, gErr := resolver.hGet(targetKey, oldField)
						if gErr != nil && gErr != redis.Nil {
							return nil, fmt.Errorf("HGET failed on %q: %w", targetKey, gErr)
						}
						valStr = curVal
					}
					ops = append(ops, redisPlannedMutation{
						op:       redisOpHashRename,
						key:      targetKey,
						field:    newField,
						oldField: oldField,
						value:    valStr,
					})
				} else if val, ok := c.Changes["value"]; ok {
					valStr := ""
					if val != nil {
						valStr = fmt.Sprintf("%v", val)
					}
					ops = append(ops, redisPlannedMutation{
						op:    redisOpHSet,
						key:   targetKey,
						field: oldField,
						value: valStr,
					})
				}
			} else if kType == "hash" || (kType == "" && hasMapKey(c.Changes, "field") && isSingleKeyView) {
				fieldVal, okField := c.Changes["field"]
				if !okField || fmt.Sprintf("%v", fieldVal) == "" {
					return nil, fmt.Errorf("hash insert requires a 'field' name")
				}
				valStr := ""
				if v, ok := c.Changes["value"]; ok && v != nil {
					valStr = fmt.Sprintf("%v", v)
				}
				ops = append(ops, redisPlannedMutation{
					op:    redisOpHSet,
					key:   targetKey,
					field: fmt.Sprintf("%v", fieldVal),
					value: valStr,
				})
			} else if idxVal, okIdx := c.PrimaryKey["index"]; okIdx && isSingleKeyView {
				idx, convErr := strconv.ParseInt(fmt.Sprintf("%v", idxVal), 10, 64)
				if convErr != nil {
					return nil, fmt.Errorf("invalid list index %v: %w", idxVal, convErr)
				}
				if val, ok := c.Changes["value"]; ok {
					ops = append(ops, redisPlannedMutation{
						op:    redisOpLSet,
						key:   targetKey,
						index: idx,
						value: fmt.Sprintf("%v", val),
					})
				}
			} else if kType == "list" || (kType == "" && hasMapKey(c.Changes, "index") && isSingleKeyView) {
				valStr := ""
				if v, ok := c.Changes["value"]; ok && v != nil {
					valStr = fmt.Sprintf("%v", v)
				}
				ops = append(ops, redisPlannedMutation{
					op:    redisOpRPush,
					key:   targetKey,
					value: valStr,
				})
			} else if member, okMember := c.PrimaryKey["member"]; okMember && isSingleKeyView {
				oldMember := fmt.Sprintf("%v", member)
				_, hasScore := c.Changes["score"]
				isZSet := kType == "zset" || (kType == "" && hasScore)
				if isZSet {
					score := 0.0
					if sVal, okScore := c.Changes["score"]; okScore {
						parsed, pErr := parseZSetScore(sVal)
						if pErr != nil {
							return nil, fmt.Errorf("invalid zset score %v: %w", sVal, pErr)
						}
						score = parsed
					} else if resolver != nil {
						curScore, sErr := resolver.zScore(targetKey, oldMember)
						if sErr != nil {
							return nil, fmt.Errorf("ZSCORE failed on %q: %w", targetKey, sErr)
						}
						score = curScore
					}
					newMember := oldMember
					if mVal, okNew := c.Changes["member"]; okNew && fmt.Sprintf("%v", mVal) != "" {
						newMember = fmt.Sprintf("%v", mVal)
					}
					if newMember != oldMember {
						ops = append(ops, redisPlannedMutation{
							op:        redisOpZSetRename,
							key:       targetKey,
							member:    newMember,
							oldMember: oldMember,
							score:     score,
						})
					} else {
						ops = append(ops, redisPlannedMutation{
							op:     redisOpZAdd,
							key:    targetKey,
							member: newMember,
							score:  score,
						})
					}
				} else if kType == "set" || kType == "" {
					if mVal, okNew := c.Changes["member"]; okNew && fmt.Sprintf("%v", mVal) != "" && fmt.Sprintf("%v", mVal) != oldMember {
						ops = append(ops, redisPlannedMutation{
							op:        redisOpSetRename,
							key:       targetKey,
							member:    fmt.Sprintf("%v", mVal),
							oldMember: oldMember,
						})
					}
				}
			} else if kType == "zset" || (kType == "" && hasMapKey(c.Changes, "member") && hasMapKey(c.Changes, "score") && isSingleKeyView) {
				mVal, okM := c.Changes["member"]
				if !okM || fmt.Sprintf("%v", mVal) == "" {
					return nil, fmt.Errorf("zset insert requires a 'member'")
				}
				score := 0.0
				if sVal, okS := c.Changes["score"]; okS && sVal != nil {
					parsed, pErr := parseZSetScore(sVal)
					if pErr != nil {
						return nil, fmt.Errorf("invalid zset score %v: %w", sVal, pErr)
					}
					score = parsed
				}
				ops = append(ops, redisPlannedMutation{
					op:     redisOpZAdd,
					key:    targetKey,
					member: fmt.Sprintf("%v", mVal),
					score:  score,
				})
			} else if kType == "set" || (kType == "" && hasMapKey(c.Changes, "member") && isSingleKeyView) {
				mVal, okM := c.Changes["member"]
				if !okM || fmt.Sprintf("%v", mVal) == "" {
					return nil, fmt.Errorf("set insert requires a 'member'")
				}
				ops = append(ops, redisPlannedMutation{
					op:     redisOpSAdd,
					key:    targetKey,
					member: fmt.Sprintf("%v", mVal),
				})
			} else if kType == "ReJSON-RL" || kType == "json" || (kType == "" && (hasMapKey(c.PrimaryKey, "path") || hasMapKey(c.Changes, "path")) && isSingleKeyView) {
				pathStr := "$"
				if p, okP := c.Changes["path"]; okP && fmt.Sprintf("%v", p) != "" {
					pathStr = fmt.Sprintf("%v", p)
				} else if p, okP := c.PrimaryKey["path"]; okP && fmt.Sprintf("%v", p) != "" {
					pathStr = fmt.Sprintf("%v", p)
				}
				val, okVal := c.Changes["value"]
				if !okVal {
					if resolver != nil {
						return nil, fmt.Errorf("JSON.SET requires a 'value' on %q (%s)", targetKey, pathStr)
					}
					continue
				}
				valStr := fmt.Sprintf("%v", val)
				if resolver != nil && !json.Valid([]byte(valStr)) {
					return nil, fmt.Errorf("invalid JSON value for %q (%s)", targetKey, pathStr)
				}
				ops = append(ops, redisPlannedMutation{
					op:    redisOpJSONSet,
					key:   targetKey,
					path:  pathStr,
					value: valStr,
				})
			} else if kType == "stream" || (kType == "" && (hasMapKey(c.PrimaryKey, "id") || hasMapKey(c.Changes, "fields")) && isSingleKeyView) {
				if _, hasID := c.PrimaryKey["id"]; hasID || (kType == "stream" && c.Type == "update") {
					if resolver != nil {
						return nil, fmt.Errorf("Redis Stream entries on %q are immutable and cannot be updated in-place", targetKey)
					}
					ops = append(ops, redisPlannedMutation{
						op:      redisOpComment,
						key:     targetKey,
						comment: fmt.Sprintf("-- Redis Stream entries on %s are immutable", formatRedisPreviewArg(targetKey)),
					})
					continue
				}
				idStr := "*"
				if idVal, okID := c.Changes["id"]; okID && fmt.Sprintf("%v", idVal) != "" {
					idStr = fmt.Sprintf("%v", idVal)
				}
				fieldsVal, okFields := c.Changes["fields"]
				if !okFields || fieldsVal == nil {
					return nil, fmt.Errorf("stream insert requires a non-empty JSON object for 'fields'")
				}
				var fieldsMap map[string]any
				fieldsRaw := fmt.Sprintf("%v", fieldsVal)
				if resolver != nil {
					switch fv := fieldsVal.(type) {
					case map[string]any:
						fieldsMap = fv
					default:
						if err := json.Unmarshal([]byte(fieldsRaw), &fieldsMap); err != nil {
							return nil, fmt.Errorf("invalid JSON for stream 'fields': %w", err)
						}
					}
					if len(fieldsMap) == 0 {
						return nil, fmt.Errorf("stream insert requires at least one field in 'fields'")
					}
				}
				ops = append(ops, redisPlannedMutation{
					op:        redisOpXAdd,
					key:       targetKey,
					streamID:  idStr,
					fieldsMap: fieldsMap,
					fieldsRaw: fieldsRaw,
				})
			} else if val, ok := c.Changes["value"]; ok {
				if resolver != nil {
					existingType := resolver.keyType(targetKey)
					if existingType != "" && existingType != "none" && existingType != "string" {
						return nil, fmt.Errorf("cannot overwrite %s key %q with string SET; open the key directly to edit its items", existingType, targetKey)
					}
				}
				var exp time.Duration = redis.KeepTTL
				if c.Type == "insert" {
					exp = 0
				}
				if ttlVal, okTTL := c.Changes["ttl"]; okTTL {
					dur, isPersist, err := parseRedisTTL(ttlVal)
					if err != nil {
						return nil, err
					}
					if isPersist {
						exp = 0
					} else {
						exp = dur
					}
					ttlApplied = true
				}
				ops = append(ops, redisPlannedMutation{
					op:    redisOpSet,
					key:   targetKey,
					value: fmt.Sprintf("%v", val),
					ttl:   exp,
				})
			}

			if ttlVal, ok := c.Changes["ttl"]; ok && !ttlApplied {
				dur, isPersist, err := parseRedisTTL(ttlVal)
				if err != nil {
					if resolver == nil {
						continue
					}
					return nil, err
				}
				if isPersist {
					ops = append(ops, redisPlannedMutation{
						op:  redisOpPersist,
						key: targetKey,
					})
				} else {
					ops = append(ops, redisPlannedMutation{
						op:  redisOpExpire,
						key: targetKey,
						ttl: dur,
					})
				}
			}

		case "delete":
			if field, okField := c.PrimaryKey["field"]; okField && isSingleKeyView {
				ops = append(ops, redisPlannedMutation{
					op:    redisOpHDel,
					key:   targetKey,
					field: fmt.Sprintf("%v", field),
				})
			} else if idxVal, okIdx := c.PrimaryKey["index"]; okIdx && isSingleKeyView {
				idx, convErr := strconv.ParseInt(fmt.Sprintf("%v", idxVal), 10, 64)
				if convErr != nil {
					return nil, fmt.Errorf("invalid list index %v: %w", idxVal, convErr)
				}
				ops = append(ops, redisPlannedMutation{
					op:    redisOpListDelete,
					key:   targetKey,
					index: idx,
				})
			} else if member, okMember := c.PrimaryKey["member"]; okMember && isSingleKeyView {
				memberStr := fmt.Sprintf("%v", member)
				if resolver != nil {
					kType := resolver.keyType(targetKey)
					if kType == "zset" {
						ops = append(ops, redisPlannedMutation{op: redisOpZRem, key: targetKey, member: memberStr})
					} else {
						ops = append(ops, redisPlannedMutation{op: redisOpSRem, key: targetKey, member: memberStr})
					}
				} else {
					ops = append(ops, redisPlannedMutation{op: redisOpMemberRem, key: targetKey, member: memberStr})
				}
			} else if idVal, okID := c.PrimaryKey["id"]; okID && isSingleKeyView {
				ops = append(ops, redisPlannedMutation{
					op:       redisOpXDel,
					key:      targetKey,
					streamID: fmt.Sprintf("%v", idVal),
				})
			} else if pathVal, okPath := c.PrimaryKey["path"]; okPath && isSingleKeyView {
				pathStr := fmt.Sprintf("%v", pathVal)
				if pathStr == "$" || pathStr == "" {
					if resolver != nil {
						return nil, fmt.Errorf("cannot delete root JSON path '$' on %q via row delete; delete the key instead", targetKey)
					}
					ops = append(ops, redisPlannedMutation{
						op:      redisOpComment,
						key:     targetKey,
						comment: fmt.Sprintf("-- cannot delete root JSON path '$' on %s (use Delete Key instead)", formatRedisPreviewArg(targetKey)),
					})
				} else {
					ops = append(ops, redisPlannedMutation{
						op:   redisOpJSONDel,
						key:  targetKey,
						path: pathStr,
					})
				}
			} else {
				if isSingleKeyView && resolver != nil {
					if _, hasKeyPK := c.PrimaryKey["key"]; !hasKeyPK {
						kType := resolver.keyType(targetKey)
						if kType != "" && kType != "none" && kType != "string" {
							return nil, fmt.Errorf("cannot delete entire %s key %q via row delete without explicit key primary key", kType, targetKey)
						}
					}
				}
				ops = append(ops, redisPlannedMutation{
					op:  redisOpDel,
					key: targetKey,
				})
			}
		}
	}
	return ops, nil
}

func hasMapKey(m map[string]any, key string) bool {
	if m == nil {
		return false
	}
	_, ok := m[key]
	return ok
}

func (r *RedisDriver) GenerateDMLPreview(database, schema, table string, changes []driver.RowChange) ([]string, error) {
	if isRediSearchChanges(changes) {
		return generateRediSearchDML(changes), nil
	}
	ops, err := planRedisMutations(table, changes, nil)
	if err != nil {
		return nil, err
	}
	statements := make([]string, 0, len(ops))
	for _, op := range ops {
		statements = append(statements, op.formatPreview())
	}
	return statements, nil
}

func formatRedisTTL(dur time.Duration) string {
	if dur == -1 {
		return "no ttl"
	}
	if dur == -2 {
		return "expired"
	}
	if dur <= 0 {
		return "0ms"
	}
	return dur.Round(time.Millisecond).String()
}

func parseRedisTTL(v any) (time.Duration, bool, error) {
	if v == nil {
		return 0, true, nil
	}
	s := strings.TrimSpace(strings.ToLower(fmt.Sprintf("%v", v)))
	s = strings.TrimPrefix(s, "ttl:")
	s = strings.TrimPrefix(s, "ttl")
	s = strings.TrimSpace(s)

	if s == "" || s == "no ttl" || s == "none" || s == "persist" || s == "-1" {
		return 0, true, nil
	}
	if s == "0" || s == "expired" || s == "-2" {
		return 0, false, fmt.Errorf("invalid ttl %q: must be > 0 or 'no ttl'/'persist'", v)
	}

	// Normalizations
	s = strings.ReplaceAll(s, "seconds", "s")
	s = strings.ReplaceAll(s, "second", "s")
	s = strings.ReplaceAll(s, "secs", "s")
	s = strings.ReplaceAll(s, "sec", "s")
	s = strings.ReplaceAll(s, "minutes", "m")
	s = strings.ReplaceAll(s, "minute", "m")
	s = strings.ReplaceAll(s, "mins", "m")
	s = strings.ReplaceAll(s, "min", "m")
	s = strings.ReplaceAll(s, "hours", "h")
	s = strings.ReplaceAll(s, "hour", "h")
	s = strings.ReplaceAll(s, "hr", "h")
	s = strings.ReplaceAll(s, " ", "")

	// Check if pure integer (seconds)
	if secs, err := strconv.ParseInt(s, 10, 64); err == nil {
		if secs <= 0 {
			return 0, false, fmt.Errorf("invalid ttl %q: must be > 0", v)
		}
		return time.Duration(secs) * time.Second, false, nil
	}
	// Check if float (seconds)
	if f, err := strconv.ParseFloat(s, 64); err == nil {
		if f <= 0 {
			return 0, false, fmt.Errorf("invalid ttl %q: must be > 0", v)
		}
		return time.Duration(f * float64(time.Second)), false, nil
	}

	// Check days
	if strings.HasSuffix(s, "days") || strings.HasSuffix(s, "day") || strings.HasSuffix(s, "d") {
		dStr := strings.TrimSuffix(strings.TrimSuffix(strings.TrimSuffix(s, "days"), "day"), "d")
		if days, err := strconv.ParseFloat(dStr, 64); err == nil {
			if days <= 0 {
				return 0, false, fmt.Errorf("invalid ttl %q: must be > 0", v)
			}
			return time.Duration(days * 24 * float64(time.Hour)), false, nil
		}
	}

	// Try time.ParseDuration (supports 10s, 5m, 1h30m, 500ms, etc.)
	dur, err := time.ParseDuration(s)
	if err == nil {
		if dur <= 0 {
			return 0, false, fmt.Errorf("invalid ttl %q: must be > 0", v)
		}
		return dur, false, nil
	}

	return 0, false, fmt.Errorf("invalid ttl format: %q", v)
}

var listDeleteScript = redis.NewScript(`
redis.call('LSET', KEYS[1], tonumber(ARGV[1]), ARGV[2])
return redis.call('LREM', KEYS[1], 1, ARGV[2])
`)

func newDeleteSentinel() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err == nil {
		return "__koda_db_del_" + hex.EncodeToString(b[:]) + "__"
	}
	return fmt.Sprintf("__koda_db_del_%d__", time.Now().UnixNano())
}

func deleteListIndexAtomic(ctx context.Context, conn redis.UniversalClient, key string, idx int64) (int64, error) {
	sentinel := newDeleteSentinel()
	res, err := listDeleteScript.Run(ctx, conn, []string{key}, idx, sentinel).Int64()
	if err == nil {
		return res, nil
	}
	errLower := strings.ToLower(err.Error())
	if strings.Contains(errLower, "unknown command") || strings.Contains(errLower, "eval") || strings.Contains(errLower, "noperm") || strings.Contains(errLower, "disabled") {
		var lremCmd *redis.IntCmd
		_, txErr := conn.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
			pipe.LSet(ctx, key, idx, sentinel)
			lremCmd = pipe.LRem(ctx, key, 1, sentinel)
			return nil
		})
		if txErr != nil {
			return 0, fmt.Errorf("list delete failed on %q[%d]: %w", key, idx, txErr)
		}
		return lremCmd.Val(), nil
	}
	return 0, fmt.Errorf("list delete failed on %q[%d]: %w", key, idx, err)
}

func (r *RedisDriver) ApplyChanges(ctx context.Context, database, schema, table string, changes []driver.RowChange) (int64, error) {
	if r.readOnly {
		return 0, fmt.Errorf("connection is in read-only mode")
	}
	dbNum := ParseDB(database)
	conn := r.clientForDB(dbNum)

	if isRediSearchChanges(changes) {
		return applyRediSearchChanges(ctx, conn, changes)
	}

	resolver := &redisMutationResolver{
		keyType: func(key string) string {
			t, _ := conn.Type(ctx, key).Result()
			return t
		},
		hGet: func(key, field string) (string, error) {
			return conn.HGet(ctx, key, field).Result()
		},
		zScore: func(key, member string) (float64, error) {
			return conn.ZScore(ctx, key, member).Result()
		},
	}
	ops, err := planRedisMutations(table, changes, resolver)
	if err != nil {
		return 0, err
	}

	var affected int64
	listDeletes := make(map[string][]int64)
	var listDeleteKeys []string

	for _, m := range ops {
		switch m.op {
		case redisOpHSet:
			if err := conn.HSet(ctx, m.key, m.field, m.value).Err(); err != nil {
				return affected, fmt.Errorf("HSET failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpHashRename:
			if _, err := conn.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
				pipe.HSet(ctx, m.key, m.field, m.value)
				pipe.HDel(ctx, m.key, m.oldField)
				return nil
			}); err != nil {
				return affected, fmt.Errorf("HSET/HDEL failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpHDel:
			n, err := conn.HDel(ctx, m.key, m.field).Result()
			if err != nil {
				return affected, fmt.Errorf("HDEL failed on %q: %w", m.key, err)
			}
			affected += n
		case redisOpLSet:
			if err := conn.LSet(ctx, m.key, m.index, m.value).Err(); err != nil {
				return affected, fmt.Errorf("LSET failed on %q[%d]: %w", m.key, m.index, err)
			}
			affected++
		case redisOpRPush:
			if err := conn.RPush(ctx, m.key, m.value).Err(); err != nil {
				return affected, fmt.Errorf("RPUSH failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpListDelete:
			if _, exists := listDeletes[m.key]; !exists {
				listDeleteKeys = append(listDeleteKeys, m.key)
			}
			listDeletes[m.key] = append(listDeletes[m.key], m.index)
		case redisOpZAdd:
			if err := conn.ZAdd(ctx, m.key, redis.Z{Score: m.score, Member: m.member}).Err(); err != nil {
				return affected, fmt.Errorf("ZADD failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpZSetRename:
			if _, err := conn.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
				pipe.ZRem(ctx, m.key, m.oldMember)
				pipe.ZAdd(ctx, m.key, redis.Z{Score: m.score, Member: m.member})
				return nil
			}); err != nil {
				return affected, fmt.Errorf("ZREM/ZADD failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpZRem:
			n, err := conn.ZRem(ctx, m.key, m.member).Result()
			if err != nil {
				return affected, fmt.Errorf("ZREM failed on %q: %w", m.key, err)
			}
			affected += n
		case redisOpSAdd:
			if err := conn.SAdd(ctx, m.key, m.member).Err(); err != nil {
				return affected, fmt.Errorf("SADD failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpSetRename:
			if _, err := conn.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
				pipe.SRem(ctx, m.key, m.oldMember)
				pipe.SAdd(ctx, m.key, m.member)
				return nil
			}); err != nil {
				return affected, fmt.Errorf("SREM/SADD failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpSRem:
			n, err := conn.SRem(ctx, m.key, m.member).Result()
			if err != nil {
				return affected, fmt.Errorf("SREM failed on %q: %w", m.key, err)
			}
			affected += n
		case redisOpJSONSet:
			if err := conn.Do(ctx, "JSON.SET", m.key, m.path, m.value).Err(); err != nil {
				return affected, fmt.Errorf("JSON.SET failed on %q (%s): %w", m.key, m.path, err)
			}
			affected++
		case redisOpJSONDel:
			n, err := conn.Do(ctx, "JSON.DEL", m.key, m.path).Int64()
			if err != nil && err != redis.Nil {
				return affected, fmt.Errorf("JSON.DEL failed on %q (%s): %w", m.key, m.path, err)
			}
			affected += n
		case redisOpXAdd:
			if err := conn.XAdd(ctx, &redis.XAddArgs{
				Stream: m.key,
				ID:     m.streamID,
				Values: m.fieldsMap,
			}).Err(); err != nil {
				return affected, fmt.Errorf("XADD failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpXDel:
			n, err := conn.XDel(ctx, m.key, m.streamID).Result()
			if err != nil {
				return affected, fmt.Errorf("XDEL failed on %q: %w", m.key, err)
			}
			affected += n
		case redisOpSet:
			if err := conn.Set(ctx, m.key, m.value, m.ttl).Err(); err != nil {
				return affected, fmt.Errorf("SET failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpPersist:
			if err := conn.Persist(ctx, m.key).Err(); err != nil {
				return affected, fmt.Errorf("PERSIST failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpExpire:
			if err := conn.PExpire(ctx, m.key, m.ttl).Err(); err != nil {
				return affected, fmt.Errorf("PEXPIRE failed on %q: %w", m.key, err)
			}
			affected++
		case redisOpDel:
			n, err := conn.Del(ctx, m.key).Result()
			if err != nil {
				return affected, fmt.Errorf("DEL failed on %q: %w", m.key, err)
			}
			affected += n
		}
	}

	// Execute list deletions sorted by descending index so earlier removals
	// never shift subsequent indices, using an atomic Lua script.
	for _, key := range listDeleteKeys {
		indices := listDeletes[key]
		sort.Slice(indices, func(i, j int) bool { return indices[i] > indices[j] })
		for _, idx := range indices {
			n, err := deleteListIndexAtomic(ctx, conn, key, idx)
			if err != nil {
				return affected, err
			}
			affected += n
		}
	}
	return affected, nil
}

