package sqlite

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
)

func newTestDriver(t *testing.T) *SQLiteDriver {
	t.Helper()
	drv, err := NewSQLiteDriver(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { _ = drv.Close() })
	return drv
}

func TestGetTableStructureIndexesAndForeignKeys(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, org TEXT);
		CREATE TABLE posts (
			id INTEGER PRIMARY KEY,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			title TEXT
		);
		CREATE UNIQUE INDEX idx_users_email ON users(email);
		CREATE INDEX idx_users_org_email ON users(org, email);
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	users, err := drv.GetTableStructure(ctx, "main", "main", "users")
	if err != nil {
		t.Fatalf("users structure: %v", err)
	}

	idx := map[string]driver.IndexMeta{}
	for _, i := range users.Indexes {
		idx[i.Name] = i
	}
	if u, ok := idx["idx_users_email"]; !ok || !u.IsUnique || len(u.Columns) != 1 || u.Columns[0] != "email" {
		t.Fatalf("unexpected unique index: %+v (found=%v)", u, ok)
	}
	if c, ok := idx["idx_users_org_email"]; !ok || c.IsUnique || len(c.Columns) != 2 || c.Columns[0] != "org" || c.Columns[1] != "email" {
		t.Fatalf("unexpected composite index: %+v (found=%v)", c, ok)
	}
	if !users.Columns[0].IsAutoIncr {
		t.Fatalf("expected users.id to be auto-increment")
	}

	posts, err := drv.GetTableStructure(ctx, "main", "main", "posts")
	if err != nil {
		t.Fatalf("posts structure: %v", err)
	}
	if !posts.Columns[0].IsAutoIncr {
		t.Fatalf("expected posts.id (rowid-alias INTEGER PRIMARY KEY) to be auto-increment")
	}
	if len(posts.ForeignKeys) != 1 || posts.ForeignKeys[0].RefTable != "users" || posts.ForeignKeys[0].OnDelete != "CASCADE" {
		t.Fatalf("unexpected foreign keys: %+v", posts.ForeignKeys)
	}
}

func TestGetTableStructureQuotedTableName(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: `CREATE TABLE "it's" (id INTEGER PRIMARY KEY, v TEXT);`}); err != nil {
		t.Fatalf("setup: %v", err)
	}
	st, err := drv.GetTableStructure(ctx, "main", "main", "it's")
	if err != nil {
		t.Fatalf("structure: %v", err)
	}
	if len(st.Columns) != 2 {
		t.Fatalf("expected 2 columns, got %d", len(st.Columns))
	}
}

func TestDeepPagingReturnsCorrectPage(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	var sb strings.Builder
	sb.WriteString("CREATE TABLE n (v INTEGER);\nINSERT INTO n VALUES ")
	for i := 1; i <= 250; i++ {
		if i > 1 {
			sb.WriteString(",")
		}
		sb.WriteString(fmt.Sprintf("(%d)", i))
	}
	sb.WriteString(";")
	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: sb.String()}); err != nil {
		t.Fatalf("setup: %v", err)
	}

	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT v FROM n ORDER BY v", Limit: 100, Offset: 200})
	if err != nil {
		t.Fatalf("paged query: %v", err)
	}
	if len(res.Rows) != 50 {
		t.Fatalf("expected 50 rows on last page, got %d", len(res.Rows))
	}
	if first, _ := res.Rows[0][0].(int64); first != 201 {
		t.Fatalf("first row of page = %v, want 201", res.Rows[0][0])
	}
	if res.HasMore {
		t.Fatalf("last page must not report HasMore")
	}

	mid, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT v FROM n ORDER BY v", Limit: 100, Offset: 100})
	if err != nil {
		t.Fatalf("mid page: %v", err)
	}
	if len(mid.Rows) != 100 || !mid.HasMore {
		t.Fatalf("mid page rows=%d hasMore=%v, want 100/true", len(mid.Rows), mid.HasMore)
	}
}

func TestSQLiteApplyChangesAndDMLPreview(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price REAL);
		INSERT INTO products (id, name, price) VALUES (1, 'Book', 12.50), (2, 'Pen', 1.50);
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	changes := []driver.RowChange{
		{
			Type: "insert",
			Changes: map[string]any{
				"id":    3,
				"name":  "Notebook",
				"price": 5.0,
			},
		},
		{
			Type: "update",
			PrimaryKey: map[string]any{
				"id": 1,
			},
			Changes: map[string]any{
				"price": 15.0,
			},
		},
		{
			Type: "delete",
			PrimaryKey: map[string]any{
				"id": 2,
			},
		},
	}

	// 1. GenerateDMLPreview
	preview, err := drv.GenerateDMLPreview("main", "main", "products", changes)
	if err != nil {
		t.Fatalf("GenerateDMLPreview failed: %v", err)
	}
	if len(preview) != 3 {
		t.Fatalf("expected 3 statements in preview, got %d", len(preview))
	}

	// 2. ApplyChanges
	affected, err := drv.ApplyChanges(ctx, "main", "main", "products", changes)
	if err != nil {
		t.Fatalf("ApplyChanges failed: %v", err)
	}
	if affected != 3 {
		t.Errorf("expected 3 rows affected, got %d", affected)
	}

	// 3. Verify final table state
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT id, name, price FROM products ORDER BY id;"})
	if err != nil {
		t.Fatalf("query products: %v", err)
	}
	if len(res.Rows) != 2 {
		t.Fatalf("expected 2 remaining rows, got %d", len(res.Rows))
	}
	// Row 1: id=1, price=15.0
	if res.Rows[0][0].(int64) != 1 || res.Rows[0][2].(float64) != 15.0 {
		t.Errorf("unexpected updated row: %+v", res.Rows[0])
	}
	// Row 2: id=3, name=Notebook
	if res.Rows[1][0].(int64) != 3 || res.Rows[1][1].(string) != "Notebook" {
		t.Errorf("unexpected inserted row: %+v", res.Rows[1])
	}
}

func TestSQLite_ServerInfo_ViewDDL_GeneratedColumns_StreamQuery(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	info, err := drv.ServerInfo(ctx)
	if err != nil {
		t.Fatalf("ServerInfo failed: %v", err)
	}
	if info.Flavor != "sqlite" || info.Major < 3 || info.Version == "" {
		t.Fatalf("unexpected ServerInfo: %+v", info)
	}

	_, err = drv.Execute(ctx, driver.QueryRequest{
		SQL: `CREATE TABLE items (
			id INTEGER PRIMARY KEY,
			price INTEGER NOT NULL,
			qty INTEGER NOT NULL,
			total INTEGER GENERATED ALWAYS AS (price * qty) STORED
		);
		INSERT INTO items (id, price, qty) VALUES (1, 10, 3), (2, 20, 2);
		CREATE VIEW item_totals AS SELECT id, total FROM items;`,
	})
	if err != nil {
		t.Fatalf("setup schema failed: %v", err)
	}

	tblStruct, err := drv.GetTableStructure(ctx, "main", "main", "items")
	if err != nil {
		t.Fatalf("GetTableStructure(items) failed: %v", err)
	}
	var foundGenerated bool
	for _, c := range tblStruct.Columns {
		if c.Name == "total" {
			foundGenerated = true
			if c.ColumnKind != "STORED" || c.DefaultKind != "GENERATED_STORED" {
				t.Errorf("expected generated STORED column, got ColumnKind=%q DefaultKind=%q", c.ColumnKind, c.DefaultKind)
			}
		}
	}
	if !foundGenerated {
		t.Fatalf("expected generated column 'total' in table_xinfo output")
	}

	viewStruct, err := drv.GetTableStructure(ctx, "main", "main", "item_totals")
	if err != nil {
		t.Fatalf("GetTableStructure(item_totals) failed: %v", err)
	}
	if !strings.Contains(strings.ToUpper(viewStruct.DDL), "CREATE VIEW") {
		t.Errorf("expected CREATE VIEW DDL, got %q", viewStruct.DDL)
	}

	var streamedRows int
	err = drv.StreamQuery(ctx, driver.QueryRequest{SQL: "SELECT id, total FROM item_totals ORDER BY id;"}, func(cols []driver.ColumnMeta, row []any) error {
		streamedRows++
		return nil
	})
	if err != nil {
		t.Fatalf("StreamQuery failed: %v", err)
	}
	if streamedRows != 2 {
		t.Errorf("expected 2 streamed rows, got %d", streamedRows)
	}
}

func TestSQLite_CheckConstraints(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: `CREATE TABLE orders_chk (
			id INTEGER PRIMARY KEY,
			qty INTEGER NOT NULL CONSTRAINT chk_positive_qty CHECK (qty > 0),
			status TEXT CHECK (status IN ('open', 'closed'))
		);`,
	})
	if err != nil {
		t.Fatalf("create table failed: %v", err)
	}

	st, err := drv.GetTableStructure(ctx, "main", "main", "orders_chk")
	if err != nil {
		t.Fatalf("GetTableStructure failed: %v", err)
	}
	if len(st.CheckConstraints) != 2 {
		t.Fatalf("expected 2 check constraints, got %d: %+v", len(st.CheckConstraints), st.CheckConstraints)
	}
	if st.CheckConstraints[0].Name != "chk_positive_qty" || st.CheckConstraints[0].Clause != "qty > 0" {
		t.Errorf("unexpected first check constraint: %+v", st.CheckConstraints[0])
	}

	// Ensure CHECK inside string literals, comments, and a column named "check" are ignored.
	trickyDDL := `CREATE TABLE tricky (
		id INTEGER PRIMARY KEY,
		"check" INTEGER NOT NULL DEFAULT 0, -- CHECK (id > 0)
		note TEXT DEFAULT 'CHECK (fake > 0)',
		/* CHECK (also_fake > 0) */
		real_col INTEGER CONSTRAINT chk_real CHECK (real_col >= 0)
	)`
	chks := extractSQLiteCheckConstraints(trickyDDL)
	if len(chks) != 1 || chks[0].Name != "chk_real" || chks[0].Clause != "real_col >= 0" {
		t.Fatalf("unexpected check constraints from tricky DDL: %+v", chks)
	}
}

func TestBuildFileURI(t *testing.T) {
	params := url.Values{}
	params.Set("mode", "ro")
	uri, err := buildFileURI("/tmp/a b#.db", params)
	if err != nil {
		t.Fatalf("buildFileURI failed: %v", err)
	}
	if !strings.HasPrefix(uri, "file:///") || !strings.Contains(uri, "a%20b%23.db") || !strings.Contains(uri, "mode=ro") {
		t.Fatalf("unexpected URI: %s", uri)
	}
	existing, err := buildFileURI("file:x.db?cache=shared", params)
	if err != nil {
		t.Fatalf("buildFileURI existing failed: %v", err)
	}
	if existing != "file:x.db?cache=shared&mode=ro" {
		t.Fatalf("unexpected existing URI: %s", existing)
	}
}

func TestReadOnlyRejectsWrites(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "ro_test.db")
	rw, err := NewSQLiteDriverWithOptions(dbPath, false)
	if err != nil {
		t.Fatalf("open rw: %v", err)
	}
	ctx := context.Background()
	if _, err := rw.Execute(ctx, driver.QueryRequest{SQL: "CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t VALUES(1, 'a');"}); err != nil {
		t.Fatalf("seed rw: %v", err)
	}
	_ = rw.Close()

	ro, err := NewSQLiteDriverWithOptions(dbPath, true)
	if err != nil {
		t.Fatalf("open ro: %v", err)
	}
	defer ro.Close()

	// Reads & metadata must succeed.
	if res, err := ro.Execute(ctx, driver.QueryRequest{SQL: "SELECT * FROM t"}); err != nil || res.Error != "" || len(res.Rows) != 1 {
		t.Fatalf("expected read to succeed, got res=%+v err=%v", res, err)
	}
	if _, err := ro.GetTableStructure(ctx, "main", "main", "t"); err != nil {
		t.Fatalf("GetTableStructure on ro failed: %v", err)
	}

	// Writes & state-mutating PRAGMAs must be rejected by authorizer / mode=ro.
	nPath := filepath.Join(dir, "n.db")
	vPath := filepath.Join(dir, "v.db")
	for _, stmt := range []string{
		"PRAGMA query_only(OFF)",
		"PRAGMA user_version(5)",
		"PRAGMA journal_mode(DELETE)",
		"INSERT INTO t VALUES(2, 'b')",
		fmt.Sprintf("ATTACH '%s' AS n", nPath),
		fmt.Sprintf("VACUUM INTO '%s'", vPath),
	} {
		res, err := ro.Execute(ctx, driver.QueryRequest{SQL: stmt})
		if err == nil && (res == nil || res.Error == "") {
			t.Fatalf("expected %q to fail on read-only SQLite connection, but it succeeded", stmt)
		}
	}
	if _, err := os.Stat(nPath); err == nil {
		t.Fatalf("unexpected attached db file created: %s", nPath)
	}
	if _, err := os.Stat(vPath); err == nil {
		t.Fatalf("unexpected vacuum db file created: %s", vPath)
	}
}

func TestSQLiteBlobRoundTrip(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()
	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: `CREATE TABLE blobs (id INTEGER PRIMARY KEY, data BLOB)`}); err != nil {
		t.Fatalf("create table: %v", err)
	}
	if _, err := drv.ApplyChanges(ctx, "main", "main", "blobs", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"id": 1, "data": "0xdeadbeef"}},
	}); err != nil {
		t.Fatalf("insert blob: %v", err)
	}
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT typeof(data), data FROM blobs WHERE id = 1`})
	if err != nil || res.Error != "" || len(res.Rows) != 1 {
		t.Fatalf("select blob failed: res=%+v err=%v", res, err)
	}
	if res.Rows[0][0] != "blob" {
		t.Fatalf("expected typeof(data)='blob', got %#v", res.Rows[0][0])
	}
	if res.Rows[0][1] != "0xdeadbeef" {
		t.Fatalf("expected data='0xdeadbeef', got %#v", res.Rows[0][1])
	}
}

func TestNewSQLiteDriverWithOptions_NoMkdirAndReadOnlyMissingFile(t *testing.T) {
	missingDir := filepath.Join(t.TempDir(), "does-not-exist", "subdir")
	dbPath := filepath.Join(missingDir, "test.db")

	drv, err := NewSQLiteDriverWithOptions(dbPath, false)
	if err == nil {
		// Opening may defer until Ping; verify directory was NOT created either way.
		_ = drv.Close()
	}
	if _, statErr := os.Stat(missingDir); !os.IsNotExist(statErr) {
		t.Fatalf("expected non-existent parent directory %q not to be created automatically", missingDir)
	}

	_, err = NewSQLiteDriverWithOptions(dbPath, true)
	if err == nil || !strings.Contains(err.Error(), "sqlite database file does not exist:") {
		t.Fatalf("expected missing file error for read-only open, got %v", err)
	}

	memRO, err := NewSQLiteDriverWithOptions(":memory:", true)
	if err != nil {
		t.Fatalf("expected :memory: read-only open to succeed, got %v", err)
	}
	_ = memRO.Close()
}

func TestGetTableStructure_AutoIncrementAndGeneratedColumns(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE plain_pk (
			id INTEGER PRIMARY KEY,
			note TEXT DEFAULT 'AUTOINCREMENT',
			vcol TEXT GENERATED ALWAYS AS (note || '_v') VIRTUAL,
			scol TEXT GENERATED ALWAYS AS (note || '_s') STORED
		);
		CREATE TABLE auto_pk (
			"id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
			name TEXT
		);
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	plain, err := drv.GetTableStructure(ctx, "main", "main", "plain_pk")
	if err != nil {
		t.Fatalf("plain_pk structure: %v", err)
	}
	if !plain.Columns[0].IsAutoIncr {
		t.Fatalf("plain INTEGER PRIMARY KEY on rowid table should be marked IsAutoIncr")
	}
	if plain.Columns[2].ColumnKind != "VIRTUAL" || plain.Columns[3].ColumnKind != "STORED" {
		t.Fatalf("unexpected generated column kinds: vcol=%q scol=%q", plain.Columns[2].ColumnKind, plain.Columns[3].ColumnKind)
	}

	auto, err := drv.GetTableStructure(ctx, "main", "main", "auto_pk")
	if err != nil {
		t.Fatalf("auto_pk structure: %v", err)
	}
	if !auto.Columns[0].IsAutoIncr {
		t.Fatalf("expected quoted INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT to be marked IsAutoIncr")
	}
}

func TestMetadataDuringOpenTx(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: `CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);`}); err != nil {
		t.Fatalf("setup: %v", err)
	}

	tx, err := drv.BeginTx(ctx, "main")
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer func() { _ = tx.Rollback() }()

	metaCtx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()

	objs, err := drv.ListObjects(metaCtx, "main", "main")
	if err != nil {
		t.Fatalf("ListObjects during open tx: %v", err)
	}
	if len(objs) != 1 || objs[0].Name != "items" {
		t.Fatalf("unexpected objects: %+v", objs)
	}

	st, err := drv.GetTableStructure(metaCtx, "main", "main", "items")
	if err != nil {
		t.Fatalf("GetTableStructure during open tx: %v", err)
	}
	if len(st.Columns) != 2 {
		t.Fatalf("expected 2 columns, got %d", len(st.Columns))
	}

	if dbs, err := drv.ListDatabases(metaCtx); err != nil || len(dbs) == 0 {
		t.Fatalf("ListDatabases during open tx: dbs=%v err=%v", dbs, err)
	}
	if info, err := drv.ServerInfo(metaCtx); err != nil || info == nil || info.Flavor != "sqlite" {
		t.Fatalf("ServerInfo during open tx: info=%+v err=%v", info, err)
	}
}

func TestMetadataSeesCommittedOnly(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: `CREATE TABLE base (id INTEGER PRIMARY KEY);`}); err != nil {
		t.Fatalf("setup: %v", err)
	}

	tx, err := drv.BeginTx(ctx, "main")
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	if _, err := tx.ExecContext(ctx, `CREATE TABLE z (a INTEGER);`); err != nil {
		_ = tx.Rollback()
		t.Fatalf("tx create table: %v", err)
	}

	hasObject := func(objs []driver.ObjectSummary, name string) bool {
		for _, o := range objs {
			if o.Name == name {
				return true
			}
		}
		return false
	}

	beforeCommit, err := drv.ListObjects(ctx, "main", "main")
	if err != nil {
		_ = tx.Rollback()
		t.Fatalf("ListObjects before commit: %v", err)
	}
	if hasObject(beforeCommit, "z") {
		_ = tx.Rollback()
		t.Fatalf("metadata pool should not see uncommitted table z: %+v", beforeCommit)
	}

	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}

	afterCommit, err := drv.ListObjects(ctx, "main", "main")
	if err != nil {
		t.Fatalf("ListObjects after commit: %v", err)
	}
	if !hasObject(afterCommit, "z") {
		t.Fatalf("metadata pool should see committed table z: %+v", afterCommit)
	}
}

func TestNonMainMetadataBusyDuringOpenTx(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: `CREATE TABLE base (id INTEGER PRIMARY KEY);`}); err != nil {
		t.Fatalf("setup: %v", err)
	}

	tx, err := drv.BeginTx(ctx, "main")
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer func() { _ = tx.Rollback() }()

	_, err = drv.ListObjects(ctx, "temp", "temp")
	if err == nil || !strings.Contains(err.Error(), "connection busy: a transaction is open in another tab") {
		t.Fatalf("expected busy error for non-main schema during open tx, got: %v", err)
	}
}

func TestPrimaryKeyOrder(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: `CREATE TABLE cpk (b TEXT, a TEXT, PRIMARY KEY (a, b));`}); err != nil {
		t.Fatalf("setup: %v", err)
	}

	st, err := drv.GetTableStructure(ctx, "main", "main", "cpk")
	if err != nil {
		t.Fatalf("GetTableStructure: %v", err)
	}
	if len(st.PrimaryKeys) != 2 || st.PrimaryKeys[0] != "a" || st.PrimaryKeys[1] != "b" {
		t.Fatalf("expected PrimaryKeys [a b], got %v", st.PrimaryKeys)
	}
}

func TestAutoIncrDetection(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE a (id INTEGER PRIMARY KEY);
		CREATE TABLE b (id INTEGER PRIMARY KEY DESC);
		CREATE TABLE c (id INTEGER PRIMARY KEY) WITHOUT ROWID;
		CREATE TABLE w (id INT PRIMARY KEY);
		CREATE TABLE auto_t (id INTEGER PRIMARY KEY AUTOINCREMENT);
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	cases := []struct {
		table    string
		expected bool
	}{
		{"a", true},
		{"b", false},
		{"c", false},
		{"w", false},
		{"auto_t", true},
	}

	for _, tc := range cases {
		st, err := drv.GetTableStructure(ctx, "main", "main", tc.table)
		if err != nil {
			t.Fatalf("GetTableStructure(%s): %v", tc.table, err)
		}
		if len(st.Columns) == 0 {
			t.Fatalf("%s: expected columns", tc.table)
		}
		if st.Columns[0].IsAutoIncr != tc.expected {
			t.Fatalf("table %s: expected IsAutoIncr=%v, got %v", tc.table, tc.expected, st.Columns[0].IsAutoIncr)
		}
	}
}

func TestGetTableStructureMissingTable(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: `CREATE TABLE existing (id INTEGER PRIMARY KEY);`}); err != nil {
		t.Fatalf("setup: %v", err)
	}

	_, err := drv.GetTableStructure(ctx, "main", "main", "nope")
	if err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("expected not found error, got: %v", err)
	}
}

func TestListObjectsCancelledContext(t *testing.T) {
	drv := newTestDriver(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	_, err := drv.ListObjects(ctx, "main", "main")
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got: %v", err)
	}
}

func TestListObjectsFilters(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE sqlite1data (id INTEGER PRIMARY KEY);
		CREATE TABLE seq_holder (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);
		CREATE VIRTUAL TABLE ft USING fts5(content);
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	objs, err := drv.ListObjects(ctx, "main", "main")
	if err != nil {
		t.Fatalf("ListObjects: %v", err)
	}

	counts := map[string]driver.ObjectSummary{}
	dupCount := map[string]int{}
	for _, obj := range objs {
		counts[obj.Name] = obj
		dupCount[obj.Name]++
	}

	if _, ok := counts["sqlite1data"]; !ok {
		t.Fatalf("expected sqlite1data to be listed, got: %+v", objs)
	}
	if ft, ok := counts["ft"]; !ok || dupCount["ft"] != 1 {
		t.Fatalf("expected virtual table ft to be listed once, got count=%d objs=%+v", dupCount["ft"], objs)
	} else if ft.Type != "table" || ft.Comment != "virtual" {
		t.Fatalf("expected ft to have Type=table Comment=virtual, got: %+v", ft)
	}

	for _, forbidden := range []string{"sqlite_sequence", "ft_data", "ft_config", "ft_content", "ft_docsize", "ft_idx"} {
		if _, ok := counts[forbidden]; ok {
			t.Fatalf("expected %q to be excluded from ListObjects, got: %+v", forbidden, objs)
		}
	}
}

func TestApplyChangesByRowid(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE nopk (a TEXT, b INTEGER);
		INSERT INTO nopk (a, b) VALUES ('dup', 10), ('dup', 10);
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	st, err := drv.GetTableStructure(ctx, "main", "main", "nopk")
	if err != nil {
		t.Fatalf("GetTableStructure: %v", err)
	}
	if len(st.Columns) != 2 {
		t.Fatalf("expected 2 columns, got %d", len(st.Columns))
	}
	if len(st.PrimaryKeys) != 1 || st.PrimaryKeys[0] != "rowid" {
		t.Fatalf("expected PrimaryKeys=[rowid], got %v", st.PrimaryKeys)
	}

	// SELECT * without rowid should not mutate returned columns or claim editability.
	plainRes, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT * FROM nopk ORDER BY rowid"})
	if err != nil {
		t.Fatalf("plain select: %v", err)
	}
	if plainRes.IsEditable {
		t.Fatalf("expected IsEditable=false when rowid is not in result columns")
	}

	// SELECT rowid, * exposes rowid and marks the result editable.
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT rowid, * FROM nopk ORDER BY rowid"})
	if err != nil {
		t.Fatalf("select with rowid: %v", err)
	}
	if !res.IsEditable || res.SourceTable != "nopk" || len(res.PrimaryKeys) != 1 || res.PrimaryKeys[0] != "rowid" {
		t.Fatalf("unexpected editable metadata: isEditable=%v sourceTable=%q primaryKeys=%v", res.IsEditable, res.SourceTable, res.PrimaryKeys)
	}

	// GenerateDMLPreview maps __dhub_rowid -> rowid and preserves _rowid_/rowid.
	preview, err := drv.GenerateDMLPreview("main", "main", "nopk", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"__dhub_rowid": int64(2)},
			Changes:    map[string]any{"a": "changed"},
		},
		{
			Type:       "delete",
			PrimaryKey: map[string]any{"_rowid_": int64(1)},
		},
	})
	if err != nil {
		t.Fatalf("GenerateDMLPreview: %v", err)
	}
	if len(preview) != 2 {
		t.Fatalf("expected 2 preview statements, got %d", len(preview))
	}
	if preview[0] != `UPDATE "nopk" SET "a" = 'changed' WHERE "rowid" = 2;` {
		t.Fatalf("unexpected update preview: %s", preview[0])
	}
	if preview[1] != `DELETE FROM "nopk" WHERE "_rowid_" = 1;` {
		t.Fatalf("unexpected delete preview: %s", preview[1])
	}

	// Update only rowid=2 of two identical rows.
	affected, err := drv.ApplyChanges(ctx, "main", "main", "nopk", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"rowid": int64(2)},
			Changes:    map[string]any{"a": "changed", "b": 20},
		},
	})
	if err != nil {
		t.Fatalf("ApplyChanges update: %v", err)
	}
	if affected != 1 {
		t.Fatalf("expected 1 affected row, got %d", affected)
	}

	afterUpdate, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT rowid, a, b FROM nopk ORDER BY rowid"})
	if err != nil {
		t.Fatalf("query after update: %v", err)
	}
	if len(afterUpdate.Rows) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(afterUpdate.Rows))
	}
	if afterUpdate.Rows[0][1] != "dup" || afterUpdate.Rows[0][2].(int64) != 10 {
		t.Fatalf("row 1 should be unchanged, got %+v", afterUpdate.Rows[0])
	}
	if afterUpdate.Rows[1][1] != "changed" || afterUpdate.Rows[1][2].(int64) != 20 {
		t.Fatalf("row 2 should be updated, got %+v", afterUpdate.Rows[1])
	}

	// Delete only rowid=1 via __dhub_rowid.
	affected, err = drv.ApplyChanges(ctx, "main", "main", "nopk", []driver.RowChange{
		{
			Type:       "delete",
			PrimaryKey: map[string]any{"__dhub_rowid": int64(1)},
		},
	})
	if err != nil {
		t.Fatalf("ApplyChanges delete: %v", err)
	}
	if affected != 1 {
		t.Fatalf("expected 1 deleted row, got %d", affected)
	}

	afterDelete, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT rowid, a, b FROM nopk ORDER BY rowid"})
	if err != nil {
		t.Fatalf("query after delete: %v", err)
	}
	if len(afterDelete.Rows) != 1 || afterDelete.Rows[0][0].(int64) != 2 {
		t.Fatalf("expected only rowid=2 remaining, got %+v", afterDelete.Rows)
	}
}

func TestRowidAliasFallbackAndExhaustion(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE has_rowid_col (rowid TEXT, name TEXT);
		INSERT INTO has_rowid_col (rowid, name) VALUES ('r1', 'alice'), ('r1', 'bob');
		CREATE TABLE all_aliases (rowid TEXT, _rowid_ TEXT, oid TEXT);
		INSERT INTO all_aliases VALUES ('a', 'b', 'c');
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	st1, err := drv.GetTableStructure(ctx, "main", "main", "has_rowid_col")
	if err != nil {
		t.Fatalf("GetTableStructure(has_rowid_col): %v", err)
	}
	if len(st1.PrimaryKeys) != 1 || st1.PrimaryKeys[0] != "_rowid_" {
		t.Fatalf("expected fallback PrimaryKeys=[_rowid_], got %v", st1.PrimaryKeys)
	}

	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT _rowid_, * FROM has_rowid_col ORDER BY _rowid_"})
	if err != nil {
		t.Fatalf("select _rowid_: %v", err)
	}
	if !res.IsEditable || len(res.PrimaryKeys) != 1 || res.PrimaryKeys[0] != "_rowid_" {
		t.Fatalf("expected IsEditable=true with PrimaryKeys=[_rowid_], got isEditable=%v pks=%v", res.IsEditable, res.PrimaryKeys)
	}

	affected, err := drv.ApplyChanges(ctx, "main", "main", "has_rowid_col", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"__dhub_rowid": int64(2)},
			Changes:    map[string]any{"name": "bobby"},
		},
	})
	if err != nil || affected != 1 {
		t.Fatalf("ApplyChanges with _rowid_ fallback failed: affected=%d err=%v", affected, err)
	}

	check, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT name FROM has_rowid_col ORDER BY _rowid_"})
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if check.Rows[0][0] != "alice" || check.Rows[1][0] != "bobby" {
		t.Fatalf("unexpected rows after fallback update: %+v", check.Rows)
	}

	// When rowid, _rowid_, and oid are all user columns, rowid editing is disabled.
	st2, err := drv.GetTableStructure(ctx, "main", "main", "all_aliases")
	if err != nil {
		t.Fatalf("GetTableStructure(all_aliases): %v", err)
	}
	if len(st2.PrimaryKeys) != 0 {
		t.Fatalf("expected no PrimaryKeys when all rowid aliases are shadowed, got %v", st2.PrimaryKeys)
	}
	if _, err := drv.ApplyChanges(ctx, "main", "main", "all_aliases", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"__dhub_rowid": int64(1)},
			Changes:    map[string]any{"oid": "z"},
		},
	}); err == nil {
		t.Fatalf("expected error when all rowid aliases are shadowed")
	}
}

func TestWithoutRowidAndViewDoNotUseRowid(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE wr (id TEXT PRIMARY KEY, val TEXT) WITHOUT ROWID;
		INSERT INTO wr (id, val) VALUES ('k1', 'v1');
		CREATE TABLE base_nopk (a TEXT);
		INSERT INTO base_nopk (a) VALUES ('x');
		CREATE VIEW v_nopk AS SELECT a FROM base_nopk;
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	stWR, err := drv.GetTableStructure(ctx, "main", "main", "wr")
	if err != nil {
		t.Fatalf("GetTableStructure(wr): %v", err)
	}
	if len(stWR.PrimaryKeys) != 1 || stWR.PrimaryKeys[0] != "id" {
		t.Fatalf("expected WITHOUT ROWID PrimaryKeys=[id], got %v", stWR.PrimaryKeys)
	}

	if _, err := drv.ApplyChanges(ctx, "main", "main", "wr", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"__dhub_rowid": int64(1)},
			Changes:    map[string]any{"val": "v2"},
		},
	}); err == nil {
		t.Fatalf("expected error using __dhub_rowid on WITHOUT ROWID table")
	}
	if _, err := drv.ApplyChanges(ctx, "main", "main", "wr", []driver.RowChange{
		{
			Type:       "delete",
			PrimaryKey: map[string]any{"_rowid_": int64(1)},
		},
	}); err == nil {
		t.Fatalf("expected error using _rowid_ on WITHOUT ROWID table")
	}

	// Explicit PK on WITHOUT ROWID works normally.
	affected, err := drv.ApplyChanges(ctx, "main", "main", "wr", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"id": "k1"},
			Changes:    map[string]any{"val": "v2"},
		},
	})
	if err != nil || affected != 1 {
		t.Fatalf("explicit PK update on WITHOUT ROWID failed: affected=%d err=%v", affected, err)
	}

	// View without PK must not expose rowid.
	stView, err := drv.GetTableStructure(ctx, "main", "main", "v_nopk")
	if err != nil {
		t.Fatalf("GetTableStructure(v_nopk): %v", err)
	}
	if len(stView.PrimaryKeys) != 0 {
		t.Fatalf("expected view to have no PrimaryKeys, got %v", stView.PrimaryKeys)
	}
	if _, err := drv.ApplyChanges(ctx, "main", "main", "v_nopk", []driver.RowChange{
		{
			Type:       "delete",
			PrimaryKey: map[string]any{"__dhub_rowid": int64(1)},
		},
	}); err == nil {
		t.Fatalf("expected error using __dhub_rowid on view")
	}
}

func rebuildExec(t *testing.T, drv *SQLiteDriver, sqlText string) {
	t.Helper()
	res, err := drv.Execute(context.Background(), driver.QueryRequest{SQL: sqlText})
	if err != nil || (res != nil && res.Error != "") {
		t.Fatalf("exec %q: err=%v res=%+v", sqlText, err, res)
	}
}

func TestRebuildTableChangeType(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()
	rebuildExec(t, drv, `CREATE TABLE t(id INTEGER PRIMARY KEY, n TEXT); INSERT INTO t VALUES(1,'10'),(2,'20');`)
	skipped, err := drv.RebuildTable(ctx, "main", "t",
		`CREATE TABLE "main"."_dhub_new_t"(id INTEGER PRIMARY KEY, n INTEGER NOT NULL)`,
		map[string]string{"id": `"id"`, "n": `"n"`})
	if err != nil || len(skipped) != 0 {
		t.Fatalf("rebuild: skipped=%v err=%v", skipped, err)
	}
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT typeof(n), sum(n) FROM t`})
	if err != nil || res.Error != "" || len(res.Rows) != 1 {
		t.Fatalf("select: %+v %v", res, err)
	}
	if fmt.Sprint(res.Rows[0][0]) != "integer" || fmt.Sprint(res.Rows[0][1]) != "30" {
		t.Fatalf("unexpected row: %v", res.Rows[0])
	}
	var fk int
	if err := drv.db.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&fk); err != nil || fk != 1 {
		t.Fatalf("foreign_keys not restored: %d %v", fk, err)
	}
}

func TestRebuildTableKeepsIndexesTriggers(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()
	rebuildExec(t, drv, `CREATE TABLE t(id INTEGER PRIMARY KEY, a TEXT, b TEXT);
CREATE TABLE log(msg TEXT);
CREATE INDEX idx_a ON t(a);
CREATE INDEX idx_b ON t(b);
CREATE TRIGGER trg AFTER INSERT ON t BEGIN INSERT INTO log VALUES(new.a); END;
INSERT INTO t VALUES(1,'x','y');`)
	skipped, err := drv.RebuildTable(ctx, "main", "t",
		`CREATE TABLE "main"."_dhub_new_t"(id INTEGER PRIMARY KEY, a TEXT NOT NULL)`,
		map[string]string{"id": `"id"`, "a": `"a"`})
	if err != nil {
		t.Fatalf("rebuild: %v", err)
	}
	if len(skipped) != 1 || !strings.Contains(skipped[0], "idx_b") {
		t.Fatalf("expected idx_b skipped, got %v", skipped)
	}
	rebuildExec(t, drv, `INSERT INTO t VALUES(2,'z')`)
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT (SELECT count(*) FROM log), (SELECT count(*) FROM sqlite_master WHERE name IN ('idx_a','trg'))`})
	if err != nil || res.Error != "" {
		t.Fatalf("select: %+v %v", res, err)
	}
	if fmt.Sprint(res.Rows[0][0]) != "2" || fmt.Sprint(res.Rows[0][1]) != "2" {
		t.Fatalf("index/trigger not kept: %v", res.Rows[0])
	}
}

func TestRebuildTableFKViolationRollsBack(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()
	rebuildExec(t, drv, `CREATE TABLE parent(id INTEGER PRIMARY KEY);
INSERT INTO parent VALUES(1);
CREATE TABLE child(id INTEGER PRIMARY KEY, pid INTEGER);
INSERT INTO child VALUES(1,1),(2,99);`)
	_, err := drv.RebuildTable(ctx, "main", "child",
		`CREATE TABLE "main"."_dhub_new_child"(id INTEGER PRIMARY KEY, pid INTEGER REFERENCES parent(id))`,
		map[string]string{"id": `"id"`, "pid": `"pid"`})
	if err == nil || !strings.Contains(err.Error(), "foreign key") {
		t.Fatalf("expected fk violation error, got %v", err)
	}
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT (SELECT count(*) FROM child), (SELECT count(*) FROM sqlite_master WHERE name='_dhub_new_child'), (SELECT count(*) FROM pragma_foreign_key_list('child'))`})
	if err != nil || res.Error != "" {
		t.Fatalf("select: %+v %v", res, err)
	}
	if fmt.Sprint(res.Rows[0][0]) != "2" || fmt.Sprint(res.Rows[0][1]) != "0" || fmt.Sprint(res.Rows[0][2]) != "0" {
		t.Fatalf("old table not intact: %v", res.Rows[0])
	}
}

func TestGetTableStructureIndexMetadata(t *testing.T) {
	drv := newTestDriver(t)
	ctx := context.Background()

	_, err := drv.Execute(ctx, driver.QueryRequest{SQL: `
		CREATE TABLE child (
			id INTEGER PRIMARY KEY,
			pid INTEGER,
			a INTEGER,
			b INTEGER,
			UNIQUE(a, b)
		);
		CREATE INDEX ix_expr ON child(pid+1);
		CREATE INDEX ix_desc ON child(a DESC, b ASC);
		CREATE INDEX ix_part ON child(a) WHERE b > 0;
	`})
	if err != nil {
		t.Fatalf("setup: %v", err)
	}

	st, err := drv.GetTableStructure(ctx, "main", "main", "child")
	if err != nil {
		t.Fatalf("GetTableStructure: %v", err)
	}

	idxMap := map[string]driver.IndexMeta{}
	for _, ix := range st.Indexes {
		idxMap[ix.Name] = ix
		if ix.Type != "" || ix.Method != "" {
			t.Errorf("index %s expected empty Type/Method, got Type=%q Method=%q", ix.Name, ix.Type, ix.Method)
		}
	}

	exprIdx, ok := idxMap["ix_expr"]
	if !ok {
		t.Fatalf("missing ix_expr")
	}
	if !strings.Contains(exprIdx.Definition, "pid+1") {
		t.Errorf("ix_expr Definition = %q, want pid+1", exprIdx.Definition)
	}
	if exprIdx.Expression != "pid+1" {
		t.Errorf("ix_expr Expression = %q, want pid+1", exprIdx.Expression)
	}
	if len(exprIdx.Columns) != 1 || exprIdx.Columns[0] != "pid+1" {
		t.Errorf("ix_expr Columns = %v, want [pid+1]", exprIdx.Columns)
	}

	descIdx, ok := idxMap["ix_desc"]
	if !ok {
		t.Fatalf("missing ix_desc")
	}
	if len(descIdx.Columns) != 2 || descIdx.Columns[0] != "a" || descIdx.Columns[1] != "b" {
		t.Errorf("ix_desc Columns = %v, want [a b]", descIdx.Columns)
	}
	if len(descIdx.Descending) != 2 || !descIdx.Descending[0] || descIdx.Descending[1] {
		t.Errorf("ix_desc Descending = %v, want [true false]", descIdx.Descending)
	}

	partIdx, ok := idxMap["ix_part"]
	if !ok {
		t.Fatalf("missing ix_part")
	}
	if !strings.Contains(partIdx.Definition, "WHERE") {
		t.Errorf("ix_part Definition = %q, want WHERE clause", partIdx.Definition)
	}
	if partIdx.Filter != "b > 0" {
		t.Errorf("ix_part Filter = %q, want 'b > 0'", partIdx.Filter)
	}
}

func TestFormatSQLValAndDMLPreview(t *testing.T) {
	ts := time.Date(2026, 3, 15, 14, 30, 5, 0, time.UTC)
	cases := []struct {
		name string
		in   any
		want string
	}{
		{"nil", nil, "NULL"},
		{"bytes", []byte{0xAB}, "X'AB'"},
		{"bytes_multi", []byte{0x01, 0x2F}, "X'012F'"},
		{"bytes_empty", []byte{}, "X''"},
		{"bool_true", true, "1"},
		{"bool_false", false, "0"},
		{"time", ts, "'2026-03-15 14:30:05'"},
		{"float64", float64(0.1), "0.1"},
		{"float32", float32(1.5), "1.5"},
		{"string_quote", "it's", "'it''s'"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := formatSQLVal(tc.in); got != tc.want {
				t.Errorf("formatSQLVal(%#v) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}

	drv := &SQLiteDriver{}
	stmts, err := drv.GenerateDMLPreview("main", "main", "items", []driver.RowChange{
		{
			Type: "insert",
			Changes: map[string]any{
				"raw":    []byte{0xDE, 0xAD},
				"active": true,
				"ts":     ts,
			},
		},
	})
	if err != nil {
		t.Fatalf("GenerateDMLPreview: %v", err)
	}
	want := `INSERT INTO "items" ("active", "raw", "ts") VALUES (1, X'DEAD', '2026-03-15 14:30:05');`
	if len(stmts) != 1 || stmts[0] != want {
		t.Fatalf("got %v, want [%s]", stmts, want)
	}
}
