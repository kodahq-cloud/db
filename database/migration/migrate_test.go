package migration_test

import (
	"path/filepath"
	"testing"

	"github.com/kodahq-cloud/db/database/migration"
)

func TestMigrate_AllFunctions(t *testing.T) {
	tempDir := t.TempDir()
	dbPath := filepath.Join(tempDir, "migrate_test.db")

	// 1. RunMigrations / MigrateUp
	if err := migration.RunMigrations(dbPath); err != nil {
		t.Fatalf("RunMigrations failed: %v", err)
	}

	// 2. MigrateUp again (ErrNoChange handled gracefully)
	if err := migration.MigrateUp(dbPath); err != nil {
		t.Fatalf("MigrateUp no-op failed: %v", err)
	}

	// 3. MigrateDown with steps
	if err := migration.MigrateDown(dbPath, 1); err != nil {
		t.Fatalf("MigrateDown steps failed: %v", err)
	}

	// 4. MigrateUp reapply
	if err := migration.MigrateUp(dbPath); err != nil {
		t.Fatalf("MigrateUp after step rollback failed: %v", err)
	}

	// 5. MigrateDown all (0 steps)
	if err := migration.MigrateDown(dbPath, 0); err != nil {
		t.Fatalf("MigrateDown all failed: %v", err)
	}

	// 6. MigrateReset
	if err := migration.MigrateReset(dbPath); err != nil {
		t.Fatalf("MigrateReset failed: %v", err)
	}

	// 7. MigrateForce
	if err := migration.MigrateForce(dbPath, 2026120301); err != nil {
		t.Fatalf("MigrateForce failed: %v", err)
	}

	// 8. Error handling for invalid path
	invalidPath := "/dev/null/cannot/create/db.sqlite"
	if err := migration.MigrateUp(invalidPath); err == nil {
		t.Error("expected error for invalid migration db path on up")
	}
	if err := migration.MigrateDown(invalidPath, 1); err == nil {
		t.Error("expected error for invalid migration db path on down")
	}
	if err := migration.MigrateReset(invalidPath); err == nil {
		t.Error("expected error for invalid migration db path on reset")
	}
	if err := migration.MigrateForce(invalidPath, 1); err == nil {
		t.Error("expected error for invalid migration db path on force")
	}
}
