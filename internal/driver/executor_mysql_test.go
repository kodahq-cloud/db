package driver

import (
	"context"
	"database/sql"
	sqldriver "database/sql/driver"
	"io"
	"strings"
	"sync/atomic"
	"testing"
)

func TestWrapSelectForPaging_MySQLFamily(t *testing.T) {
	cases := []struct {
		name    string
		sql     string
		limit   int
		offset  int
		wantOK  bool
		want    string
		dialect string
	}{
		{"first page is pushed down", "SELECT * FROM t;", 100, 0, true, "SELECT * FROM t LIMIT 101", "mysql"},
		{"first page (mariadb)", "SELECT * FROM t", 100, 0, true, "SELECT * FROM t LIMIT 101", "mariadb"},
		{"offset appended, no derived table", "SELECT a.id, b.id FROM a JOIN b ON 1=1", 50, 100, true,
			"SELECT a.id, b.id FROM a JOIN b ON 1=1 LIMIT 51 OFFSET 100", "mysql"},
		{"cte select", "WITH x AS (SELECT 1 AS id) SELECT * FROM x", 10, 0, true,
			"WITH x AS (SELECT 1 AS id) SELECT * FROM x LIMIT 11", "mysql"},
		{"subquery limit does not block", "SELECT * FROM (SELECT id FROM t LIMIT 5) x", 10, 0, true,
			"SELECT * FROM (SELECT id FROM t LIMIT 5) x LIMIT 11", "mysql"},
		{"union", "SELECT 1 UNION SELECT 2", 10, 0, true, "SELECT 1 UNION SELECT 2 LIMIT 11", "mysql"},
		{"string containing LIMIT", "SELECT ' LIMIT 5' AS s FROM t", 10, 0, true,
			"SELECT ' LIMIT 5' AS s FROM t LIMIT 11", "mysql"},
		{"top-level limit", "SELECT * FROM t LIMIT 10", 100, 0, false, "", "mysql"},
		{"top-level limit offset", "SELECT * FROM t LIMIT 10 OFFSET 5", 100, 0, false, "", "mysql"},
		{"for update", "SELECT * FROM t FOR UPDATE", 100, 0, false, "", "mysql"},
		{"lock in share mode", "SELECT * FROM t LOCK IN SHARE MODE", 100, 0, false, "", "mysql"},
		{"into outfile", "SELECT * FROM t INTO OUTFILE '/tmp/x'", 100, 0, false, "", "mysql"},
		{"trailing line comment", "SELECT * FROM t -- c", 100, 0, false, "", "mysql"},
		{"show is untouched", "SHOW TABLES", 100, 0, false, "", "mysql"},
		{"returning is untouched", "INSERT INTO t VALUES (1) RETURNING id", 100, 0, false, "", "mariadb"},
		{"delete returning is untouched", "DELETE FROM t RETURNING id", 100, 0, false, "", "mariadb"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := wrapSelectForPaging(tc.sql, tc.limit, tc.offset, tc.dialect)
			if ok != tc.wantOK {
				t.Fatalf("ok = %v, want %v (got %q)", ok, tc.wantOK, got)
			}
			if ok && got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestNormalizeScannedValue_MySQLBigInt(t *testing.T) {
	const big = int64(9007199254740993) // 2^53 + 1
	cases := []struct {
		name    string
		in      any
		want    any
		dialect string
	}{
		{"int64 above 2^53", big, "9007199254740993", "mysql"},
		{"int64 above 2^53 (mariadb)", big, "9007199254740993", "mariadb"},
		{"negative int64 below -2^53", -big, "-9007199254740993", "mysql"},
		{"uint64 max", uint64(18446744073709551615), "18446744073709551615", "mysql"},
		{"safe int64 stays a number", int64(42), int64(42), "mysql"},
		{"safe uint64 stays a number", uint64(42), uint64(42), "mysql"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := normalizeScannedValue(tc.in, "BIGINT", tc.dialect)
			if got != tc.want {
				t.Fatalf("got %#v, want %#v", got, tc.want)
			}
		})
	}
}

func TestNormalizeScannedValue_MySQLBinaryAndBit(t *testing.T) {
	cases := []struct {
		name     string
		typeName string
		in       []byte
		want     any
	}{
		{"binary uuid", "BINARY", []byte{0xde, 0xad, 0xbe, 0xef}, "0xdeadbeef"},
		{"varbinary", "VARBINARY", []byte{0x00, 0x01}, "0x0001"},
		{"blob", "BLOB", []byte{0xff}, "0xff"},
		{"bit(1)", "BIT", []byte{0x01}, uint64(1)},
		{"varchar stays text", "VARCHAR", []byte("héllo"), "héllo"},
		{"json stays text", "JSON", []byte(`{"a":1}`), `{"a":1}`},
	}
	for _, tc := range cases {
		for _, dialect := range []string{"mysql", "mariadb"} {
			if got := normalizeScannedValue(tc.in, tc.typeName, dialect); got != tc.want {
				t.Errorf("%s/%s: got %#v, want %#v", tc.name, dialect, got, tc.want)
			}
		}
	}
	// Other dialects keep returning the raw string for text/unmapped types.
	if got := normalizeScannedValue([]byte{0x41}, "VARCHAR", "postgres"); got != "A" {
		t.Errorf("postgres changed: %#v", got)
	}
}

type fakeWarningRows struct {
	cols []string
	data [][]sqldriver.Value
	idx  int
}

func (r *fakeWarningRows) Columns() []string { return r.cols }
func (r *fakeWarningRows) Close() error      { return nil }
func (r *fakeWarningRows) Next(dest []sqldriver.Value) error {
	if r.idx >= len(r.data) {
		return io.EOF
	}
	copy(dest, r.data[r.idx])
	r.idx++
	return nil
}

type fakeWarningConn struct {
	showWarningsCount *atomic.Int32
	pendingWarnings   [][]sqldriver.Value
}

func (c *fakeWarningConn) Prepare(string) (sqldriver.Stmt, error) { return nil, nil }
func (c *fakeWarningConn) Close() error                          { return nil }
func (c *fakeWarningConn) Begin() (sqldriver.Tx, error)          { return nil, nil }

func (c *fakeWarningConn) QueryContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	upper := strings.ToUpper(strings.TrimSpace(query))
	if strings.HasPrefix(upper, "SHOW WARNINGS") {
		c.showWarningsCount.Add(1)
		rows := &fakeWarningRows{
			cols: []string{"Level", "Code", "Message"},
			data: c.pendingWarnings,
		}
		c.pendingWarnings = nil
		return rows, nil
	}
	if strings.HasPrefix(upper, "EXPLAIN") {
		c.pendingWarnings = [][]sqldriver.Value{
			{"Note", int64(1003), "/* select#1 */ select 1 AS `1`"},
		}
		return &fakeWarningRows{
			cols: []string{"id", "select_type"},
			data: [][]sqldriver.Value{{int64(1), "SIMPLE"}},
		}, nil
	}
	if strings.HasPrefix(upper, "OPTIMIZE TABLE") {
		c.pendingWarnings = [][]sqldriver.Value{
			{"Note", int64(1105), "Table does not support optimize, doing recreate + analyze instead"},
		}
		return &fakeWarningRows{
			cols: []string{"Table", "Op", "Msg_type", "Msg_text"},
			data: [][]sqldriver.Value{{"db.users", "optimize", "status", "OK"}},
		}, nil
	}
	// Plain SELECT
	c.pendingWarnings = [][]sqldriver.Value{
		{"Warning", int64(1292), "Truncated incorrect INTEGER value: 'abc'"},
	}
	return &fakeWarningRows{
		cols: []string{"val"},
		data: [][]sqldriver.Value{{int64(0)}},
	}, nil
}

func (c *fakeWarningConn) ExecContext(_ context.Context, _ string, _ []sqldriver.NamedValue) (sqldriver.Result, error) {
	c.pendingWarnings = [][]sqldriver.Value{
		{"Warning", int64(1265), "Data truncated for column 'name' at row 1"},
	}
	return sqldriver.RowsAffected(1), nil
}

type fakeWarningConnector struct {
	showWarningsCount *atomic.Int32
}

func (c *fakeWarningConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &fakeWarningConn{showWarningsCount: c.showWarningsCount}, nil
}
func (c *fakeWarningConnector) Driver() sqldriver.Driver { return nil }

func TestExecuteStatements_FetchesWarningsAfterExplainAndSelectOnPinnedConn(t *testing.T) {
	var showWarningsCount atomic.Int32
	db := sql.OpenDB(&fakeWarningConnector{showWarningsCount: &showWarningsCount})
	defer db.Close()

	ctx := context.Background()

	t.Run("pinned *sql.Conn fetches warnings for EXPLAIN, OPTIMIZE TABLE, SELECT, and DML", func(t *testing.T) {
		showWarningsCount.Store(0)
		conn, err := db.Conn(ctx)
		if err != nil {
			t.Fatalf("db.Conn() error: %v", err)
		}
		defer conn.Close()

		res, err := ExecuteStatementsWithDialect(ctx, conn, QueryRequest{
			SQL: "EXPLAIN SELECT 1; OPTIMIZE TABLE users; SELECT CAST('abc' AS UNSIGNED); INSERT INTO users VALUES ('toolong');",
		}, "mysql")
		if err != nil {
			t.Fatalf("ExecuteStatementsWithDialect() error: %v", err)
		}
		if len(res.Results) != 4 {
			t.Fatalf("len(Results) = %d, want 4", len(res.Results))
		}

		wantWarnings := [][]string{
			{"Note (1003): /* select#1 */ select 1 AS `1`"},
			{"Note (1105): Table does not support optimize, doing recreate + analyze instead"},
			{"Warning (1292): Truncated incorrect INTEGER value: 'abc'"},
			{"Warning (1265): Data truncated for column 'name' at row 1"},
		}
		for i, want := range wantWarnings {
			got := res.Results[i].Warnings
			if len(got) != len(want) || got[0] != want[0] {
				t.Errorf("Results[%d].Warnings = %v, want %v", i, got, want)
			}
		}
		if showWarningsCount.Load() != 4 {
			t.Errorf("showWarningsCount = %d, want 4", showWarningsCount.Load())
		}
	})

	t.Run("explicit SHOW WARNINGS does not trigger nested SHOW WARNINGS", func(t *testing.T) {
		showWarningsCount.Store(0)
		conn, err := db.Conn(ctx)
		if err != nil {
			t.Fatalf("db.Conn() error: %v", err)
		}
		defer conn.Close()

		if _, err := ExecuteStatementsWithDialect(ctx, conn, QueryRequest{SQL: "SHOW WARNINGS;"}, "mysql"); err != nil {
			t.Fatalf("ExecuteStatementsWithDialect() error: %v", err)
		}
		if showWarningsCount.Load() != 1 {
			t.Errorf("showWarningsCount = %d, want 1 (only the explicit statement)", showWarningsCount.Load())
		}
	})

	t.Run("*sql.DB pool does not run SHOW WARNINGS across arbitrary pooled connections", func(t *testing.T) {
		showWarningsCount.Store(0)
		res, err := ExecuteStatementsWithDialect(ctx, db, QueryRequest{
			SQL: "EXPLAIN SELECT 1; INSERT INTO users VALUES ('toolong');",
		}, "mysql")
		if err != nil {
			t.Fatalf("ExecuteStatementsWithDialect() error: %v", err)
		}
		if showWarningsCount.Load() != 0 {
			t.Errorf("showWarningsCount = %d, want 0 for unpinned *sql.DB", showWarningsCount.Load())
		}
		for i, r := range res.Results {
			if len(r.Warnings) != 0 {
				t.Errorf("Results[%d].Warnings = %v, want empty for unpinned *sql.DB", i, r.Warnings)
			}
		}
	})
}
