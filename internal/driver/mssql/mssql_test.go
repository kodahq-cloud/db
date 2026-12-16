package mssql

import (
	"bytes"
	"context"
	"database/sql"
	sqldriver "database/sql/driver"
	"errors"
	"io"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-sql/sqlexp"
	"github.com/kodahq-cloud/db/internal/driver"
)

func TestQuoteIdent(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{"users", "[users]"},
		{"user]name", "[user]]name]"},
		{"my table", "[my table]"},
	}

	for _, tt := range tests {
		got := quoteIdent(tt.input)
		if got != tt.expected {
			t.Errorf("quoteIdent(%q) = %q; want %q", tt.input, got, tt.expected)
		}
	}
}

func TestQualifiedName(t *testing.T) {
	tests := []struct {
		schema   string
		table    string
		expected string
	}{
		{"dbo", "users", "[dbo].[users]"},
		{"", "users", "[users]"},
		{"sales", "order items", "[sales].[order items]"},
	}

	for _, tt := range tests {
		got := qualifiedName(tt.schema, tt.table)
		if got != tt.expected {
			t.Errorf("qualifiedName(%q, %q) = %q; want %q", tt.schema, tt.table, got, tt.expected)
		}
	}
}

func TestGenerateMSSQLDDL(t *testing.T) {
	ts := &driver.TableStructure{
		Schema: "dbo",
		Name:   "users",
		Columns: []driver.ColumnMeta{
			{Name: "id", DataType: "int", IsAutoIncr: true, IsNullable: false},
			{Name: "username", DataType: "nvarchar(255)", IsNullable: false},
			{Name: "email", DataType: "nvarchar(255)", IsNullable: true, DefaultValue: "('test@example.com')"},
		},
		PrimaryKeys: []string{"id"},
		Indexes: []driver.IndexMeta{
			{Name: "IX_users_username", Columns: []string{"username"}, IsUnique: true},
		},
	}

	ddl := generateMSSQLDDL("dbo", "users", ts)

	if !strings.Contains(ddl, "CREATE TABLE [dbo].[users]") {
		t.Errorf("expected CREATE TABLE statement, got: %s", ddl)
	}
	if !strings.Contains(ddl, "[id] int IDENTITY(1,1) NOT NULL") {
		t.Errorf("expected identity primary key, got: %s", ddl)
	}
	if !strings.Contains(ddl, "CONSTRAINT [PK_users] PRIMARY KEY ([id])") {
		t.Errorf("expected primary key constraint, got: %s", ddl)
	}
	if !strings.Contains(ddl, "CREATE UNIQUE INDEX [IX_users_username] ON [dbo].[users] ([username])") {
		t.Errorf("expected unique index statement, got: %s", ddl)
	}
}

func TestGenerateDMLPreview(t *testing.T) {
	drv := &MSSQLDriver{}

	changes := []driver.RowChange{
		{
			Type: "insert",
			Changes: map[string]any{
				"name": "Alice",
				"age":  30,
			},
		},
		{
			Type: "update",
			PrimaryKey: map[string]any{
				"id": 1,
			},
			Changes: map[string]any{
				"name": "Bob",
			},
		},
		{
			Type: "delete",
			PrimaryKey: map[string]any{
				"id": 2,
			},
		},
	}

	stmts, err := drv.GenerateDMLPreview("testdb", "dbo", "users", changes)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if len(stmts) != 3 {
		t.Fatalf("expected 3 statements, got %d", len(stmts))
	}

	if !strings.HasPrefix(stmts[0], "INSERT INTO [dbo].[users]") {
		t.Errorf("statement 0 mismatch: %s", stmts[0])
	}
	if !strings.Contains(stmts[0], "'Alice'") || !strings.Contains(stmts[0], "30") {
		t.Errorf("insert values mismatch: %s", stmts[0])
	}

	if !strings.HasPrefix(stmts[1], "UPDATE [dbo].[users] SET [name] = 'Bob' WHERE [id] = 1") {
		t.Errorf("statement 1 mismatch: %s", stmts[1])
	}

	if !strings.HasPrefix(stmts[2], "DELETE FROM [dbo].[users] WHERE [id] = 2") {
		t.Errorf("statement 2 mismatch: %s", stmts[2])
	}
}

func TestCoerceMSSQLBindValue(t *testing.T) {
	if got, err := coerceMSSQLBindValue("varbinary", nil); err != nil || got != nil {
		t.Fatalf("nil value = (%#v, %v); want (nil, nil)", got, err)
	}
	if got, err := coerceMSSQLBindValue("int", 42); err != nil || got != 42 {
		t.Fatalf("non-string value = (%#v, %v); want (42, nil)", got, err)
	}

	for _, colType := range []string{"binary", "binary(16)", "varbinary", "varbinary(max)", "image"} {
		b, err := coerceMSSQLBindValue(colType, "0xdeadbeef")
		if err != nil {
			t.Fatalf("%s hex failed: %v", colType, err)
		}
		if !bytes.Equal(b.([]byte), []byte{0xde, 0xad, 0xbe, 0xef}) {
			t.Fatalf("%s unexpected bytes: %x", colType, b)
		}

		upper, err := coerceMSSQLBindValue(colType, "0XCAFE")
		if err != nil {
			t.Fatalf("%s uppercase hex failed: %v", colType, err)
		}
		if !bytes.Equal(upper.([]byte), []byte{0xca, 0xfe}) {
			t.Fatalf("%s unexpected uppercase bytes: %x", colType, upper)
		}

		if _, err := coerceMSSQLBindValue(colType, "0xzzzz"); err == nil {
			t.Fatalf("%s expected error for invalid hex literal", colType)
		}
	}

	dt, err := coerceMSSQLBindValue("date", "2026-12-02")
	if err != nil {
		t.Fatalf("date parse failed: %v", err)
	}
	if parsed, ok := dt.(time.Time); !ok || parsed.Year() != 2026 || parsed.Month() != time.December || parsed.Day() != 2 {
		t.Fatalf("unexpected parsed date: %#v", dt)
	}

	for _, colType := range []string{"datetime", "datetime2", "datetime2(7)", "smalldatetime"} {
		v, err := coerceMSSQLBindValue(colType, "2026-12-02 15:04:05")
		if err != nil {
			t.Fatalf("%s parse failed: %v", colType, err)
		}
		if parsed, ok := v.(time.Time); !ok || parsed.Hour() != 15 || parsed.Minute() != 4 || parsed.Second() != 5 {
			t.Fatalf("%s unexpected parsed time: %#v", colType, v)
		}
	}

	tz, err := coerceMSSQLBindValue("datetimeoffset", "2026-12-02 07:30:00.123+07:00")
	if err != nil {
		t.Fatalf("datetimeoffset parse failed: %v", err)
	}
	if parsed, ok := tz.(time.Time); !ok || parsed.Nanosecond() != 123000000 {
		t.Fatalf("unexpected parsed datetimeoffset: %#v", tz)
	}

	tzSpace, err := coerceMSSQLBindValue("datetimeoffset(7)", "2026-12-02 07:30:00.123 +07:00")
	if err != nil {
		t.Fatalf("datetimeoffset with space parse failed: %v", err)
	}
	if parsed, ok := tzSpace.(time.Time); !ok || parsed.Nanosecond() != 123000000 {
		t.Fatalf("unexpected parsed datetimeoffset with space: %#v", tzSpace)
	}

	if empty, err := coerceMSSQLBindValue("datetime2", "   "); err != nil || empty != nil {
		t.Fatalf("empty datetime2 = (%#v, %v); want (nil, nil)", empty, err)
	}

	if plain, err := coerceMSSQLBindValue("nvarchar(255)", "0xdeadbeef"); err != nil || plain != "0xdeadbeef" {
		t.Fatalf("nvarchar should not decode hex: (%#v, %v)", plain, err)
	}
}

func TestSeparateMetadataAndTabPools(t *testing.T) {
	drv, err := NewMSSQLDriver("sqlserver://sa:pass@localhost:1433?database=appdb")
	if err != nil {
		t.Fatalf("NewMSSQLDriver failed: %v", err)
	}
	defer drv.Close()

	metaDefault, err := drv.dbFor("")
	if err != nil {
		t.Fatalf("dbFor default failed: %v", err)
	}
	tabDefault, err := drv.tabDBFor("")
	if err != nil {
		t.Fatalf("tabDBFor default failed: %v", err)
	}
	if metaDefault == tabDefault {
		t.Fatalf("expected separate *sql.DB pools for metadata and tab sessions")
	}
	if got := metaDefault.Stats().MaxOpenConnections; got != 4 {
		t.Fatalf("metadata pool MaxOpenConnections = %d, want 4", got)
	}
	if got := tabDefault.Stats().MaxOpenConnections; got != 0 {
		t.Fatalf("tab pool MaxOpenConnections = %d, want 0 (unlimited)", got)
	}

	metaOther, err := drv.dbFor("analytics")
	if err != nil {
		t.Fatalf("dbFor analytics failed: %v", err)
	}
	tabOther, err := drv.tabDBFor("analytics")
	if err != nil {
		t.Fatalf("tabDBFor analytics failed: %v", err)
	}
	if metaOther == tabOther {
		t.Fatalf("expected separate extra *sql.DB pools for metadata and tab sessions")
	}
	if got := metaOther.Stats().MaxOpenConnections; got != 4 {
		t.Fatalf("extra metadata pool MaxOpenConnections = %d, want 4", got)
	}
	if got := tabOther.Stats().MaxOpenConnections; got != 0 {
		t.Fatalf("extra tab pool MaxOpenConnections = %d, want 0", got)
	}
}

func TestGenerateMSSQLDDL_IndexInclude(t *testing.T) {
	ts := &driver.TableStructure{
		Schema: "dbo",
		Name:   "t",
		Columns: []driver.ColumnMeta{
			{Name: "a", DataType: "int", IsNullable: false},
			{Name: "b", DataType: "nvarchar(100)", IsNullable: true},
			{Name: "c", DataType: "int", IsNullable: false},
		},
		Indexes: []driver.IndexMeta{
			{
				Name:            "IX_t",
				Columns:         []string{"a", "c"},
				Descending:      []bool{false, true},
				IncludedColumns: []string{"b"},
				Filter:          "([a]>(0))",
			},
		},
	}

	ddl := generateMSSQLDDL("dbo", "t", ts)
	want := "CREATE INDEX [IX_t] ON [dbo].[t] ([a], [c] DESC) INCLUDE ([b]) WHERE ([a]>(0));"
	if !strings.Contains(ddl, want) {
		t.Fatalf("expected DDL to contain %q, got:\n%s", want, ddl)
	}
}

type fakeIdxConnector struct {
	cols []string
	rows [][]sqldriver.Value
}

func (c *fakeIdxConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakeIdxConn{cols: c.cols, rows: c.rows}, nil
}
func (c *fakeIdxConnector) Driver() sqldriver.Driver { return nil }

type fakeIdxConn struct {
	cols []string
	rows [][]sqldriver.Value
}

func (c *fakeIdxConn) Prepare(string) (sqldriver.Stmt, error) { return nil, nil }
func (c *fakeIdxConn) Close() error                           { return nil }
func (c *fakeIdxConn) Begin() (sqldriver.Tx, error)           { return nil, nil }
func (c *fakeIdxConn) QueryContext(_ context.Context, _ string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	return &fakeIdxRows{cols: c.cols, rows: c.rows}, nil
}

type fakeIdxRows struct {
	cols []string
	rows [][]sqldriver.Value
	pos  int
}

func (r *fakeIdxRows) Columns() []string { return r.cols }
func (r *fakeIdxRows) Close() error      { return nil }
func (r *fakeIdxRows) Next(dest []sqldriver.Value) error {
	if r.pos >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.pos])
	r.pos++
	return nil
}

func TestScanMSSQLIndexRows_IncludeAndOrder(t *testing.T) {
	db := sql.OpenDB(&fakeIdxConnector{
		cols: []string{"index_name", "column_name", "is_unique", "is_primary_key", "type_desc", "is_included_column", "is_descending_key", "filter_definition"},
		rows: [][]sqldriver.Value{
			{"IX_t", "a", false, false, "NONCLUSTERED", false, false, "([a]>(0))"},
			{"IX_t", "c", false, false, "NONCLUSTERED", false, true, "([a]>(0))"},
			{"IX_t", "b", false, false, "NONCLUSTERED", true, false, "([a]>(0))"},
			{"IX_plain", "id", true, false, "NONCLUSTERED", false, false, ""},
		},
	})
	defer db.Close()

	rows, err := db.QueryContext(context.Background(), "SELECT 1")
	if err != nil {
		t.Fatalf("query failed: %v", err)
	}
	defer rows.Close()

	got, err := scanMSSQLIndexRows(rows)
	if err != nil {
		t.Fatalf("scanMSSQLIndexRows failed: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 indexes, got %d", len(got))
	}
	if !reflect.DeepEqual(got[0].Columns, []string{"a", "c"}) {
		t.Fatalf("IX_t Columns = %v, want [a c]", got[0].Columns)
	}
	if !reflect.DeepEqual(got[0].IncludedColumns, []string{"b"}) {
		t.Fatalf("IX_t IncludedColumns = %v, want [b]", got[0].IncludedColumns)
	}
	if !reflect.DeepEqual(got[0].Descending, []bool{false, true}) {
		t.Fatalf("IX_t Descending = %v, want [false true]", got[0].Descending)
	}
	if got[0].Filter != "([a]>(0))" {
		t.Fatalf("IX_t Filter = %q, want ([a]>(0))", got[0].Filter)
	}
	if got[1].Descending != nil {
		t.Fatalf("IX_plain Descending = %v, want nil", got[1].Descending)
	}
}

type fakeMetaConnector struct {
	queryFn func(query string) (sqldriver.Rows, error)
}

func (c *fakeMetaConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakeMetaConn{queryFn: c.queryFn}, nil
}
func (c *fakeMetaConnector) Driver() sqldriver.Driver { return nil }

type fakeMetaConn struct {
	queryFn func(query string) (sqldriver.Rows, error)
}

func (c *fakeMetaConn) Prepare(string) (sqldriver.Stmt, error) { return nil, nil }
func (c *fakeMetaConn) Close() error                           { return nil }
func (c *fakeMetaConn) Begin() (sqldriver.Tx, error)           { return nil, nil }
func (c *fakeMetaConn) QueryContext(ctx context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return c.queryFn(query)
}

type fakeErrRows struct {
	cols    []string
	rows    [][]sqldriver.Value
	pos     int
	nextErr error
}

func (r *fakeErrRows) Columns() []string { return r.cols }
func (r *fakeErrRows) Close() error      { return nil }
func (r *fakeErrRows) Next(dest []sqldriver.Value) error {
	if r.pos >= len(r.rows) {
		if r.nextErr != nil {
			return r.nextErr
		}
		return io.EOF
	}
	copy(dest, r.rows[r.pos])
	r.pos++
	return nil
}

func TestGetTableStructure_MS18ColumnCommentJoin(t *testing.T) {
	var capturedColQuery string
	db := sql.OpenDB(&fakeMetaConnector{
		queryFn: func(query string) (sqldriver.Rows, error) {
			switch {
			case strings.Contains(query, "INFORMATION_SCHEMA.COLUMNS"):
				capturedColQuery = query
				return &fakeErrRows{
					cols: []string{"COLUMN_NAME", "DATA_TYPE", "CHARACTER_MAXIMUM_LENGTH", "NUMERIC_PRECISION", "NUMERIC_SCALE", "IS_NULLABLE", "COLUMN_DEFAULT", "is_identity", "comment", "is_computed", "computed_definition", "is_persisted"},
					rows: [][]sqldriver.Value{
						{"a", "int", nil, int64(10), int64(0), "YES", nil, int64(0), nil, int64(0), nil, nil},
						{"c", "int", nil, int64(10), int64(0), "YES", nil, int64(0), "komentar c", int64(0), nil, nil},
					},
				}, nil
			case strings.Contains(query, "CONSTRAINT_TYPE = 'PRIMARY KEY'"):
				return &fakeErrRows{cols: []string{"COLUMN_NAME"}}, nil
			case strings.Contains(query, "sys.foreign_keys"):
				return &fakeErrRows{cols: []string{"constraint_name", "column_name", "ref_schema", "ref_table", "ref_column", "on_update", "on_delete"}}, nil
			case strings.Contains(query, "sys.indexes"):
				return &fakeErrRows{cols: []string{"index_name", "column_name", "is_unique", "is_primary_key", "type_desc", "is_included_column", "is_descending_key", "filter_definition"}}, nil
			case strings.Contains(query, "sys.check_constraints"):
				return &fakeErrRows{cols: []string{"name", "definition"}}, nil
			case strings.Contains(query, "sys.triggers"):
				return &fakeErrRows{cols: []string{"name", "timing", "events", "stmt"}}, nil
			default:
				return &fakeErrRows{cols: []string{"val"}}, nil
			}
		},
	})
	defer db.Close()

	drv := &MSSQLDriver{db: db}
	st, err := drv.GetTableStructure(context.Background(), "", "dbo", "c")
	if err != nil {
		t.Fatalf("GetTableStructure failed: %v", err)
	}
	if !strings.Contains(capturedColQuery, "ep.class = 1") {
		t.Errorf("expected extended_properties join to filter ep.class = 1, got:\n%s", capturedColQuery)
	}
	if !strings.Contains(capturedColQuery, "ep.minor_id = sc.column_id") {
		t.Errorf("expected extended_properties join to use ep.minor_id = sc.column_id, got:\n%s", capturedColQuery)
	}
	if strings.Contains(capturedColQuery, "ep.minor_id = COALESCE") || strings.Contains(capturedColQuery, "c.ORDINAL_POSITION\n\t\t\tAND ep.name") {
		t.Errorf("expected extended_properties join not to fall back to ORDINAL_POSITION, got:\n%s", capturedColQuery)
	}
	if len(st.Columns) != 2 || st.Columns[1].Name != "c" || st.Columns[1].Comment != "komentar c" {
		t.Fatalf("unexpected columns: %+v", st.Columns)
	}
}

func TestGetTableStructure_MS21ErrorsAndNotFound(t *testing.T) {
	t.Run("table not found returns error", func(t *testing.T) {
		db := sql.OpenDB(&fakeMetaConnector{
			queryFn: func(query string) (sqldriver.Rows, error) {
				return &fakeErrRows{
					cols: []string{"COLUMN_NAME", "DATA_TYPE", "CHARACTER_MAXIMUM_LENGTH", "NUMERIC_PRECISION", "NUMERIC_SCALE", "IS_NULLABLE", "COLUMN_DEFAULT", "is_identity", "comment", "is_computed", "computed_definition", "is_persisted"},
				}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db}
		_, err := drv.GetTableStructure(context.Background(), "", "dbo", "tidak_ada")
		if err == nil || !strings.Contains(err.Error(), "not found") {
			t.Fatalf("expected not found error, got: %v", err)
		}
	})

	t.Run("cancelled context returns error", func(t *testing.T) {
		db := sql.OpenDB(&fakeMetaConnector{
			queryFn: func(query string) (sqldriver.Rows, error) {
				return &fakeErrRows{cols: []string{"val"}}, nil
			},
		})
		defer db.Close()

		ctx, cancel := context.WithCancel(context.Background())
		cancel()

		drv := &MSSQLDriver{db: db}
		if _, err := drv.GetTableStructure(ctx, "", "dbo", "users"); err == nil {
			t.Fatal("expected error for cancelled context")
		}
	})

	t.Run("pk query error is not swallowed", func(t *testing.T) {
		pkBoom := errors.New("pk permission denied")
		db := sql.OpenDB(&fakeMetaConnector{
			queryFn: func(query string) (sqldriver.Rows, error) {
				if strings.Contains(query, "INFORMATION_SCHEMA.COLUMNS") {
					return &fakeErrRows{
						cols: []string{"COLUMN_NAME", "DATA_TYPE", "CHARACTER_MAXIMUM_LENGTH", "NUMERIC_PRECISION", "NUMERIC_SCALE", "IS_NULLABLE", "COLUMN_DEFAULT", "is_identity", "comment", "is_computed", "computed_definition", "is_persisted"},
						rows: [][]sqldriver.Value{
							{"id", "int", nil, int64(10), int64(0), "NO", nil, int64(1), nil, int64(0), nil, nil},
						},
					}, nil
				}
				if strings.Contains(query, "CONSTRAINT_TYPE = 'PRIMARY KEY'") {
					return nil, pkBoom
				}
				return &fakeErrRows{cols: []string{"val"}}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db}
		_, err := drv.GetTableStructure(context.Background(), "", "dbo", "users")
		if !errors.Is(err, pkBoom) {
			t.Fatalf("expected pkBoom error, got: %v", err)
		}
	})

	t.Run("columns rows.Err is not swallowed", func(t *testing.T) {
		iterErr := errors.New("stream interrupted")
		db := sql.OpenDB(&fakeMetaConnector{
			queryFn: func(query string) (sqldriver.Rows, error) {
				return &fakeErrRows{
					cols: []string{"COLUMN_NAME", "DATA_TYPE", "CHARACTER_MAXIMUM_LENGTH", "NUMERIC_PRECISION", "NUMERIC_SCALE", "IS_NULLABLE", "COLUMN_DEFAULT", "is_identity", "comment", "is_computed", "computed_definition", "is_persisted"},
					rows: [][]sqldriver.Value{
						{"id", "int", nil, int64(10), int64(0), "NO", nil, int64(1), nil, int64(0), nil, nil},
					},
					nextErr: iterErr,
				}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db}
		_, err := drv.GetTableStructure(context.Background(), "", "dbo", "users")
		if !errors.Is(err, iterErr) {
			t.Fatalf("expected iterErr, got: %v", err)
		}
	})
}

func TestListObjects_MS21ErrorsNotSwallowed(t *testing.T) {
	t.Run("rows.Err on tables query", func(t *testing.T) {
		iterErr := errors.New("rows iteration failed")
		db := sql.OpenDB(&fakeMetaConnector{
			queryFn: func(query string) (sqldriver.Rows, error) {
				return &fakeErrRows{
					cols:    []string{"schema", "name", "type", "row_estimate", "temporal_type"},
					rows:    [][]sqldriver.Value{{"dbo", "users", "table", int64(10), int64(0)}},
					nextErr: iterErr,
				}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db}
		_, err := drv.ListObjects(context.Background(), "", "dbo")
		if !errors.Is(err, iterErr) {
			t.Fatalf("expected iterErr, got: %v", err)
		}
	})

	t.Run("routine query error", func(t *testing.T) {
		routineErr := errors.New("routine permission denied")
		db := sql.OpenDB(&fakeMetaConnector{
			queryFn: func(query string) (sqldriver.Rows, error) {
				if strings.Contains(query, "INFORMATION_SCHEMA.ROUTINES") {
					return nil, routineErr
				}
				return &fakeErrRows{cols: []string{"schema", "name", "type", "row_estimate", "temporal_type"}}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db}
		_, err := drv.ListObjects(context.Background(), "", "dbo")
		if !errors.Is(err, routineErr) {
			t.Fatalf("expected routineErr, got: %v", err)
		}
	})

	t.Run("sequence query error", func(t *testing.T) {
		seqErr := errors.New("sequence permission denied")
		db := sql.OpenDB(&fakeMetaConnector{
			queryFn: func(query string) (sqldriver.Rows, error) {
				if strings.Contains(query, "INFORMATION_SCHEMA.ROUTINES") {
					return &fakeErrRows{cols: []string{"ROUTINE_SCHEMA", "ROUTINE_NAME", "ROUTINE_TYPE"}}, nil
				}
				if strings.Contains(query, "sys.sequences") {
					return nil, seqErr
				}
				return &fakeErrRows{cols: []string{"schema", "name", "type", "row_estimate", "temporal_type"}}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db}
		_, err := drv.ListObjects(context.Background(), "", "dbo")
		if !errors.Is(err, seqErr) {
			t.Fatalf("expected seqErr, got: %v", err)
		}
	})
}

func TestSkipMSSQLInsertColumn_MS32(t *testing.T) {
	cases := []struct {
		name        string
		info        insertColInfo
		val         any
		skip, ident bool
	}{
		{"identity nil", insertColInfo{identity: true}, nil, true, false},
		{"identity empty", insertColInfo{identity: true}, "  ", true, false},
		{"identity set", insertColInfo{identity: true}, 5, false, true},
		{"computed", insertColInfo{computed: true}, "x", true, false},
		{"rowversion", insertColInfo{rowver: true}, nil, true, false},
		{"plain nil", insertColInfo{}, nil, false, false},
	}
	for _, c := range cases {
		skip, ident := skipMSSQLInsertColumn(c.info, c.val)
		if skip != c.skip || ident != c.ident {
			t.Errorf("%s: got (%v,%v) want (%v,%v)", c.name, skip, ident, c.skip, c.ident)
		}
	}
	for _, rt := range []string{"timestamp", "ROWVERSION"} {
		if !isMSSQLRowversionType(rt) {
			t.Errorf("%s should be rowversion", rt)
		}
	}
	if isMSSQLRowversionType("datetime2") {
		t.Error("datetime2 is not rowversion")
	}
}

func TestMergeForJSONRows(t *testing.T) {
	cols := []driver.ColumnMeta{{Name: "JSON_F52E2B61-18A1-11d1-B105-00805F49916B", DataType: "nvarchar"}}
	rows := [][]any{{"{\"a\":"}, {"1"}, {"}"}}

	gotCols, gotRows := mergeForJSONRows(cols, rows)
	if len(gotCols) != 1 || gotCols[0].Name != "JSON" {
		t.Fatalf("gotCols = %+v, want single column named JSON", gotCols)
	}
	if len(gotRows) != 1 || len(gotRows[0]) != 1 || gotRows[0][0] != `{"a":1}` {
		t.Fatalf("gotRows = %#v, want [[{\"a\":1}]]", gotRows)
	}

	xmlCols := []driver.ColumnMeta{{Name: "XML_F52E2B61-18A1-11d1-B105-00805F49916B", DataType: "nvarchar"}}
	xmlRows := [][]any{{"<root>"}, {"<x/>"}, {"</root>"}}
	gotXMLCols, gotXMLRows := mergeForJSONRows(xmlCols, xmlRows)
	if len(gotXMLCols) != 1 || gotXMLCols[0].Name != "XML" {
		t.Fatalf("gotXMLCols = %+v, want single column named XML", gotXMLCols)
	}
	if len(gotXMLRows) != 1 || gotXMLRows[0][0] != "<root><x/></root>" {
		t.Fatalf("gotXMLRows = %#v, want [[<root><x/></root>]]", gotXMLRows)
	}

	emptyCols, emptyRows := mergeForJSONRows(cols, [][]any{})
	if emptyCols[0].Name != "JSON" || len(emptyRows) != 0 {
		t.Fatalf("empty merge unexpected: cols=%+v rows=%#v", emptyCols, emptyRows)
	}

	otherCols := []driver.ColumnMeta{{Name: "id"}, {Name: "name"}}
	otherRows := [][]any{{1, "a"}, {2, "b"}}
	unchangedCols, unchangedRows := mergeForJSONRows(otherCols, otherRows)
	if !reflect.DeepEqual(unchangedCols, otherCols) || !reflect.DeepEqual(unchangedRows, otherRows) {
		t.Fatalf("non-JSON/XML result should be unchanged")
	}
}

func TestMergeForJSONXMLResult(t *testing.T) {
	res := &driver.QueryResult{
		Columns: []driver.ColumnMeta{{Name: "JSON_F52E2B61-18A1-11d1-B105-00805F49916B"}},
		Rows:    [][]any{{"["}, {"1"}, {"]"}},
		Results: []driver.StatementResult{
			{
				Columns:      []driver.ColumnMeta{{Name: "JSON_F52E2B61-18A1-11d1-B105-00805F49916B"}},
				Rows:         [][]any{{"["}, {"1"}, {"]"}},
				RowsAffected: 3,
			},
		},
	}
	mergeForJSONXMLResult(res)
	if res.Columns[0].Name != "JSON" || len(res.Rows) != 1 || res.Rows[0][0] != "[1]" {
		t.Fatalf("top-level not merged: cols=%+v rows=%#v", res.Columns, res.Rows)
	}
	if res.Results[0].Columns[0].Name != "JSON" || len(res.Results[0].Rows) != 1 || res.Results[0].RowsAffected != 1 {
		t.Fatalf("statement result not merged: %+v", res.Results[0])
	}
}

func TestParseMSSQLExplain(t *testing.T) {
	cases := []struct {
		in      string
		inner   string
		analyze bool
		ok      bool
	}{
		{"EXPLAIN SELECT 1", "SELECT 1", false, true},
		{"explain analyze  SELECT 1", "SELECT 1", true, true},
		{"EXPLAINSELECT 1", "EXPLAINSELECT 1", false, false},
		{"SELECT 1", "SELECT 1", false, false},
	}
	for _, c := range cases {
		inner, analyze, ok := parseMSSQLExplain(c.in)
		if ok != c.ok || (ok && (inner != c.inner || analyze != c.analyze)) {
			t.Errorf("parseMSSQLExplain(%q) = %q,%v,%v", c.in, inner, analyze, ok)
		}
	}
}
func TestIsMSSQLReadOnlySelect(t *testing.T) {
	for in, want := range map[string]bool{
		"SELECT * FROM t":                      true,
		"-- c\nselect 1;":                      true,
		"WITH a AS (SELECT 1) SELECT * FROM a": true,
		"SELECT * INTO #x FROM t":              false,
		"WITH a AS (SELECT 1) DELETE FROM t":   false,
		"SELECT 1; DROP TABLE t":               false,
		"UPDATE t SET a=1":                     false,
		"SELECTED":                             false,
	} {
		if got := isMSSQLReadOnlySelect(in); got != want {
			t.Errorf("isMSSQLReadOnlySelect(%q) = %v, want %v", in, got, want)
		}
	}
}
func TestKeepShowplanResult(t *testing.T) {
	plan := driver.StatementResult{Columns: []driver.ColumnMeta{{Name: mssqlShowplanColumn}}, Rows: [][]any{{"<ShowPlanXML/>"}}}
	res := &driver.QueryResult{
		Results: []driver.StatementResult{
			{Columns: []driver.ColumnMeta{{Name: "a"}}, Rows: [][]any{{1}}},
			plan,
		},
	}
	keepShowplanResult(res)
	if len(res.Results) != 1 || len(res.Rows) != 1 || res.Rows[0][0] != "<ShowPlanXML/>" || res.Columns[0].Name != mssqlShowplanColumn {
		t.Fatalf("unexpected result: %+v", res)
	}
	noPlan := &driver.QueryResult{Results: []driver.StatementResult{{Columns: []driver.ColumnMeta{{Name: "a"}}}}}
	keepShowplanResult(noPlan)
	if len(noPlan.Results) != 1 {
		t.Fatalf("result without showplan must be untouched")
	}
}
type fakeNoticeString string

func (s fakeNoticeString) String() string { return string(s) }

type fakeReturnMessageConnector struct {
	queryFn func(ctx context.Context, query string, retmsg *sqlexp.ReturnMessage) (sqldriver.Rows, error)
}

func (c *fakeReturnMessageConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakeReturnMessageConn{queryFn: c.queryFn}, nil
}

func (c *fakeReturnMessageConnector) Driver() sqldriver.Driver { return nil }

type fakeReturnMessageConn struct {
	queryFn func(ctx context.Context, query string, retmsg *sqlexp.ReturnMessage) (sqldriver.Rows, error)
}

func (c *fakeReturnMessageConn) Prepare(string) (sqldriver.Stmt, error) { return nil, nil }
func (c *fakeReturnMessageConn) Close() error                         { return nil }
func (c *fakeReturnMessageConn) Begin() (sqldriver.Tx, error)         { return nil, nil }

func (c *fakeReturnMessageConn) CheckNamedValue(nv *sqldriver.NamedValue) error {
	if _, ok := nv.Value.(*sqlexp.ReturnMessage); ok {
		return nil
	}
	return sqldriver.ErrSkip
}

func (c *fakeReturnMessageConn) QueryContext(ctx context.Context, query string, args []sqldriver.NamedValue) (sqldriver.Rows, error) {
	var retmsg *sqlexp.ReturnMessage
	for _, a := range args {
		if rm, ok := a.Value.(*sqlexp.ReturnMessage); ok {
			retmsg = rm
			sqlexp.ReturnMessageInit(retmsg)
		}
	}
	return c.queryFn(ctx, query, retmsg)
}

type fakeMsgRows struct {
	cols []string
	rows [][]sqldriver.Value
	idx  int
}

func (r *fakeMsgRows) Columns() []string { return r.cols }
func (r *fakeMsgRows) Close() error      { return nil }
func (r *fakeMsgRows) Next(dest []sqldriver.Value) error {
	if r.idx >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.idx])
	r.idx++
	return nil
}

func TestExecuteMSSQLBatchesWithMessages(t *testing.T) {
	t.Run("print and select", func(t *testing.T) {
		db := sql.OpenDB(&fakeReturnMessageConnector{
			queryFn: func(ctx context.Context, _ string, retmsg *sqlexp.ReturnMessage) (sqldriver.Rows, error) {
				go func() {
					_ = sqlexp.ReturnMessageEnqueue(ctx, retmsg, sqlexp.MsgNotice{Message: fakeNoticeString("halo")})
					_ = sqlexp.ReturnMessageEnqueue(ctx, retmsg, sqlexp.MsgNext{})
					_ = sqlexp.ReturnMessageEnqueue(ctx, retmsg, sqlexp.MsgRowsAffected{Count: 1})
					_ = sqlexp.ReturnMessageEnqueue(ctx, retmsg, sqlexp.MsgNextResultSet{})
				}()
				return &fakeMsgRows{
					cols: []string{"c"},
					rows: [][]sqldriver.Value{{int64(1)}},
				}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db, defaultDB: "master"}
		res, err := drv.Execute(context.Background(), driver.QueryRequest{
			SQL: "PRINT 'halo'; SELECT 1 AS c;",
		})
		if err != nil {
			t.Fatalf("Execute failed: %v", err)
		}
		if len(res.Results) != 1 {
			t.Fatalf("len(Results) = %d, want 1", len(res.Results))
		}
		if !reflect.DeepEqual(res.Results[0].Warnings, []string{"halo"}) {
			t.Fatalf("Warnings = %#v, want [\"halo\"]", res.Results[0].Warnings)
		}
		if len(res.Results[0].Rows) != 1 || res.Results[0].Rows[0][0] != int64(1) {
			t.Fatalf("Rows = %#v, want [[1]]", res.Results[0].Rows)
		}
	})

	t.Run("print only without result sets", func(t *testing.T) {
		db := sql.OpenDB(&fakeReturnMessageConnector{
			queryFn: func(ctx context.Context, _ string, retmsg *sqlexp.ReturnMessage) (sqldriver.Rows, error) {
				go func() {
					_ = sqlexp.ReturnMessageEnqueue(ctx, retmsg, sqlexp.MsgNotice{Message: fakeNoticeString("only msg")})
					_ = sqlexp.ReturnMessageEnqueue(ctx, retmsg, sqlexp.MsgNextResultSet{})
				}()
				return &fakeMsgRows{}, nil
			},
		})
		defer db.Close()

		drv := &MSSQLDriver{db: db, defaultDB: "master"}
		res, err := drv.Execute(context.Background(), driver.QueryRequest{
			SQL: "PRINT 'only msg';",
		})
		if err != nil {
			t.Fatalf("Execute failed: %v", err)
		}
		if len(res.Results) != 1 {
			t.Fatalf("len(Results) = %d, want 1", len(res.Results))
		}
		if !reflect.DeepEqual(res.Results[0].Warnings, []string{"only msg"}) {
			t.Fatalf("Warnings = %#v, want [\"only msg\"]", res.Results[0].Warnings)
		}
		if len(res.Results[0].Columns) != 0 {
			t.Fatalf("Columns = %+v, want empty", res.Results[0].Columns)
		}
	})
}

type fakeExecConnector struct {
	execFn func(ctx context.Context, query string) error
}

func (c *fakeExecConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakeExecConn{execFn: c.execFn}, nil
}

func (c *fakeExecConnector) Driver() sqldriver.Driver { return nil }

type fakeExecConn struct {
	execFn func(ctx context.Context, query string) error
}

func (c *fakeExecConn) Prepare(string) (sqldriver.Stmt, error) { return nil, errors.New("unused") }
func (c *fakeExecConn) Close() error                           { return nil }
func (c *fakeExecConn) Begin() (sqldriver.Tx, error)           { return nil, errors.New("unused") }
func (c *fakeExecConn) ExecContext(ctx context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Result, error) {
	if c.execFn != nil {
		if err := c.execFn(ctx, query); err != nil {
			return nil, err
		}
	}
	return sqldriver.RowsAffected(0), nil
}

func TestBuildDropDatabaseSQL(t *testing.T) {
	tests := []struct {
		db      string
		single  bool
		want    string
		wantErr bool
	}{
		{db: "appdb", single: false, want: "DROP DATABASE [appdb];"},
		{db: "appdb", single: true, want: "ALTER DATABASE [appdb] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [appdb];"},
		{db: "my]db", single: true, want: "ALTER DATABASE [my]]db] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [my]]db];"},
		{db: "", single: false, wantErr: true},
		{db: "   ", single: true, wantErr: true},
		{db: "master", single: true, wantErr: true},
		{db: "model", single: false, wantErr: true},
		{db: "msdb", single: true, wantErr: true},
		{db: "tempdb", single: false, wantErr: true},
		{db: "MASTER", single: true, wantErr: true},
		{db: "TempDB", single: false, wantErr: true},
	}

	for _, tt := range tests {
		got, err := buildDropDatabaseSQL(tt.db, tt.single)
		if tt.wantErr {
			if err == nil {
				t.Errorf("buildDropDatabaseSQL(%q, %v) expected error, got %q", tt.db, tt.single, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("buildDropDatabaseSQL(%q, %v) unexpected error: %v", tt.db, tt.single, err)
			continue
		}
		if got != tt.want {
			t.Errorf("buildDropDatabaseSQL(%q, %v) = %q; want %q", tt.db, tt.single, got, tt.want)
		}
	}
}

func TestCloseDatabasePool(t *testing.T) {
	drv, err := NewMSSQLDriver("sqlserver://u:p@localhost:1433?database=master")
	if err != nil {
		t.Fatalf("NewMSSQLDriver: %v", err)
	}
	defer drv.Close()

	if _, err := drv.dbFor("analytics"); err != nil {
		t.Fatalf("dbFor(analytics): %v", err)
	}
	if _, err := drv.tabDBFor("analytics"); err != nil {
		t.Fatalf("tabDBFor(analytics): %v", err)
	}
	if _, err := drv.dbFor("reporting"); err != nil {
		t.Fatalf("dbFor(reporting): %v", err)
	}

	// Empty and defaultDB calls must be no-ops.
	drv.CloseDatabasePool("")
	drv.CloseDatabasePool("master")

	drv.CloseDatabasePool("ANALYTICS")

	drv.mu.Lock()
	_, hasMetaAnalytics := drv.pools["analytics"]
	_, hasTabAnalytics := drv.tabPools["analytics"]
	_, hasMetaReporting := drv.pools["reporting"]
	poolOrder := append([]string(nil), drv.poolOrder...)
	tabOrder := append([]string(nil), drv.tabPoolOrder...)
	drv.mu.Unlock()

	if hasMetaAnalytics || hasTabAnalytics {
		t.Fatalf("CloseDatabasePool should remove both metadata and tab pools for analytics (meta=%v, tab=%v)", hasMetaAnalytics, hasTabAnalytics)
	}
	if !hasMetaReporting {
		t.Fatalf("CloseDatabasePool should not remove unrelated reporting pool")
	}
	if !reflect.DeepEqual(poolOrder, []string{"reporting"}) {
		t.Fatalf("poolOrder = %v, want [reporting]", poolOrder)
	}
	if len(tabOrder) != 0 {
		t.Fatalf("tabPoolOrder = %v, want empty", tabOrder)
	}
}

func TestDropDatabase(t *testing.T) {
	var executed []string
	masterDB := sql.OpenDB(&fakeExecConnector{
		execFn: func(_ context.Context, query string) error {
			executed = append(executed, query)
			return nil
		},
	})
	defer masterDB.Close()

	metaAnalytics := sql.OpenDB(&fakeExecConnector{})
	tabAnalytics := sql.OpenDB(&fakeExecConnector{})

	drv := &MSSQLDriver{
		db:           masterDB,
		defaultDB:    "master",
		pools:        map[string]*sql.DB{"analytics": metaAnalytics},
		poolOrder:    []string{"analytics"},
		tabPools:     map[string]*sql.DB{"analytics": tabAnalytics},
		tabPoolOrder: []string{"analytics"},
	}

	if err := drv.DropDatabase(context.Background(), "master", true); err == nil {
		t.Fatalf("expected error dropping system database master")
	}
	if err := drv.DropDatabase(context.Background(), "msdb", false); err == nil {
		t.Fatalf("expected error dropping system database msdb")
	}
	if len(executed) != 0 {
		t.Fatalf("expected no SQL executed for system DBs, got %v", executed)
	}

	if err := drv.DropDatabase(context.Background(), "analytics", true); err != nil {
		t.Fatalf("DropDatabase(analytics, true) failed: %v", err)
	}
	drv.mu.Lock()
	_, hasMeta := drv.pools["analytics"]
	_, hasTab := drv.tabPools["analytics"]
	drv.mu.Unlock()
	if hasMeta || hasTab {
		t.Fatalf("expected analytics pools to be closed and evicted (meta=%v, tab=%v)", hasMeta, hasTab)
	}

	if err := drv.DropDatabase(context.Background(), "reporting", false); err != nil {
		t.Fatalf("DropDatabase(reporting, false) failed: %v", err)
	}

	wantExecuted := []string{
		"ALTER DATABASE [analytics] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [analytics];",
		"DROP DATABASE [reporting];",
	}
	if !reflect.DeepEqual(executed, wantExecuted) {
		t.Fatalf("executed SQL = %#v, want %#v", executed, wantExecuted)
	}
}

func TestListObjects_MS33Discovery(t *testing.T) {
	db := sql.OpenDB(&fakeMetaConnector{
		queryFn: func(query string) (sqldriver.Rows, error) {
			switch {
			case strings.Contains(query, "INFORMATION_SCHEMA.ROUTINES"):
				return &fakeErrRows{
					cols: []string{"ROUTINE_SCHEMA", "ROUTINE_NAME", "ROUTINE_TYPE"},
					rows: [][]sqldriver.Value{
						{"dbo", "sp_sync", "PROCEDURE"},
						{"dbo", "fn_calc", "FUNCTION"},
					},
				}, nil
			case strings.Contains(query, "sys.sequences"):
				return &fakeErrRows{
					cols: []string{"schema", "name"},
					rows: [][]sqldriver.Value{{"dbo", "order_seq"}},
				}, nil
			case strings.Contains(query, "sys.synonyms"):
				return &fakeErrRows{
					cols: []string{"schema", "name", "target"},
					rows: [][]sqldriver.Value{{"dbo", "syn_users", "[other].[dbo].[users]"}},
				}, nil
			case strings.Contains(query, "sys.types"):
				return &fakeErrRows{
					cols: []string{"schema", "name", "kind"},
					rows: [][]sqldriver.Value{
						{"dbo", "IdList", "TABLE TYPE"},
						{"dbo", "PhoneNumber", "USER TYPE"},
					},
				}, nil
			default:
				return &fakeErrRows{
					cols: []string{"schema", "name", "type", "row_estimate", "temporal_type"},
					rows: [][]sqldriver.Value{
						{"dbo", "orders", "table", int64(42), int64(2)},
						{"dbo", "orders_history", "table", int64(100), int64(1)},
						{"dbo", "v_orders", "view", int64(0), int64(0)},
					},
				}, nil
			}
		},
	})
	defer db.Close()

	drv := &MSSQLDriver{db: db}
	objs, err := drv.ListObjects(context.Background(), "", "dbo")
	if err != nil {
		t.Fatalf("ListObjects failed: %v", err)
	}

	byKey := make(map[string]driver.ObjectSummary, len(objs))
	for _, o := range objs {
		byKey[o.Type+":"+o.Name] = o
	}

	if o := byKey["table:orders"]; o.Comment != "[TEMPORAL]" || o.IsInternal {
		t.Fatalf("temporal table orders = %+v, want Comment=[TEMPORAL] and IsInternal=false", o)
	}
	if o := byKey["table:orders_history"]; o.Comment != "[TEMPORAL HISTORY]" || !o.IsInternal {
		t.Fatalf("temporal history orders_history = %+v, want Comment=[TEMPORAL HISTORY] and IsInternal=true", o)
	}
	if o := byKey["routine:sp_sync"]; o.RoutineType != "PROCEDURE" {
		t.Fatalf("sp_sync RoutineType = %q, want PROCEDURE", o.RoutineType)
	}
	if o := byKey["routine:fn_calc"]; o.RoutineType != "FUNCTION" {
		t.Fatalf("fn_calc RoutineType = %q, want FUNCTION", o.RoutineType)
	}
	if o := byKey["synonym:syn_users"]; o.TargetTable != "[other].[dbo].[users]" {
		t.Fatalf("syn_users = %+v, want TargetTable=[other].[dbo].[users]", o)
	}
	if o := byKey["type:IdList"]; o.Comment != "[TABLE TYPE]" {
		t.Fatalf("IdList = %+v, want Comment=[TABLE TYPE]", o)
	}
	if o := byKey["type:PhoneNumber"]; o.Comment != "[USER TYPE]" {
		t.Fatalf("PhoneNumber = %+v, want Comment=[USER TYPE]", o)
	}
}

func TestListDatabases_MS34HasDBAccessFilter(t *testing.T) {
	var seenQuery string
	db := sql.OpenDB(&fakeMetaConnector{
		queryFn: func(query string) (sqldriver.Rows, error) {
			seenQuery = query
			return &fakeErrRows{
				cols: []string{"name"},
				rows: [][]sqldriver.Value{{"app_db"}, {"master"}},
			}, nil
		},
	})
	defer db.Close()

	drv := &MSSQLDriver{db: db}
	dbs, err := drv.ListDatabases(context.Background())
	if err != nil {
		t.Fatalf("ListDatabases failed: %v", err)
	}
	if !strings.Contains(seenQuery, "HAS_DBACCESS(name) = 1") {
		t.Fatalf("expected HAS_DBACCESS(name) = 1 in query, got: %s", seenQuery)
	}
	if !reflect.DeepEqual(dbs, []string{"app_db", "master"}) {
		t.Fatalf("dbs = %v, want [app_db master]", dbs)
	}
}

func TestDBFor_MS36AsyncRetireRace(t *testing.T) {
	drv, err := NewMSSQLDriver("sqlserver://sa:pass@127.0.0.1:1?database=master&dial+timeout=1")
	if err != nil {
		t.Fatalf("NewMSSQLDriver failed: %v", err)
	}
	drv.retireGrace = 25 * time.Millisecond
	defer drv.Close()

	var wg sync.WaitGroup
	errCh := make(chan error, 40)
	for g := 0; g < 20; g++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			dbName := "db_" + string(rune('a'+idx))
			pool, err := drv.dbFor(dbName)
			if err != nil {
				errCh <- err
				return
			}
			// Simulate the window between dbFor returning and caller using the pool.
			time.Sleep(5 * time.Millisecond)
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Millisecond)
			defer cancel()
			if _, connErr := pool.Conn(ctx); connErr != nil && strings.Contains(connErr.Error(), "database is closed") {
				errCh <- connErr
			}
		}(g)
	}
	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Fatalf("unexpected error during concurrent dbFor: %v", e)
	}
}

type fakeStreamResultSet struct {
	cols []string
	rows [][]sqldriver.Value
}

type fakeStreamConnector struct {
	queryFn func(query string) ([]fakeStreamResultSet, error)
}

func (c *fakeStreamConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakeStreamConn{queryFn: c.queryFn}, nil
}
func (c *fakeStreamConnector) Driver() sqldriver.Driver { return nil }

type fakeStreamConn struct {
	queryFn func(query string) ([]fakeStreamResultSet, error)
}

func (c *fakeStreamConn) Prepare(string) (sqldriver.Stmt, error) { return nil, nil }
func (c *fakeStreamConn) Close() error                         { return nil }
func (c *fakeStreamConn) Begin() (sqldriver.Tx, error)         { return nil, nil }
func (c *fakeStreamConn) QueryContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	sets, err := c.queryFn(query)
	if err != nil {
		return nil, err
	}
	return &fakeStreamRows{sets: sets}, nil
}

type fakeStreamRows struct {
	sets []fakeStreamResultSet
	set  int
	pos  int
}

func (r *fakeStreamRows) Columns() []string {
	if r.set >= len(r.sets) {
		return nil
	}
	return r.sets[r.set].cols
}
func (r *fakeStreamRows) Close() error { return nil }
func (r *fakeStreamRows) Next(dest []sqldriver.Value) error {
	if r.set >= len(r.sets) || r.pos >= len(r.sets[r.set].rows) {
		return io.EOF
	}
	copy(dest, r.sets[r.set].rows[r.pos])
	r.pos++
	return nil
}
func (r *fakeStreamRows) HasNextResultSet() bool {
	return r.set+1 < len(r.sets)
}
func (r *fakeStreamRows) NextResultSet() error {
	if r.set+1 >= len(r.sets) {
		return io.EOF
	}
	r.set++
	r.pos = 0
	return nil
}

func TestStreamQuery_MS37BatchesAndMultipleResultSets(t *testing.T) {
	var seenQueries []string
	db := sql.OpenDB(&fakeStreamConnector{
		queryFn: func(query string) ([]fakeStreamResultSet, error) {
			seenQueries = append(seenQueries, query)
			if strings.Contains(query, "CREATE TABLE #t") {
				return []fakeStreamResultSet{
					{cols: nil, rows: nil}, // DML/DDL with no columns
					{cols: []string{"id", "val"}, rows: [][]sqldriver.Value{{int64(1), "a"}}},
				}, nil
			}
			return []fakeStreamResultSet{
				{cols: []string{"id", "val"}, rows: [][]sqldriver.Value{{int64(2), "b"}}},
				{cols: []string{"id", "val"}, rows: [][]sqldriver.Value{{int64(3), "c"}}},
			}, nil
		},
	})
	defer db.Close()

	drv := &MSSQLDriver{db: db, tabDB: db, defaultDB: "master"}
	defer drv.Close()

	var streamed [][]any
	err := drv.StreamQuery(context.Background(), driver.QueryRequest{
		TabID: "tab-1",
		SQL:   "CREATE TABLE #t (id INT);\nGO\nSELECT id, val FROM #t;",
	}, func(cols []driver.ColumnMeta, row []any) error {
		streamed = append(streamed, row)
		return nil
	})
	if err != nil {
		t.Fatalf("StreamQuery failed: %v", err)
	}
	if len(seenQueries) != 2 {
		t.Fatalf("expected 2 batches executed, got %d: %v", len(seenQueries), seenQueries)
	}
	if len(streamed) != 3 {
		t.Fatalf("expected 3 streamed rows across batches and result sets, got %d: %v", len(streamed), streamed)
	}
}

func TestMainDatabaseNotAliasedAndListSchemasFallback_MS41(t *testing.T) {
	defaultDB := sql.OpenDB(&fakeMetaConnector{})
	defer defaultDB.Close()

	drv := &MSSQLDriver{
		db:        defaultDB,
		connStr:   "sqlserver://sa:pass@127.0.0.1:1?database=master",
		defaultDB: "master",
		pools:     make(map[string]*sql.DB),
		closeCh:   make(chan struct{}),
	}
	defer drv.Close()

	mainPool, err := drv.dbFor("main")
	if err != nil {
		t.Fatalf("dbFor(main) failed: %v", err)
	}
	if mainPool == defaultDB {
		t.Fatalf("expected dbFor(\"main\") to open a dedicated pool rather than aliasing defaultDB")
	}

	// ListSchemas with empty result should query SCHEMA_NAME() instead of returning hardcoded "dbo".
	schemaDB := sql.OpenDB(&fakeMetaConnector{
		queryFn: func(query string) (sqldriver.Rows, error) {
			if strings.Contains(query, "SCHEMA_NAME()") {
				return &fakeErrRows{
					cols: []string{"schema"},
					rows: [][]sqldriver.Value{{"custom_user_schema"}},
				}, nil
			}
			return &fakeErrRows{cols: []string{"schema_name"}}, nil
		},
	})
	defer schemaDB.Close()

	drvSchema := &MSSQLDriver{db: schemaDB, defaultDB: "master"}
	schemas, err := drvSchema.ListSchemas(context.Background(), "")
	if err != nil {
		t.Fatalf("ListSchemas failed: %v", err)
	}
	if !reflect.DeepEqual(schemas, []string{"custom_user_schema"}) {
		t.Fatalf("schemas = %v, want [custom_user_schema]", schemas)
	}
}
