package mongodb

import (
	"context"
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	"go.mongodb.org/mongo-driver/v2/bson"
		"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

func TestStripCollectionAndFieldQuotes(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{`"users"`, "users"},
		{"`users`", "users"},
		{"[users]", "users"},
		{`'users'`, "users"},
		{`mydb."users"`, "users"},
		{"mydb.users", "users"},
	}

	for _, tt := range tests {
		got := stripCollectionName(tt.input)
		if got != tt.expected {
			t.Errorf("stripCollectionName(%q) = %q; want %q", tt.input, got, tt.expected)
		}
	}
}

func TestParseWhereClause(t *testing.T) {
	w1, err := parseWhereClause("name = 'Alice'")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if w1["name"] != "Alice" {
		t.Errorf("expected Alice, got %v", w1["name"])
	}

	w2, err := parseWhereClause("age = 25")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if w2["age"] != int64(25) {
		t.Errorf("expected 25, got %v", w2["age"])
	}

	w3, err := parseWhereClause(`{"status": "active"}`)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if w3["status"] != "active" {
		t.Errorf("expected active, got %v", w3["status"])
	}

	// OR / IN / IS NOT NULL / BETWEEN
	w4, err := parseWhereClause("status IN ('active', 'pending') AND deleted_at IS NULL")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if _, ok := w4["status"].(bson.M); !ok {
		t.Fatalf("expected bson.M for IN clause, got %T", w4["status"])
	}
	if _, hasDeleted := w4["deleted_at"]; !hasDeleted {
		t.Errorf("expected deleted_at key in parsed filter")
	}

	w5, err := parseWhereClause("(role = 'admin' OR role = 'owner')")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if _, ok := w5["$or"]; !ok {
		t.Errorf("expected $or branch, got %v", w5)
	}

	w6, err := parseWhereClause("score BETWEEN 10 AND 50")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cond, ok := w6["score"].(bson.M); !ok || cond["$gte"] != int64(10) || cond["$lte"] != int64(50) {
		t.Errorf("unexpected BETWEEN filter: %v", w6)
	}
}

func TestParseOrderByClause(t *testing.T) {
	sortDoc := parseOrderByClause("profile.age DESC, name ASC")
	if len(sortDoc) != 2 {
		t.Fatalf("expected 2 sort keys, got %d", len(sortDoc))
	}
	if sortDoc[0].Key != "profile.age" || sortDoc[0].Value != int32(-1) {
		t.Errorf("unexpected first sort key: %+v", sortDoc[0])
	}
	if sortDoc[1].Key != "name" || sortDoc[1].Value != int32(1) {
		t.Errorf("unexpected second sort key: %+v", sortDoc[1])
	}
}

func TestParseID(t *testing.T) {
	hex := "507f1f77bcf86cd799439011"
	oid := parseID(hex)
	if _, ok := oid.(bson.ObjectID); !ok {
		t.Errorf("expected bson.ObjectID, got %T", oid)
	}

	withWrapper := `ObjectId("507f1f77bcf86cd799439011")`
	oid2 := parseID(withWrapper)
	if _, ok := oid2.(bson.ObjectID); !ok {
		t.Errorf("expected bson.ObjectID, got %T", oid2)
	}

	normalStr := "user_123"
	s := parseID(normalStr)
	if s != "user_123" {
		t.Errorf("expected user_123, got %v", s)
	}

	dec, _ := bson.ParseDecimal128("123.45")
	if got := parseID(dec); got != dec {
		t.Errorf("expected Decimal128 preserved, got %T", got)
	}
	if got := parseID(int64(9007199254740993)); got != int64(9007199254740993) {
		t.Errorf("expected int64 preserved, got %T", got)
	}
}

func TestResolveIDFilterValueLosslessTypes(t *testing.T) {
	// ObjectId
	oidVal := resolveIDFilterValue("507f1f77bcf86cd799439011", "objectId")
	if _, ok := oidVal.(bson.ObjectID); !ok {
		t.Errorf("expected bson.ObjectID, got %T", oidVal)
	}

	// UUID via typeHint and via wrapper
	uuidStr := "550e8400-e29b-41d4-a716-446655440000"
	uuidVal := resolveIDFilterValue(uuidStr, "uuid")
	if bin, ok := uuidVal.(bson.Binary); !ok || bin.Subtype != 4 || len(bin.Data) != 16 {
		t.Errorf("expected UUID bson.Binary(subtype=4, len=16), got %T(%+v)", uuidVal, uuidVal)
	}
	uuidWrapped := resolveIDFilterValue(`UUID("550e8400-e29b-41d4-a716-446655440000")`, "")
	if bin, ok := uuidWrapped.(bson.Binary); !ok || bin.Subtype != 4 || len(bin.Data) != 16 {
		t.Errorf("expected wrapped UUID bson.Binary, got %T(%+v)", uuidWrapped, uuidWrapped)
	}

	// Int64 (beyond JS safe integer)
	longVal := resolveIDFilterValue("9007199254740993", "long")
	if n, ok := longVal.(int64); !ok || n != 9007199254740993 {
		t.Errorf("expected int64(9007199254740993), got %T(%v)", longVal, longVal)
	}
	longFromFloat := resolveIDFilterValue(float64(42), "long")
	if n, ok := longFromFloat.(int64); !ok || n != 42 {
		t.Errorf("expected int64(42), got %T(%v)", longFromFloat, longFromFloat)
	}

	// Decimal128
	decVal := resolveIDFilterValue("99.95", "decimal")
	if _, ok := decVal.(bson.Decimal128); !ok {
		t.Errorf("expected bson.Decimal128, got %T", decVal)
	}

	// String (even 24-hex when typeHint is explicitly string)
	strVal := resolveIDFilterValue("507f1f77bcf86cd799439011", "string")
	if s, ok := strVal.(string); !ok || s != "507f1f77bcf86cd799439011" {
		t.Errorf("expected string preserved when typeHint=string, got %T(%v)", strVal, strVal)
	}
}

func TestBsonValueToCleanValue(t *testing.T) {
	nestedD := bson.D{
		{Key: "city", Value: "Jakarta"},
		{Key: "zip", Value: int32(10110)},
	}
	cleaned := bsonValueToCleanValue(nestedD)
	m, ok := cleaned.(map[string]any)
	if !ok {
		t.Fatalf("expected map[string]any, got %T", cleaned)
	}
	if m["city"] != "Jakarta" || m["zip"] != int32(10110) {
		t.Errorf("unexpected cleaned bson.D: %v", m)
	}

	if bsonValueToCleanValue(math.NaN()) != "NaN" {
		t.Errorf("expected NaN string for math.NaN()")
	}
	if bsonValueToCleanValue(math.Inf(1)) != "Infinity" {
		t.Errorf("expected Infinity string for +Inf")
	}
}

func TestCoerceValueForBson(t *testing.T) {
	dt := coerceValueForBson("2026-01-15T10:00:00Z", "date")
	if _, ok := dt.(bson.DateTime); !ok {
		t.Errorf("expected bson.DateTime, got %T", dt)
	}
	dec := coerceValueForBson("123.45", "decimal")
	if _, ok := dec.(bson.Decimal128); !ok {
		t.Errorf("expected bson.Decimal128, got %T", dec)
	}
	num := coerceValueForBson("42", "int")
	if n32, ok := num.(int32); !ok || n32 != 42 {
		t.Errorf("expected int32(42), got %T(%v)", num, num)
	}
}

func TestNormalizeMongoShellJSON(t *testing.T) {
	in := `{ _id: ObjectId('507f1f77bcf86cd799439011'), name: 'Alice', createdAt: ISODate("2026-01-01T00:00:00Z"), tag: /^admin/i, }`
	out := normalizeMongoShellJSON(in)
	var doc bson.M
	if err := bson.UnmarshalExtJSON([]byte(out), false, &doc); err != nil {
		t.Fatalf("normalized shell JSON failed UnmarshalExtJSON: %v (output=%s)", err, out)
	}
	if doc["name"] != "Alice" {
		t.Errorf("expected name Alice, got %v", doc["name"])
	}
	if _, ok := doc["_id"].(bson.ObjectID); !ok {
		t.Errorf("expected ObjectID, got %T", doc["_id"])
	}
	if _, ok := doc["createdAt"].(bson.DateTime); !ok {
		t.Errorf("expected DateTime, got %T", doc["createdAt"])
	}
}

func TestShellParser(t *testing.T) {
	script := `
use analytics;
show collections;
db.getCollection("user.events").find({ active: true }).sort({ ts: -1 }).limit(10);
`
	stmts := splitMongoShellStatements(script)
	if len(stmts) != 3 {
		t.Fatalf("expected 3 statements, got %d: %v", len(stmts), stmts)
	}

	p0, err := parseMongoStatement(stmts[0])
	if err != nil || p0.kind != stmtUseDB || p0.target != "analytics" {
		t.Fatalf("unexpected stmt 0: %+v, err=%v", p0, err)
	}

	p1, err := parseMongoStatement(stmts[1])
	if err != nil || p1.kind != stmtShow || p1.target != "collections" {
		t.Fatalf("unexpected stmt 1: %+v, err=%v", p1, err)
	}

	p2, err := parseMongoStatement(stmts[2])
	if err != nil || p2.kind != stmtCollMethod || p2.target != "user.events" || len(p2.calls) != 3 {
		t.Fatalf("unexpected stmt 2: %+v, err=%v", p2, err)
	}
}

func TestDocsToQueryResult(t *testing.T) {
	oid, _ := bson.ObjectIDFromHex("507f1f77bcf86cd799439011")
	doc1 := bson.M{
		"_id":     oid,
		"name":    "Alice",
		"age":     int32(28),
		"profile": bson.D{{Key: "tier", Value: "pro"}},
	}
	doc2 := bson.M{
		"_id":   "custom_id",
		"name":  "Bob",
		"email": "bob@example.com",
	}

	qr := docsToQueryResult([]bson.M{doc1, doc2}, 10*time.Millisecond, true)
	if len(qr.Rows) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(qr.Rows))
	}
	if !qr.HasMore {
		t.Errorf("expected HasMore=true")
	}
	if qr.Columns[0].Name != "_id" || !qr.Columns[0].IsPrimaryKey {
		t.Errorf("expected first column to be _id PK, got %+v", qr.Columns[0])
	}
	if qr.Rows[0][0] != "507f1f77bcf86cd799439011" {
		t.Errorf("expected hex id string, got %v", qr.Rows[0][0])
	}
}

func TestGenerateDMLPreview(t *testing.T) {
	drv := &MongoDBDriver{}

	changes := []driver.RowChange{
		{
			Type: "insert",
			Changes: map[string]any{
				"name": "Charlie",
				"age":  35,
			},
		},
		{
			Type: "update",
			PrimaryKey: map[string]any{
				"_id": "507f1f77bcf86cd799439011",
			},
			Changes: map[string]any{
				"name":       "Charlie Updated",
				"deprecated": nil,
			},
		},
		{
			Type: "delete",
			PrimaryKey: map[string]any{
				"_id": "507f1f77bcf86cd799439011",
			},
		},
	}

	stmts, err := drv.GenerateDMLPreview("mydb", "mydb", "users", changes)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(stmts) != 3 {
		t.Fatalf("expected 3 statements, got %d", len(stmts))
	}
	if !strings.HasPrefix(stmts[0], "db.users.insertOne(") {
		t.Errorf("statement 0 mismatch: %s", stmts[0])
	}
	if !strings.HasPrefix(stmts[1], "db.users.updateOne(") || !strings.Contains(stmts[1], "deprecated: null") {
		t.Errorf("statement 1 mismatch (expected deprecated: null): %s", stmts[1])
	}
	if !strings.HasPrefix(stmts[2], "db.users.deleteOne(") {
		t.Errorf("statement 2 mismatch: %s", stmts[2])
	}
}

func TestReadShellStringUnicodeAndHex(t *testing.T) {
	got, next := readShellString(`"\u0024out \x41 \uD83D\uDE00\b\f"`, 0)
	want := "$out A 😀\b\f"
	if got != want {
		t.Fatalf("readShellString = %q, want %q (next=%d)", got, want, next)
	}
}

func TestMongoReadOnlyBypassVectors(t *testing.T) {
	for _, stmt := range []string{
		`db.orders.aggregate([{ "\u0024out": "dump" }])`,
		`db.runCommand({ explain: { findAndModify: "users", remove: true } })`,
	} {
		if driver.IsReadOnlySafeMongoQuery(stmt) {
			t.Errorf("expected IsReadOnlySafeMongoQuery to block %q", stmt)
		}
	}
}

func TestMongoPseudoSQLRejectsJoinAndGroupBy(t *testing.T) {
	drv := &MongoDBDriver{defaultDB: "test"}
	for _, q := range []string{
		"SELECT * FROM users JOIN orders ON users.id = orders.uid",
		"SELECT dept, COUNT(*) FROM users GROUP BY dept",
	} {
		if _, err := drv.executePseudoSQL(context.Background(), "test", driver.QueryRequest{SQL: q}, time.Now()); err == nil {
			t.Errorf("expected executePseudoSQL to reject %q", q)
		}
	}
}

func TestRegexLiteralsInParenAndArgParsing(t *testing.T) {
	s := `db.users.find({ name: /foo(bar,baz)/i }, { _id: 1 })`
	openIdx := strings.IndexByte(s, '(')
	closeIdx := findMatchingParen(s, openIdx)
	if closeIdx != len(s)-1 {
		t.Fatalf("findMatchingParen = %d, want %d", closeIdx, len(s)-1)
	}

	args := splitTopLevelArgs(s[openIdx+1 : closeIdx])
	if len(args) != 2 {
		t.Fatalf("splitTopLevelArgs got %d args: %v", len(args), args)
	}
	if args[0] != `{ name: /foo(bar,baz)/i }` {
		t.Errorf("args[0] = %q", args[0])
	}
	if args[1] != `{ _id: 1 }` {
		t.Errorf("args[1] = %q", args[1])
	}

	// Top-level regex argument containing parens and commas, plus division operator
	rawArgs := `/foo(bar,baz)/i, [/a(1,2)/g, /b(3)/], 10 / 2`
	parts := splitTopLevelArgs(rawArgs)
	if len(parts) != 3 {
		t.Fatalf("splitTopLevelArgs(%q) got %d parts: %v", rawArgs, len(parts), parts)
	}
	if parts[0] != `/foo(bar,baz)/i` || parts[1] != `[/a(1,2)/g, /b(3)/]` || parts[2] != `10 / 2` {
		t.Errorf("unexpected parts: %v", parts)
	}

	// Unbalanced paren inside regex must not confuse findMatchingParen
	unbalanced := `find(/unclosed(paren,here/i)`
	uOpen := strings.IndexByte(unbalanced, '(')
	uClose := findMatchingParen(unbalanced, uOpen)
	if uClose != len(unbalanced)-1 {
		t.Fatalf("findMatchingParen(%q) = %d, want %d", unbalanced, uClose, len(unbalanced)-1)
	}
}

func TestAggregateLimitPlusOneHasMore(t *testing.T) {
	basePipeline := bson.A{bson.D{{Key: "$match", Value: bson.D{{Key: "active", Value: true}}}}}
	withLimit := prepareAggregatePipeline(basePipeline, 2)
	if len(withLimit) != 2 {
		t.Fatalf("expected 2 stages, got %d", len(withLimit))
	}
	if len(basePipeline) != 1 {
		t.Fatalf("prepareAggregatePipeline mutated input pipeline")
	}

	outPipeline := bson.A{bson.D{{Key: "$out", Value: "target"}}}
	if got := prepareAggregatePipeline(outPipeline, 2); len(got) != 1 {
		t.Fatalf("expected $out pipeline not to append $limit, got %d stages", len(got))
	}

	// 3 docs returned when limit=2 -> 2 docs + HasMore=true
	curMore, err := mongo.NewCursorFromDocuments([]any{
		bson.M{"_id": int32(1)},
		bson.M{"_id": int32(2)},
		bson.M{"_id": int32(3)},
	}, nil, nil)
	if err != nil {
		t.Fatalf("NewCursorFromDocuments failed: %v", err)
	}
	docs, hasMore, err := readCursorWithLimit(context.Background(), curMore, 2)
	if err != nil {
		t.Fatalf("readCursorWithLimit failed: %v", err)
	}
	if len(docs) != 2 || !hasMore {
		t.Errorf("got len=%d hasMore=%v; want len=2 hasMore=true", len(docs), hasMore)
	}

	// 2 docs returned when limit=2 -> 2 docs + HasMore=false
	curExact, err := mongo.NewCursorFromDocuments([]any{
		bson.M{"_id": int32(1)},
		bson.M{"_id": int32(2)},
	}, nil, nil)
	if err != nil {
		t.Fatalf("NewCursorFromDocuments failed: %v", err)
	}
	docs, hasMore, err = readCursorWithLimit(context.Background(), curExact, 2)
	if err != nil {
		t.Fatalf("readCursorWithLimit failed: %v", err)
	}
	if len(docs) != 2 || hasMore {
		t.Errorf("got len=%d hasMore=%v; want len=2 hasMore=false", len(docs), hasMore)
	}
}

func TestParseWhereClause_NeverFailsOpen(t *testing.T) {
	malformed := []string{
		"{ bad",
		`{ "role": "admin"`,
		`{ "role": }`,
		"status ===",
		"a = 1 OR",
		"a = 1 AND",
		"???",
		"(role = 'admin'",
		"role = 'admin')",
		"status IN ('a', 'b'",
		"score BETWEEN 10",
		"name IS",
		"= 'Alice'",
		"a = 1 b = 2",
	}
	for _, expr := range malformed {
		filter, err := parseWhereClause(expr)
		if err == nil {
			t.Errorf("parseWhereClause(%q) unexpectedly succeeded with %v; want error", expr, filter)
		}
	}
}

func TestSplitMongoShellStatements_Comments(t *testing.T) {
	// Standard JS // and /* */ comments
	stmts1 := splitMongoShellStatements("// header comment\n/* block\n   comment */\nshow collections;\n")
	if len(stmts1) != 1 || stmts1[0] != "show collections" {
		t.Fatalf("unexpected statements for JS comments: %#v", stmts1)
	}

	// Legacy SQL-style -- comments from older saved consoles
	stmts2 := splitMongoShellStatements("-- MongoDB Query Console\n  -- indented comment\n--\nshow collections;\n")
	if len(stmts2) != 1 || stmts2[0] != "show collections" {
		t.Fatalf("unexpected statements for legacy -- comments: %#v", stmts2)
	}

	// Ensure -- inside strings or JS decrement --x is not treated as comment
	stmts3 := splitMongoShellStatements("db.items.find({ note: \"-- not a comment\" });\n")
	if len(stmts3) != 1 || !strings.Contains(stmts3[0], "-- not a comment") {
		t.Fatalf("string with -- was corrupted: %#v", stmts3)
	}
}

func TestKillOp_NumericAndShardedStringOpID(t *testing.T) {
	v, err := parseKillOpID("12345")
	if err != nil || v != int64(12345) {
		t.Fatalf("numeric: got %v (%T), err %v", v, v, err)
	}
	v, err = parseKillOpID(`"shard01:98412"`)
	if err != nil || v != "shard01:98412" {
		t.Fatalf("sharded: got %v (%T), err %v", v, v, err)
	}
	if _, err := parseKillOpID("abc"); err == nil {
		t.Fatal("expected error for invalid opid")
	}
	if _, err := parseKillOpID("shard:"); err == nil {
		t.Fatal("expected error for trailing colon")
	}
}

func TestApplyIndexOption(t *testing.T) {
	opts := options.Index()
	for _, e := range []bson.E{
		{Key: "collation", Value: bson.D{{Key: "locale", Value: "en"}, {Key: "strength", Value: int32(2)}}},
		{Key: "weights", Value: bson.D{{Key: "title", Value: int32(10)}}},
		{Key: "default_language", Value: "english"},
		{Key: "language_override", Value: "lang"},
		{Key: "wildcardProjection", Value: bson.D{{Key: "a", Value: int32(1)}}},
		{Key: "2dsphereIndexVersion", Value: int32(3)},
		{Key: "partialFilterExpression", Value: bson.D{{Key: "status", Value: "active"}}},
	} {
		applyIndexOption(opts, e)
	}
	var resolved options.IndexOptions
	for _, fn := range opts.List() {
		if err := fn(&resolved); err != nil {
			t.Fatalf("failed to apply index option: %v", err)
		}
	}
	if resolved.Collation == nil || resolved.Collation.Locale != "en" || resolved.Collation.Strength != 2 {
		t.Fatalf("collation not applied: %+v", resolved.Collation)
	}
	if resolved.Weights == nil || resolved.DefaultLanguage == nil || *resolved.DefaultLanguage != "english" ||
		resolved.LanguageOverride == nil || resolved.WildcardProjection == nil ||
		resolved.SphereVersion == nil || *resolved.SphereVersion != 3 || resolved.PartialFilterExpression == nil {
		t.Fatalf("options not applied: %+v", resolved)
	}
}

func TestFormatTypeDistribution(t *testing.T) {
	if got := formatTypeDistribution(map[string]int{"string": 1}, 0, 1); got != "" {
		t.Fatalf("single type should be empty, got %q", got)
	}
	got := formatTypeDistribution(map[string]int{"string": 85}, 15, 100)
	if got != "string (85%) | null (15%)" {
		t.Fatalf("got %q", got)
	}
	got = formatTypeDistribution(map[string]int{"int": 1, "string": 3}, 0, 4)
	if got != "string (75%) | int (25%)" {
		t.Fatalf("got %q", got)
	}
}

func TestParseSearchIndexArgs(t *testing.T) {
	// 1-arg object format
	m1, err := parseSearchIndexArgs([]string{`{ "name": "vec_idx", "type": "vectorSearch", "definition": { "fields": [{ "type": "vector", "path": "embedding", "numDimensions": 1536, "similarity": "cosine" }] } }`})
	if err != nil {
		t.Fatalf("1-arg failed: %v", err)
	}
	var o1 options.SearchIndexesOptions
	if m1.Options != nil {
		for _, fn := range m1.Options.List() {
			if err := fn(&o1); err != nil {
				t.Fatalf("failed to apply m1 search index option: %v", err)
			}
		}
	}
	if o1.Name == nil || *o1.Name != "vec_idx" {
		t.Fatalf("expected name vec_idx, got %+v", o1)
	}
	if o1.Type == nil || *o1.Type != "vectorSearch" {
		t.Fatalf("expected type vectorSearch, got %+v", o1)
	}

	// 3-arg (name, type, definition) format
	m3, err := parseSearchIndexArgs([]string{`"fts_idx"`, `"search"`, `{ "mappings": { "dynamic": true } }`})
	if err != nil {
		t.Fatalf("3-arg failed: %v", err)
	}
	var o3 options.SearchIndexesOptions
	if m3.Options != nil {
		for _, fn := range m3.Options.List() {
			if err := fn(&o3); err != nil {
				t.Fatalf("failed to apply m3 search index option: %v", err)
			}
		}
	}
	if o3.Name == nil || *o3.Name != "fts_idx" {
		t.Fatalf("expected name fts_idx, got %+v", o3)
	}
	if o3.Type == nil || *o3.Type != "search" {
		t.Fatalf("expected type search, got %+v", o3)
	}

	// Array format
	arr, err := parseSearchIndexArray(`[{ "name": "idx1", "type": "vectorSearch", "definition": { "fields": [] } }]`)
	if err != nil || len(arr) != 1 {
		t.Fatalf("array parse failed: len=%d err=%v", len(arr), err)
	}
}

func TestMongoRowStreamerAndExtJSONHelpers(t *testing.T) {
	var _ driver.RowStreamer = (*MongoDBDriver)(nil)
	var _ driver.ExtJSONStreamer = (*MongoDBDriver)(nil)

	docs := []bson.M{
		{"_id": bson.NewObjectID(), "count": int32(42), "name": "alpha"},
		{"_id": bson.NewObjectID(), "count": int32(7), "extra": true},
	}
	cols := buildColumnsFromDocs(docs)
	if len(cols) != 4 || cols[0].Name != "_id" {
		t.Fatalf("unexpected columns: %+v", cols)
	}
	row := docToRow(docs[0], cols)
	if len(row) != 4 {
		t.Fatalf("unexpected row length: %d", len(row))
	}

	rawBytes, err := bson.Marshal(bson.D{{Key: "n", Value: int32(42)}, {Key: "big", Value: int64(9999999999)}})
	if err != nil {
		t.Fatalf("bson.Marshal failed: %v", err)
	}
	canon, err := marshalRawExtJSON(bson.Raw(rawBytes), true)
	if err != nil {
		t.Fatalf("canonical marshal failed: %v", err)
	}
	if !strings.Contains(string(canon), `"$numberInt"`) || !strings.Contains(string(canon), `"$numberLong"`) {
		t.Fatalf("expected canonical EJSON markers, got %s", string(canon))
	}
	relaxed, err := marshalRawExtJSON(bson.Raw(rawBytes), false)
	if err != nil {
		t.Fatalf("relaxed marshal failed: %v", err)
	}
	if strings.Contains(string(relaxed), `"$numberInt"`) {
		t.Fatalf("expected relaxed EJSON without $numberInt, got %s", string(relaxed))
	}
}

func TestParseTransactionStatements(t *testing.T) {
	cases := []struct {
		raw      string
		wantKind shellStmtKind
		wantCall string
	}{
		{"db.startTransaction()", stmtDBMethod, "startTransaction"},
		{"db.commitTransaction()", stmtDBMethod, "commitTransaction"},
		{"db.abortTransaction()", stmtDBMethod, "abortTransaction"},
		{"db.getMongo().startSession()", stmtDBMethod, "getMongo"},
		{"session = db.getMongo().startSession()", stmtSession, "startSession"},
		{"const sess = db.getMongo().startSession()", stmtSession, "startSession"},
		{"session.startTransaction()", stmtSession, "startTransaction"},
		{"session.commitTransaction()", stmtSession, "commitTransaction"},
		{"session.abortTransaction()", stmtSession, "abortTransaction"},
		{"session.endSession()", stmtSession, "endSession"},
	}

	for _, tc := range cases {
		parsed, err := parseMongoStatement(tc.raw)
		if err != nil {
			t.Fatalf("parseMongoStatement(%q) unexpected error: %v", tc.raw, err)
		}
		if parsed.kind != tc.wantKind {
			t.Fatalf("parseMongoStatement(%q) kind = %v, want %v", tc.raw, parsed.kind, tc.wantKind)
		}
		if len(parsed.calls) == 0 || parsed.calls[0].name != tc.wantCall {
			t.Fatalf("parseMongoStatement(%q) calls = %+v, want first call %q", tc.raw, parsed.calls, tc.wantCall)
		}
	}

	err := friendlyTxError(fmt.Errorf("Transaction numbers are only allowed on a replica set member or mongos"))
	if err == nil || !strings.Contains(err.Error(), "Multi-document transactions require a MongoDB Replica Set or Sharded Cluster") {
		t.Fatalf("unexpected friendlyTxError: %v", err)
	}
}

func TestSplitMongoStatementsRegexAndChaining(t *testing.T) {
	// Regex containing ';' and character class '[/;)]' must not split statements
	script1 := `db.c.find({ x: /a;b/ }); db.c.find({ y: /[/;)]/i }); db.c.countDocuments()`
	stmts1 := driver.SplitMongoStatements(script1)
	if len(stmts1) != 3 {
		t.Fatalf("expected 3 statements, got %d: %#v", len(stmts1), stmts1)
	}

	// Multi-line method chaining must stay together as 1 statement
	script2 := "db.users.find()\n  .sort({ a: 1 })\n  .limit(10)"
	stmts2 := driver.SplitMongoStatements(script2)
	if len(stmts2) != 1 {
		t.Fatalf("expected 1 chained statement, got %d: %#v", len(stmts2), stmts2)
	}

	// SanitizeMongoJS must blank out regexes so read-only check doesn't false-positive on /.drop()/
	if !driver.IsReadOnlySafeMongoQuery(`db.c.find({ note: /db.c.drop();$out/i })`) {
		t.Fatalf("expected read-only query with regex literal to be allowed")
	}
}

func FuzzSplitAndParseMongo(f *testing.F) {
	seeds := []string{
		`db.c.find({ x: /a;b/ }); db.c.count()`,
		`db.c.find({ x: /[/;)]/i });`,
		"db.users.find()\n  .sort({ a: 1 })\n  .limit(10)",
		"// comment\n-- legacy comment\n/* block */ db.getCollection('a.b').find({})",
		"session = db.getMongo().startSession(); session.startTransaction(); db.c.insertOne({a:1}); session.abortTransaction();",
		"db.c.find({ s: `template; ${1}` })",
	}
	for _, s := range seeds {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, s string) {
		a := driver.SplitMongoStatements(s)
		b := splitMongoShellStatements(s)
		if len(a) != len(b) {
			t.Fatalf("splitter length mismatch: %d vs %d", len(a), len(b))
		}
		for i := range a {
			if a[i] != b[i] {
				t.Fatalf("splitter mismatch at %d: %q vs %q", i, a[i], b[i])
			}
			_, _ = parseMongoStatement(a[i])
		}
		_ = driver.SanitizeMongoJS(s)
		_ = driver.FindMatchingMongoParen(s, 0)
		_ = driver.SplitMongoTopLevelArgs(s)
	})
}
