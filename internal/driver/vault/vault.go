package vault

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	"github.com/kodahq-cloud/db/internal/store"
)

// VaultDriver is a simple internal key-value database stored inside koda-db's
// local SQLite database. A vault connection holds named tables, and each table
// holds encrypted key-value pairs (AES-256-GCM + AAD at rest, E2E encrypted on sync).
type VaultDriver struct {
	store        *store.LocalStore
	connectionID string
	readOnly     bool
	onChange     func()
}

// NewVaultDriver creates a VaultDriver bound to a specific connection ID in LocalStore.
func NewVaultDriver(s *store.LocalStore, connectionID, _ string, readOnly bool, onChange func()) (*VaultDriver, error) {
	if s == nil {
		return nil, errors.New("vault driver requires an initialized local store")
	}
	if strings.TrimSpace(connectionID) == "" {
		return nil, errors.New("vault driver requires a connection id")
	}
	return &VaultDriver{
		store:        s,
		connectionID: connectionID,
		readOnly:     readOnly,
		onChange:     onChange,
	}, nil
}

func (v *VaultDriver) notifyChange() {
	if v.onChange != nil {
		v.onChange()
	}
}

func (v *VaultDriver) checkWritable() error {
	if v.readOnly {
		return errors.New("connection is read-only")
	}
	return nil
}

func (v *VaultDriver) Ping(ctx context.Context) error {
	if v.store == nil || v.store.DB() == nil {
		return errors.New("vault store unavailable")
	}
	return v.store.DB().PingContext(ctx)
}

func (v *VaultDriver) Close() error {
	// Does not close the shared LocalStore.
	return nil
}

func (v *VaultDriver) ServerInfo(_ context.Context) (*driver.ServerInfo, error) {
	return &driver.ServerInfo{
		Flavor:  "Koda Vault (AES-256-GCM)",
		Version: "1.0.0",
		Major:   1,
		Minor:   0,
		Patch:   0,
	}, nil
}

func (v *VaultDriver) ListDatabases(_ context.Context) ([]string, error) {
	return []string{"main"}, nil
}

func (v *VaultDriver) ListSchemas(_ context.Context, _ string) ([]string, error) {
	return []string{"main"}, nil
}

func formatBytesPretty(n int64) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	if n < 1024*1024 {
		return fmt.Sprintf("%.1f KB", float64(n)/1024.0)
	}
	return fmt.Sprintf("%.2f MB", float64(n)/(1024.0*1024.0))
}

func (v *VaultDriver) ListObjects(ctx context.Context, _, _ string) ([]driver.ObjectSummary, error) {
	tables, err := v.store.ListVaultTables(ctx, v.connectionID)
	if err != nil {
		return nil, err
	}
	objs := make([]driver.ObjectSummary, 0, len(tables))
	for _, tb := range tables {
		total := uint64(tb.TotalBytes)
		objs = append(objs, driver.ObjectSummary{
			Schema:      "main",
			Name:        tb.Name,
			Type:        "table",
			RowEstimate: tb.EntryCount,
			SizePretty:  formatBytesPretty(tb.TotalBytes),
			TotalBytes:  &total,
			Comment:     "Encrypted key-value table",
		})
	}
	return objs, nil
}

func (v *VaultDriver) GetTableStructure(_ context.Context, _, _, table string) (*driver.TableStructure, error) {
	cols := []driver.ColumnMeta{
		{Name: "key", DataType: "text", RawType: "string", IsPrimaryKey: true},
		{Name: "value", DataType: "text", RawType: "string"},
	}
	return &driver.TableStructure{
		Schema:      "main",
		Name:        table,
		Columns:     cols,
		PrimaryKeys: []string{"key"},
		DDL:         fmt.Sprintf("CREATE TABLE %s (\n  key   TEXT PRIMARY KEY,\n  value TEXT -- encrypted with AES-256-GCM\n);", quoteIdent(table)),
	}, nil
}

func quoteIdent(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

func stripIdent(raw string) string {
	t := strings.TrimSpace(raw)
	if len(t) >= 2 && ((t[0] == '"' && t[len(t)-1] == '"') || (t[0] == '`' && t[len(t)-1] == '`') || (t[0] == '[' && t[len(t)-1] == ']')) {
		return t[1 : len(t)-1]
	}
	if strings.HasPrefix(t, "main.") {
		return stripIdent(strings.TrimPrefix(t, "main."))
	}
	return t
}

func kvColumns() []driver.ColumnMeta {
	return []driver.ColumnMeta{
		{Name: "key", DataType: "text", RawType: "string", IsPrimaryKey: true},
		{Name: "value", DataType: "text", RawType: "string"},
	}
}

func singleResult(colName string, val any) *driver.QueryResult {
	return &driver.QueryResult{
		Columns: []driver.ColumnMeta{{Name: colName, DataType: "text", RawType: "string"}},
		Rows:    [][]any{{val}},
	}
}

func (v *VaultDriver) Execute(ctx context.Context, req driver.QueryRequest) (*driver.QueryResult, error) {
	start := time.Now()
	raw := strings.TrimSpace(req.SQL)
	if raw == "" {
		return &driver.QueryResult{
			ExecutionID: req.ExecutionID,
			ElapsedMs:   time.Since(start).Milliseconds(),
		}, nil
	}

	stmts := splitCommands(raw)
	if len(stmts) == 0 {
		return &driver.QueryResult{
			ExecutionID: req.ExecutionID,
			ElapsedMs:   time.Since(start).Milliseconds(),
		}, nil
	}

	stmtResults := make([]driver.StatementResult, 0, len(stmts))
	var lastRes *driver.QueryResult
	for _, stmt := range stmts {
		res, err := v.execStatement(ctx, req, stmt)
		if err != nil {
			stmtResults = append(stmtResults, driver.StatementResult{
				SQL:   stmt,
				Error: err.Error(),
			})
			lastRes = &driver.QueryResult{
				ExecutionID: req.ExecutionID,
				Error:       err.Error(),
			}
			break
		}
		stmtResults = append(stmtResults, driver.StatementResult{
			SQL:          stmt,
			Columns:      res.Columns,
			Rows:         res.Rows,
			RowsAffected: res.RowsAffected,
			HasMore:      res.HasMore,
		})
		lastRes = res
		lastRes.ExecutionID = req.ExecutionID
	}

	if lastRes == nil {
		lastRes = &driver.QueryResult{ExecutionID: req.ExecutionID}
	}
	if len(stmtResults) > 1 {
		lastRes.Results = stmtResults
	}
	lastRes.ElapsedMs = time.Since(start).Milliseconds()
	return lastRes, nil
}

func (v *VaultDriver) execStatement(ctx context.Context, req driver.QueryRequest, stmt string) (*driver.QueryResult, error) {
	upper := strings.ToUpper(strings.TrimSpace(stmt))

	// SELECT * FROM <table> / SELECT COUNT(*) FROM <table>
	if strings.HasPrefix(upper, "SELECT ") && strings.Contains(upper, " FROM ") {
		return v.execSelect(ctx, req, stmt)
	}

	tokens, err := tokenize(stmt)
	if err != nil {
		return nil, err
	}
	if len(tokens) == 0 {
		return &driver.QueryResult{}, nil
	}

	cmd := strings.ToUpper(tokens[0])
	args := tokens[1:]

	defaultTable := stripIdent(req.Schema)
	if defaultTable == "main" {
		defaultTable = ""
	}

	switch cmd {
	case "PING":
		return singleResult("result", "PONG"), nil

	case "HELP":
		return &driver.QueryResult{
			Columns: []driver.ColumnMeta{
				{Name: "command", DataType: "text", RawType: "string"},
				{Name: "usage", DataType: "text", RawType: "string"},
			},
			Rows: [][]any{
				{"CREATE TABLE", "CREATE TABLE [IF NOT EXISTS] <table>"},
				{"DROP TABLE", "DROP TABLE [IF EXISTS] <table>"},
				{"SHOW TABLES", "SHOW TABLES"},
				{"SET", "SET <table> <key> <value>"},
				{"GET", "GET <table> <key>"},
				{"DEL", "DEL <table> <key>"},
				{"KEYS", "KEYS <table>"},
				{"SELECT", "SELECT * FROM <table>"},
			},
		}, nil

	case "TABLES":
		return v.execShowTables(ctx)

	case "SHOW":
		if len(args) >= 1 && strings.EqualFold(args[0], "TABLES") {
			return v.execShowTables(ctx)
		}
		return nil, fmt.Errorf("unsupported SHOW command: %s", stmt)

	case "CREATE":
		if err := v.checkWritable(); err != nil {
			return nil, err
		}
		if len(args) < 2 || !strings.EqualFold(args[0], "TABLE") {
			return nil, errors.New("usage: CREATE TABLE [IF NOT EXISTS] <table>")
		}
		idx := 1
		if len(args) >= 5 && strings.EqualFold(args[1], "IF") && strings.EqualFold(args[2], "NOT") && strings.EqualFold(args[3], "EXISTS") {
			idx = 4
		}
		tableName := stripIdent(strings.TrimSuffix(args[idx], "("))
		if tableName == "" {
			return nil, errors.New("table name is required")
		}
		v.store.LockVault()
		defer v.store.UnlockVault()
		if _, err := v.store.CreateVaultTable(ctx, v.connectionID, tableName); err != nil {
			return nil, err
		}
		v.notifyChange()
		res := singleResult("result", "OK")
		res.RowsAffected = 1
		return res, nil

	case "DROP":
		if err := v.checkWritable(); err != nil {
			return nil, err
		}
		if len(args) < 2 || !strings.EqualFold(args[0], "TABLE") {
			return nil, errors.New("usage: DROP TABLE [IF EXISTS] <table>")
		}
		idx := 1
		ifExists := false
		if len(args) >= 4 && strings.EqualFold(args[1], "IF") && strings.EqualFold(args[2], "EXISTS") {
			ifExists = true
			idx = 3
		}
		tableName := stripIdent(args[idx])
		v.store.LockVault()
		defer v.store.UnlockVault()
		dropped, err := v.store.DropVaultTable(ctx, v.connectionID, tableName)
		if err != nil {
			return nil, err
		}
		if !dropped && !ifExists {
			return nil, fmt.Errorf("vault table %q does not exist", tableName)
		}
		if dropped {
			v.notifyChange()
		}
		res := singleResult("result", "OK")
		if dropped {
			res.RowsAffected = 1
		}
		return res, nil

	case "SET":
		if err := v.checkWritable(); err != nil {
			return nil, err
		}
		// SET <table> <key> <value> OR SET <key> <value> (when active table is selected)
		var tableName, key, val string
		if len(args) == 3 {
			tableName, key, val = stripIdent(args[0]), args[1], args[2]
		} else if len(args) == 2 && defaultTable != "" {
			tableName, key, val = defaultTable, args[0], args[1]
		} else {
			return nil, errors.New("usage: SET [table] <key> <value>")
		}
		v.store.LockVault()
		defer v.store.UnlockVault()
		if err := v.store.SetVaultEntry(ctx, store.VaultEntry{
			ConnectionID: v.connectionID,
			TableName:    tableName,
			Key:          key,
			Value:        val,
		}); err != nil {
			return nil, err
		}
		v.notifyChange()
		res := singleResult("result", "OK")
		res.RowsAffected = 1
		return res, nil

	case "GET":
		// GET <table> <key> OR GET <key> (when active table is selected)
		var tableName, key string
		if len(args) == 2 {
			tableName, key = stripIdent(args[0]), args[1]
		} else if len(args) == 1 && defaultTable != "" {
			tableName, key = defaultTable, args[0]
		} else {
			return nil, errors.New("usage: GET [table] <key>")
		}
		entry, err := v.store.GetVaultEntry(ctx, v.connectionID, tableName, key)
		if err != nil {
			return nil, err
		}
		if entry == nil {
			return singleResult("value", nil), nil
		}
		return singleResult("value", entry.Value), nil

	case "RENAME":
		if err := v.checkWritable(); err != nil {
			return nil, err
		}
		// RENAME <table> <oldKey> <newKey> OR RENAME <oldKey> <newKey>
		var tableName, oldKey, newKey string
		if len(args) == 3 {
			tableName, oldKey, newKey = stripIdent(args[0]), args[1], args[2]
		} else if len(args) == 2 && defaultTable != "" {
			tableName, oldKey, newKey = defaultTable, args[0], args[1]
		} else {
			return nil, errors.New("usage: RENAME [table] <oldKey> <newKey>")
		}
		v.store.LockVault()
		defer v.store.UnlockVault()
		if err := v.store.RenameVaultEntry(ctx, v.connectionID, tableName, oldKey, newKey); err != nil {
			return nil, err
		}
		v.notifyChange()
		res := singleResult("result", "OK")
		res.RowsAffected = 1
		return res, nil

	case "REORDER":
		if err := v.checkWritable(); err != nil {
			return nil, err
		}
		// REORDER <table> <key1> <key2> ...
		if len(args) < 2 {
			return nil, errors.New("usage: REORDER <table> <key1> [key2 ...]")
		}
		tableName := stripIdent(args[0])
		v.store.LockVault()
		defer v.store.UnlockVault()
		if err := v.store.ReorderVaultEntries(ctx, v.connectionID, tableName, args[1:]); err != nil {
			return nil, err
		}
		v.notifyChange()
		res := singleResult("result", "OK")
		res.RowsAffected = int64(len(args) - 1)
		return res, nil

	case "DEL":
		if err := v.checkWritable(); err != nil {
			return nil, err
		}
		// DEL <table> <key> [key ...] OR DEL <key> (when active table is selected)
		var tableName string
		var keys []string
		if len(args) >= 2 {
			tableName = stripIdent(args[0])
			keys = args[1:]
		} else if len(args) == 1 && defaultTable != "" {
			tableName = defaultTable
			keys = args
		} else {
			return nil, errors.New("usage: DEL [table] <key> [key ...]")
		}
		v.store.LockVault()
		defer v.store.UnlockVault()
		var deleted int64
		for _, k := range keys {
			ok, err := v.store.DeleteVaultEntry(ctx, v.connectionID, tableName, k)
			if err != nil {
				return nil, err
			}
			if ok {
				deleted++
			}
		}
		if deleted > 0 {
			v.notifyChange()
		}
		res := singleResult("deleted", deleted)
		res.RowsAffected = deleted
		return res, nil

	case "KEYS":
		tableName := defaultTable
		if len(args) >= 1 {
			tableName = stripIdent(args[0])
		}
		entries, err := v.store.ListVaultEntries(ctx, v.connectionID, tableName, false)
		if err != nil {
			return nil, err
		}
		rows := make([][]any, 0, len(entries))
		for _, e := range entries {
			rows = append(rows, []any{e.TableName, e.Key})
		}
		return &driver.QueryResult{
			Columns: []driver.ColumnMeta{
				{Name: "table", DataType: "text", RawType: "string"},
				{Name: "key", DataType: "text", RawType: "string"},
			},
			Rows: rows,
		}, nil

	default:
		return nil, fmt.Errorf("unknown vault command: %s (type HELP for commands)", cmd)
	}
}

func (v *VaultDriver) execShowTables(ctx context.Context) (*driver.QueryResult, error) {
	tables, err := v.store.ListVaultTables(ctx, v.connectionID)
	if err != nil {
		return nil, err
	}
	rows := make([][]any, 0, len(tables))
	for _, tb := range tables {
		rows = append(rows, []any{tb.Name, tb.EntryCount})
	}
	return &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "table", DataType: "text", RawType: "string"},
			{Name: "keys", DataType: "int64", RawType: "number"},
		},
		Rows: rows,
	}, nil
}

func (v *VaultDriver) execSelect(ctx context.Context, req driver.QueryRequest, raw string) (*driver.QueryResult, error) {
	upper := strings.ToUpper(raw)
	fromIdx := strings.Index(upper, " FROM ")
	if fromIdx < 0 {
		return nil, errors.New("invalid SELECT query")
	}
	afterFrom := strings.TrimSpace(raw[fromIdx+len(" FROM "):])
	// Take first token after FROM as the table name (ignoring WHERE/ORDER/LIMIT clauses).
	parts := strings.Fields(afterFrom)
	if len(parts) == 0 {
		return nil, errors.New("missing table name in SELECT query")
	}
	tableName := stripIdent(parts[0])
	if tableName == "" {
		return nil, errors.New("missing table name in SELECT query")
	}

	entries, err := v.store.ListVaultEntries(ctx, v.connectionID, tableName, true)
	if err != nil {
		return nil, err
	}

	if strings.Contains(upper[:fromIdx], "COUNT(*)") {
		return &driver.QueryResult{
			Columns: []driver.ColumnMeta{{Name: "count", DataType: "int64", RawType: "number"}},
			Rows:    [][]any{{len(entries)}},
		}, nil
	}

	offset := req.Offset
	if offset < 0 {
		offset = 0
	}
	hasMore := false
	if offset >= len(entries) {
		entries = nil
	} else {
		entries = entries[offset:]
		if req.Limit > 0 && len(entries) > req.Limit {
			entries = entries[:req.Limit]
			hasMore = true
		}
	}

	rows := make([][]any, 0, len(entries))
	for _, e := range entries {
		rows = append(rows, []any{e.Key, e.Value})
	}

	return &driver.QueryResult{
		Columns:      kvColumns(),
		Rows:         rows,
		HasMore:      hasMore,
		IsEditable:   !v.readOnly,
		SourceSchema: "main",
		SourceTable:  tableName,
		PrimaryKeys:  []string{"key"},
	}, nil
}

func (v *VaultDriver) ApplyChanges(ctx context.Context, _, _, table string, changes []driver.RowChange) (int64, error) {
	if err := v.checkWritable(); err != nil {
		return 0, err
	}
	tableName := stripIdent(table)
	if tableName == "" {
		return 0, errors.New("table name is required")
	}

	v.store.LockVault()
	defer v.store.UnlockVault()

	var affected int64
	for _, ch := range changes {
		pkKey, _ := ch.PrimaryKey["key"].(string)
		switch strings.ToLower(ch.Type) {
		case "delete":
			if pkKey == "" {
				continue
			}
			ok, err := v.store.DeleteVaultEntry(ctx, v.connectionID, tableName, pkKey)
			if err != nil {
				return affected, err
			}
			if ok {
				affected++
			}
		case "insert", "update":
			key := pkKey
			if k, ok := ch.Changes["key"].(string); ok && k != "" {
				key = k
			}
			if key == "" {
				continue
			}
			val := ""
			if ch.Type == "update" && pkKey != "" {
				if existing, err := v.store.GetVaultEntry(ctx, v.connectionID, tableName, pkKey); err == nil && existing != nil {
					val = existing.Value
				}
			}
			if rawVal, ok := ch.Changes["value"]; ok && rawVal != nil {
				val = fmt.Sprint(rawVal)
			}
			if pkKey != "" && pkKey != key && ch.Type == "update" {
				_, _ = v.store.DeleteVaultEntry(ctx, v.connectionID, tableName, pkKey)
			}
			if err := v.store.SetVaultEntry(ctx, store.VaultEntry{
				ConnectionID: v.connectionID,
				TableName:    tableName,
				Key:          key,
				Value:        val,
			}); err != nil {
				return affected, err
			}
			affected++
		}
	}
	if affected > 0 {
		v.notifyChange()
	}
	return affected, nil
}

func (v *VaultDriver) GenerateDMLPreview(_, _, table string, changes []driver.RowChange) ([]string, error) {
	tableName := stripIdent(table)
	out := make([]string, 0, len(changes))
	for _, ch := range changes {
		pkKey, _ := ch.PrimaryKey["key"].(string)
		switch strings.ToLower(ch.Type) {
		case "delete":
			out = append(out, fmt.Sprintf("DEL %q %q", tableName, pkKey))
		case "insert", "update":
			key := pkKey
			if k, ok := ch.Changes["key"].(string); ok && k != "" {
				key = k
			}
			out = append(out, fmt.Sprintf("SET %q %q <encrypted>", tableName, key))
		}
	}
	return out, nil
}

func splitCommands(raw string) []string {
	var out []string
	var cur strings.Builder
	inSingle := false
	inDouble := false
	escaped := false

	for i := 0; i < len(raw); i++ {
		c := raw[i]
		if escaped {
			cur.WriteByte(c)
			escaped = false
			continue
		}
		if c == '\\' && (inSingle || inDouble) {
			cur.WriteByte(c)
			escaped = true
			continue
		}
		if c == '\'' && !inDouble {
			inSingle = !inSingle
			cur.WriteByte(c)
			continue
		}
		if c == '"' && !inSingle {
			inDouble = !inDouble
			cur.WriteByte(c)
			continue
		}
		if (c == '\n' || c == ';') && !inSingle && !inDouble {
			if s := strings.TrimSpace(cur.String()); s != "" {
				out = append(out, s)
			}
			cur.Reset()
			continue
		}
		cur.WriteByte(c)
	}
	if s := strings.TrimSpace(cur.String()); s != "" {
		out = append(out, s)
	}
	return out
}

func tokenize(line string) ([]string, error) {
	var tokens []string
	var cur strings.Builder
	inSingle := false
	inDouble := false
	escaped := false
	hasToken := false

	for i := 0; i < len(line); i++ {
		c := line[i]
		if escaped {
			switch c {
			case 'n':
				cur.WriteByte('\n')
			case 'r':
				cur.WriteByte('\r')
			case 't':
				cur.WriteByte('\t')
			default:
				cur.WriteByte(c)
			}
			escaped = false
			hasToken = true
			continue
		}
		if c == '\\' && !inSingle {
			escaped = true
			continue
		}
		if c == '\'' && !inDouble {
			inSingle = !inSingle
			hasToken = true
			continue
		}
		if c == '"' && !inSingle {
			inDouble = !inDouble
			hasToken = true
			continue
		}
		if (c == ' ' || c == '\t' || c == '\r') && !inSingle && !inDouble {
			if hasToken {
				tokens = append(tokens, cur.String())
				cur.Reset()
				hasToken = false
			}
			continue
		}
		cur.WriteByte(c)
		hasToken = true
	}
	if inSingle || inDouble {
		return nil, errors.New("unterminated quote in command")
	}
	if hasToken {
		tokens = append(tokens, cur.String())
	}
	return tokens, nil
}
