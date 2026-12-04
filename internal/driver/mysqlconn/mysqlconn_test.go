package mysqlconn

import (
	"context"
	"database/sql/driver"
	"errors"
	"reflect"
	"testing"
)

func TestBuildCollationInitSQL(t *testing.T) {
	cases := []struct {
		in      string
		want    string
		wantErr bool
	}{
		{"", "", false},
		{"  ", "", false},
		{"utf8mb4_0900_as_cs", "SET NAMES 'utf8mb4' COLLATE 'utf8mb4_0900_as_cs'", false},
		{"utf8mb4_uca1400_ai_ci", "SET NAMES 'utf8mb4' COLLATE 'utf8mb4_uca1400_ai_ci'", false},
		{"latin1_swedish_ci", "SET NAMES 'latin1' COLLATE 'latin1_swedish_ci'", false},
		{"utf8mb4; DROP TABLE t", "", true},
		{"utf8mb4", "", true},
		{"_bad", "", true},
	}
	for _, tc := range cases {
		got, err := buildCollationInitSQL(tc.in)
		if (err != nil) != tc.wantErr {
			t.Errorf("buildCollationInitSQL(%q) err = %v, wantErr=%v", tc.in, err, tc.wantErr)
			continue
		}
		if got != tc.want {
			t.Errorf("buildCollationInitSQL(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSplitInitSQL(t *testing.T) {
	cases := []struct {
		in   string
		want []string
	}{
		{"", nil},
		{"  ; ; ", nil},
		{"SET time_zone = '+00:00'; SET sql_mode = 'STRICT_ALL_TABLES';", []string{
			"SET time_zone = '+00:00'",
			"SET sql_mode = 'STRICT_ALL_TABLES'",
		}},
		{`SELECT 'a;b'; SELECT "c;d"; SELECT ` + "`e;f`" + `; SELECT 'it\'s;ok'; SELECT 'trail\\';`, []string{
			`SELECT 'a;b'`,
			`SELECT "c;d"`,
			"SELECT `e;f`",
			`SELECT 'it\'s;ok'`,
			`SELECT 'trail\\'`,
		}},
	}
	for _, tc := range cases {
		got := splitInitSQL(tc.in)
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("splitInitSQL(%q) = %#v, want %#v", tc.in, got, tc.want)
		}
	}
}

type fakeConn struct {
	executed []string
	failOn   string
	closed   bool
}

func (c *fakeConn) Prepare(string) (driver.Stmt, error) { return nil, nil }
func (c *fakeConn) Close() error                        { c.closed = true; return nil }
func (c *fakeConn) Begin() (driver.Tx, error)           { return nil, nil }
func (c *fakeConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	c.executed = append(c.executed, query)
	if c.failOn != "" && query == c.failOn {
		return nil, errors.New("boom")
	}
	return driver.RowsAffected(0), nil
}

type noExecerConn struct{ closed bool }

func (c *noExecerConn) Prepare(string) (driver.Stmt, error) { return nil, nil }
func (c *noExecerConn) Close() error                        { c.closed = true; return nil }
func (c *noExecerConn) Begin() (driver.Tx, error)           { return nil, nil }

type fakeConnector struct {
	conn driver.Conn
	err  error
}

func (f *fakeConnector) Connect(context.Context) (driver.Conn, error) {
	if f.err != nil {
		return nil, f.err
	}
	return f.conn, nil
}
func (f *fakeConnector) Driver() driver.Driver { return nil }

func TestInitConnector_ExecutionOrderAndCloseOnError(t *testing.T) {
	fc := &fakeConn{}
	ic := &initConnector{
		inner:        &fakeConnector{conn: fc},
		collationSQL: "SET NAMES 'utf8mb4' COLLATE 'utf8mb4_0900_as_cs'",
		initSQL:      "SET time_zone = '+00:00'; SET sql_mode = 'TRADITIONAL'",
		readOnly:     true,
	}
	conn, err := ic.Connect(context.Background())
	if err != nil {
		t.Fatalf("Connect: %v", err)
	}
	if conn != fc || fc.closed {
		t.Fatal("expected open fakeConn")
	}
	want := []string{
		"SET NAMES 'utf8mb4' COLLATE 'utf8mb4_0900_as_cs'",
		"SET time_zone = '+00:00'",
		"SET sql_mode = 'TRADITIONAL'",
		"SET SESSION TRANSACTION READ ONLY",
	}
	if !reflect.DeepEqual(fc.executed, want) {
		t.Errorf("executed = %#v, want %#v", fc.executed, want)
	}

	// Failure at each step must close raw conn.
	for _, failStmt := range want {
		fcErr := &fakeConn{failOn: failStmt}
		icErr := &initConnector{
			inner:        &fakeConnector{conn: fcErr},
			collationSQL: want[0],
			initSQL:      "SET time_zone = '+00:00'; SET sql_mode = 'TRADITIONAL'",
			readOnly:     true,
		}
		if _, err := icErr.Connect(context.Background()); err == nil {
			t.Errorf("expected error when %q fails", failStmt)
		}
		if !fcErr.closed {
			t.Errorf("raw conn was not closed when %q failed", failStmt)
		}
	}

	// Non-ExecerContext conn must be closed.
	nec := &noExecerConn{}
	icNoExec := &initConnector{inner: &fakeConnector{conn: nec}, readOnly: true}
	if _, err := icNoExec.Connect(context.Background()); err == nil {
		t.Fatal("expected error for non-ExecerContext conn")
	}
	if !nec.closed {
		t.Fatal("non-ExecerContext conn was not closed")
	}
}

func TestOpenWithInitSQL_Validation(t *testing.T) {
	if _, err := OpenWithInitSQL("not-a-valid-dsn://???", false, ""); err == nil {
		t.Error("expected error for invalid DSN")
	}
	if _, err := OpenWithInitSQL("user:pass@tcp(127.0.0.1:3306)/db?collation=bad;inject", false, ""); err == nil {
		t.Error("expected error for invalid collation")
	}
	db, err := OpenWithInitSQL("user:pass@tcp(127.0.0.1:3306)/db?collation=utf8mb4_0900_as_cs", true, "SET time_zone='+00:00'")
	if err != nil {
		t.Fatalf("OpenWithInitSQL: %v", err)
	}
	_ = db.Close()
}
