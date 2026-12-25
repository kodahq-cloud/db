package services

import (
	"testing"

	"github.com/google/uuid"
)

func TestEnsureSyncUUID(t *testing.T) {
	t.Run("empty returns empty", func(t *testing.T) {
		if got := ensureSyncUUID("user-1", "   "); got != "" {
			t.Fatalf("expected empty string, got %q", got)
		}
	})

	t.Run("valid UUID preserved", func(t *testing.T) {
		valid := uuid.NewString()
		if got := ensureSyncUUID("user-1", valid); got != valid {
			t.Fatalf("expected %q, got %q", valid, got)
		}
	})

	t.Run("legacy worksheet ID converted deterministically per user", func(t *testing.T) {
		raw := "console-1798238673939"
		got1 := ensureSyncUUID("user-1", raw)
		got2 := ensureSyncUUID("user-1", raw)
		gotOtherUser := ensureSyncUUID("user-2", raw)

		if _, err := uuid.Parse(got1); err != nil {
			t.Fatalf("expected valid UUID, got %q: %v", got1, err)
		}
		if got1 != got2 {
			t.Fatalf("expected deterministic UUID, got %q vs %q", got1, got2)
		}
		if got1 == gotOtherUser {
			t.Fatalf("expected different UUIDs for different users, both got %q", got1)
		}
	})
}
