package oracle

import (
	"context"
	"database/sql"
	sqldriver "database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/kodahq-cloud/db/internal/driver"
	go_ora "github.com/sijms/go-ora/v2"
)

func TestQuoteIdentAndQualifiedName(t *testing.T) {
	if got := quoteIdent(`EMPLOYEES`); got != `"EMPLOYEES"` {
		t.Fatalf("quoteIdent = %q, want %q", got, `"EMPLOYEES"`)
	}
	if got := quoteIdent(`weird"name`); got != `"weird""name"` {
		t.Fatalf("quoteIdent escape = %q, want %q", got, `"weird""name"`)
	}
	if got := qualifiedName("HR", "EMPLOYEES"); got != `"HR"."EMPLOYEES"` {
		t.Fatalf("qualifiedName = %q, want %q", got, `"HR"."EMPLOYEES"`)
	}
	if got := qualifiedName("", "EMPLOYEES"); got != `"EMPLOYEES"` {
		t.Fatalf("qualifiedName no schema = %q, want %q", got, `"EMPLOYEES"`)
	}
}

func TestFormatOracleType(t *testing.T) {
	tests := []struct {
		name     string
		dataType string
		dataLen  sql.NullInt64
		charLen  sql.NullInt64
		numPrec  sql.NullInt64
		numScale sql.NullInt64
		want     string
	}{
		{
			name:     "varchar2",
			dataType: "VARCHAR2",
			charLen:  sql.NullInt64{Int64: 100, Valid: true},
			want:     "VARCHAR2(100)",
		},
		{
			name:     "number_with_scale",
			dataType: "NUMBER",
			numPrec:  sql.NullInt64{Int64: 10, Valid: true},
			numScale: sql.NullInt64{Int64: 2, Valid: true},
			want:     "NUMBER(10,2)",
		},
		{
			name:     "number_integer",
			dataType: "NUMBER",
			numPrec:  sql.NullInt64{Int64: 19, Valid: true},
			numScale: sql.NullInt64{Int64: 0, Valid: true},
			want:     "NUMBER(19)",
		},
		{
			name:     "date",
			dataType: "DATE",
			want:     "DATE",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := formatOracleType(tc.dataType, tc.dataLen, tc.charLen, tc.numPrec, tc.numScale)
			if got != tc.want {
				t.Fatalf("formatOracleType = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestGenerateDMLPreview(t *testing.T) {
	drv := &OracleDriver{}
	stmts, err := drv.GenerateDMLPreview("ORCL", "HR", "EMPLOYEES", []driver.RowChange{
		{
			Type:    "insert",
			Changes: map[string]any{"ID": 1, "NAME": "O'Reilly"},
		},
		{
			Type:       "update",
			PrimaryKey: map[string]any{"ID": 1},
			Changes:    map[string]any{"ACTIVE": true},
		},
		{
			Type:       "delete",
			PrimaryKey: map[string]any{"ID": 1},
		},
	})
	if err != nil {
		t.Fatalf("GenerateDMLPreview error: %v", err)
	}
	if len(stmts) != 3 {
		t.Fatalf("expected 3 statements, got %d", len(stmts))
	}
	if stmts[0] != `INSERT INTO "HR"."EMPLOYEES" ("ID", "NAME") VALUES (1, 'O''Reilly');` {
		t.Fatalf("unexpected insert: %s", stmts[0])
	}
	if stmts[1] != `UPDATE "HR"."EMPLOYEES" SET "ACTIVE" = 1 WHERE "ID" = 1;` {
		t.Fatalf("unexpected update: %s", stmts[1])
	}
	if stmts[2] != `DELETE FROM "HR"."EMPLOYEES" WHERE "ID" = 1;` {
		t.Fatalf("unexpected delete: %s", stmts[2])
	}
}

func TestGenerateOracleDDL(t *testing.T) {
	structure := &driver.TableStructure{
		Schema: "HR",
		Name:   "EMPLOYEES",
		Columns: []driver.ColumnMeta{
			{Name: "ID", DataType: "NUMBER(10)", IsNullable: false, IsAutoIncr: true},
			{Name: "EMAIL", DataType: "VARCHAR2(255)", IsNullable: false},
		},
		PrimaryKeys: []string{"ID"},
		Indexes: []driver.IndexMeta{
			{Name: "IDX_EMAIL", Columns: []string{"EMAIL"}, IsUnique: true},
		},
	}

	ddl := generateOracleDDL("HR", "EMPLOYEES", structure)
	if !strings.Contains(ddl, `CREATE TABLE "HR"."EMPLOYEES"`) {
		t.Fatalf("missing CREATE TABLE in DDL: %s", ddl)
	}
	if !strings.Contains(ddl, `"ID" NUMBER(10) GENERATED ALWAYS AS IDENTITY NOT NULL`) {
		t.Fatalf("missing identity column in DDL: %s", ddl)
	}
	if !strings.Contains(ddl, `CREATE UNIQUE INDEX "IDX_EMAIL" ON "HR"."EMPLOYEES" ("EMAIL");`) {
		t.Fatalf("missing unique index in DDL: %s", ddl)
	}
}

func TestTrackAndCancelExecution(t *testing.T) {
	drv := &OracleDriver{}

	// 1. TrackExecution registers and untrack removes.
	untrackManual := drv.TrackExecution("exec-manual", "tab-1")
	drv.execMu.Lock()
	_, exists := drv.activeExecs["exec-manual"]
	drv.execMu.Unlock()
	if !exists {
		t.Fatalf("expected exec-manual to be registered in activeExecs")
	}
	// Manual tracking has no cancel func, so CancelExecution returns false, nil to let caller cancel ctx.
	handled, err := drv.CancelExecution("exec-manual")
	if err != nil || handled {
		t.Fatalf("expected (false, nil) for manual TrackExecution without cancelFn, got (%v, %v)", handled, err)
	}
	untrackManual()
	drv.execMu.Lock()
	_, exists = drv.activeExecs["exec-manual"]
	drv.execMu.Unlock()
	if exists {
		t.Fatalf("expected exec-manual to be removed after untrack")
	}

	// 2. registerExecution with cancelFn invokes cancel exactly once and cleans up.
	var cancelCount atomic.Int32
	_, cancelFn := context.WithCancel(context.Background())
	wrappedCancel := func() {
		cancelCount.Add(1)
		cancelFn()
	}

	untrack := drv.registerExecution("exec-1", "tab-2", 0, 0, wrappedCancel)
	handled, err = drv.CancelExecution("exec-1")
	if err != nil || !handled {
		t.Fatalf("expected (true, nil), got (%v, %v)", handled, err)
	}
	// Second cancel must not invoke cancelFn again.
	handled2, err2 := drv.CancelExecution("exec-1")
	if err2 != nil || !handled2 {
		t.Fatalf("expected (true, nil) on second cancel, got (%v, %v)", handled2, err2)
	}
	if got := cancelCount.Load(); got != 1 {
		t.Fatalf("expected cancelFn to be called once, got %d", got)
	}
	untrack()
	untrack() // idempotent

	drv.execMu.Lock()
	_, exists = drv.activeExecs["exec-1"]
	drv.execMu.Unlock()
	if exists {
		t.Fatalf("expected exec-1 to be removed after untrack")
	}

	// 3. Unknown execution ID returns (false, nil).
	handled, err = drv.CancelExecution("does-not-exist")
	if err != nil || handled {
		t.Fatalf("expected (false, nil) for unknown execution, got (%v, %v)", handled, err)
	}
}

func TestOracleDriverSeparateMetadataAndTabPools(t *testing.T) {
	drv, err := NewOracleDriverWithOptions("oracle://user:pass@localhost:1521/ORCL", "ORCL", false)
	if err != nil {
		t.Fatalf("NewOracleDriverWithOptions error: %v", err)
	}
	defer drv.Close()

	if drv.db == nil || drv.tabDB == nil {
		t.Fatalf("expected both db and tabDB pools to be initialized")
	}
	if drv.db == drv.tabDB {
		t.Fatalf("expected metadata db and tabDB to be separate *sql.DB pools")
	}
	if got := drv.db.Stats().MaxOpenConnections; got < 10 {
		t.Fatalf("expected metadata pool MaxOpenConnections >= 10, got %d", got)
	}
	if got := drv.tabDB.Stats().MaxOpenConnections; got < 32 {
		t.Fatalf("expected tabDB pool MaxOpenConnections >= 32, got %d", got)
	}
}

type fakeQueryResult struct {
	cols     []string
	rows     [][]sqldriver.Value
	queryErr error
	rowsErr  error
}

type fakeQueryHandler func(query string, args []sqldriver.NamedValue) fakeQueryResult

type fakeConnector struct {
	handler fakeQueryHandler
}

func (c *fakeConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakeConn{handler: c.handler}, nil
}

func (c *fakeConnector) Driver() sqldriver.Driver { return nil }

type fakeConn struct {
	handler fakeQueryHandler
}

func (c *fakeConn) Prepare(string) (sqldriver.Stmt, error) {
	return nil, errors.New("not implemented")
}
func (c *fakeConn) Close() error              { return nil }
func (c *fakeConn) Begin() (sqldriver.Tx, error) { return nil, errors.New("not implemented") }

func (c *fakeConn) QueryContext(_ context.Context, query string, args []sqldriver.NamedValue) (sqldriver.Rows, error) {
	res := c.handler(query, args)
	if res.queryErr != nil {
		return nil, res.queryErr
	}
	return &fakeRows{
		cols:    res.cols,
		rows:    res.rows,
		rowsErr: res.rowsErr,
	}, nil
}

type fakeRows struct {
	cols    []string
	rows    [][]sqldriver.Value
	idx     int
	rowsErr error
}

func (r *fakeRows) Columns() []string { return r.cols }
func (r *fakeRows) Close() error      { return nil }
func (r *fakeRows) Next(dest []sqldriver.Value) error {
	if r.idx >= len(r.rows) {
		if r.rowsErr != nil {
			return r.rowsErr
		}
		return io.EOF
	}
	copy(dest, r.rows[r.idx])
	r.idx++
	return nil
}

func newTestOracleDriver(t *testing.T, handler fakeQueryHandler) *OracleDriver {
	t.Helper()
	db := sql.OpenDB(&fakeConnector{handler: handler})
	t.Cleanup(func() { _ = db.Close() })
	return &OracleDriver{db: db}
}

func TestListObjects_SuccessAndRecycleBinFilter(t *testing.T) {
	var seenTableQuery string
	drv := newTestOracleDriver(t, func(query string, _ []sqldriver.NamedValue) fakeQueryResult {
		switch {
		case strings.Contains(query, "FROM ALL_TABLES"):
			seenTableQuery = query
			return fakeQueryResult{
				cols: []string{"OWNER", "TABLE_NAME", "NUM_ROWS"},
				rows: [][]sqldriver.Value{{"HR", "EMPLOYEES", int64(42)}},
			}
		case strings.Contains(query, "FROM ALL_VIEWS"):
			return fakeQueryResult{
				cols: []string{"OWNER", "VIEW_NAME"},
				rows: [][]sqldriver.Value{{"HR", "EMP_VIEW"}},
			}
		case strings.Contains(query, "FROM ALL_MVIEWS"):
			return fakeQueryResult{
				cols: []string{"OWNER", "MVIEW_NAME"},
				rows: [][]sqldriver.Value{{"HR", "EMP_MV"}},
			}
		case strings.Contains(query, "FROM ALL_OBJECTS"):
			return fakeQueryResult{
				cols: []string{"OWNER", "OBJECT_NAME", "OBJECT_TYPE"},
				rows: [][]sqldriver.Value{
					{"HR", "CALC_BONUS", "FUNCTION"},
					{"HR", "EMP_PKG", "PACKAGE"},
					{"HR", "EMP_PKG", "PACKAGE BODY"},
					{"HR", "LOG_EMP", "PROCEDURE"},
				},
			}
		case strings.Contains(query, "FROM ALL_SYNONYMS"):
			return fakeQueryResult{
				cols: []string{"OWNER", "SYNONYM_NAME", "TABLE_OWNER", "TABLE_NAME", "DB_LINK"},
				rows: [][]sqldriver.Value{
					{"HR", "EMP_SYN", "HR", "EMPLOYEES", ""},
					{"HR", "REMOTE_EMP", "SCOTT", "EMP", "PROD_LINK"},
				},
			}
		case strings.Contains(query, "FROM ALL_DB_LINKS"):
			return fakeQueryResult{
				cols: []string{"OWNER", "DB_LINK", "HOST"},
				rows: [][]sqldriver.Value{{"HR", "PROD_LINK", "db.prod.local:1521/ORCL"}},
			}
		case strings.Contains(query, "FROM ALL_SEQUENCES"):
			return fakeQueryResult{
				cols: []string{"SEQUENCE_OWNER", "SEQUENCE_NAME"},
				rows: [][]sqldriver.Value{{"HR", "EMP_SEQ"}},
			}
		case strings.Contains(query, "FROM ALL_TRIGGERS"):
			return fakeQueryResult{
				cols: []string{"OWNER", "TRIGGER_NAME", "TABLE_NAME"},
				rows: [][]sqldriver.Value{{"HR", "EMP_BI", "EMPLOYEES"}},
			}
		default:
			return fakeQueryResult{queryErr: errors.New("unexpected query: " + query)}
		}
	})

	objs, err := drv.ListObjects(context.Background(), "ORCL", "HR")
	if err != nil {
		t.Fatalf("ListObjects error: %v", err)
	}
	if !strings.Contains(seenTableQuery, "DROPPED = 'NO'") {
		t.Fatalf("expected ALL_TABLES query to filter DROPPED = 'NO', got: %s", seenTableQuery)
	}
	if len(objs) != 12 {
		t.Fatalf("expected 12 objects, got %d: %+v", len(objs), objs)
	}
	if objs[0].Type != "table" || objs[0].Name != "EMPLOYEES" || objs[0].RowEstimate != 42 {
		t.Fatalf("unexpected table object: %+v", objs[0])
	}
	if objs[3].Type != "routine" || objs[3].Name != "CALC_BONUS" || objs[3].RoutineType != "FUNCTION" {
		t.Fatalf("unexpected function routine object: %+v", objs[3])
	}
	if objs[4].Type != "routine" || objs[4].Name != "EMP_PKG" || objs[4].RoutineType != "PACKAGE" {
		t.Fatalf("unexpected package routine object: %+v", objs[4])
	}
	if objs[5].Type != "routine" || objs[5].Name != "EMP_PKG" || objs[5].RoutineType != "PACKAGE BODY" {
		t.Fatalf("unexpected package body routine object: %+v", objs[5])
	}
	if objs[6].Type != "routine" || objs[6].Name != "LOG_EMP" || objs[6].RoutineType != "PROCEDURE" {
		t.Fatalf("unexpected procedure routine object: %+v", objs[6])
	}
	if objs[7].Type != "synonym" || objs[7].Name != "EMP_SYN" || objs[7].TargetTable != "HR.EMPLOYEES" {
		t.Fatalf("unexpected local synonym object: %+v", objs[7])
	}
	if objs[8].Type != "synonym" || objs[8].Name != "REMOTE_EMP" || objs[8].TargetTable != "SCOTT.EMP@PROD_LINK" {
		t.Fatalf("unexpected remote synonym object: %+v", objs[8])
	}
	if objs[9].Type != "db_link" || objs[9].Name != "PROD_LINK" || objs[9].Comment != "db.prod.local:1521/ORCL" {
		t.Fatalf("unexpected db_link object: %+v", objs[9])
	}
	if objs[11].Type != "trigger" || objs[11].ParentTable != "EMPLOYEES" {
		t.Fatalf("unexpected trigger object: %+v", objs[11])
	}
}

func TestListObjects_QueryScanAndRowsErrors(t *testing.T) {
	baseHandler := func(query string) fakeQueryResult {
		switch {
		case strings.Contains(query, "FROM ALL_TABLES"):
			return fakeQueryResult{cols: []string{"OWNER", "TABLE_NAME", "NUM_ROWS"}}
		case strings.Contains(query, "FROM ALL_VIEWS"):
			return fakeQueryResult{cols: []string{"OWNER", "VIEW_NAME"}}
		case strings.Contains(query, "FROM ALL_MVIEWS"):
			return fakeQueryResult{cols: []string{"OWNER", "MVIEW_NAME"}}
		case strings.Contains(query, "FROM ALL_OBJECTS"):
			return fakeQueryResult{cols: []string{"OWNER", "OBJECT_NAME", "OBJECT_TYPE"}}
		case strings.Contains(query, "FROM ALL_SYNONYMS"):
			return fakeQueryResult{cols: []string{"OWNER", "SYNONYM_NAME", "TABLE_OWNER", "TABLE_NAME", "DB_LINK"}}
		case strings.Contains(query, "FROM ALL_DB_LINKS"):
			return fakeQueryResult{cols: []string{"OWNER", "DB_LINK", "HOST"}}
		case strings.Contains(query, "FROM ALL_SEQUENCES"):
			return fakeQueryResult{cols: []string{"SEQUENCE_OWNER", "SEQUENCE_NAME"}}
		case strings.Contains(query, "FROM ALL_TRIGGERS"):
			return fakeQueryResult{cols: []string{"OWNER", "TRIGGER_NAME", "TABLE_NAME"}}
		default:
			return fakeQueryResult{}
		}
	}

	tests := []struct {
		name     string
		match    string
		override fakeQueryResult
		wantErr  string
	}{
		{
			name:     "tables_query_error",
			match:    "FROM ALL_TABLES",
			override: fakeQueryResult{queryErr: errors.New("tables query failed")},
			wantErr:  "tables query failed",
		},
		{
			name:  "tables_scan_error",
			match: "FROM ALL_TABLES",
			override: fakeQueryResult{
				cols: []string{"OWNER", "TABLE_NAME", "NUM_ROWS"},
				rows: [][]sqldriver.Value{{nil, "T1", int64(1)}},
			},
			wantErr: "Scan",
		},
		{
			name:  "tables_rows_err",
			match: "FROM ALL_TABLES",
			override: fakeQueryResult{
				cols:    []string{"OWNER", "TABLE_NAME", "NUM_ROWS"},
				rowsErr: errors.New("tables stream err"),
			},
			wantErr: "tables stream err",
		},
		{
			name:     "views_query_error",
			match:    "FROM ALL_VIEWS",
			override: fakeQueryResult{queryErr: errors.New("views query failed")},
			wantErr:  "views query failed",
		},
		{
			name:  "views_scan_error",
			match: "FROM ALL_VIEWS",
			override: fakeQueryResult{
				cols: []string{"OWNER", "VIEW_NAME"},
				rows: [][]sqldriver.Value{{nil, "V1"}},
			},
			wantErr: "Scan",
		},
		{
			name:  "views_rows_err",
			match: "FROM ALL_VIEWS",
			override: fakeQueryResult{
				cols:    []string{"OWNER", "VIEW_NAME"},
				rowsErr: errors.New("views stream err"),
			},
			wantErr: "views stream err",
		},
		{
			name:     "mviews_query_error",
			match:    "FROM ALL_MVIEWS",
			override: fakeQueryResult{queryErr: errors.New("mviews query failed")},
			wantErr:  "mviews query failed",
		},
		{
			name:  "mviews_rows_err",
			match: "FROM ALL_MVIEWS",
			override: fakeQueryResult{
				cols:    []string{"OWNER", "MVIEW_NAME"},
				rowsErr: errors.New("mviews stream err"),
			},
			wantErr: "mviews stream err",
		},
		{
			name:     "routines_query_error",
			match:    "FROM ALL_OBJECTS",
			override: fakeQueryResult{queryErr: errors.New("routines query failed")},
			wantErr:  "routines query failed",
		},
		{
			name:  "routines_rows_err",
			match: "FROM ALL_OBJECTS",
			override: fakeQueryResult{
				cols:    []string{"OWNER", "OBJECT_NAME", "OBJECT_TYPE"},
				rowsErr: errors.New("routines stream err"),
			},
			wantErr: "routines stream err",
		},
		{
			name:     "synonyms_query_error",
			match:    "FROM ALL_SYNONYMS",
			override: fakeQueryResult{queryErr: errors.New("synonyms query failed")},
			wantErr:  "synonyms query failed",
		},
		{
			name:     "dblinks_query_error",
			match:    "FROM ALL_DB_LINKS",
			override: fakeQueryResult{queryErr: errors.New("dblinks query failed")},
			wantErr:  "dblinks query failed",
		},
		{
			name:     "sequences_query_error",
			match:    "FROM ALL_SEQUENCES",
			override: fakeQueryResult{queryErr: errors.New("sequences query failed")},
			wantErr:  "sequences query failed",
		},
		{
			name:  "sequences_rows_err",
			match: "FROM ALL_SEQUENCES",
			override: fakeQueryResult{
				cols:    []string{"SEQUENCE_OWNER", "SEQUENCE_NAME"},
				rowsErr: errors.New("sequences stream err"),
			},
			wantErr: "sequences stream err",
		},
		{
			name:     "triggers_query_error",
			match:    "FROM ALL_TRIGGERS",
			override: fakeQueryResult{queryErr: errors.New("triggers query failed")},
			wantErr:  "triggers query failed",
		},
		{
			name:  "triggers_rows_err",
			match: "FROM ALL_TRIGGERS",
			override: fakeQueryResult{
				cols:    []string{"OWNER", "TRIGGER_NAME", "TABLE_NAME"},
				rowsErr: errors.New("triggers stream err"),
			},
			wantErr: "triggers stream err",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			drv := newTestOracleDriver(t, func(query string, _ []sqldriver.NamedValue) fakeQueryResult {
				if strings.Contains(query, tc.match) {
					return tc.override
				}
				return baseHandler(query)
			})
			_, err := drv.ListObjects(context.Background(), "ORCL", "HR")
			if err == nil {
				t.Fatalf("expected error containing %q, got nil", tc.wantErr)
			}
			if !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("expected error containing %q, got %v", tc.wantErr, err)
			}
		})
	}
}

type fakeResultSet struct {
	cols []string
	rows [][]sqldriver.Value
}

type fakeMultiSetRows struct {
	sets []fakeResultSet
	set  int
	idx  int
}

func (r *fakeMultiSetRows) Columns() []string {
	if r.set >= len(r.sets) {
		return nil
	}
	return r.sets[r.set].cols
}

func (r *fakeMultiSetRows) Close() error { return nil }

func (r *fakeMultiSetRows) Next(dest []sqldriver.Value) error {
	if r.set >= len(r.sets) {
		return io.EOF
	}
	cur := r.sets[r.set]
	if r.idx >= len(cur.rows) {
		return io.EOF
	}
	copy(dest, cur.rows[r.idx])
	r.idx++
	return nil
}

func (r *fakeMultiSetRows) HasNextResultSet() bool {
	return r.set+1 < len(r.sets)
}

func (r *fakeMultiSetRows) NextResultSet() error {
	if !r.HasNextResultSet() {
		return io.EOF
	}
	r.set++
	r.idx = 0
	return nil
}

type fakePLSQLConnector struct {
	queryFn func(query string, args []sqldriver.NamedValue) (sqldriver.Rows, error)
	execFn  func(query string, args []sqldriver.NamedValue) (sqldriver.Result, error)
}

func (c *fakePLSQLConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakePLSQLConn{queryFn: c.queryFn, execFn: c.execFn}, nil
}

func (c *fakePLSQLConnector) Driver() sqldriver.Driver { return nil }

type fakePLSQLConn struct {
	queryFn func(query string, args []sqldriver.NamedValue) (sqldriver.Rows, error)
	execFn  func(query string, args []sqldriver.NamedValue) (sqldriver.Result, error)
}

func (c *fakePLSQLConn) Prepare(query string) (sqldriver.Stmt, error) {
	return &fakePLSQLStmt{conn: c, query: query}, nil
}
func (c *fakePLSQLConn) PrepareContext(_ context.Context, query string) (sqldriver.Stmt, error) {
	return &fakePLSQLStmt{conn: c, query: query}, nil
}
func (c *fakePLSQLConn) Close() error               { return nil }
func (c *fakePLSQLConn) Begin() (sqldriver.Tx, error) { return &fakePLSQLTx{}, nil }
func (c *fakePLSQLConn) BeginTx(context.Context, sqldriver.TxOptions) (sqldriver.Tx, error) {
	return &fakePLSQLTx{}, nil
}

type fakePLSQLTx struct{}

func (t *fakePLSQLTx) Commit() error   { return nil }
func (t *fakePLSQLTx) Rollback() error { return nil }

type fakePLSQLStmt struct {
	conn  *fakePLSQLConn
	query string
}

func (s *fakePLSQLStmt) Close() error  { return nil }
func (s *fakePLSQLStmt) NumInput() int { return -1 }
func (s *fakePLSQLStmt) Exec(args []sqldriver.Value) (sqldriver.Result, error) {
	named := make([]sqldriver.NamedValue, len(args))
	for i, a := range args {
		named[i] = sqldriver.NamedValue{Ordinal: i + 1, Value: a}
	}
	return s.conn.ExecContext(context.Background(), s.query, named)
}
func (s *fakePLSQLStmt) ExecContext(ctx context.Context, args []sqldriver.NamedValue) (sqldriver.Result, error) {
	return s.conn.ExecContext(ctx, s.query, args)
}
func (s *fakePLSQLStmt) Query(args []sqldriver.Value) (sqldriver.Rows, error) {
	named := make([]sqldriver.NamedValue, len(args))
	for i, a := range args {
		named[i] = sqldriver.NamedValue{Ordinal: i + 1, Value: a}
	}
	return s.conn.QueryContext(context.Background(), s.query, named)
}
func (s *fakePLSQLStmt) QueryContext(ctx context.Context, args []sqldriver.NamedValue) (sqldriver.Rows, error) {
	return s.conn.QueryContext(ctx, s.query, args)
}
func (s *fakePLSQLStmt) CheckNamedValue(*sqldriver.NamedValue) error { return nil }

func (c *fakePLSQLConn) QueryContext(_ context.Context, query string, args []sqldriver.NamedValue) (sqldriver.Rows, error) {
	if c.queryFn != nil {
		return c.queryFn(query, args)
	}
	return &fakeMultiSetRows{}, nil
}

func (c *fakePLSQLConn) ExecContext(_ context.Context, query string, args []sqldriver.NamedValue) (sqldriver.Result, error) {
	if c.execFn != nil {
		return c.execFn(query, args)
	}
	return sqldriver.RowsAffected(0), nil
}

func (c *fakePLSQLConn) CheckNamedValue(*sqldriver.NamedValue) error {
	return nil
}

func newTestOracleExecDriver(t *testing.T, queryFn func(string, []sqldriver.NamedValue) (sqldriver.Rows, error), execFn func(string, []sqldriver.NamedValue) (sqldriver.Result, error)) *OracleDriver {
	t.Helper()
	db := sql.OpenDB(&fakePLSQLConnector{queryFn: queryFn, execFn: execFn})
	t.Cleanup(func() { _ = db.Close() })
	return &OracleDriver{
		db:              db,
		tabDB:           db,
		serverMajor:     19,
		serverMajorDone: true,
	}
}

func TestIsOraclePLSQLOrCallStmt(t *testing.T) {
	yes := []string{
		"BEGIN DBMS_OUTPUT.PUT_LINE('ok'); END;",
		"-- comment\nDECLARE x NUMBER; BEGIN NULL; END;",
		"/* block */ CALL my_proc()",
		"EXEC my_proc()",
		"EXECUTE my_proc()",
	}
	for _, q := range yes {
		if !isOraclePLSQLOrCallStmt(q) {
			t.Errorf("isOraclePLSQLOrCallStmt(%q) = false, want true", q)
		}
	}
	no := []string{
		"",
		"SELECT 1 FROM DUAL",
		"INSERT INTO t VALUES (1)",
		"BEGINNING",
	}
	for _, q := range no {
		if isOraclePLSQLOrCallStmt(q) {
			t.Errorf("isOraclePLSQLOrCallStmt(%q) = true, want false", q)
		}
	}
}

func TestExecute_DBMSOutput(t *testing.T) {
	var enableCalls atomic.Int32
	var getLineCalls atomic.Int32
	var buffer []sql.NullString

	drv := newTestOracleExecDriver(t,
		func(query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
			if strings.Contains(query, "DBMS_OUTPUT.PUT_LINE") {
				buffer = []sql.NullString{
					{String: "ok", Valid: true},
					{String: "", Valid: false},
					{String: "second line", Valid: true},
				}
				return &fakeMultiSetRows{sets: []fakeResultSet{{}}}, nil
			}
			if strings.Contains(query, "SELECT 1 FROM DUAL") {
				return &fakeMultiSetRows{
					sets: []fakeResultSet{{
						cols: []string{"VAL"},
						rows: [][]sqldriver.Value{{int64(1)}},
					}},
				}, nil
			}
			return nil, errors.New("unexpected query: " + query)
		},
		func(query string, args []sqldriver.NamedValue) (sqldriver.Result, error) {
			switch {
			case strings.Contains(query, "DBMS_OUTPUT.ENABLE"):
				enableCalls.Add(1)
				return sqldriver.RowsAffected(0), nil
			case strings.Contains(query, "DBMS_OUTPUT.GET_LINE"):
				getLineCalls.Add(1)
				lineOut := args[0].Value.(sql.Out).Dest.(*sql.NullString)
				statusOut := args[1].Value.(sql.Out).Dest.(*int64)
				if len(buffer) > 0 {
					*lineOut = buffer[0]
					buffer = buffer[1:]
					*statusOut = 0
				} else {
					*lineOut = sql.NullString{}
					*statusOut = 1
				}
				return sqldriver.RowsAffected(0), nil
			default:
				return sqldriver.RowsAffected(0), nil
			}
		},
	)

	// 1. Pinned worksheet tab executing PL/SQL with DBMS_OUTPUT.
	res, err := drv.Execute(context.Background(), driver.QueryRequest{
		TabID: "tab-1",
		SQL:   "BEGIN DBMS_OUTPUT.PUT_LINE('ok'); END;",
	})
	if err != nil {
		t.Fatalf("Execute error: %v", err)
	}
	if enableCalls.Load() != 1 {
		t.Fatalf("expected DBMS_OUTPUT.ENABLE to be called once, got %d", enableCalls.Load())
	}
	if getLineCalls.Load() != 4 {
		t.Fatalf("expected 4 DBMS_OUTPUT.GET_LINE calls (3 lines + terminator), got %d", getLineCalls.Load())
	}
	if len(res.Results) != 1 {
		t.Fatalf("expected 1 StatementResult, got %d", len(res.Results))
	}
	wantWarnings := []string{"ok", "", "second line"}
	if len(res.Results[0].Warnings) != len(wantWarnings) {
		t.Fatalf("Warnings = %v, want %v", res.Results[0].Warnings, wantWarnings)
	}
	for i, want := range wantWarnings {
		if res.Results[0].Warnings[i] != want {
			t.Errorf("Warnings[%d] = %q, want %q", i, res.Results[0].Warnings[i], want)
		}
	}

	// 2. Plain SELECT should not invoke DBMS_OUTPUT.ENABLE or GET_LINE.
	enableCalls.Store(0)
	getLineCalls.Store(0)
	selRes, err := drv.Execute(context.Background(), driver.QueryRequest{
		TabID: "tab-1",
		SQL:   "SELECT 1 FROM DUAL",
	})
	if err != nil {
		t.Fatalf("SELECT Execute error: %v", err)
	}
	if enableCalls.Load() != 0 || getLineCalls.Load() != 0 {
		t.Fatalf("expected 0 DBMS_OUTPUT calls for SELECT, got enable=%d get_line=%d", enableCalls.Load(), getLineCalls.Load())
	}
	if len(selRes.Rows) != 1 || selRes.Rows[0][0] != int64(1) {
		t.Fatalf("unexpected SELECT rows: %+v", selRes.Rows)
	}
}

func TestExecute_OracleImplicitResultSets(t *testing.T) {
	var buffer []sql.NullString

	drv := newTestOracleExecDriver(t,
		func(query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
			if strings.Contains(query, "DBMS_SQL.RETURN_RESULT") {
				buffer = []sql.NullString{{String: "returned 2 cursors", Valid: true}}
				return &fakeMultiSetRows{
					sets: []fakeResultSet{
						{
							cols: []string{"ID", "NAME"},
							rows: [][]sqldriver.Value{
								{int64(1), "Alice"},
								{int64(2), "Bob"},
							},
						},
						{
							cols: []string{"TOTAL"},
							rows: [][]sqldriver.Value{
								{int64(2)},
							},
						},
					},
				}, nil
			}
			return nil, errors.New("unexpected query: " + query)
		},
		func(query string, args []sqldriver.NamedValue) (sqldriver.Result, error) {
			if strings.Contains(query, "DBMS_OUTPUT.GET_LINE") {
				lineOut := args[0].Value.(sql.Out).Dest.(*sql.NullString)
				statusOut := args[1].Value.(sql.Out).Dest.(*int64)
				if len(buffer) > 0 {
					*lineOut = buffer[0]
					buffer = buffer[1:]
					*statusOut = 0
				} else {
					*lineOut = sql.NullString{}
					*statusOut = 1
				}
			}
			return sqldriver.RowsAffected(0), nil
		},
	)

	sqlBlock := `DECLARE
  c1 SYS_REFCURSOR;
  c2 SYS_REFCURSOR;
BEGIN
  DBMS_OUTPUT.PUT_LINE('returned 2 cursors');
  OPEN c1 FOR SELECT 1 AS ID, 'Alice' AS NAME FROM DUAL UNION ALL SELECT 2, 'Bob' FROM DUAL;
  DBMS_SQL.RETURN_RESULT(c1);
  OPEN c2 FOR SELECT 2 AS TOTAL FROM DUAL;
  DBMS_SQL.RETURN_RESULT(c2);
END;`

	res, err := drv.Execute(context.Background(), driver.QueryRequest{
		TabID: "tab-1",
		SQL:   sqlBlock,
	})
	if err != nil {
		t.Fatalf("Execute error: %v", err)
	}
	if len(res.Results) != 2 {
		t.Fatalf("expected 2 StatementResults for 2 implicit cursors, got %d", len(res.Results))
	}
	if len(res.Results[0].Columns) != 2 || res.Results[0].Columns[0].Name != "ID" || res.Results[0].Columns[1].Name != "NAME" {
		t.Fatalf("unexpected first result set columns: %+v", res.Results[0].Columns)
	}
	if len(res.Results[0].Rows) != 2 || res.Results[0].Rows[0][1] != "Alice" || res.Results[0].Rows[1][1] != "Bob" {
		t.Fatalf("unexpected first result set rows: %+v", res.Results[0].Rows)
	}
	if len(res.Results[1].Columns) != 1 || res.Results[1].Columns[0].Name != "TOTAL" {
		t.Fatalf("unexpected second result set columns: %+v", res.Results[1].Columns)
	}
	if len(res.Results[1].Rows) != 1 || res.Results[1].Rows[0][0] != int64(2) {
		t.Fatalf("unexpected second result set rows: %+v", res.Results[1].Rows)
	}
	if len(res.Results[1].Warnings) != 1 || res.Results[1].Warnings[0] != "returned 2 cursors" {
		t.Fatalf("expected DBMS_OUTPUT warning on PL/SQL result, got %+v", res.Results[1].Warnings)
	}
}

func TestParseOracleCreatePLSQLObject(t *testing.T) {
	tests := []struct {
		name     string
		sql      string
		wantType string
		wantOwn  string
		wantName string
		wantOK   bool
	}{
		{
			name:     "create_or_replace_procedure",
			sql:      "CREATE OR REPLACE PROCEDURE hr.calc_bonus(p_id NUMBER) IS BEGIN NULL; END;",
			wantType: "PROCEDURE",
			wantOwn:  "HR",
			wantName: "CALC_BONUS",
			wantOK:   true,
		},
		{
			name:     "package_body_quoted",
			sql:      `CREATE OR REPLACE EDITIONABLE PACKAGE BODY "HR"."Emp_Pkg" AS END;`,
			wantType: "PACKAGE BODY",
			wantOwn:  "HR",
			wantName: "Emp_Pkg",
			wantOK:   true,
		},
		{
			name:     "package_spec_unqualified",
			sql:      "/* header */\nCREATE PACKAGE my_pkg AS PROCEDURE p; END;",
			wantType: "PACKAGE",
			wantOwn:  "",
			wantName: "MY_PKG",
			wantOK:   true,
		},
		{
			name:     "function",
			sql:      "CREATE OR REPLACE NONEDITIONABLE FUNCTION get_tax RETURN NUMBER IS BEGIN RETURN 0; END;",
			wantType: "FUNCTION",
			wantOwn:  "",
			wantName: "GET_TAX",
			wantOK:   true,
		},
		{
			name:     "trigger",
			sql:      "CREATE OR REPLACE TRIGGER emp_bi BEFORE INSERT ON emp BEGIN NULL; END;",
			wantType: "TRIGGER",
			wantOwn:  "",
			wantName: "EMP_BI",
			wantOK:   true,
		},
		{
			name:     "type_body",
			sql:      "CREATE OR REPLACE TYPE BODY hr.addr_t AS END;",
			wantType: "TYPE BODY",
			wantOwn:  "HR",
			wantName: "ADDR_T",
			wantOK:   true,
		},
		{
			name:   "create_table_ignored",
			sql:    "CREATE TABLE t1 (id NUMBER);",
			wantOK: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotType, gotOwn, gotName, gotOK := parseOracleCreatePLSQLObject(tc.sql)
			if gotOK != tc.wantOK {
				t.Fatalf("ok = %v, want %v", gotOK, tc.wantOK)
			}
			if !gotOK {
				return
			}
			if gotType != tc.wantType || gotOwn != tc.wantOwn || gotName != tc.wantName {
				t.Fatalf("got (%q, %q, %q), want (%q, %q, %q)", gotType, gotOwn, gotName, tc.wantType, tc.wantOwn, tc.wantName)
			}
		})
	}
}

func TestExecute_OracleCompilationErrors(t *testing.T) {
	var allErrorsArgs []sqldriver.NamedValue
	var userErrorsArgs []sqldriver.NamedValue

	drv := newTestOracleExecDriver(t,
		func(query string, args []sqldriver.NamedValue) (sqldriver.Rows, error) {
			switch {
			case strings.Contains(query, "FROM ALL_ERRORS"):
				allErrorsArgs = args
				return &fakeMultiSetRows{
					sets: []fakeResultSet{{
						cols: []string{"LINE", "POSITION", "TEXT"},
						rows: [][]sqldriver.Value{
							{int64(3), int64(5), "PLS-00103: Encountered the symbol \"END\""},
						},
					}},
				}, nil
			case strings.Contains(query, "FROM USER_ERRORS"):
				userErrorsArgs = args
				return &fakeMultiSetRows{
					sets: []fakeResultSet{{
						cols: []string{"LINE", "POSITION", "TEXT"},
						rows: [][]sqldriver.Value{
							{int64(2), int64(1), "PLS-00201: identifier 'X' must be declared"},
						},
					}},
				}, nil
			default:
				return nil, errors.New("unexpected query: " + query)
			}
		},
		func(_ string, _ []sqldriver.NamedValue) (sqldriver.Result, error) {
			return sqldriver.RowsAffected(0), nil
		},
	)

	// 1. With schema specified -> queries ALL_ERRORS and attaches warning.
	res, err := drv.Execute(context.Background(), driver.QueryRequest{
		Schema: "HR",
		SQL:    "CREATE OR REPLACE PROCEDURE calc_bonus IS BEGIN END;",
	})
	if err != nil {
		t.Fatalf("Execute error: %v", err)
	}
	if len(allErrorsArgs) != 3 || allErrorsArgs[0].Value != "HR" || allErrorsArgs[1].Value != "CALC_BONUS" || allErrorsArgs[2].Value != "PROCEDURE" {
		t.Fatalf("unexpected ALL_ERRORS args: %+v", allErrorsArgs)
	}
	if len(res.Results) != 1 || len(res.Results[0].Warnings) != 1 {
		t.Fatalf("expected 1 compilation warning, got %+v", res.Results)
	}
	wantWarn := `PROCEDURE CALC_BONUS (3/5): PLS-00103: Encountered the symbol "END"`
	if res.Results[0].Warnings[0] != wantWarn {
		t.Fatalf("warning = %q, want %q", res.Results[0].Warnings[0], wantWarn)
	}

	// 2. Without schema or owner -> queries USER_ERRORS.
	res2, err := drv.Execute(context.Background(), driver.QueryRequest{
		SQL: "CREATE OR REPLACE PACKAGE BODY emp_pkg AS BEGIN x := 1; END;",
	})
	if err != nil {
		t.Fatalf("Execute USER_ERRORS error: %v", err)
	}
	if len(userErrorsArgs) != 2 || userErrorsArgs[0].Value != "EMP_PKG" || userErrorsArgs[1].Value != "PACKAGE BODY" {
		t.Fatalf("unexpected USER_ERRORS args: %+v", userErrorsArgs)
	}
	wantWarn2 := "PACKAGE BODY EMP_PKG (2/1): PLS-00201: identifier 'X' must be declared"
	if len(res2.Results) != 1 || len(res2.Results[0].Warnings) != 1 || res2.Results[0].Warnings[0] != wantWarn2 {
		t.Fatalf("USER_ERRORS warnings = %+v, want %q", res2.Results[0].Warnings, wantWarn2)
	}
}

func TestOracleMViewRefreshAndRecycleBin(t *testing.T) {
	var execCalls []string
	var execArgs [][]sqldriver.NamedValue

	drv := newTestOracleExecDriver(t,
		func(query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
			if strings.Contains(query, "FROM USER_RECYCLEBIN") {
				return &fakeMultiSetRows{
					sets: []fakeResultSet{{
						cols: []string{"OBJECT_NAME", "ORIGINAL_NAME", "OPERATION", "TYPE", "DROPTIME", "CAN_UNDROP", "CAN_PURGE"},
						rows: [][]sqldriver.Value{
							{"BIN$abc123==$0", "OLD_ORDERS", "DROP", "TABLE", "2026-12-03:10:00:00", "YES", "YES"},
						},
					}},
				}, nil
			}
			return nil, errors.New("unexpected query: " + query)
		},
		func(query string, args []sqldriver.NamedValue) (sqldriver.Result, error) {
			execCalls = append(execCalls, query)
			execArgs = append(execArgs, args)
			return sqldriver.RowsAffected(0), nil
		},
	)

	// 1. RefreshMaterializedView default + explicit method + validation
	if err := drv.RefreshMaterializedView(context.Background(), "HR", "EMP_MV", ""); err != nil {
		t.Fatalf("RefreshMaterializedView default error: %v", err)
	}
	if err := drv.RefreshMaterializedView(context.Background(), "HR", "EMP_MV", "f"); err != nil {
		t.Fatalf("RefreshMaterializedView fast error: %v", err)
	}
	if err := drv.RefreshMaterializedView(context.Background(), "HR", "EMP_MV", "BAD"); err == nil {
		t.Fatalf("expected error for invalid refresh method")
	}

	// 2. ListRecycleBin
	items, err := drv.ListRecycleBin(context.Background())
	if err != nil {
		t.Fatalf("ListRecycleBin error: %v", err)
	}
	if len(items) != 1 || items[0].ObjectName != "BIN$abc123==$0" || items[0].OriginalName != "OLD_ORDERS" || !items[0].CanUndrop || !items[0].CanPurge {
		t.Fatalf("unexpected recycle bin items: %+v", items)
	}

	// 3. PurgeRecycleBinObject + FlashbackTableFromRecycleBin + DropTableSQL
	if err := drv.PurgeRecycleBinObject(context.Background(), "TABLE", "BIN$abc123==$0"); err != nil {
		t.Fatalf("PurgeRecycleBinObject table error: %v", err)
	}
	if err := drv.PurgeRecycleBinObject(context.Background(), "", ""); err != nil {
		t.Fatalf("PurgeRecycleBinObject all error: %v", err)
	}
	if err := drv.PurgeRecycleBinObject(context.Background(), "VIEW", "X"); err == nil {
		t.Fatalf("expected error for unsupported purge object type")
	}
	if err := drv.FlashbackTableFromRecycleBin(context.Background(), "OLD_ORDERS", "RESTORED_ORDERS"); err != nil {
		t.Fatalf("FlashbackTableFromRecycleBin error: %v", err)
	}

	wantExecs := []string{
		`BEGIN DBMS_MVIEW.REFRESH(:1); END;`,
		`BEGIN DBMS_MVIEW.REFRESH(:1, :2); END;`,
		`PURGE TABLE "BIN$abc123==$0"`,
		`PURGE RECYCLEBIN`,
		`FLASHBACK TABLE "OLD_ORDERS" TO BEFORE DROP RENAME TO "RESTORED_ORDERS"`,
	}
	if len(execCalls) != len(wantExecs) {
		t.Fatalf("execCalls = %v, want %v", execCalls, wantExecs)
	}
	for i, want := range wantExecs {
		if execCalls[i] != want {
			t.Errorf("execCalls[%d] = %q, want %q", i, execCalls[i], want)
		}
	}
	if len(execArgs[0]) != 1 || execArgs[0][0].Value != `"HR"."EMP_MV"` {
		t.Errorf("unexpected refresh default args: %+v", execArgs[0])
	}
	if len(execArgs[1]) != 2 || execArgs[1][0].Value != `"HR"."EMP_MV"` || execArgs[1][1].Value != "F" {
		t.Errorf("unexpected refresh fast args: %+v", execArgs[1])
	}

	if got := DropTableSQL("HR", "ORDERS", false); got != `DROP TABLE "HR"."ORDERS"` {
		t.Errorf("DropTableSQL(purge=false) = %q", got)
	}
	if got := DropTableSQL("HR", "ORDERS", true); got != `DROP TABLE "HR"."ORDERS" PURGE` {
		t.Errorf("DropTableSQL(purge=true) = %q", got)
	}
}

func TestListDatabases_PDBAndCDB(t *testing.T) {
	t.Run("active_pdb", func(t *testing.T) {
		drv := newTestOracleDriver(t, func(query string, _ []sqldriver.NamedValue) fakeQueryResult {
			if strings.Contains(query, "CON_NAME") {
				return fakeQueryResult{
					cols: []string{"CON_NAME"},
					rows: [][]sqldriver.Value{{"FREEPDB1"}},
				}
			}
			return fakeQueryResult{queryErr: errors.New("unexpected query")}
		})
		dbs, err := drv.ListDatabases(context.Background())
		if err != nil {
			t.Fatalf("ListDatabases error: %v", err)
		}
		if len(dbs) != 1 || dbs[0] != "FREEPDB1" {
			t.Fatalf("ListDatabases = %v, want [FREEPDB1]", dbs)
		}
	})

	t.Run("cdb_root_with_open_pdbs", func(t *testing.T) {
		drv := newTestOracleDriver(t, func(query string, _ []sqldriver.NamedValue) fakeQueryResult {
			if strings.Contains(query, "CON_NAME") {
				return fakeQueryResult{
					cols: []string{"CON_NAME"},
					rows: [][]sqldriver.Value{{"CDB$ROOT"}},
				}
			}
			if strings.Contains(query, "FROM V$PDBS") {
				return fakeQueryResult{
					cols: []string{"NAME"},
					rows: [][]sqldriver.Value{{"FREEPDB1"}, {"ORCLPDB1"}},
				}
			}
			return fakeQueryResult{queryErr: errors.New("unexpected query")}
		})
		dbs, err := drv.ListDatabases(context.Background())
		if err != nil {
			t.Fatalf("ListDatabases error: %v", err)
		}
		if len(dbs) != 3 || dbs[0] != "CDB$ROOT" || dbs[1] != "FREEPDB1" || dbs[2] != "ORCLPDB1" {
			t.Fatalf("ListDatabases = %v, want [CDB$ROOT FREEPDB1 ORCLPDB1]", dbs)
		}
	})

	t.Run("fallback_to_db_name_on_11g", func(t *testing.T) {
		drv := newTestOracleDriver(t, func(query string, _ []sqldriver.NamedValue) fakeQueryResult {
			if strings.Contains(query, "CON_NAME") {
				return fakeQueryResult{queryErr: errors.New("ORA-02003: invalid USERENV parameter")}
			}
			if strings.Contains(query, "DB_NAME") {
				return fakeQueryResult{
					cols: []string{"DB_NAME"},
					rows: [][]sqldriver.Value{{"ORCL11G"}},
				}
			}
			return fakeQueryResult{queryErr: errors.New("unexpected query")}
		})
		dbs, err := drv.ListDatabases(context.Background())
		if err != nil {
			t.Fatalf("ListDatabases error: %v", err)
		}
		if len(dbs) != 1 || dbs[0] != "ORCL11G" {
			t.Fatalf("ListDatabases = %v, want [ORCL11G]", dbs)
		}
	})
}

func TestListTablespaces_DBAAndFallback(t *testing.T) {
	t.Run("dba_tablespaces", func(t *testing.T) {
		drv := newTestOracleDriver(t, func(query string, _ []sqldriver.NamedValue) fakeQueryResult {
			switch {
			case strings.Contains(query, "CON_NAME"):
				return fakeQueryResult{cols: []string{"CON_NAME"}, rows: [][]sqldriver.Value{{"FREEPDB1"}}}
			case strings.Contains(query, "FROM DBA_TABLESPACES"):
				return fakeQueryResult{
					cols: []string{"TABLESPACE_NAME", "STATUS", "CONTENTS", "USED_BYTES", "FREE_BYTES", "TOTAL_BYTES"},
					rows: [][]sqldriver.Value{
						{"USERS", "ONLINE", "PERMANENT", int64(1024), int64(3072), int64(4096)},
					},
				}
			default:
				return fakeQueryResult{queryErr: errors.New("unexpected query")}
			}
		})
		ts, err := drv.ListTablespaces(context.Background())
		if err != nil {
			t.Fatalf("ListTablespaces error: %v", err)
		}
		if len(ts) != 1 || ts[0].Name != "USERS" || ts[0].UsedBytes != 1024 || ts[0].FreeBytes != 3072 || ts[0].ContainerName != "FREEPDB1" {
			t.Fatalf("unexpected tablespaces: %+v", ts)
		}
	})

	t.Run("user_tablespaces_fallback", func(t *testing.T) {
		drv := newTestOracleDriver(t, func(query string, _ []sqldriver.NamedValue) fakeQueryResult {
			switch {
			case strings.Contains(query, "CON_NAME"):
				return fakeQueryResult{cols: []string{"CON_NAME"}, rows: [][]sqldriver.Value{{"FREEPDB1"}}}
			case strings.Contains(query, "FROM DBA_TABLESPACES"):
				return fakeQueryResult{queryErr: errors.New("ORA-00942: table or view does not exist")}
			case strings.Contains(query, "FROM USER_TABLESPACES"):
				return fakeQueryResult{
					cols: []string{"TABLESPACE_NAME", "STATUS", "CONTENTS", "USED_BYTES", "FREE_BYTES", "TOTAL_BYTES"},
					rows: [][]sqldriver.Value{
						{"USERS", "ONLINE", "PERMANENT", int64(0), int64(2048), int64(2048)},
					},
				}
			default:
				return fakeQueryResult{queryErr: errors.New("unexpected query")}
			}
		})
		ts, err := drv.ListTablespaces(context.Background())
		if err != nil {
			t.Fatalf("ListTablespaces fallback error: %v", err)
		}
		if len(ts) != 1 || ts[0].Name != "USERS" || ts[0].FreeBytes != 2048 {
			t.Fatalf("unexpected fallback tablespaces: %+v", ts)
		}
	})
}

func TestOracleVectorAndJSONSupport(t *testing.T) {
	if got := formatOracleType("JSON", sql.NullInt64{}, sql.NullInt64{}, sql.NullInt64{}, sql.NullInt64{}); got != "JSON" {
		t.Fatalf("formatOracleType(JSON) = %q, want JSON", got)
	}
	if got := formatOracleType("VECTOR", sql.NullInt64{}, sql.NullInt64{}, sql.NullInt64{}, sql.NullInt64{}); got != "VECTOR" {
		t.Fatalf("formatOracleType(VECTOR) = %q, want VECTOR", got)
	}

	// Vector binding from string, []float32, []any, and empty string.
	v, err := coerceOracleBindValue("VECTOR(3, FLOAT32)", "[0.1, 0.2, 0.3]")
	if err != nil {
		t.Fatalf("coerceOracleBindValue(VECTOR string) error: %v", err)
	}
	vec, ok := v.(*go_ora.Vector)
	if !ok || vec == nil || vec.Count != 3 {
		t.Fatalf("expected *go_ora.Vector with Count=3, got %#v", v)
	}

	v2, err := coerceOracleBindValue("VECTOR", []any{1, 2.5, 3})
	if err != nil {
		t.Fatalf("coerceOracleBindValue(VECTOR []any) error: %v", err)
	}
	if vec2, ok := v2.(*go_ora.Vector); !ok || vec2.Count != 3 {
		t.Fatalf("expected *go_ora.Vector with Count=3, got %#v", v2)
	}

	if vEmpty, err := coerceOracleBindValue("VECTOR", "   "); err != nil || vEmpty != nil {
		t.Fatalf("coerceOracleBindValue(VECTOR empty) = (%v, %v), want (nil, nil)", vEmpty, err)
	}
	if _, err := coerceOracleBindValue("VECTOR", "not-a-vector"); err == nil {
		t.Fatalf("expected error for invalid vector literal")
	}

	// JSON binding from string, map, and invalid JSON.
	j1, err := coerceOracleBindValue("JSON", `{"a":1}`)
	if err != nil || j1 != `{"a":1}` {
		t.Fatalf("coerceOracleBindValue(JSON string) = (%v, %v)", j1, err)
	}
	j2, err := coerceOracleBindValue("JSON", map[string]any{"k": "v"})
	if err != nil || j2 != `{"k":"v"}` {
		t.Fatalf("coerceOracleBindValue(JSON map) = (%v, %v)", j2, err)
	}
	if _, err := coerceOracleBindValue("JSON", `{bad json`); err == nil {
		t.Fatalf("expected error for invalid JSON")
	}
}

func TestApplyChanges_BatchInserts(t *testing.T) {
	t.Run("batches_consecutive_inserts_with_insert_all", func(t *testing.T) {
		var execSQLs []string
		drv := newTestOracleExecDriver(t,
			func(query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
				// Return empty table structure (best-effort)
				if strings.Contains(query, "ALL_TAB_COLUMNS") {
					return &fakeMultiSetRows{
						sets: []fakeResultSet{{
							cols: []string{"COLUMN_NAME", "DATA_TYPE", "DATA_LENGTH", "CHAR_LENGTH", "CHAR_USED", "DATA_PRECISION", "DATA_SCALE", "NULLABLE", "DATA_DEFAULT", "IDENTITY_COLUMN", "COMMENTS"},
							rows: [][]sqldriver.Value{
								{"ID", "NUMBER", int64(22), nil, nil, int64(10), int64(0), "N", nil, "NO", nil},
								{"NAME", "VARCHAR2", int64(100), int64(100), "B", nil, nil, "Y", nil, "NO", nil},
							},
						}},
					}, nil
				}
				return &fakeMultiSetRows{}, nil
			},
			func(query string, args []sqldriver.NamedValue) (sqldriver.Result, error) {
				execSQLs = append(execSQLs, query)
				// 120 rows with 2 columns -> chunked into 50 + 50 + 20 rows = 3 roundtrips
				return sqldriver.RowsAffected(int64(len(args) / 2)), nil
			},
		)

		changes := make([]driver.RowChange, 120)
		for i := range changes {
			changes[i] = driver.RowChange{
				Type:    "insert",
				Changes: map[string]any{"ID": i + 1, "NAME": "row"},
			}
		}

		affected, err := drv.ApplyChanges(context.Background(), "FREEPDB1", "HR", "ITEMS", changes)
		if err != nil {
			t.Fatalf("ApplyChanges error: %v", err)
		}
		if affected != 120 {
			t.Fatalf("affected = %d, want 120", affected)
		}
		if len(execSQLs) != 3 {
			t.Fatalf("expected 3 batched INSERT ALL roundtrips for 120 rows, got %d", len(execSQLs))
		}
		for i, sqlText := range execSQLs {
			if !strings.HasPrefix(sqlText, "INSERT ALL\n") || !strings.HasSuffix(sqlText, "SELECT 1 FROM DUAL") {
				t.Fatalf("execSQLs[%d] not INSERT ALL: %s", i, sqlText)
			}
		}
	})

	t.Run("falls_back_to_prepared_stmt_for_identity_table", func(t *testing.T) {
		var execCount int
		drv := newTestOracleExecDriver(t,
			func(query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
				if strings.Contains(query, "ALL_TAB_COLUMNS") {
					return &fakeMultiSetRows{
						sets: []fakeResultSet{{
							cols: []string{"COLUMN_NAME", "DATA_TYPE", "DATA_LENGTH", "CHAR_LENGTH", "CHAR_USED", "DATA_PRECISION", "DATA_SCALE", "NULLABLE", "DATA_DEFAULT", "IDENTITY_COLUMN", "COMMENTS"},
							rows: [][]sqldriver.Value{
								{"ID", "NUMBER", int64(22), nil, nil, int64(10), int64(0), "N", nil, "YES", nil},
								{"NAME", "VARCHAR2", int64(100), int64(100), "B", nil, nil, "Y", nil, "NO", nil},
							},
						}},
					}, nil
				}
				return &fakeMultiSetRows{}, nil
			},
			func(query string, _ []sqldriver.NamedValue) (sqldriver.Result, error) {
				if strings.HasPrefix(query, "INSERT ALL") {
					t.Fatalf("must not use INSERT ALL on identity table: %s", query)
				}
				execCount++
				return sqldriver.RowsAffected(1), nil
			},
		)

		changes := []driver.RowChange{
			{Type: "insert", Changes: map[string]any{"NAME": "a"}},
			{Type: "insert", Changes: map[string]any{"NAME": "b"}},
			{Type: "insert", Changes: map[string]any{"NAME": "c"}},
		}
		affected, err := drv.ApplyChanges(context.Background(), "FREEPDB1", "HR", "ITEMS", changes)
		if err != nil {
			t.Fatalf("ApplyChanges identity fallback error: %v", err)
		}
		if affected != 3 || execCount != 3 {
			t.Fatalf("affected=%d execCount=%d, want 3, 3", affected, execCount)
		}
	})
}
