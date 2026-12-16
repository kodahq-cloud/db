//go:build integration

package mongodb

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/gridfs"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func setupIntegrationDriver(t *testing.T) (*MongoDBDriver, string) {
	t.Helper()
	uri := strings.TrimSpace(os.Getenv("DHUB_MONGO_TEST_URI"))
	if uri == "" {
		t.Skip("set DHUB_MONGO_TEST_URI to run MongoDB integration tests")
	}

	drv, err := NewMongoDBDriver(uri)
	if err != nil {
		t.Fatalf("NewMongoDBDriver failed: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := drv.Ping(ctx); err != nil {
		_ = drv.Close()
		t.Fatalf("Ping failed: %v", err)
	}

	dbName := fmt.Sprintf("dhub_it_%d", time.Now().UnixNano())
	t.Cleanup(func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanCancel()
		_ = drv.Client().Database(dbName).Drop(cleanCtx)
		_ = drv.Close()
	})
	return drv, dbName
}

func TestMongoIntegration_BSONTypesRoundTrip(t *testing.T) {
	drv, dbName := setupIntegrationDriver(t)
	ctx := context.Background()
	coll := drv.Client().Database(dbName).Collection("bson_types")

	oid := primitive.NewObjectID()
	dec, _ := primitive.ParseDecimal128("12345678901234567890.123456789")
	pre1970 := primitive.NewDateTimeFromTime(time.Date(1965, 3, 15, 10, 20, 30, 456000000, time.UTC))
	uuidBytes := []byte{0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0x4c, 0xde, 0x8f, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd}

	doc := bson.D{
		{Key: "_id", Value: oid},
		{Key: "double", Value: float64(3.14159)},
		{Key: "string", Value: "hello-bson"},
		{Key: "object", Value: bson.D{{Key: "b", Value: 2}, {Key: "a", Value: 1}}},
		{Key: "array", Value: bson.A{"x", int32(42), true}},
		{Key: "bin_generic", Value: primitive.Binary{Subtype: 0, Data: []byte("abc")}},
		{Key: "bin_uuid", Value: primitive.Binary{Subtype: 4, Data: uuidBytes}},
		{Key: "boolean", Value: true},
		{Key: "date_pre1970", Value: pre1970},
		{Key: "null_val", Value: nil},
		{Key: "regex", Value: primitive.Regex{Pattern: "^foo.*bar$", Options: "i"}},
		{Key: "int32", Value: int32(42)},
		{Key: "timestamp", Value: primitive.Timestamp{T: 1700000000, I: 7}},
		{Key: "int64_large", Value: int64(9007199254740993)}, // > 2^53 - 1
		{Key: "decimal128", Value: dec},
		{Key: "min_key", Value: primitive.MinKey{}},
		{Key: "max_key", Value: primitive.MaxKey{}},
	}

	if _, err := coll.InsertOne(ctx, doc); err != nil {
		t.Fatalf("InsertOne failed: %v", err)
	}

	// Verify Canonical Extended JSON round-trip
	rawDoc, err := bson.MarshalExtJSON(doc, true, false)
	if err != nil {
		t.Fatalf("MarshalExtJSON failed: %v", err)
	}
	var decoded bson.D
	if err := bson.UnmarshalExtJSON(rawDoc, true, &decoded); err != nil {
		t.Fatalf("UnmarshalExtJSON failed: %v", err)
	}

	// Verify MQL Execute reads back without precision loss on int64_large
	res, err := drv.Execute(ctx, driver.QueryRequest{
		Database: dbName,
		SQL:      `db.bson_types.find({})`,
	})
	if err != nil {
		t.Fatalf("Execute find failed: %v", err)
	}
	if len(res.Rows) != 1 {
		t.Fatalf("expected 1 row, got %d", len(res.Rows))
	}
	int64Idx := -1
	for i, c := range res.Columns {
		if c.Name == "int64_large" {
			int64Idx = i
			break
		}
	}
	if int64Idx == -1 || fmt.Sprintf("%v", res.Rows[0][int64Idx]) != "9007199254740993" {
		t.Fatalf("expected int64_large preserved as '9007199254740993', got %v", res.Rows[0])
	}
}

func TestMongoIntegration_NonStandardIDsAndApplyChanges(t *testing.T) {
	drv, dbName := setupIntegrationDriver(t)
	ctx := context.Background()
	coll := drv.Client().Database(dbName).Collection("id_variants")

	oid := primitive.NewObjectID()
	uuidBin := primitive.Binary{Subtype: 4, Data: []byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}}
	compositeID := bson.D{{Key: "tenant", Value: "t1"}, {Key: "seq", Value: int32(99)}}

	docs := []any{
		bson.D{{Key: "_id", Value: oid}, {Key: "name", Value: "oid"}},
		bson.D{{Key: "_id", Value: "0123456789abcdef01234567"}, {Key: "name", Value: "hexstr"}},
		bson.D{{Key: "_id", Value: uuidBin}, {Key: "name", Value: "uuid"}},
		bson.D{{Key: "_id", Value: int64(9007199254740999)}, {Key: "name", Value: "int64"}},
		bson.D{{Key: "_id", Value: compositeID}, {Key: "name", Value: "composite"}},
	}
	if _, err := coll.InsertMany(ctx, docs); err != nil {
		t.Fatalf("InsertMany failed: %v", err)
	}

	// Update each variant via ApplyChanges
	affected, err := drv.ApplyChanges(ctx, dbName, dbName, "id_variants", []driver.RowChange{
		{Type: "update", PrimaryKey: map[string]any{"_id": oid.Hex()}, Changes: map[string]any{"name": "oid_updated"}},
		{Type: "update", PrimaryKey: map[string]any{"_id": int64(9007199254740999)}, Changes: map[string]any{"name": "int64_updated"}},
	})
	if err != nil {
		t.Fatalf("ApplyChanges update failed: %v", err)
	}
	if affected != 2 {
		t.Fatalf("expected 2 affected rows, got %d", affected)
	}

	// Delete oid variant via ApplyChanges
	deleted, err := drv.ApplyChanges(ctx, dbName, dbName, "id_variants", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"_id": oid.Hex()}},
	})
	if err != nil {
		t.Fatalf("ApplyChanges delete failed: %v", err)
	}
	if deleted != 1 {
		t.Fatalf("expected 1 deleted row, got %d", deleted)
	}
}

func TestMongoIntegration_ReadOnlyEnforcement(t *testing.T) {
	drv, dbName := setupIntegrationDriver(t)
	ctx := context.Background()
	drv.SetReadOnly(true)
	defer drv.SetReadOnly(false)

	blocked := []string{
		`db.ro_test.insertOne({ a: 1 })`,
		`db.ro_test.updateOne({}, { $set: { a: 2 } })`,
		`db.ro_test.deleteOne({})`,
		`db.ro_test.aggregate([{ $out: "other" }])`,
		`db.ro_test.aggregate([{ $merge: "other" }])`,
		`db.ro_test.drop()`,
	}
	for _, q := range blocked {
		if _, err := drv.Execute(ctx, driver.QueryRequest{Database: dbName, SQL: q}); err == nil {
			t.Fatalf("expected read-only error for query %q, got nil", q)
		}
	}

	if _, err := drv.ApplyChanges(ctx, dbName, dbName, "ro_test", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"a": 1}},
	}); err == nil {
		t.Fatalf("expected read-only error for ApplyChanges")
	}
}

func TestMongoIntegration_SpecialCollectionsAndIndexes(t *testing.T) {
	drv, dbName := setupIntegrationDriver(t)
	ctx := context.Background()
	db := drv.Client().Database(dbName)

	// Capped collection
	if err := db.CreateCollection(ctx, "capped_logs", options.CreateCollection().SetCapped(true).SetSizeInBytes(4096)); err != nil {
		t.Fatalf("create capped collection failed: %v", err)
	}
	// Time-series collection
	tsOpts := options.TimeSeries().SetTimeField("ts").SetMetaField("meta")
	if err := db.CreateCollection(ctx, "ts_metrics", options.CreateCollection().SetTimeSeriesOptions(tsOpts)); err != nil {
		t.Fatalf("create timeseries collection failed: %v", err)
	}
	// Clustered collection
	if err := db.CreateCollection(ctx, "clustered_items", options.CreateCollection().SetClusteredIndex(bson.D{
		{Key: "key", Value: bson.D{{Key: "_id", Value: 1}}},
		{Key: "unique", Value: true},
	})); err != nil {
		t.Fatalf("create clustered collection failed: %v", err)
	}
	// Collection with $jsonSchema validator + TTL/Partial/Wildcard indexes
	validator := bson.D{{Key: "$jsonSchema", Value: bson.D{
		{Key: "bsonType", Value: "object"},
		{Key: "required", Value: bson.A{"email"}},
	}}}
	if err := db.CreateCollection(ctx, "validated_users", options.CreateCollection().SetValidator(validator)); err != nil {
		t.Fatalf("create validated collection failed: %v", err)
	}
	if _, err := db.Collection("validated_users").Indexes().CreateOne(ctx, optionsIndexModelTTL()); err != nil {
		t.Fatalf("create TTL index failed: %v", err)
	}
	// View
	if err := db.CreateView(ctx, "active_users_view", "validated_users", bson.A{bson.D{{Key: "$match", Value: bson.D{{Key: "active", Value: true}}}}}); err != nil {
		t.Fatalf("create view failed: %v", err)
	}

	objs, err := drv.ListObjects(ctx, dbName, dbName)
	if err != nil {
		t.Fatalf("ListObjects failed: %v", err)
	}
	if len(objs) < 5 {
		t.Fatalf("expected at least 5 objects, got %d", len(objs))
	}
}

func optionsIndexModelTTL() mongo.IndexModel {
	return mongo.IndexModel{
		Keys:    bson.D{{Key: "createdAt", Value: 1}},
		Options: options.Index().SetExpireAfterSeconds(3600).SetName("ttl_createdAt"),
	}
}

func TestMongoIntegration_GridFSChangeStreamAndTransactions(t *testing.T) {
	drv, dbName := setupIntegrationDriver(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	db := drv.Client().Database(dbName)

	// 1. GridFS upload + download
	bucket, err := gridfs.NewBucket(db)
	if err != nil {
		t.Fatalf("gridfs.NewBucket failed: %v", err)
	}
	payload := []byte("hello-gridfs-integration")
	fileID, err := bucket.UploadFromStream("test.txt", bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("UploadFromStream failed: %v", err)
	}
	var dl bytes.Buffer
	if _, err := bucket.DownloadToStream(fileID, &dl); err != nil {
		t.Fatalf("DownloadToStream failed: %v", err)
	}
	if !bytes.Equal(dl.Bytes(), payload) {
		t.Fatalf("GridFS roundtrip mismatch: got %q", dl.String())
	}

	// 2. Change Stream on collection
	if err := db.CreateCollection(ctx, "events"); err != nil {
		t.Fatalf("CreateCollection events failed: %v", err)
	}
	cs, err := db.Collection("events").Watch(ctx, bson.A{}, options.ChangeStream().SetFullDocument(options.UpdateLookup))
	if err != nil {
		t.Fatalf("Watch failed (requires replica set): %v", err)
	}
	defer cs.Close(ctx)

	if _, err := db.Collection("events").InsertOne(ctx, bson.D{{Key: "kind", Value: "signup"}}); err != nil {
		t.Fatalf("InsertOne event failed: %v", err)
	}
	if !cs.Next(ctx) {
		t.Fatalf("expected change stream event, err=%v", cs.Err())
	}
	var ev bson.D
	if err := cs.Decode(&ev); err != nil {
		t.Fatalf("Decode change stream event failed: %v", err)
	}
	if ext, err := bson.MarshalExtJSON(ev, false, false); err != nil || !strings.Contains(string(ext), `"signup"`) {
		t.Fatalf("expected fullDocument signup in EJSON, got %s (err=%v)", string(ext), err)
	}

	// 3. Multi-document transactions via Query Console MQL
	if _, err := drv.Execute(ctx, driver.QueryRequest{
		Database: dbName,
		SQL: `
			db.startTransaction();
			db.tx_items.insertOne({ _id: "aborted", val: 1 });
			db.abortTransaction();
		`,
	}); err != nil {
		t.Fatalf("abort transaction script failed: %v", err)
	}
	cnt, err := db.Collection("tx_items").CountDocuments(ctx, bson.D{{Key: "_id", Value: "aborted"}})
	if err != nil || cnt != 0 {
		t.Fatalf("expected aborted doc count 0, got %d (err=%v)", cnt, err)
	}

	if _, err := drv.Execute(ctx, driver.QueryRequest{
		Database: dbName,
		SQL: `
			session = db.getMongo().startSession();
			session.startTransaction();
			db.tx_items.insertOne({ _id: "committed", val: 2 });
			session.commitTransaction();
			session.endSession();
		`,
	}); err != nil {
		t.Fatalf("commit transaction script failed: %v", err)
	}
	cnt2, err := db.Collection("tx_items").CountDocuments(ctx, bson.D{{Key: "_id", Value: "committed"}})
	if err != nil || cnt2 != 1 {
		t.Fatalf("expected committed doc count 1, got %d (err=%v)", cnt2, err)
	}
}
