package services

import (
	"context"
	"strings"
	"testing"

	"github.com/kodahq-cloud/db/internal/manager"
	"github.com/kodahq-cloud/db/internal/store"
)

func TestPubSubLifecycleAndCleanup(t *testing.T) {
	svc := NewSchemaService(nil, nil, nil)

	var stopped1, stopped2, stoppedA2, stoppedB1 bool
	entry1 := svc.registerRedisPubSub("conn-a", "pubsub-1", func() error {
		stopped1 = true
		return nil
	})
	entry2 := svc.registerRedisPubSub("conn-a", "pubsub-1", func() error {
		stopped2 = true
		return nil
	})

	if !stopped1 {
		t.Fatal("expected first subscription to be stopped when re-registering same streamID")
	}
	if stopped2 {
		t.Fatal("expected second subscription to remain active")
	}

	// Late unregister of the old entry must not remove the newer entry.
	svc.unregisterRedisPubSub("pubsub-1", entry1)
	svc.mu.Lock()
	cur := svc.redisPubSubs["pubsub-1"]
	svc.mu.Unlock()
	if cur != entry2 {
		t.Fatal("late unregisterRedisPubSub removed newer subscription entry")
	}

	svc.registerRedisPubSub("conn-a", "pubsub-2", func() error {
		stoppedA2 = true
		return nil
	})
	svc.registerRedisPubSub("conn-b", "pubsub-3", func() error {
		stoppedB1 = true
		return nil
	})

	// CleanupConnectionStreams must stop all conn-a subscriptions without touching conn-b.
	svc.CleanupConnectionStreams("conn-a")
	if !stopped2 || !stoppedA2 {
		t.Fatal("expected all conn-a pub/sub subscriptions to be stopped on cleanup")
	}
	if stoppedB1 {
		t.Fatal("expected conn-b pub/sub subscription to remain active")
	}

	svc.StopRedisPubSub("pubsub-3")
	if !stoppedB1 {
		t.Fatal("expected StopRedisPubSub to stop pubsub-3")
	}
}

func TestPubSubPublishReadOnlyBlocked(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	roConn := store.ConnectionConfig{
		ID:         "redis-ro-1",
		Name:       "Prod Redis RO",
		Driver:     "redis",
		Host:       "127.0.0.1",
		Port:       6379,
		IsReadOnly: true,
	}
	if _, err := st.SaveConnection(context.Background(), roConn); err != nil {
		t.Fatalf("failed to save connection: %v", err)
	}

	sm := manager.NewSessionManager(st)
	defer sm.CloseAll()

	svc := NewSchemaService(st, sm, nil)
	_, err := svc.PublishRedisMessage(context.Background(), "redis-ro-1", "events:test", "hello")
	if err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Fatalf("expected read-only error from PublishRedisMessage, got: %v", err)
	}
}
