package mysqlbase

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"io"
	"strings"
	"testing"

	drv "github.com/kodahq-cloud/db/internal/driver"
	"github.com/kodahq-cloud/db/internal/driver/mysqlmeta"
)

func TestQuoteIdent(t *testing.T) {
	cases := []struct {
		input    string
		expected string
	}{
		{"users", "`users`"},
		{"user`table", "`user``table`"},
		{"my`db`name", "`my``db``name`"},
	}
	for _, c := range cases {
		if got := QuoteIdent(c.input); got != c.expected {
			t.Errorf("QuoteIdent(%q) = %q, expected %q", c.input, got, c.expected)
		}
	}
}

func TestFormatBytes(t *testing.T) {
	cases := []struct {
		input    int64
		expected string
	}{
		{0, ""},
		{-10, ""},
		{500, "500 B"},
		{1024, "1.0 KB"},
		{1536, "1.5 KB"},
		{1048576, "1.0 MB"},
		{1073741824, "1.0 GB"},
	}
	for _, c := range cases {
		if got := FormatBytes(c.input); got != c.expected {
			t.Errorf("FormatBytes(%d) = %q, expected %q", c.input, got, c.expected)
		}
	}
}

type fakeMetaConnector struct {
	checkRows [][]driver.Value
	colRows   [][]driver.Value
}

func (c *fakeMetaConnector) Connect(context.Context) (driver.Conn, error) {
	return &fakeMetaConn{c}, nil
}
func (c *fakeMetaConnector) Driver() driver.Driver { return nil }

type fakeMetaConn struct{ c *fakeMetaConnector }

func (c *fakeMetaConn) Prepare(q string) (driver.Stmt, error) { return &fakeMetaStmt{c.c, q}, nil }
func (c *fakeMetaConn) Close() error                          { return nil }
func (c *fakeMetaConn) Begin() (driver.Tx, error)             { return nil, nil }

type fakeMetaStmt struct {
	c *fakeMetaConnector
	q string
}

func (s *fakeMetaStmt) Close() error  { return nil }
func (s *fakeMetaStmt) NumInput() int { return -1 }
func (s *fakeMetaStmt) Exec([]driver.Value) (driver.Result, error) {
	return driver.RowsAffected(0), nil
}
func (s *fakeMetaStmt) Query([]driver.Value) (driver.Rows, error) {
	if strings.Contains(s.q, "information_schema.columns") {
		return &fakeMetaRows{
			cols: []string{"column_name", "column_type", "data_type", "is_nullable", "column_key", "column_default", "extra", "column_comment", "gen", "cs", "coll"},
			data: s.c.colRows,
		}, nil
	}
	if strings.Contains(s.q, "information_schema.check_constraints") {
		if strings.Contains(s.q, "tc.enforced") {
			rows := make([][]driver.Value, len(s.c.checkRows))
			for i, r := range s.c.checkRows {
				rows[i] = []driver.Value{r[0], r[1], "YES"}
			}
			return &fakeMetaRows{
				cols: []string{"constraint_name", "check_clause", "enforced"},
				data: rows,
			}, nil
		}
		return &fakeMetaRows{
			cols: []string{"constraint_name", "check_clause"},
			data: s.c.checkRows,
		}, nil
	}
	return &fakeMetaRows{cols: []string{"x"}}, nil
}

type fakeMetaRows struct {
	cols []string
	data [][]driver.Value
	idx  int
}

func (r *fakeMetaRows) Columns() []string { return r.cols }
func (r *fakeMetaRows) Close() error      { return nil }
func (r *fakeMetaRows) Next(dest []driver.Value) error {
	if r.idx >= len(r.data) {
		return io.EOF
	}
	copy(dest, r.data[r.idx])
	r.idx++
	return nil
}

func TestBaseDriver_FlavorDrivenDefaultsAndCheckConstraints(t *testing.T) {
	// Simulate connecting to a MariaDB server even when initial dialect is "mysql":
	// MariaDB quotes string defaults as 'halo' and adds implicit json_valid(`j`) check constraint.
	fc := &fakeMetaConnector{
		colRows: [][]driver.Value{
			{"s", "varchar(10)", "varchar", "YES", "", "'halo'", "", "", "", "utf8mb4", "utf8mb4_general_ci"},
		},
		checkRows: [][]driver.Value{
			{"j", "json_valid(`j`)"},
			{"chk_age", "`age` > 0"},
		},
	}
	db := sql.OpenDB(fc)
	defer db.Close()

	base := &BaseDriver{
		db:           db,
		dialect:      "mysql",
		flavorLoaded: true,
		flavor:       "mariadb",
	}

	st, err := base.GetTableStructure(context.Background(), "db", "", "t")
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Columns) != 1 {
		t.Fatalf("columns = %d, want 1", len(st.Columns))
	}
	if st.Columns[0].DefaultValue != "halo" || st.Columns[0].DefaultKind != mysqlmeta.DefaultLiteral {
		t.Errorf("MariaDB default parsing failed under flavor=mariadb: %+v", st.Columns[0])
	}
	if len(st.CheckConstraints) != 1 || st.CheckConstraints[0].Name != "chk_age" {
		t.Errorf("expected json_valid to be filtered out, got %+v", st.CheckConstraints)
	}

	// Same BaseDriver with flavor=mysql keeps MySQLDefault and does not filter json_valid.
	baseMySQL := &BaseDriver{
		db:           db,
		dialect:      "mysql",
		flavorLoaded: true,
		flavor:       "mysql",
	}
	st2, err := baseMySQL.GetTableStructure(context.Background(), "db", "", "t")
	if err != nil {
		t.Fatal(err)
	}
	if st2.Columns[0].DefaultValue != "'halo'" {
		t.Errorf("MySQL default parsing got %q, want %q", st2.Columns[0].DefaultValue, "'halo'")
	}
	if len(st2.CheckConstraints) != 2 {
		t.Errorf("expected 2 check constraints for mysql flavor, got %+v", st2.CheckConstraints)
	}
	var _ drv.TabSessionDriver = base
}
