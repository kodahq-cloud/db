package clickhouse

import (
	"context"
	"database/sql"
	sqldriver "database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"math/rand"
	"net"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	chdriver "github.com/ClickHouse/clickhouse-go/v2"
	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

func TestQuoteIdent(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{"users", "`users`"},
		{"user`name", "`user``name`"},
		{"my table", "`my table`"},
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
		database  string
		schema    string
		table     string
		defaultDB string
		expected  string
	}{
		{"default", "", "users", "default", "`default`.`users`"},
		{"", "", "users", "default", "`default`.`users`"},
		{"", "analytics", "events", "default", "`analytics`.`events`"},
		{"analytics", "default", "events", "default", "`analytics`.`events`"},
		{"main", "", "logs", "custom_default", "`custom_default`.`logs`"},
	}

	for _, tt := range tests {
		got := qualifiedCHTable(tt.database, tt.schema, tt.table, tt.defaultDB)
		if got != tt.expected {
			t.Errorf("qualifiedCHTable(%q, %q, %q, %q) = %q; want %q", tt.database, tt.schema, tt.table, tt.defaultDB, got, tt.expected)
		}
	}
}

func TestGenerateClickHouseDDL(t *testing.T) {
	ts := &driver.TableStructure{
		Schema: "analytics",
		Name:   "events",
		Columns: []driver.ColumnMeta{
			{Name: "id", DataType: "UInt64", IsPrimaryKey: true},
			{Name: "event_name", DataType: "String", IsNullable: false},
			{Name: "timestamp", DataType: "DateTime", DefaultValue: "now()"},
		},
		PrimaryKeys: []string{"id"},
	}

	ddl := generateClickHouseDDL("analytics", "events", ts)

	if !strings.Contains(ddl, "CREATE TABLE `analytics`.`events`") {
		t.Errorf("expected CREATE TABLE statement, got: %s", ddl)
	}
	if !strings.Contains(ddl, "ENGINE = MergeTree()") {
		t.Errorf("expected MergeTree engine, got: %s", ddl)
	}
	if !strings.Contains(ddl, "ORDER BY (`id`);") {
		t.Errorf("expected ORDER BY clause, got: %s", ddl)
	}
}

func TestGenerateDMLPreview(t *testing.T) {
	drv := &ClickHouseDriver{}

	changes := []driver.RowChange{
		{
			Type: "insert",
			Changes: map[string]any{
				"name": "Clicky",
				"age":  10,
			},
		},
		{
			Type: "update",
			PrimaryKey: map[string]any{
				"id": 1,
			},
			Changes: map[string]any{
				"name": "Clicky Updated",
			},
		},
		{
			Type: "delete",
			PrimaryKey: map[string]any{
				"id": 2,
			},
		},
	}

	stmts, err := drv.GenerateDMLPreview("default", "default", "users", changes)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if len(stmts) != 3 {
		t.Fatalf("expected 3 statements, got %d", len(stmts))
	}

	if !strings.HasPrefix(stmts[0], "INSERT INTO `default`.`users`") {
		t.Errorf("statement 0 mismatch: %s", stmts[0])
	}
	if !strings.HasPrefix(stmts[1], "ALTER TABLE `default`.`users` UPDATE `name` = 'Clicky Updated' WHERE `id` = 1") {
		t.Errorf("statement 1 mismatch: %s", stmts[1])
	}
	if !strings.HasPrefix(stmts[2], "ALTER TABLE `default`.`users` DELETE WHERE `id` = 2") {
		t.Errorf("statement 2 mismatch: %s", stmts[2])
	}
}

func TestNormalizeClickHouseValue(t *testing.T) {
	// 1. Multi-level pointers (LowCardinality(Nullable(T)))
	strVal := "abc\x00\x00"
	strPtr := &strVal
	strPtrPtr := &strPtr
	if got := normalizeClickHouseValue(strPtrPtr, "LowCardinality(Nullable(FixedString(5)))"); got != "abc" {
		t.Fatalf("expected 'abc' for **string FixedString, got %#v", got)
	}

	var nilInner *string
	nilOuter := &nilInner
	if got := normalizeClickHouseValue(nilOuter, "LowCardinality(Nullable(String))"); got != nil {
		t.Fatalf("expected nil for *(*string)(nil), got %#v", got)
	}

	bigNum := big.NewInt(0)
	bigNum.SetString("170141183460469231731687303715884105727", 10)
	bigPtrPtr := &bigNum
	if got := normalizeClickHouseValue(bigPtrPtr, "LowCardinality(Nullable(Int128))"); got != "170141183460469231731687303715884105727" {
		t.Fatalf("expected big.Int string for **big.Int, got %#v", got)
	}

	largeInt := int64(9007199254740993)
	largeIntPtr := &largeInt
	largeIntPtrPtr := &largeIntPtr
	if got := normalizeClickHouseValue(largeIntPtrPtr, "LowCardinality(Nullable(Int64))"); got != "9007199254740993" {
		t.Fatalf("expected string for **int64 > 2^53-1, got %#v", got)
	}

	ts := time.Date(2026, 12, 2, 7, 30, 0, 123456789, time.UTC)
	tsPtr := &ts
	tsPtrPtr := &tsPtr
	if got := normalizeClickHouseValue(tsPtrPtr, "Nullable(DateTime64(9))"); got != "2026-12-02 07:30:00.123456789" {
		t.Fatalf("expected formatted timestamp for **time.Time, got %#v", got)
	}

	// 2. FixedString trailing NUL trimming for []byte and non-FixedString preservation
	if got := normalizeClickHouseValue([]byte("hi\x00\x00\x00"), "FixedString(5)"); got != "hi" {
		t.Fatalf("expected 'hi' for FixedString []byte, got %#v", got)
	}
	if got := normalizeClickHouseValue("hi\x00", "String"); got != "hi\x00" {
		t.Fatalf("expected regular String to preserve NUL byte, got %#v", got)
	}

	// 3. Nested Array, Map, Tuple with *big.Int, time.Time, []byte, FixedString
	arrIn := []any{bigNum, ts, []byte("raw"), "pad\x00\x00"}
	arrGot := normalizeClickHouseValue(arrIn, "Array(FixedString(5))")
	arrWant := []any{"170141183460469231731687303715884105727", "2026-12-02 07:30:00.123456789", "raw", "pad"}
	if !reflect.DeepEqual(arrGot, arrWant) {
		t.Fatalf("Array normalization mismatch:\n got: %#v\nwant: %#v", arrGot, arrWant)
	}

	mapIn := map[int64]any{
		9007199254740993: []any{bigNum, []byte("val\x00")},
	}
	mapGot := normalizeClickHouseValue(mapIn, "Map(Int64, Array(FixedString(4)))")
	rawMapJSON, err := json.Marshal(mapGot)
	if err != nil {
		t.Fatalf("json.Marshal(mapGot) failed: %v", err)
	}
	expectedMapJSON := `{"9007199254740993":["170141183460469231731687303715884105727","val"]}`
	if string(rawMapJSON) != expectedMapJSON {
		t.Fatalf("Map JSON mismatch:\n got: %s\nwant: %s", rawMapJSON, expectedMapJSON)
	}

	tupleIn := []any{int64(9007199254740993), "code\x00\x00", ts, bigNum}
	tupleGot := normalizeClickHouseValue(tupleIn, "Tuple(id Int64, code FixedString(6), created_at DateTime64(9), big Int128)")
	rawTupleJSON, err := json.Marshal(tupleGot)
	if err != nil {
		t.Fatalf("json.Marshal(tupleGot) failed: %v", err)
	}
	expectedTupleJSON := `["9007199254740993","code","2026-12-02 07:30:00.123456789","170141183460469231731687303715884105727"]`
	if string(rawTupleJSON) != expectedTupleJSON {
		t.Fatalf("Tuple JSON mismatch:\n got: %s\nwant: %s", rawTupleJSON, expectedTupleJSON)
	}
}

func TestExtractClickHouseTableClausesWithColumnTTL(t *testing.T) {
	// 1. Column-level TTL only, no table-level TTL
	ddlColOnly := "CREATE TABLE default.t (\n `ts` DateTime,\n `msg` String TTL ts + INTERVAL 1 DAY\n) ENGINE = MergeTree ORDER BY ts SETTINGS index_granularity = 8192"
	ttl, settings := extractClickHouseTableClauses(ddlColOnly)
	if ttl != "" {
		t.Fatalf("expected empty table TTL when only column TTL exists, got %q", ttl)
	}
	if settings != "index_granularity = 8192" {
		t.Fatalf("expected settings %q, got %q", "index_granularity = 8192", settings)
	}

	// 2. Both column-level TTL and table-level TTL
	ddlBoth := "CREATE TABLE default.t (\n `ts` DateTime,\n `msg` String TTL (ts + INTERVAL 1 DAY) WHERE msg != 'TTL'\n) ENGINE = MergeTree\nORDER BY ts\nTTL ts + INTERVAL 30 DAY\nSETTINGS index_granularity = 8192"
	ttl, settings = extractClickHouseTableClauses(ddlBoth)
	if ttl != "ts + INTERVAL 30 DAY" {
		t.Fatalf("expected table TTL %q, got %q", "ts + INTERVAL 30 DAY", ttl)
	}
	if settings != "index_granularity = 8192" {
		t.Fatalf("expected settings %q, got %q", "index_granularity = 8192", settings)
	}

	// 3. String literals containing TTL and SETTINGS in COMMENT
	ddlComment := "CREATE TABLE default.t (`id` UInt64) ENGINE = MergeTree ORDER BY id COMMENT 'has TTL and SETTINGS'"
	ttl, settings = extractClickHouseTableClauses(ddlComment)
	if ttl != "" || settings != "" {
		t.Fatalf("expected empty ttl and settings for comment literal, got ttl=%q settings=%q", ttl, settings)
	}
}

func TestGenerateClickHouseDDL_MaterializedAndCodec(t *testing.T) {
	ts := &driver.TableStructure{
		Schema: "analytics",
		Name:   "events",
		Engine: "ReplacingMergeTree",
		Columns: []driver.ColumnMeta{
			{Name: "ts", DataType: "DateTime", IsPrimaryKey: true},
			{Name: "day", DataType: "Date", DefaultKind: "MATERIALIZED", DefaultValue: "toDate(ts)", Codec: "CODEC(ZSTD(3))"},
			{Name: "label", DataType: "String", DefaultKind: "ALIAS", DefaultValue: "toString(ts)"},
			{Name: "tmp", DataType: "String", DefaultKind: "EPHEMERAL"},
		},
		PrimaryKeys: []string{"ts"},
	}

	ddl := generateClickHouseDDLWithEngine("analytics", "events", ts, "ReplacingMergeTree(ts)")
	if !strings.Contains(ddl, "`day` Date MATERIALIZED toDate(ts) CODEC(ZSTD(3))") {
		t.Fatalf("expected MATERIALIZED + CODEC in DDL, got:\n%s", ddl)
	}
	if !strings.Contains(ddl, "`label` String ALIAS toString(ts)") {
		t.Fatalf("expected ALIAS in DDL, got:\n%s", ddl)
	}
	if !strings.Contains(ddl, "`tmp` String EPHEMERAL") {
		t.Fatalf("expected EPHEMERAL in DDL, got:\n%s", ddl)
	}
	if !strings.Contains(ddl, ") ENGINE = ReplacingMergeTree(ts)") {
		t.Fatalf("expected engine_full in DDL, got:\n%s", ddl)
	}
}

type chStubResult struct {
	cols     []string
	rows     [][]sqldriver.Value
	queryErr error
	nextErr  error
}

type chStubConnector struct {
	handler func(query string) chStubResult
}

func (c *chStubConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &chStubConn{handler: c.handler}, nil
}
func (c *chStubConnector) Driver() sqldriver.Driver { return nil }

type chStubConn struct {
	handler func(query string) chStubResult
}

func (c *chStubConn) Prepare(string) (sqldriver.Stmt, error) { return nil, errors.New("not implemented") }
func (c *chStubConn) Close() error                           { return nil }
func (c *chStubConn) Begin() (sqldriver.Tx, error)           { return nil, errors.New("not implemented") }
func (c *chStubConn) QueryContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	res := c.handler(query)
	if res.queryErr != nil {
		return nil, res.queryErr
	}
	return &chStubRows{cols: res.cols, rows: res.rows, nextErr: res.nextErr}, nil
}

type chStubRows struct {
	cols    []string
	rows    [][]sqldriver.Value
	idx     int
	nextErr error
}

func (r *chStubRows) Columns() []string { return r.cols }
func (r *chStubRows) Close() error      { return nil }
func (r *chStubRows) Next(dest []sqldriver.Value) error {
	if r.idx >= len(r.rows) {
		if r.nextErr != nil {
			return r.nextErr
		}
		return io.EOF
	}
	copy(dest, r.rows[r.idx])
	r.idx++
	return nil
}

func newStubCHDriver(handler func(query string) chStubResult) *ClickHouseDriver {
	return &ClickHouseDriver{
		db:        sql.OpenDB(&chStubConnector{handler: handler}),
		defaultDB: "default",
	}
}

func TestGetTableStructure_MissingTableAndErrors(t *testing.T) {
	ctx := context.Background()

	// 1. Missing table returns explicit error instead of empty TableStructure
	drvMissing := newStubCHDriver(func(query string) chStubResult {
		if strings.Contains(query, "FROM system.columns") {
			return chStubResult{cols: []string{"name", "type", "default_kind", "default_expression", "compression_codec", "comment", "is_in_primary_key", "is_in_sorting_key", "is_in_partition_key"}}
		}
		if strings.Contains(query, "FROM system.tables") {
			return chStubResult{cols: []string{"engine", "engine_full", "sorting_key", "primary_key", "partition_key", "sampling_key", "comment", "create_table_query"}}
		}
		return chStubResult{}
	})
	defer drvMissing.Close()

	if _, err := drvMissing.GetTableStructure(ctx, "default", "default", "missing_tbl"); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("expected 'not found' error for missing table, got %v", err)
	}

	// 2. rows.Err() on system.columns is propagated
	wantRowsErr := errors.New("stream interrupted")
	drvRowsErr := newStubCHDriver(func(query string) chStubResult {
		if strings.Contains(query, "FROM system.columns") {
			return chStubResult{
				cols:    []string{"name", "type", "default_kind", "default_expression", "compression_codec", "comment", "is_in_primary_key", "is_in_sorting_key", "is_in_partition_key"},
				rows:    [][]sqldriver.Value{{"id", "UInt64", "", "", "", "", uint8(1), uint8(1), uint8(0)}},
				nextErr: wantRowsErr,
			}
		}
		return chStubResult{}
	})
	defer drvRowsErr.Close()

	if _, err := drvRowsErr.GetTableStructure(ctx, "default", "default", "t"); !errors.Is(err, wantRowsErr) {
		t.Fatalf("expected rows.Err() %v, got %v", wantRowsErr, err)
	}

	// 3. Query error on system.data_skipping_indices is propagated
	wantIdxErr := errors.New("index query failed")
	drvIdxErr := newStubCHDriver(func(query string) chStubResult {
		if strings.Contains(query, "FROM system.columns") {
			return chStubResult{cols: []string{"name", "type", "default_kind", "default_expression", "compression_codec", "comment", "is_in_primary_key", "is_in_sorting_key", "is_in_partition_key"}}
		}
		if strings.Contains(query, "FROM system.tables") {
			return chStubResult{
				cols: []string{"engine", "engine_full", "sorting_key", "primary_key", "partition_key", "sampling_key", "comment", "create_table_query"},
				rows: [][]sqldriver.Value{{"MergeTree", "MergeTree()", "id", "id", "", "", "", ""}},
			}
		}
		if strings.Contains(query, "FROM system.data_skipping_indices") {
			return chStubResult{queryErr: wantIdxErr}
		}
		return chStubResult{}
	})
	defer drvIdxErr.Close()

	if _, err := drvIdxErr.GetTableStructure(ctx, "default", "default", "t"); !errors.Is(err, wantIdxErr) {
		t.Fatalf("expected index query error %v, got %v", wantIdxErr, err)
	}

	// 4. Happy path captures engine_full fallback DDL, MATERIALIZED/ALIAS/EPHEMERAL, CODEC, and clean TableTTL
	drvOK := newStubCHDriver(func(query string) chStubResult {
		switch {
		case strings.Contains(query, "FROM system.columns"):
			return chStubResult{
				cols: []string{"name", "type", "default_kind", "default_expression", "compression_codec", "comment", "is_in_primary_key", "is_in_sorting_key", "is_in_partition_key"},
				rows: [][]sqldriver.Value{
					{"ts", "DateTime", "", "", "", "", uint8(1), uint8(1), uint8(0)},
					{"day", "Date", "MATERIALIZED", "toDate(ts)", "CODEC(ZSTD(3))", "", uint8(0), uint8(0), uint8(0)},
					{"tag", "String", "ALIAS", "toString(ts)", "", "", uint8(0), uint8(0), uint8(0)},
					{"ephem", "String", "EPHEMERAL", "", "", "", uint8(0), uint8(0), uint8(0)},
				},
			}
		case strings.Contains(query, "FROM system.tables"):
			return chStubResult{
				cols: []string{"engine", "engine_full", "sorting_key", "primary_key", "partition_key", "sampling_key", "comment", "create_table_query"},
				rows: [][]sqldriver.Value{
					{"ReplacingMergeTree", "ReplacingMergeTree(ts)", "ts", "ts", "", "", "events", ""},
				},
			}
		case strings.Contains(query, "FROM system.data_skipping_indices"):
			return chStubResult{cols: []string{"name", "expr", "type_full", "granularity"}}
		case strings.Contains(query, "FROM system.projections"):
			return chStubResult{cols: []string{"name", "query"}}
		case strings.Contains(query, "FROM system.parts"):
			return chStubResult{cols: []string{"partition", "name", "rows", "bytes_on_disk"}}
		default:
			return chStubResult{}
		}
	})
	defer drvOK.Close()

	st, err := drvOK.GetTableStructure(ctx, "default", "default", "events")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if st.Engine != "ReplacingMergeTree" {
		t.Fatalf("expected Engine ReplacingMergeTree, got %q", st.Engine)
	}
	if !strings.Contains(st.DDL, "ENGINE = ReplacingMergeTree(ts)") {
		t.Fatalf("expected engine_full in fallback DDL, got:\n%s", st.DDL)
	}
	if len(st.Columns) != 4 {
		t.Fatalf("expected 4 columns, got %d", len(st.Columns))
	}
	if st.Columns[1].DefaultKind != "MATERIALIZED" || st.Columns[1].DefaultValue != "toDate(ts)" || st.Columns[1].Codec != "CODEC(ZSTD(3))" {
		t.Fatalf("unexpected column 1 meta: %+v", st.Columns[1])
	}
	if st.Columns[2].DefaultKind != "ALIAS" || st.Columns[3].DefaultKind != "EPHEMERAL" {
		t.Fatalf("unexpected ALIAS/EPHEMERAL meta: %+v %+v", st.Columns[2], st.Columns[3])
	}
}

func TestCoerceCHBatchValue(t *testing.T) {
	if got := coerceCHBatchValue(nil, "Nullable(Int64)"); got != nil {
		t.Fatalf("expected nil for Nullable(Int64), got %#v", got)
	}
	if got := coerceCHBatchValue("42", "Nullable(Int32)"); got != int32(42) {
		t.Fatalf("expected int32(42), got %#v (%T)", got, got)
	}
	if got := coerceCHBatchValue("9001", "LowCardinality(UInt64)"); got != uint64(9001) {
		t.Fatalf("expected uint64(9001), got %#v (%T)", got, got)
	}
	if got := coerceCHBatchValue(json.Number("3.25"), "Float64"); got != float64(3.25) {
		t.Fatalf("expected float64(3.25), got %#v (%T)", got, got)
	}
	if got := coerceCHBatchValue("true", "Bool"); got != true {
		t.Fatalf("expected true, got %#v", got)
	}
	if got := coerceCHBatchValue(123, "String"); got != "123" {
		t.Fatalf("expected string \"123\", got %#v", got)
	}

	uid := "550e8400-e29b-41d4-a716-446655440000"
	if got := coerceCHBatchValue(uid, "UUID"); got != uuid.MustParse(uid) {
		t.Fatalf("expected parsed uuid.UUID, got %#v (%T)", got, got)
	}

	if got := coerceCHBatchValue("192.168.1.10", "IPv4"); !net.ParseIP("192.168.1.10").Equal(got.(net.IP)) {
		t.Fatalf("expected parsed net.IP, got %#v", got)
	}

	gotDec := coerceCHBatchValue("123.45", "Decimal(10, 2)")
	if d, ok := gotDec.(decimal.Decimal); !ok || !d.Equal(decimal.RequireFromString("123.45")) {
		t.Fatalf("expected decimal.Decimal 123.45, got %#v (%T)", gotDec, gotDec)
	}

	gotBig := coerceCHBatchValue("123456789012345678901234567890", "UInt128")
	if bi, ok := gotBig.(*big.Int); !ok || bi.String() != "123456789012345678901234567890" {
		t.Fatalf("expected *big.Int, got %#v (%T)", gotBig, gotBig)
	}

	gotTime := coerceCHBatchValue("2026-01-02 15:04:05", "DateTime('UTC')")
	if tm, ok := gotTime.(time.Time); !ok || tm.Year() != 2026 || tm.Month() != 1 || tm.Day() != 2 {
		t.Fatalf("expected time.Time 2026-01-02, got %#v (%T)", gotTime, gotTime)
	}
}

type chBatchStubState struct {
	colTypes     [][]sqldriver.Value
	preparedSQL  string
	execRows     [][]any
	execErrOnRow int // 1-based; 0 means no error
	committed    bool
	rolledBack   bool
}

type chBatchStubConnector struct {
	state *chBatchStubState
}

func (c *chBatchStubConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &chBatchStubConn{state: c.state}, nil
}
func (c *chBatchStubConnector) Driver() sqldriver.Driver { return nil }

type chBatchStubConn struct {
	state *chBatchStubState
}

func (c *chBatchStubConn) Prepare(string) (sqldriver.Stmt, error) {
	return nil, errors.New("use PrepareContext")
}
func (c *chBatchStubConn) Close() error { return nil }
func (c *chBatchStubConn) Begin() (sqldriver.Tx, error) {
	return &chBatchStubTx{state: c.state}, nil
}
func (c *chBatchStubConn) BeginTx(context.Context, sqldriver.TxOptions) (sqldriver.Tx, error) {
	return &chBatchStubTx{state: c.state}, nil
}
func (c *chBatchStubConn) PrepareContext(_ context.Context, query string) (sqldriver.Stmt, error) {
	c.state.preparedSQL = query
	return &chBatchStubStmt{state: c.state}, nil
}
func (c *chBatchStubConn) CheckNamedValue(*sqldriver.NamedValue) error { return nil }
func (c *chBatchStubConn) QueryContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	if strings.Contains(query, "FROM system.columns") {
		return &chStubRows{
			cols: []string{"name", "type"},
			rows: c.state.colTypes,
		}, nil
	}
	return &chStubRows{}, nil
}

type chBatchStubTx struct {
	state *chBatchStubState
}

func (t *chBatchStubTx) Commit() error   { t.state.committed = true; return nil }
func (t *chBatchStubTx) Rollback() error { t.state.rolledBack = true; return nil }

type chBatchStubStmt struct {
	state *chBatchStubState
}

func (s *chBatchStubStmt) Close() error  { return nil }
func (s *chBatchStubStmt) NumInput() int { return -1 }
func (s *chBatchStubStmt) Exec([]sqldriver.Value) (sqldriver.Result, error) {
	return nil, errors.New("use ExecContext")
}
func (s *chBatchStubStmt) Query([]sqldriver.Value) (sqldriver.Rows, error) {
	return nil, errors.New("not implemented")
}
func (s *chBatchStubStmt) ExecContext(_ context.Context, args []sqldriver.NamedValue) (sqldriver.Result, error) {
	rowNum := len(s.state.execRows) + 1
	if s.state.execErrOnRow > 0 && rowNum == s.state.execErrOnRow {
		return nil, errors.New("simulated batch append failure")
	}
	vals := make([]any, len(args))
	for i, a := range args {
		vals[i] = a.Value
	}
	s.state.execRows = append(s.state.execRows, vals)
	return sqldriver.RowsAffected(1), nil
}

func TestInsertBatchRows(t *testing.T) {
	ctx := context.Background()

	// 1. Read-only guard
	roDrv := &ClickHouseDriver{readOnly: true, defaultDB: "default"}
	if _, err := roDrv.InsertBatchRows(ctx, "default", "", "events", []string{"id"}, [][]any{{1}}); err == nil {
		t.Fatal("expected read-only error")
	}

	// 2. Empty rows / columns no-op
	if n, err := (&ClickHouseDriver{defaultDB: "default"}).InsertBatchRows(ctx, "default", "", "events", []string{"id"}, nil); err != nil || n != 0 {
		t.Fatalf("expected (0, nil) for empty rows, got (%d, %v)", n, err)
	}

	// 3. Happy path: PrepareBatch SQL without VALUES, coerced types, committed
	state := &chBatchStubState{
		colTypes: [][]sqldriver.Value{
			{"id", "UInt64"},
			{"name", "LowCardinality(String)"},
			{"active", "Bool"},
			{"amount", "Nullable(Decimal(10, 2))"},
		},
	}
	drv := &ClickHouseDriver{
		db:        sql.OpenDB(&chBatchStubConnector{state: state}),
		defaultDB: "default",
		pools:     make(map[string]*sql.DB),
	}
	defer drv.Close()

	rows := [][]any{
		{"101", "signup", "true", "19.95"},
		{"102", "purchase", "false", nil},
	}
	n, err := drv.InsertBatchRows(ctx, "default", "", "events", []string{"id", "name", "active", "amount"}, rows)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if n != 2 {
		t.Fatalf("expected 2 rows inserted, got %d", n)
	}
	wantSQL := "INSERT INTO `default`.`events` (`id`, `name`, `active`, `amount`)"
	if state.preparedSQL != wantSQL {
		t.Fatalf("prepared SQL = %q; want %q", state.preparedSQL, wantSQL)
	}
	if !state.committed || state.rolledBack {
		t.Fatalf("expected committed=true, rolledBack=false; got committed=%v rolledBack=%v", state.committed, state.rolledBack)
	}
	if len(state.execRows) != 2 {
		t.Fatalf("expected 2 exec rows, got %d", len(state.execRows))
	}
	if state.execRows[0][0] != uint64(101) || state.execRows[0][1] != "signup" || state.execRows[0][2] != true {
		t.Fatalf("unexpected coerced row 0: %#v", state.execRows[0])
	}
	if d, ok := state.execRows[0][3].(decimal.Decimal); !ok || !d.Equal(decimal.RequireFromString("19.95")) {
		t.Fatalf("expected decimal 19.95 in row 0 col 3, got %#v", state.execRows[0][3])
	}
	if state.execRows[1][3] != nil {
		t.Fatalf("expected nil in row 1 col 3, got %#v", state.execRows[1][3])
	}

	// 4. Error path rolls back transaction and does not commit
	errState := &chBatchStubState{
		colTypes:     [][]sqldriver.Value{{"id", "UInt64"}},
		execErrOnRow: 2,
	}
	errDrv := &ClickHouseDriver{
		db:        sql.OpenDB(&chBatchStubConnector{state: errState}),
		defaultDB: "default",
		pools:     make(map[string]*sql.DB),
	}
	defer errDrv.Close()

	if _, err := errDrv.InsertBatchRows(ctx, "default", "", "events", []string{"id"}, [][]any{{"1"}, {"2"}}); err == nil {
		t.Fatal("expected error on row 2")
	}
	if errState.committed || !errState.rolledBack {
		t.Fatalf("expected rollback without commit; committed=%v rolledBack=%v", errState.committed, errState.rolledBack)
	}
}

func TestBuildExplainQuery(t *testing.T) {
	tests := []struct {
		mode    ExplainMode
		query   string
		want    string
		wantErr bool
	}{
		{ExplainIndexes, "SELECT * FROM events WHERE id = 1;", "EXPLAIN indexes = 1, actions = 1 SELECT * FROM events WHERE id = 1", false},
		{ExplainEstimate, "  SELECT count() FROM events  ", "EXPLAIN ESTIMATE SELECT count() FROM events", false},
		{ExplainPipeline, "SELECT * FROM events", "EXPLAIN PIPELINE SELECT * FROM events", false},
		{ExplainSyntax, "SELECT 1 + 1;", "EXPLAIN SYNTAX SELECT 1 + 1", false},
		{ExplainAST, "SELECT * FROM events", "EXPLAIN AST SELECT * FROM events", false},
		{ExplainMode("INDEXES"), "SELECT 1", "EXPLAIN indexes = 1, actions = 1 SELECT 1", false},
		{ExplainIndexes, "   ;  ", "", true},
		{ExplainMode("unknown"), "SELECT 1", "", true},
	}

	for _, tt := range tests {
		got, err := BuildExplainQuery(tt.mode, tt.query)
		if tt.wantErr {
			if err == nil {
				t.Errorf("BuildExplainQuery(%q, %q) expected error, got %q", tt.mode, tt.query, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("BuildExplainQuery(%q, %q) unexpected error: %v", tt.mode, tt.query, err)
			continue
		}
		if got != tt.want {
			t.Errorf("BuildExplainQuery(%q, %q) = %q; want %q", tt.mode, tt.query, got, tt.want)
		}
	}
}

type chExplainStubState struct {
	executedQueries []string
	flushedLogs     bool
	queryLogRow     []sqldriver.Value
	queryLogNoRows  bool
}

type chExplainStubConnector struct {
	state *chExplainStubState
}

func (c *chExplainStubConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &chExplainStubConn{state: c.state}, nil
}

func (c *chExplainStubConnector) Driver() sqldriver.Driver { return nil }

type chExplainStubConn struct {
	state *chExplainStubState
}

func (c *chExplainStubConn) Prepare(string) (sqldriver.Stmt, error) {
	return nil, errors.New("not implemented")
}
func (c *chExplainStubConn) Close() error              { return nil }
func (c *chExplainStubConn) Begin() (sqldriver.Tx, error) { return nil, errors.New("not implemented") }

func (c *chExplainStubConn) ExecContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Result, error) {
	c.state.executedQueries = append(c.state.executedQueries, query)
	if strings.EqualFold(strings.TrimSpace(query), "SYSTEM FLUSH LOGS") {
		c.state.flushedLogs = true
	}
	return sqldriver.RowsAffected(0), nil
}

func (c *chExplainStubConn) QueryContext(_ context.Context, query string, args []sqldriver.NamedValue) (sqldriver.Rows, error) {
	c.state.executedQueries = append(c.state.executedQueries, query)
	if strings.Contains(query, "system.query_log") {
		if len(args) > 0 {
			c.state.executedQueries = append(c.state.executedQueries, "query_id="+strings.TrimSpace(args[0].Value.(string)))
		}
		if c.state.queryLogNoRows {
			return &chStubRows{cols: []string{"query_id"}}, nil
		}
		return &chStubRows{
			cols: []string{
				"query_id", "type", "query_duration_ms", "read_rows", "read_bytes",
				"read_bytes_human", "written_rows", "written_bytes", "memory_usage",
				"memory_usage_human", "result_rows", "result_bytes", "ProfileEvents", "exception",
			},
			rows: [][]sqldriver.Value{c.state.queryLogRow},
		}, nil
	}
	return &chStubRows{
		cols: []string{"explain"},
		rows: [][]sqldriver.Value{{"Expression (Project names)"}},
	}, nil
}

func TestClickHouseExplainVariants(t *testing.T) {
	state := &chExplainStubState{}
	drv := &ClickHouseDriver{
		db:        sql.OpenDB(&chExplainStubConnector{state: state}),
		defaultDB: "default",
		pools:     make(map[string]*sql.DB),
	}
	defer drv.Close()

	ctx := context.Background()
	modes := []ExplainMode{
		ExplainIndexes,
		ExplainEstimate,
		ExplainPipeline,
		ExplainSyntax,
		ExplainAST,
	}
	for _, mode := range modes {
		res, err := drv.Explain(ctx, "default", mode, "SELECT * FROM events WHERE id = 1")
		if err != nil {
			t.Fatalf("Explain(%q) failed: %v", mode, err)
		}
		if len(res.Rows) != 1 {
			t.Fatalf("Explain(%q) expected 1 row, got %d", mode, len(res.Rows))
		}
		if !driver.IsQueryReturningRows(state.executedQueries[len(state.executedQueries)-1]) {
			t.Errorf("IsQueryReturningRows(%q) = false, want true", state.executedQueries[len(state.executedQueries)-1])
		}
		if !driver.IsReadOnlySafeQueryForDialect(state.executedQueries[len(state.executedQueries)-1], "clickhouse") {
			t.Errorf("IsReadOnlySafeQueryForDialect(%q, clickhouse) = false, want true", state.executedQueries[len(state.executedQueries)-1])
		}
	}

	if len(state.executedQueries) != 5 {
		t.Fatalf("expected 5 executed queries, got %d", len(state.executedQueries))
	}
}

func TestClickHouseLogFormattingAndQueryID(t *testing.T) {
	if got := formatClickHouseLog(nil); got != "" {
		t.Fatalf("formatClickHouseLog(nil) = %q, want empty", got)
	}
	l := &chdriver.Log{Priority: 4, Source: "MergeTreeDataSelectExecutor", Text: "Selected 2/10 parts by partition key"}
	want := "[WARNING] MergeTreeDataSelectExecutor: Selected 2/10 parts by partition key"
	if got := formatClickHouseLog(l); got != want {
		t.Fatalf("formatClickHouseLog = %q, want %q", got, want)
	}
	lNoSrc := &chdriver.Log{Priority: 6, Text: "Query started"}
	if got := formatClickHouseLog(lNoSrc); got != "[INFO] Query started" {
		t.Fatalf("formatClickHouseLog without source = %q, want %q", got, "[INFO] Query started")
	}

	if got := formatClickHouseQueryID("exec/123"); got != "koda-db-exec_123" {
		t.Fatalf("formatClickHouseQueryID = %q, want %q", got, "koda-db-exec_123")
	}
	if got := formatClickHouseQueryID("koda-db-abc"); got != "koda-db-abc" {
		t.Fatalf("formatClickHouseQueryID already prefixed = %q, want %q", got, "koda-db-abc")
	}
}

func TestGetQueryLogProfile(t *testing.T) {
	ctx := context.Background()

	// 1. Empty executionID
	drvEmpty := &ClickHouseDriver{defaultDB: "default", pools: make(map[string]*sql.DB)}
	if _, err := drvEmpty.GetQueryLogProfile(ctx, "default", "  "); err == nil {
		t.Fatal("expected error for empty executionID")
	}

	// 2. Happy path (non-readonly flushes logs and scans ProfileEvents)
	state := &chExplainStubState{
		queryLogRow: []sqldriver.Value{
			"koda-db-exec-1",
			"QueryFinish",
			uint64(42),
			uint64(1000),
			uint64(8192),
			"8.00 KiB",
			uint64(0),
			uint64(0),
			uint64(1048576),
			"1.00 MiB",
			uint64(10),
			uint64(512),
			`{"SelectedParts":2,"SelectedMarks":4}`,
			"",
		},
	}
	drv := &ClickHouseDriver{
		db:        sql.OpenDB(&chExplainStubConnector{state: state}),
		defaultDB: "default",
		pools:     make(map[string]*sql.DB),
	}
	defer drv.Close()

	prof, err := drv.GetQueryLogProfile(ctx, "default", "exec-1")
	if err != nil {
		t.Fatalf("GetQueryLogProfile failed: %v", err)
	}
	if !state.flushedLogs {
		t.Fatal("expected SYSTEM FLUSH LOGS in non-readonly mode")
	}
	if prof.QueryID != "koda-db-exec-1" || prof.QueryDurationMs != 42 || prof.ReadRows != 1000 || prof.MemoryUsageHuman != "1.00 MiB" {
		t.Fatalf("unexpected profile: %+v", prof)
	}
	if prof.ProfileEvents["SelectedParts"] != 2 || prof.ProfileEvents["SelectedMarks"] != 4 {
		t.Fatalf("unexpected ProfileEvents: %#v", prof.ProfileEvents)
	}

	// 3. Read-only mode skips SYSTEM FLUSH LOGS
	roState := &chExplainStubState{queryLogRow: state.queryLogRow}
	roDrv := &ClickHouseDriver{
		db:        sql.OpenDB(&chExplainStubConnector{state: roState}),
		defaultDB: "default",
		readOnly:  true,
		pools:     make(map[string]*sql.DB),
	}
	defer roDrv.Close()

	if _, err := roDrv.GetQueryLogProfile(ctx, "default", "koda-db-exec-1"); err != nil {
		t.Fatalf("GetQueryLogProfile read-only failed: %v", err)
	}
	if roState.flushedLogs {
		t.Fatal("expected SYSTEM FLUSH LOGS to be skipped in read-only mode")
	}

	// 4. Not found returns wrapped sql.ErrNoRows
	noRowState := &chExplainStubState{queryLogNoRows: true}
	noRowDrv := &ClickHouseDriver{
		db:        sql.OpenDB(&chExplainStubConnector{state: noRowState}),
		defaultDB: "default",
		readOnly:  true,
		pools:     make(map[string]*sql.DB),
	}
	defer noRowDrv.Close()

	if _, err := noRowDrv.GetQueryLogProfile(ctx, "default", "missing"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expected sql.ErrNoRows, got %v", err)
	}
}

func TestClickHouseDbForConcurrentEviction(t *testing.T) {
	drv, err := NewClickHouseDriver("clickhouse://default:@127.0.0.1:9000/default")
	if err != nil {
		t.Fatalf("NewClickHouseDriver failed: %v", err)
	}
	drv.mu.Lock()
	drv.retireDelay = 20 * time.Millisecond
	drv.mu.Unlock()
	defer drv.Close()

	const goroutines = 20
	const iterations = 200
	dbNames := make([]string, 12)
	for i := range dbNames {
		dbNames[i] = fmt.Sprintf("db%d", i+1)
	}

	var wg sync.WaitGroup
	errCh := make(chan error, goroutines)
	for g := 0; g < goroutines; g++ {
		wg.Add(1)
		go func(seed int64) {
			defer wg.Done()
			rng := rand.New(rand.NewSource(seed))
			for it := 0; it < iterations; it++ {
				dbName := dbNames[rng.Intn(len(dbNames))]
				pool, err := drv.dbFor(dbName)
				if err != nil {
					errCh <- fmt.Errorf("dbFor(%q): %w", dbName, err)
					return
				}
				if pool == nil {
					errCh <- fmt.Errorf("dbFor(%q) returned nil pool", dbName)
					return
				}
				// Verify pool is not closed immediately by calling Stats().
				_ = pool.Stats()
			}
		}(int64(g + 1))
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatal(err)
	}

	if _, err := drv.dbFor("db1"); err != nil {
		t.Fatalf("dbFor(db1) failed: %v", err)
	}
	drv.CloseDatabasePool("db1")

	drv.mu.Lock()
	_, inPools := drv.pools["db1"]
	inOrder := false
	for _, name := range drv.poolOrder {
		if name == "db1" {
			inOrder = true
			break
		}
	}
	inRetired := false
	for _, entry := range drv.retired {
		if entry.dbName == "db1" {
			inRetired = true
			break
		}
	}
	drv.mu.Unlock()

	if inPools || inOrder || inRetired {
		t.Fatalf("CloseDatabasePool(db1) did not clean up all references (pools=%v, order=%v, retired=%v)", inPools, inOrder, inRetired)
	}
}

func TestExtractClickHouseMVTarget(t *testing.T) {
	tests := []struct {
		name  string
		query string
		want  string
	}{
		{
			name:  "qualified TO target",
			query: "CREATE MATERIALIZED VIEW default.mv TO default.agg (id UInt64, cnt UInt64) ENGINE = SummingMergeTree ORDER BY id AS SELECT id, count() AS cnt FROM default.raw GROUP BY id",
			want:  "default.agg",
		},
		{
			name:  "backticked identifiers with ON CLUSTER",
			query: "CREATE MATERIALIZED VIEW IF NOT EXISTS `analytics`.`mv_hourly` ON CLUSTER 'prod' TO `analytics`.`hourly_stats` (`ts` DateTime) AS SELECT ts FROM `analytics`.`raw`",
			want:  "analytics.hourly_stats",
		},
		{
			name:  "unqualified TO target",
			query: "CREATE MATERIALIZED VIEW mv TO agg AS SELECT 1",
			want:  "agg",
		},
		{
			name:  "no TO clause with TO inside AS SELECT string",
			query: "CREATE MATERIALIZED VIEW default.mv (to_col String) ENGINE = MergeTree ORDER BY to_col AS SELECT 'TO fake_target' AS to_col FROM default.raw",
			want:  "",
		},
		{
			name:  "empty query",
			query: "",
			want:  "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := extractClickHouseMVTarget(tt.query)
			if got != tt.want {
				t.Errorf("extractClickHouseMVTarget() = %q; want %q", got, tt.want)
			}
		})
	}
}

func TestBuildReloadDictionarySQL(t *testing.T) {
	got := buildReloadDictionarySQL("analytics", "country_codes", "default")
	want := "SYSTEM RELOAD DICTIONARY `analytics`.`country_codes`;"
	if got != want {
		t.Fatalf("buildReloadDictionarySQL = %q; want %q", got, want)
	}
	gotDefault := buildReloadDictionarySQL("", "country_codes", "default")
	wantDefault := "SYSTEM RELOAD DICTIONARY `default`.`country_codes`;"
	if gotDefault != wantDefault {
		t.Fatalf("buildReloadDictionarySQL(empty) = %q; want %q", gotDefault, wantDefault)
	}
}

func TestBuildClickHouseWhereClause(t *testing.T) {
	// Empty PK should error
	if _, _, err := buildClickHouseWhereClause(nil, nil, false); err == nil {
		t.Fatal("expected error for empty primary key")
	}

	// Single PK
	singlePK := map[string]any{"id": 42}
	prevSQL, prevArgs, err := buildClickHouseWhereClause(singlePK, nil, false)
	if err != nil {
		t.Fatalf("preview single PK failed: %v", err)
	}
	if prevSQL != "`id` = 42" || len(prevArgs) != 0 {
		t.Fatalf("unexpected single PK preview: sql=%q args=%v", prevSQL, prevArgs)
	}
	execSQL, execArgs, err := buildClickHouseWhereClause(singlePK, nil, true)
	if err != nil {
		t.Fatalf("exec single PK failed: %v", err)
	}
	if execSQL != "`id` = ?" || !reflect.DeepEqual(execArgs, []any{42}) {
		t.Fatalf("unexpected single PK exec: sql=%q args=%v", execSQL, execArgs)
	}

	// Composite PK with nil value (IS NULL)
	compPK := map[string]any{
		"tenant_id": "acme",
		"deleted":   nil,
		"seq":       int64(7),
	}
	compPrevSQL, compPrevArgs, err := buildClickHouseWhereClause(compPK, nil, false)
	if err != nil {
		t.Fatalf("preview composite PK failed: %v", err)
	}
	wantPrevSQL := "`deleted` IS NULL AND `seq` = 7 AND `tenant_id` = 'acme'"
	if compPrevSQL != wantPrevSQL || len(compPrevArgs) != 0 {
		t.Fatalf("composite preview mismatch: got sql=%q args=%v, want %q", compPrevSQL, compPrevArgs, wantPrevSQL)
	}

	compExecSQL, compExecArgs, err := buildClickHouseWhereClause(compPK, nil, true)
	if err != nil {
		t.Fatalf("exec composite PK failed: %v", err)
	}
	wantExecSQL := "`deleted` IS NULL AND `seq` = ? AND `tenant_id` = ?"
	wantExecArgs := []any{int64(7), "acme"}
	if compExecSQL != wantExecSQL || !reflect.DeepEqual(compExecArgs, wantExecArgs) {
		t.Fatalf("composite exec mismatch: got sql=%q args=%v, want sql=%q args=%v", compExecSQL, compExecArgs, wantExecSQL, wantExecArgs)
	}
}

type chP3StubState struct {
	mu           sync.Mutex
	executedSQLs []string
	dictRow      []sqldriver.Value
	listObjRows  [][]sqldriver.Value
}

type chP3StubConnector struct {
	state *chP3StubState
}

func (c *chP3StubConnector) Connect(_ context.Context) (sqldriver.Conn, error) {
	return &chP3StubConn{state: c.state}, nil
}

func (c *chP3StubConnector) Driver() sqldriver.Driver { return nil }

type chP3StubConn struct {
	state *chP3StubState
}

func (c *chP3StubConn) Prepare(string) (sqldriver.Stmt, error) { return nil, nil }
func (c *chP3StubConn) Close() error                           { return nil }
func (c *chP3StubConn) Begin() (sqldriver.Tx, error)           { return nil, nil }

func (c *chP3StubConn) ExecContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Result, error) {
	c.state.mu.Lock()
	c.state.executedSQLs = append(c.state.executedSQLs, query)
	c.state.mu.Unlock()
	return sqldriver.RowsAffected(1), nil
}

func (c *chP3StubConn) QueryContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	if strings.Contains(query, "FROM system.dictionaries") {
		if len(c.state.dictRow) == 0 {
			return &chStubRows{cols: []string{"status", "origin", "type", "element_count", "bytes_allocated", "loading_duration", "last_exception"}}, nil
		}
		return &chStubRows{
			cols: []string{"status", "origin", "type", "element_count", "bytes_allocated", "loading_duration", "last_exception"},
			rows: [][]sqldriver.Value{c.state.dictRow},
		}, nil
	}
	if strings.Contains(query, "FROM system.tables") {
		return &chStubRows{
			cols: []string{"name", "engine", "total_rows", "total_bytes", "comment", "deps", "create_table_query"},
			rows: c.state.listObjRows,
		}, nil
	}
	if strings.Contains(query, "FROM system.functions") {
		return &chStubRows{cols: []string{"name"}}, nil
	}
	return &chStubRows{}, nil
}

func TestClickHouseDictionaryAndMVListObjects(t *testing.T) {
	ctx := context.Background()
	state := &chP3StubState{
		dictRow: []sqldriver.Value{
			"LOADED",
			"default.country_dict",
			"Flat",
			uint64(250),
			"16.00 KiB",
			float64(0.012),
			"",
		},
		listObjRows: [][]sqldriver.Value{
			{
				"mv_hourly",
				"MaterializedView",
				int64(0),
				int64(0),
				"",
				"",
				"CREATE MATERIALIZED VIEW default.mv_hourly TO default.hourly_stats (ts DateTime) AS SELECT ts FROM default.raw_events",
			},
			{
				"raw_events",
				"MergeTree",
				int64(100),
				int64(4096),
				"",
				"mv_hourly",
				"CREATE TABLE default.raw_events (ts DateTime) ENGINE = MergeTree ORDER BY ts",
			},
		},
	}

	drv := &ClickHouseDriver{
		db:        sql.OpenDB(&chP3StubConnector{state: state}),
		defaultDB: "default",
		pools:     make(map[string]*sql.DB),
	}
	defer drv.Close()

	objs, err := drv.ListObjects(ctx, "default", "default")
	if err != nil {
		t.Fatalf("ListObjects failed: %v", err)
	}
	if len(objs) != 2 {
		t.Fatalf("expected 2 objects, got %d", len(objs))
	}
	if objs[0].Type != "materialized_view" || objs[0].TargetTable != "default.hourly_stats" {
		t.Fatalf("MV TargetTable mismatch: %+v", objs[0])
	}
	if objs[1].Type != "table" || objs[1].TargetTable != "mv_hourly" {
		t.Fatalf("source table deps TargetTable mismatch: %+v", objs[1])
	}

	st, err := drv.GetDictionaryStatus(ctx, "default", "country_dict")
	if err != nil {
		t.Fatalf("GetDictionaryStatus failed: %v", err)
	}
	if st.Status != "LOADED" || st.Type != "Flat" || st.ElementCount != 250 || st.BytesAllocated != "16.00 KiB" {
		t.Fatalf("unexpected DictionaryStatus: %+v", st)
	}

	if err := drv.ReloadDictionary(ctx, "default", "country_dict"); err != nil {
		t.Fatalf("ReloadDictionary failed: %v", err)
	}
	if err := drv.DropDatabase(ctx, "analytics", false); err != nil {
		t.Fatalf("DropDatabase failed: %v", err)
	}

	state.mu.Lock()
	executed := append([]string(nil), state.executedSQLs...)
	state.mu.Unlock()
	if len(executed) != 2 || executed[0] != "SYSTEM RELOAD DICTIONARY `default`.`country_dict`;" || executed[1] != "DROP DATABASE `analytics`" {
		t.Fatalf("unexpected executed SQLs: %#v", executed)
	}

	// Read-only guard
	roDrv := &ClickHouseDriver{db: drv.db, defaultDB: "default", readOnly: true, pools: make(map[string]*sql.DB)}
	if err := roDrv.ReloadDictionary(ctx, "default", "country_dict"); err == nil {
		t.Fatal("expected ReloadDictionary to fail in read-only mode")
	}
	if err := roDrv.DropDatabase(ctx, "analytics", false); err == nil {
		t.Fatal("expected DropDatabase to fail in read-only mode")
	}
}

