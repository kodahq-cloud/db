package services

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"github.com/kodahq-cloud/db/internal/store"
)

func TestBuildMongoIndexKeysJSON(t *testing.T) {
	got := buildMongoIndexKeysJSON([]string{"email:1", "createdAt:-1", "bio:text"})
	want := `{ "email": 1, "createdAt": -1, "bio": "text" }`
	if got != want {
		t.Fatalf("buildMongoIndexKeysJSON() = %q; want %q", got, want)
	}
}

func TestBuildMongoToolsCommonArgs(t *testing.T) {
	conn := &store.ConnectionConfig{
		Driver:      "mongodb",
		Host:        "127.0.0.1",
		Port:        27017,
		Username:    "admin",
		Password:    "secret",
		OptionsJSON: `{"mongoAuthSource":"custom_auth"}`,
		SSLMode:     "require",
		SSLCAPath:   "/tmp/ca.pem",
	}
	args, cleanup := buildMongoToolsCommonArgs(conn, "shop")
	defer cleanup()
	joined := ""
	for _, a := range args {
		joined += a + " "
	}
	for _, expected := range []string{
		"--host 127.0.0.1",
		"--port 27017",
		"--username admin",
		"--authenticationDatabase custom_auth",
		"--db shop",
		"--ssl",
		"--sslAllowInvalidCertificates",
		"--sslCAFile /tmp/ca.pem",
	} {
		if !containsSubstring(joined, expected) {
			t.Errorf("expected %q in args: %s", expected, joined)
		}
	}
}

func containsSubstring(s, sub string) bool {
	return len(sub) == 0 || (len(s) >= len(sub) && indexString(s, sub) >= 0)
}

func indexString(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

func TestMongoPortableToolStubRejected(t *testing.T) {
	tmpDir := t.TempDir()
	for _, tool := range []string{"mongodump", "mongorestore"} {
		if err := writePortableToolExecutable(tmpDir, "mongodb", tool); err == nil {
			t.Fatalf("expected writePortableToolExecutable(%q) to fail for mongodb", tool)
		}

		fakePath := filepath.Join(tmpDir, tool)
		stub := "#!/bin/sh\n# " + kodaDBPortableToolMarker + "\necho fake\n"
		if err := os.WriteFile(fakePath, []byte(stub), 0755); err != nil {
			t.Fatalf("failed to write fake stub: %v", err)
		}

		if verifyBinaryRunnable(fakePath) {
			t.Errorf("verifyBinaryRunnable(%q) = true for portable stub; want false", fakePath)
		}
		if _, _, err := resolveBackupToolPathWithDriver("mongodb", fakePath, "", tool); err == nil {
			t.Errorf("resolveBackupToolPathWithDriver(%q) unexpectedly accepted portable stub", fakePath)
		}

		svc := &SchemaService{}
		mode := "backup"
		if tool == "mongorestore" {
			mode = "restore"
		}
		status, err := svc.CheckBackupToolStatus("mongodb", mode, "", fakePath)
		if err != nil {
			t.Fatalf("CheckBackupToolStatus returned error: %v", err)
		}
		if status.Installed {
			t.Errorf("CheckBackupToolStatus reported Installed=true for fake portable stub %q", fakePath)
		}
	}
}

func TestMongoChangeStreamEventSerialization(t *testing.T) {
	oid := primitive.NewObjectID()
	doc := bson.D{
		{Key: "operationType", Value: "insert"},
		{Key: "documentKey", Value: bson.D{{Key: "_id", Value: oid}}},
		{Key: "fullDocument", Value: bson.D{
			{Key: "_id", Value: oid},
			{Key: "name", Value: "Budi"},
			{Key: "profile", Value: bson.D{{Key: "age", Value: int32(30)}}},
		}},
		{Key: "updateDescription", Value: bson.D{
			{Key: "updatedFields", Value: bson.D{{Key: "name", Value: "Budi"}}},
		}},
	}
	raw, err := bson.Marshal(doc)
	if err != nil {
		t.Fatalf("bson.Marshal failed: %v", err)
	}

	payload, err := formatMongoChangeStreamEvent(raw, "stream-1", "12:34:56")
	if err != nil {
		t.Fatalf("formatMongoChangeStreamEvent failed: %v", err)
	}
	if payload["streamId"] != "stream-1" {
		t.Errorf("streamId = %v; want stream-1", payload["streamId"])
	}
	if payload["operationType"] != "insert" {
		t.Errorf("operationType = %v; want insert", payload["operationType"])
	}

	fullDoc, ok := payload["fullDocument"].(map[string]any)
	if !ok {
		t.Fatalf("fullDocument is %T, want map[string]any (not [{Key, Value}])", payload["fullDocument"])
	}
	if fullDoc["name"] != "Budi" {
		t.Errorf("fullDocument.name = %v; want Budi", fullDoc["name"])
	}
	profile, ok := fullDoc["profile"].(map[string]any)
	if !ok || profile["age"] != float64(30) {
		t.Errorf("fullDocument.profile = %#v; want map with age=30", fullDoc["profile"])
	}
	if _, ok := payload["documentKey"].(map[string]any); !ok {
		t.Fatalf("documentKey is %T, want map[string]any", payload["documentKey"])
	}
}

func TestMongoChangeStreamLifecycleAndCleanup(t *testing.T) {
	svc := NewSchemaService(nil, nil, nil)

	ctx1, cancel1 := context.WithCancel(context.Background())
	entry1 := svc.registerMongoStream("conn-a", "stream-1", cancel1)

	// Re-registering the same streamID must cancel the previous stream's context.
	ctx2, cancel2 := context.WithCancel(context.Background())
	entry2 := svc.registerMongoStream("conn-a", "stream-1", cancel2)

	if ctx1.Err() == nil {
		t.Fatal("expected first stream context to be cancelled on re-registration")
	}
	if ctx2.Err() != nil {
		t.Fatalf("expected second stream context to remain active, got: %v", ctx2.Err())
	}

	// Late unregister of the old entry must not remove the new entry.
	svc.unregisterMongoStream("stream-1", entry1)
	svc.mu.Lock()
	cur := svc.mongoStreams["stream-1"]
	svc.mu.Unlock()
	if cur != entry2 {
		t.Fatal("late unregisterMongoStream removed newer stream entry")
	}

	ctxA2, cancelA2 := context.WithCancel(context.Background())
	svc.registerMongoStream("conn-a", "stream-2", cancelA2)
	ctxB1, cancelB1 := context.WithCancel(context.Background())
	svc.registerMongoStream("conn-b", "stream-3", cancelB1)

	// CleanupConnectionStreams cancels all streams for conn-a without touching conn-b.
	svc.CleanupConnectionStreams("conn-a")
	if ctx2.Err() == nil || ctxA2.Err() == nil {
		t.Fatal("expected all conn-a streams to be cancelled on cleanup")
	}
	if ctxB1.Err() != nil {
		t.Fatalf("expected conn-b stream to remain active, got: %v", ctxB1.Err())
	}
	svc.StopMongoChangeStream("stream-3")
	if ctxB1.Err() == nil {
		t.Fatal("expected StopMongoChangeStream to cancel stream-3")
	}
}
