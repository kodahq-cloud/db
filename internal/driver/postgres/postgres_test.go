package postgres

import (
	"context"
	"database/sql"
	sqldriver "database/sql/driver"
	"errors"
	"fmt"
	"io"
	"math"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	pgx "github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestQuoteIdentEscapesQuotes(t *testing.T) {
	if got := quoteIdent(`we"ird`); got != `"we""ird"` {
		t.Fatalf("got %s", got)
	}
}

func TestDbForSelectsPools(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	defer drv.Close()

	// sql.Open is lazy, so no server is needed to verify pool routing.
	for _, name := range []string{"", "main", "appdb"} {
		db, err := drv.dbFor(name)
		if err != nil || db != drv.db {
			t.Fatalf("dbFor(%q) should use the default pool (err=%v)", name, err)
		}
	}

	other, err := drv.dbFor("analytics")
	if err != nil || other == drv.db {
		t.Fatalf("dbFor(analytics) should create a separate pool (err=%v)", err)
	}
	again, _ := drv.dbFor("analytics")
	if again != other {
		t.Fatalf("pool for the same database must be reused")
	}
}

func TestGeneratePostgresDDLIncludesIndexesAndFKRules(t *testing.T) {
	s := &driver.TableStructure{
		Columns: []driver.ColumnMeta{
			{Name: "id", DataType: "integer"},
			{Name: "user_id", DataType: "integer", IsNullable: true},
		},
		PrimaryKeys: []string{"id"},
		ForeignKeys: []driver.ForeignKeyMeta{{
			ConstraintName: "posts_user_fk", ColumnName: "user_id",
			RefSchema: "public", RefTable: "users", RefColumn: "id",
			OnUpdate: "NO ACTION", OnDelete: "CASCADE",
		}},
		CheckConstraints: []driver.CheckConstraintMeta{
			{Name: "posts_user_id_positive", Clause: "user_id > 0"},
		},
		Comment: "User posts table",
		Indexes: []driver.IndexMeta{
			{Name: "posts_pkey", Columns: []string{"id"}, IsPrimary: true, Method: "btree"},
			{Name: "idx_posts_user", Columns: []string{"user_id"}, IsUnique: true, Method: "btree"},
			{Name: "idx_posts_gin", Columns: []string{"user_id"}, Method: "gin"},
		},
	}
	ddl := generatePostgresDDL("public", "posts", s)

	for _, want := range []string{
		`ON DELETE CASCADE`,
		`CONSTRAINT "posts_user_id_positive" CHECK (user_id > 0)`,
		`COMMENT ON TABLE "posts" IS 'User posts table';`,
		`CREATE UNIQUE INDEX "idx_posts_user" ON "posts" ("user_id");`,
		`CREATE INDEX "idx_posts_gin" ON "posts" USING gin ("user_id");`,
	} {
		if !strings.Contains(ddl, want) {
			t.Errorf("DDL missing %q\n%s", want, ddl)
		}
	}
	if strings.Contains(ddl, "ON UPDATE NO ACTION") {
		t.Errorf("NO ACTION rule should be omitted\n%s", ddl)
	}
	if strings.Contains(ddl, `INDEX "posts_pkey"`) {
		t.Errorf("primary key index must not be emitted separately\n%s", ddl)
	}
}

func TestGeneratePostgresDDLIncludesPgvectorColumnsAndIndexes(t *testing.T) {
	s := &driver.TableStructure{
		Columns: []driver.ColumnMeta{
			{Name: "id", DataType: "bigint"},
			{Name: "embedding", DataType: "vector(1536)", IsNullable: true},
			{Name: "half_emb", DataType: "halfvec(768)", IsNullable: true},
		},
		PrimaryKeys: []string{"id"},
		Indexes: []driver.IndexMeta{
			{Name: "docs_pkey", Columns: []string{"id"}, IsPrimary: true, Method: "btree"},
			{
				Name:       "idx_docs_embedding_hnsw",
				Columns:    []string{"embedding"},
				Method:     "hnsw",
				Definition: "CREATE INDEX idx_docs_embedding_hnsw ON public.docs USING hnsw (embedding vector_cosine_ops) WITH (m='16', ef_construction='64')",
			},
			{
				Name:       "idx_docs_half_ivf",
				Columns:    []string{"half_emb"},
				Method:     "ivfflat",
				Definition: "CREATE INDEX idx_docs_half_ivf ON public.docs USING ivfflat (half_emb halfvec_l2_ops) WITH (lists='100')",
			},
		},
	}

	ddl := generatePostgresDDL("public", "docs", s)

	for _, want := range []string{
		`"embedding" vector(1536)`,
		`"half_emb" halfvec(768)`,
		`CREATE INDEX idx_docs_embedding_hnsw ON public.docs USING hnsw (embedding vector_cosine_ops) WITH (m='16', ef_construction='64');`,
		`CREATE INDEX idx_docs_half_ivf ON public.docs USING ivfflat (half_emb halfvec_l2_ops) WITH (lists='100');`,
	} {
		if !strings.Contains(ddl, want) {
			t.Errorf("DDL missing %q\n%s", want, ddl)
		}
	}
}

func TestFormatSQLVal(t *testing.T) {
	if got := formatSQLVal(nil); got != "NULL" {
		t.Errorf("nil = %q, want NULL", got)
	}
	if got := formatSQLVal("O'Reilly"); got != "'O''Reilly'" {
		t.Errorf("string = %q, want 'O''Reilly'", got)
	}
	if got := formatSQLVal(true); got != "TRUE" {
		t.Errorf("bool = %q, want TRUE", got)
	}
	if got := formatSQLVal(int64(42)); got != "42" {
		t.Errorf("int64 = %q, want 42", got)
	}
	if got := formatSQLVal([]byte{0xde, 0xad, 0xbe, 0xef}); got != `'\xdeadbeef'::bytea` {
		t.Errorf("bytes = %q, want '\\xdeadbeef'::bytea", got)
	}
}

func TestGeneratePostgresDDL_IdentityGeneratedCompositeFKAndGinIndex(t *testing.T) {
	s := &driver.TableStructure{
		Columns: []driver.ColumnMeta{
			{Name: "tenant_id", DataType: "bigint"},
			{Name: "id", DataType: "bigint", DefaultKind: "IDENTITY_ALWAYS"},
			{Name: "full_name", DataType: "text", DefaultKind: "GENERATED_STORED", DefaultValue: "(first_name || ' ' || last_name)", IsNullable: true},
			{Name: "status", DataType: "order_status", EnumValues: []string{"pending", "paid"}},
		},
		PrimaryKeys: []string{"tenant_id", "id"},
		ForeignKeys: []driver.ForeignKeyMeta{
			{
				ConstraintName: "fk_orders_customer",
				ColumnName:     "tenant_id",
				RefSchema:      "crm",
				RefTable:       "customers",
				RefColumn:      "tenant_id",
				OnDelete:       "CASCADE",
			},
			{
				ConstraintName: "fk_orders_customer",
				ColumnName:     "id",
				RefSchema:      "crm",
				RefTable:       "customers",
				RefColumn:      "id",
				OnDelete:       "CASCADE",
			},
		},
		Indexes: []driver.IndexMeta{
			{
				Name:       "idx_orders_lower_status",
				Method:     "gin",
				Definition: "CREATE INDEX idx_orders_lower_status ON public.orders USING gin (payload) WHERE (deleted_at IS NULL)",
			},
		},
	}

	ddl := generatePostgresDDL("public", "orders", s)
	for _, want := range []string{
		`"id" bigint NOT NULL GENERATED ALWAYS AS IDENTITY`,
		`"full_name" text GENERATED ALWAYS AS ((first_name || ' ' || last_name)) STORED`,
		`"status" order_status NOT NULL`,
		`PRIMARY KEY ("tenant_id", "id")`,
		`CONSTRAINT "fk_orders_customer" FOREIGN KEY ("tenant_id", "id") REFERENCES "crm"."customers" ("tenant_id", "id") ON DELETE CASCADE`,
		`CREATE INDEX idx_orders_lower_status ON public.orders USING gin (payload) WHERE (deleted_at IS NULL);`,
	} {
		if !strings.Contains(ddl, want) {
			t.Errorf("DDL missing %q\n%s", want, ddl)
		}
	}
}

func TestBuildSearchPathSQL(t *testing.T) {
	cases := []struct {
		name    string
		curPath string
		schema  string
		want    string
	}{
		{
			name:    "prepends new schema and preserves extensions",
			curPath: `"$user", public, extensions`,
			schema:  "analytics",
			want:    `SET search_path TO "analytics", "$user", public, extensions`,
		},
		{
			name:    "deduplicates unquoted and quoted schema case-insensitively",
			curPath: `Public, "Analytics", extensions`,
			schema:  "analytics",
			want:    `SET search_path TO "analytics", Public, extensions`,
		},
		{
			name:    "escapes quotes in schema name",
			curPath: `public`,
			schema:  `my"schema`,
			want:    `SET search_path TO "my""schema", public`,
		},
		{
			name:    "handles empty current search_path",
			curPath: "",
			schema:  "reporting",
			want:    `SET search_path TO "reporting"`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := buildSearchPathSQL(tc.curPath, tc.schema)
			if got != tc.want {
				t.Errorf("buildSearchPathSQL(%q, %q) = %q, want %q", tc.curPath, tc.schema, got, tc.want)
			}
		})
	}
}

func TestFormatSQLVal_BackslashAndNaN(t *testing.T) {
	if got := formatSQLVal(`a\b'c`); got != `E'a\\b''c'` {
		t.Errorf("backslash string = %q, want %q", got, `E'a\\b''c'`)
	}
	if got := formatSQLVal("plain'text"); got != "'plain''text'" {
		t.Errorf("plain string = %q, want %q", got, "'plain''text'")
	}
	if got := formatSQLVal(math.NaN()); got != "'NaN'" {
		t.Errorf("NaN = %q, want 'NaN'", got)
	}
	if got := formatSQLVal(math.Inf(1)); got != "'Infinity'" {
		t.Errorf("+Inf = %q, want 'Infinity'", got)
	}
	if got := formatSQLVal(math.Inf(-1)); got != "'-Infinity'" {
		t.Errorf("-Inf = %q, want '-Infinity'", got)
	}
	if got := formatSQLVal(float32(math.NaN())); got != "'NaN'" {
		t.Errorf("float32 NaN = %q, want 'NaN'", got)
	}
	if got := formatSQLVal(float32(math.Inf(1))); got != "'Infinity'" {
		t.Errorf("float32 +Inf = %q, want 'Infinity'", got)
	}
	if got := formatSQLVal(float32(math.Inf(-1))); got != "'-Infinity'" {
		t.Errorf("float32 -Inf = %q, want '-Infinity'", got)
	}
}

func TestBuildInsertBatchStmt(t *testing.T) {
	changes := []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"id": 1, "v": `a\b'; DROP TABLE x; --`}},
		{Type: "insert", Changes: map[string]any{"id": 2, "v": "ok"}},
		{Type: "insert", Changes: map[string]any{"id": 3, "other": "diff"}},
	}

	stmt, vals, nextIdx := buildInsertBatchStmt(`"public"."items"`, changes, 0, insertBatchSize, InsertOptions{
		OverridingSystemValue: true,
		OnConflictDoNothing:   true,
	})
	wantStmt := `INSERT INTO "public"."items" ("id", "v") OVERRIDING SYSTEM VALUE VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING`
	if stmt != wantStmt {
		t.Errorf("stmt = %q, want %q", stmt, wantStmt)
	}
	wantVals := []any{1, `a\b'; DROP TABLE x; --`, 2, "ok"}
	if !reflect.DeepEqual(vals, wantVals) {
		t.Errorf("vals = %#v, want %#v", vals, wantVals)
	}
	if nextIdx != 2 {
		t.Errorf("nextIdx = %d, want 2", nextIdx)
	}

	// Default values with ON CONFLICT DO NOTHING
	emptyStmt, emptyVals, emptyNext := buildInsertBatchStmt(`"public"."items"`, []driver.RowChange{
		{Type: "insert", Changes: map[string]any{}},
	}, 0, insertBatchSize, InsertOptions{
		OverridingSystemValue: true,
		OnConflictDoNothing:   true,
	})
	if emptyStmt != `INSERT INTO "public"."items" DEFAULT VALUES ON CONFLICT DO NOTHING` {
		t.Errorf("emptyStmt = %q", emptyStmt)
	}
	if len(emptyVals) != 0 || emptyNext != 1 {
		t.Errorf("emptyVals=%v emptyNext=%d", emptyVals, emptyNext)
	}
}

func TestInsertRows_Validation(t *testing.T) {
	drv := &PostgresDriver{}
	n, err := drv.InsertRows(context.Background(), "", "public", "items", nil, InsertOptions{})
	if err != nil || n != 0 {
		t.Fatalf("empty InsertRows = (%d, %v), want (0, nil)", n, err)
	}
	_, err = drv.InsertRows(context.Background(), "", "public", "items", []driver.RowChange{
		{Type: "update", Changes: map[string]any{"v": "x"}},
	}, InsertOptions{})
	if err == nil {
		t.Fatal("expected error for non-insert RowChange in InsertRows")
	}
}

func TestFormatSQLVal_Float32(t *testing.T) {
	if got := formatSQLVal(float32(0.1)); got != "0.1" {
		t.Errorf("formatSQLVal(float32(0.1)) = %q, want %q", got, "0.1")
	}
	if got := formatSQLVal(float32(3.14)); got != "3.14" {
		t.Errorf("formatSQLVal(float32(3.14)) = %q, want %q", got, "3.14")
	}
}

func TestTabSessionsUseSeparatePool(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	defer drv.Close()

	if mgr := drv.tabSessionMgr(); mgr == nil {
		t.Fatal("tabSessionMgr returned nil")
	}

	tabDefault, err := drv.tabPoolFor("appdb")
	if err != nil {
		t.Fatalf("tabPoolFor(appdb): %v", err)
	}
	if tabDefault == drv.db {
		t.Fatalf("tabPoolFor(appdb) must be separate from metadata pool drv.db")
	}
	for _, alias := range []string{"", "main"} {
		got, err := drv.tabPoolFor(alias)
		if err != nil {
			t.Fatalf("tabPoolFor(%q): %v", alias, err)
		}
		if got != tabDefault {
			t.Fatalf("tabPoolFor(%q) should share the default tab pool", alias)
		}
	}

	tabAnalytics, err := drv.tabPoolFor("analytics")
	if err != nil {
		t.Fatalf("tabPoolFor(analytics): %v", err)
	}
	metaAnalytics, err := drv.dbFor("analytics")
	if err != nil {
		t.Fatalf("dbFor(analytics): %v", err)
	}
	if tabAnalytics == metaAnalytics || tabAnalytics == tabDefault {
		t.Fatalf("tabPoolFor(analytics) must be distinct from metadata and default tab pools")
	}
	again, err := drv.tabPoolFor("analytics")
	if err != nil || again != tabAnalytics {
		t.Fatalf("tabPoolFor(analytics) must reuse pool (err=%v)", err)
	}

	drv.CloseDatabasePool("analytics")
	drv.mu.Lock()
	_, hasMeta := drv.pools["analytics"]
	_, hasTab := drv.tabPools["analytics"]
	drv.mu.Unlock()
	if hasMeta || hasTab {
		t.Fatalf("CloseDatabasePool should remove both metadata and tab pools (meta=%v, tab=%v)", hasMeta, hasTab)
	}
}

func TestConnStrFor(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	defer drv.Close()

	for _, name := range []string{"", "main", "appdb"} {
		got, err := drv.connStrFor(name)
		if err != nil || got != drv.connStr {
			t.Fatalf("connStrFor(%q) = (%q, %v), want %q", name, got, err, drv.connStr)
		}
	}
	got, err := drv.connStrFor("analytics")
	if err != nil {
		t.Fatalf("connStrFor(analytics): %v", err)
	}
	want := "postgres://u:p@localhost:5432/analytics?sslmode=disable"
	if got != want {
		t.Fatalf("connStrFor(analytics) = %q, want %q", got, want)
	}
}

func TestTrackExecutionLifecycle(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	defer drv.Close()

	// Without a registered tab PID, TrackExecution is a safe no-op and CancelExecution returns false.
	untrackMissing := drv.TrackExecution("exec-missing", "tab-unknown")
	cancelled, cErr := drv.CancelExecution("exec-missing")
	if cancelled || cErr != nil {
		t.Fatalf("CancelExecution(exec-missing) = (%v, %v), want (false, nil)", cancelled, cErr)
	}
	untrackMissing()

	// Simulate a pinned tab connection PID (as recorded by BeginTxForTab / Execute).
	drv.execMu.Lock()
	drv.tabPIDs["tab-1"] = pgExecEntry{pid: 4242, db: "appdb"}
	drv.execMu.Unlock()

	untrack := drv.TrackExecution("exec-1", "tab-1")
	drv.execMu.Lock()
	entry, ok := drv.activeExecs["exec-1"]
	drv.execMu.Unlock()
	if !ok || entry.pid != 4242 || entry.db != "appdb" {
		t.Fatalf("activeExecs[exec-1] = (%+v, %v), want {pid:4242 db:appdb}", entry, ok)
	}

	// TxEnded must preserve tabPIDs because the pinned tab connection remains open.
	drv.TxEnded("tab-1")
	drv.execMu.Lock()
	_, stillHasPID := drv.tabPIDs["tab-1"]
	drv.execMu.Unlock()
	if !stillHasPID {
		t.Fatal("TxEnded must not clear tabPIDs for pinned tab")
	}

	untrack()
	drv.execMu.Lock()
	_, stillActive := drv.activeExecs["exec-1"]
	drv.execMu.Unlock()
	if stillActive {
		t.Fatal("untrack must remove execution from activeExecs")
	}

	drv.CloseSession("tab-1")
	drv.execMu.Lock()
	_, afterClose := drv.tabPIDs["tab-1"]
	drv.execMu.Unlock()
	if afterClose {
		t.Fatal("CloseSession must remove tabPIDs entry")
	}
}

func TestGeneratePostgresDDL_PartitionAndVirtual(t *testing.T) {
	s := &driver.TableStructure{
		IsUnlogged:   true,
		PartitionKey: "RANGE (created_at)",
		Columns: []driver.ColumnMeta{
			{Name: "id", DataType: "bigint"},
			{Name: "created_at", DataType: "timestamptz"},
			{Name: "total", DataType: "numeric", DefaultKind: "GENERATED_VIRTUAL", DefaultValue: "(price * qty)", IsNullable: true},
		},
		ConstraintDefs: []string{
			`CONSTRAINT "custom_pk" PRIMARY KEY (id, created_at)`,
			`CONSTRAINT "fk_user" FOREIGN KEY (user_id) REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED`,
			`CONSTRAINT "excl_range" EXCLUDE USING gist (during WITH &&)`,
		},
		Indexes: []driver.IndexMeta{
			{Name: "custom_pk", Columns: []string{"id", "created_at"}, IsPrimary: true, OwnedByConstraint: true},
			{Name: "excl_range", Columns: []string{}, Method: "gist", OwnedByConstraint: true},
			{Name: "idx_created", Columns: []string{"created_at"}, Method: "btree"},
		},
	}

	ddl := generatePostgresDDL("analytics", "events", s)
	for _, want := range []string{
		`CREATE UNLOGGED TABLE "analytics"."events" (`,
		`"total" numeric GENERATED ALWAYS AS ((price * qty)) VIRTUAL`,
		`CONSTRAINT "custom_pk" PRIMARY KEY (id, created_at)`,
		`CONSTRAINT "fk_user" FOREIGN KEY (user_id) REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED`,
		`CONSTRAINT "excl_range" EXCLUDE USING gist (during WITH &&)`,
		`) PARTITION BY RANGE (created_at);`,
		`CREATE INDEX "idx_created" ON "analytics"."events" ("created_at");`,
	} {
		if !strings.Contains(ddl, want) {
			t.Errorf("DDL missing %q\n%s", want, ddl)
		}
	}
	if strings.Contains(ddl, `INDEX "excl_range"`) {
		t.Errorf("constraint-owned index must not be emitted separately\n%s", ddl)
	}

	part := &driver.TableStructure{
		PartitionOf:    "analytics.events",
		PartitionBound: "FOR VALUES FROM ('2026-01-01') TO ('2026-02-01')",
	}
	partDDL := generatePostgresDDL("analytics", "events_2026_01", part)
	wantPart := `CREATE TABLE "analytics"."events_2026_01" PARTITION OF analytics.events FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');`
	if partDDL != wantPart {
		t.Errorf("partition DDL = %q, want %q", partDDL, wantPart)
	}
}

func TestListObjects_ErrorWhenContextCancelled(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	defer drv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if _, err := drv.ListObjects(ctx, "", "public"); err == nil {
		t.Fatal("expected ListObjects to return error when context is cancelled")
	}
}

func TestCopyToWriter_ErrorWhenContextCancelled(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	defer drv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	var sb strings.Builder
	if _, err := drv.CopyToWriter(ctx, "", "s1", "COPY (SELECT 1) TO STDOUT", &sb); err == nil {
		t.Fatal("expected CopyToWriter to return error when context is cancelled")
	}
}

func TestParsePgVectorColType_SchemaQualified(t *testing.T) {
	tests := []struct {
		input    string
		wantKind string
		wantDims int
		wantOK   bool
	}{
		{"vector(3)", "vector", 3, true},
		{"public.vector(1536)", "vector", 1536, true},
		{"extensions.vector(3)", "vector", 3, true},
		{"extensions.halfvec(768)", "halfvec", 768, true},
		{"custom_schema.sparsevec(128)", "sparsevec", 128, true},
		{`"my_schema".vector(512)`, "vector", 512, true},
		{"pg_catalog.bit(64)", "bit", 64, true},
		{"text", "", 0, false},
	}

	for _, tc := range tests {
		kind, dims, ok := parsePgVectorColType(tc.input)
		if ok != tc.wantOK || kind != tc.wantKind || dims != tc.wantDims {
			t.Errorf("parsePgVectorColType(%q) = (%q, %d, %v), want (%q, %d, %v)",
				tc.input, kind, dims, ok, tc.wantKind, tc.wantDims, tc.wantOK)
		}
	}

	if kind, dims, ok := pgVectorKindFromType("vector", 3); !ok || kind != "vector" || dims != 3 {
		t.Errorf("pgVectorKindFromType(vector, 3) = (%q, %d, %v), want (vector, 3, true)", kind, dims, ok)
	}
	if kind, dims, ok := pgVectorKindFromType("varbit", 64); !ok || kind != "bit" || dims != 64 {
		t.Errorf("pgVectorKindFromType(varbit, 64) = (%q, %d, %v), want (bit, 64, true)", kind, dims, ok)
	}
}

func TestFormatPGNotice(t *testing.T) {
	if got := formatPGNotice(nil); got != "" {
		t.Fatalf("nil notice = %q, want empty", got)
	}
	if got := formatPGNotice(&pgconn.Notice{Severity: "NOTICE", Message: "   "}); got != "" {
		t.Fatalf("blank notice = %q, want empty", got)
	}
	if got := formatPGNotice(&pgconn.Notice{Severity: "NOTICE", Message: "hello"}); got != "NOTICE: hello" {
		t.Fatalf("got %q, want %q", got, "NOTICE: hello")
	}
	if got := formatPGNotice(&pgconn.Notice{Severity: "WARNING", Message: "careful"}); got != "WARNING: careful" {
		t.Fatalf("got %q, want %q", got, "WARNING: careful")
	}
	if got := formatPGNotice(&pgconn.Notice{Message: "default sev"}); got != "NOTICE: default sev" {
		t.Fatalf("got %q, want %q", got, "NOTICE: default sev")
	}
}

func TestNoticeSinkAddDrainAndCap(t *testing.T) {
	sink := newNoticeSink()
	sink.add(0, &pgconn.Notice{Severity: "NOTICE", Message: "ignored"})
	sink.add(101, nil)
	sink.add(101, &pgconn.Notice{Severity: "NOTICE", Message: "first"})
	sink.add(101, &pgconn.Notice{Severity: "WARNING", Message: "second"})
	sink.add(202, &pgconn.Notice{Severity: "NOTICE", Message: "other pid"})

	got101 := sink.drain(101)
	want101 := []string{"NOTICE: first", "WARNING: second"}
	if !reflect.DeepEqual(got101, want101) {
		t.Fatalf("drain(101) = %v, want %v", got101, want101)
	}
	if again := sink.drain(101); again != nil {
		t.Fatalf("second drain(101) = %v, want nil", again)
	}

	got202 := sink.drain(202)
	if !reflect.DeepEqual(got202, []string{"NOTICE: other pid"}) {
		t.Fatalf("drain(202) = %v, want [NOTICE: other pid]", got202)
	}

	for i := 0; i < maxNoticesPerPID+25; i++ {
		sink.add(303, &pgconn.Notice{Severity: "NOTICE", Message: "msg"})
	}
	capped := sink.drain(303)
	if len(capped) != maxNoticesPerPID {
		t.Fatalf("capped notices len = %d, want %d", len(capped), maxNoticesPerPID)
	}
}

func TestCopyFromRows_EmptyAndCancelled(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	defer drv.Close()

	n, err := drv.CopyFromRows(context.Background(), "", "public", "items", []string{"id"}, nil)
	if err != nil || n != 0 {
		t.Fatalf("CopyFromRows empty = (%d, %v), want (0, nil)", n, err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := drv.CopyFromRows(ctx, "", "public", "items", []string{"id"}, [][]any{{1}}); err == nil {
		t.Fatal("expected CopyFromRows to return error when context is cancelled")
	}
}

func TestHasUnregisteredColumnType(t *testing.T) {
	typeMap := pgtype.NewMap()
	colTypes := []copyColumnType{
		{name: "id", oid: pgtype.Int4OID, typType: "b"},
		{name: "label", oid: pgtype.TextOID, typType: "b"},
		{name: "embedding", oid: 16385, typType: "b"},
		{name: "status", oid: 16386, typType: "e"},
		{name: "email", oid: 16387, typType: "d"},
	}

	if hasUnregisteredColumnType(typeMap, []string{"id", "label"}, colTypes) {
		t.Fatal("expected known built-in types not to trigger text COPY")
	}
	if !hasUnregisteredColumnType(typeMap, []string{"id", "embedding"}, colTypes) {
		t.Fatal("expected unregistered extension base type to trigger text COPY")
	}
	if !hasUnregisteredColumnType(typeMap, nil, colTypes) {
		t.Fatal("expected nil column filter to inspect all columns and trigger text COPY")
	}
	if hasUnregisteredColumnType(typeMap, []string{"id", "status", "email"}, colTypes) {
		t.Fatal("expected enum and domain types not to trigger text COPY")
	}
}

func TestBuildCopyCSVSQL(t *testing.T) {
	got := buildCopyCSVSQL(pgx.Identifier{"public", "items"}, []string{"id", "embedding", `weird"col`})
	want := `COPY "public"."items" ("id", "embedding", "weird""col") FROM STDIN WITH (FORMAT csv, NULL '')`
	if got != want {
		t.Fatalf("buildCopyCSVSQL = %q, want %q", got, want)
	}

	gotNoCols := buildCopyCSVSQL(pgx.Identifier{"items"}, nil)
	wantNoCols := `COPY "items" FROM STDIN WITH (FORMAT csv, NULL '')`
	if gotNoCols != wantNoCols {
		t.Fatalf("buildCopyCSVSQL(no cols) = %q, want %q", gotNoCols, wantNoCols)
	}
}

func TestCopyCSVReader(t *testing.T) {
	ts := time.Date(2026, 5, 1, 12, 30, 0, 0, time.UTC)
	rows := [][]any{
		{1, "[1,2,3]", nil, "", true},
		{2, `hello, "world"` + "\nline2", []byte("raw"), ts, 3.5},
	}

	r := newCopyCSVReader(rows)
	var out strings.Builder
	buf := make([]byte, 5) // small buffer to exercise partial Read across row boundaries
	for {
		n, err := r.Read(buf)
		if n > 0 {
			out.Write(buf[:n])
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("Read error: %v", err)
		}
	}

	want := "1,\"[1,2,3]\",,\"\",true\n" +
		"2,\"hello, \"\"world\"\"\nline2\",raw,2026-05-01T12:30:00Z,3.5\n"
	if out.String() != want {
		t.Fatalf("CSV output =\n%q\nwant:\n%q", out.String(), want)
	}
}

type stubPGConnector struct {
	queries map[string]stubPGRows
	errs    map[string]error
}

func (c *stubPGConnector) Connect(context.Context) (sqldriver.Conn, error) {
	return &stubPGConn{queries: c.queries, errs: c.errs}, nil
}

func (c *stubPGConnector) Driver() sqldriver.Driver { return nil }

type stubPGConn struct {
	queries map[string]stubPGRows
	errs    map[string]error
}

func (c *stubPGConn) Prepare(string) (sqldriver.Stmt, error) { return nil, nil }
func (c *stubPGConn) Close() error                         { return nil }
func (c *stubPGConn) Begin() (sqldriver.Tx, error)         { return nil, nil }
func (c *stubPGConn) QueryContext(_ context.Context, query string, _ []sqldriver.NamedValue) (sqldriver.Rows, error) {
	for key, err := range c.errs {
		if strings.Contains(query, key) {
			return nil, err
		}
	}
	for key, r := range c.queries {
		if strings.Contains(query, key) {
			cp := r
			return &cp, nil
		}
	}
	return &stubPGRows{}, nil
}

type stubPGRows struct {
	cols []string
	data [][]sqldriver.Value
	idx  int
}

func (r *stubPGRows) Columns() []string { return r.cols }
func (r *stubPGRows) Close() error      { return nil }
func (r *stubPGRows) Next(dest []sqldriver.Value) error {
	if r.idx >= len(r.data) {
		return io.EOF
	}
	copy(dest, r.data[r.idx])
	r.idx++
	return nil
}

func TestListObjects_MarksExtensionOwnedAndPartitionsInternal(t *testing.T) {
	db := sql.OpenDB(&stubPGConnector{
		queries: map[string]stubPGRows{
			"c.relkind IN ('r', 'v', 'm', 'p', 'f')": {
				cols: []string{"relname", "obj_type", "row_estimate", "size_pretty", "comment", "relispartition", "parent_table", "is_ext_owned"},
				data: [][]sqldriver.Value{
					{"events", "table", int64(100), "16 kB", "", false, "", false},
					{"events_2026_01", "table", int64(50), "8192 bytes", "", true, "events", false},
					{"spatial_ref_sys", "table", int64(8500), "696 kB", "", false, "", true},
				},
			},
			"c.relkind = 'S'": {
				cols: []string{"relname", "comment", "is_ext_owned"},
				data: [][]sqldriver.Value{
					{"user_id_seq", "", false},
					{"ext_internal_seq", "", true},
				},
			},
			"FROM pg_catalog.pg_proc p": {
				cols: []string{"proname", "kind", "args", "comment", "is_ext_owned"},
				data: [][]sqldriver.Value{
					{"my_agg", "AGGREGATE", "integer", "", false},
					{"my_win", "WINDOW", "integer", "", false},
					{"vector_in", "FUNCTION", "cstring, oid, integer", "", true},
				},
			},
			"FROM pg_trigger t": {
				cols: []string{"tgname", "relname", "comment"},
			},
			"FROM pg_extension e": {
				cols: []string{"extname", "extversion", "comment"},
				data: [][]sqldriver.Value{
					{"vector", "0.8.0", "vector data type"},
				},
			},
			"FROM pg_type t": {
				cols: []string{"typname", "kind", "comment", "is_ext_owned"},
				data: [][]sqldriver.Value{
					{"order_status", "ENUM", "", false},
					{"ext_range", "RANGE", "", true},
				},
			},
		},
	})
	defer db.Close()

	drv := &PostgresDriver{db: db}
	objs, err := drv.ListObjects(context.Background(), "", "public")
	if err != nil {
		t.Fatalf("ListObjects failed: %v", err)
	}

	byKey := make(map[string]driver.ObjectSummary, len(objs))
	for _, o := range objs {
		byKey[o.Type+":"+o.Name] = o
	}

	if o := byKey["table:events"]; o.IsInternal || o.ParentTable != "" {
		t.Errorf("user table events = %+v, want IsInternal=false, ParentTable=''", o)
	}
	if o := byKey["table:events_2026_01"]; !o.IsInternal || o.ParentTable != "events" {
		t.Errorf("child partition events_2026_01 = %+v, want IsInternal=true, ParentTable='events'", o)
	}
	if o := byKey["table:spatial_ref_sys"]; !o.IsInternal {
		t.Errorf("extension table spatial_ref_sys = %+v, want IsInternal=true", o)
	}
	if o := byKey["sequence:user_id_seq"]; o.IsInternal {
		t.Errorf("user sequence = %+v, want IsInternal=false", o)
	}
	if o := byKey["sequence:ext_internal_seq"]; !o.IsInternal {
		t.Errorf("extension sequence = %+v, want IsInternal=true", o)
	}
	if o := byKey["routine:my_agg"]; o.IsInternal || !strings.HasPrefix(o.Comment, "[AGGREGATE]") {
		t.Errorf("user aggregate = %+v, want IsInternal=false and [AGGREGATE] prefix", o)
	}
	if o := byKey["routine:my_win"]; o.IsInternal || !strings.HasPrefix(o.Comment, "[WINDOW]") {
		t.Errorf("user window = %+v, want IsInternal=false and [WINDOW] prefix", o)
	}
	if o := byKey["routine:vector_in"]; !o.IsInternal {
		t.Errorf("extension routine vector_in = %+v, want IsInternal=true", o)
	}
	if o := byKey["type:order_status"]; o.IsInternal {
		t.Errorf("user enum type = %+v, want IsInternal=false", o)
	}
	if o := byKey["type:ext_range"]; !o.IsInternal {
		t.Errorf("extension type = %+v, want IsInternal=true", o)
	}
}

func TestNormalizePGQueryResult_TimestamptzAndBC(t *testing.T) {
	jakarta := time.FixedZone("Asia/Jakarta", 7*3600)
	ny := time.FixedZone("America/New_York", -5*3600)

	// Simulate time.Time values as well as pre-normalized strings from executor.go
	// (which formats timestamptz using pgx's OS-local time.Location).
	tsInstant := time.Date(2026, 12, 4, 9, 30, 0, 123456000, jakarta)
	bcDate := time.Date(-44, 3, 15, 0, 0, 0, 0, time.UTC)

	res := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "ts_from_str", DataType: "timestamptz"},
			{Name: "ts_from_time", DataType: "timestamp with time zone"},
			{Name: "bc_date_str", DataType: "date"},
			{Name: "bc_year0_str", DataType: "date"},
			{Name: "bc_ts_str", DataType: "timestamp"},
			{Name: "bc_date_time", DataType: "date"},
		},
		Rows: [][]any{
			{
				"2026-12-04 09:30:00.123456+07:00",
				tsInstant,
				"-0044-03-15",
				"0000-01-01",
				"-0044-03-15 12:00:00",
				bcDate,
			},
		},
	}

	normalizePGQueryResultInLoc(res, time.UTC)
	row := res.Rows[0]
	if row[0] != "2026-12-04 02:30:00.123456Z" {
		t.Errorf("ts_from_str UTC = %v, want 2026-12-04 02:30:00.123456Z", row[0])
	}
	if row[1] != "2026-12-04 02:30:00.123456Z" {
		t.Errorf("ts_from_time UTC = %v, want 2026-12-04 02:30:00.123456Z", row[1])
	}
	if row[2] != "0045-03-15 BC" {
		t.Errorf("bc_date_str = %v, want 0045-03-15 BC", row[2])
	}
	if row[3] != "0001-01-01 BC" {
		t.Errorf("bc_year0_str = %v, want 0001-01-01 BC", row[3])
	}
	if row[4] != "0045-03-15 12:00:00 BC" {
		t.Errorf("bc_ts_str = %v, want 0045-03-15 12:00:00 BC", row[4])
	}
	if row[5] != "0045-03-15 BC" {
		t.Errorf("bc_date_time = %v, want 0045-03-15 BC", row[5])
	}

	// Verify explicit server TimeZone conversion (e.g. America/New_York -05:00).
	resNY := &driver.QueryResult{
		Columns: []driver.ColumnMeta{{Name: "ts", DataType: "timestamptz"}},
		Rows:    [][]any{{"2026-12-04 09:30:00+07:00"}},
	}
	normalizePGQueryResultInLoc(resNY, ny)
	if resNY.Rows[0][0] != "2026-12-03 21:30:00-05:00" {
		t.Errorf("ts NY = %v, want 2026-12-03 21:30:00-05:00", resNY.Rows[0][0])
	}

	if got := formatSQLVal(bcDate); got != "'0045-03-15 00:00:00Z BC'" {
		t.Errorf("formatSQLVal(bcDate) = %q, want '0045-03-15 00:00:00Z BC'", got)
	}
	if got, ok := formatCopyCSVValue(bcDate); !ok || got != "0045-03-15T00:00:00Z BC" {
		t.Errorf("formatCopyCSVValue(bcDate) = (%q, %v), want ('0045-03-15T00:00:00Z BC', true)", got, ok)
	}
}

func TestPgVector_SchemaSQLAndErrorPropagation(t *testing.T) {
	if got := buildInstallOrUpgradePgVectorSQL("install", ""); got != `CREATE EXTENSION IF NOT EXISTS vector;` {
		t.Errorf("default install SQL = %q", got)
	}
	if got := buildInstallOrUpgradePgVectorSQL("install", "extensions"); got != `CREATE EXTENSION IF NOT EXISTS vector SCHEMA "extensions";` {
		t.Errorf("schema install SQL = %q", got)
	}
	if got := buildInstallOrUpgradePgVectorSQL("install", `my"schema`); got != `CREATE EXTENSION IF NOT EXISTS vector SCHEMA "my""schema";` {
		t.Errorf("quoted schema install SQL = %q", got)
	}
	if got := buildInstallOrUpgradePgVectorSQL("upgrade", "extensions"); got != `ALTER EXTENSION vector UPDATE;` {
		t.Errorf("upgrade SQL = %q", got)
	}

	permErr := errors.New("permission denied for table pg_extension")
	errDB := sql.OpenDB(&stubPGConnector{
		errs: map[string]error{
			"FROM pg_extension e": permErr,
		},
	})
	defer errDB.Close()

	drv := &PostgresDriver{db: errDB}
	if _, err := drv.GetPgVectorStatus(context.Background(), ""); !errors.Is(err, permErr) {
		t.Fatalf("GetPgVectorStatus error = %v, want %v", err, permErr)
	}

	// sql.ErrNoRows for extension/available_extensions should NOT fail GetPgVectorStatus.
	noRowsDB := sql.OpenDB(&stubPGConnector{
		queries: map[string]stubPGRows{
			"pg_extension WHERE extname = 'pg_trgm'": {
				cols: []string{"count"},
				data: [][]sqldriver.Value{{int64(0)}},
			},
		},
	})
	defer noRowsDB.Close()
	drvNoRows := &PostgresDriver{db: noRowsDB}
	status, err := drvNoRows.GetPgVectorStatus(context.Background(), "")
	if err != nil {
		t.Fatalf("GetPgVectorStatus with no extension rows returned unexpected error: %v", err)
	}
	if status.Installed {
		t.Errorf("expected Installed=false when pg_extension has no rows")
	}

	colErr := errors.New("permission denied for relation pg_attribute")
	overviewErrDB := sql.OpenDB(&stubPGConnector{
		errs: map[string]error{
			"FROM pg_catalog.pg_attribute": colErr,
		},
	})
	defer overviewErrDB.Close()
	drvOverview := &PostgresDriver{db: overviewErrDB}
	if _, err := drvOverview.GetTableVectorOverview(context.Background(), "", "public", "items"); !errors.Is(err, colErr) {
		t.Fatalf("GetTableVectorOverview error = %v, want %v", err, colErr)
	}
}

func TestDbFor_ConcurrentLRUEvictionDoesNotCloseInFlightPool(t *testing.T) {
	drv, err := NewPostgresDriver("postgres://u:p@localhost:5432/appdb?sslmode=disable")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	drv.retireDelay = 25 * time.Millisecond
	defer drv.Close()

	const workers = 20
	const numDBs = 12
	var wg sync.WaitGroup
	errs := make(chan error, workers*3)

	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for step := 0; step < 3; step++ {
				dbName := fmt.Sprintf("db_%d", (id+step)%numDBs)
				pool, err := drv.dbFor(dbName)
				if err != nil {
					errs <- fmt.Errorf("dbFor(%s): %w", dbName, err)
					return
				}
				// Verify pool was not synchronously closed right after dbFor returned it:
				// Wait up to 5ms (well under retireDelay) and check Stats/Ping doesn't see "sql: database is closed".
				// Note: PingContext fails with dial error because localhost:5432 isn't running,
				// so we specifically assert it is NOT sql.ErrConnDone / "sql: database is closed".
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Millisecond)
				pingErr := pool.PingContext(ctx)
				cancel()
				if pingErr != nil && strings.Contains(pingErr.Error(), "database is closed") {
					errs <- fmt.Errorf("pool for %s was closed while in use: %v", dbName, pingErr)
					return
				}
			}
		}(w)
	}
	wg.Wait()
	close(errs)

	for err := range errs {
		t.Fatal(err)
	}

	// Wait past retireDelay so retired pools are asynchronously closed.
	deadline := time.Now().Add(500 * time.Millisecond)
	for {
		drv.mu.Lock()
		retiredCount := len(drv.retired)
		drv.mu.Unlock()
		if retiredCount == 0 || time.Now().After(deadline) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	drv.mu.Lock()
	remaining := len(drv.retired)
	drv.mu.Unlock()
	if remaining != 0 {
		t.Errorf("expected retired pools to be asynchronously closed, %d still remaining", remaining)
	}
}


