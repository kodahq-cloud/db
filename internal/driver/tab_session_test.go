package driver

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	_ "modernc.org/sqlite"
)

func TestTabSessionManager(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "tabsess.db")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer db.Close()

	mgr := NewTabSessionManager(func(string) (*sql.DB, error) {
		return db, nil
	})
	defer mgr.CloseAll()

	ctx := context.Background()
	conn1, release1, reset1, err := mgr.Acquire(ctx, "tab-1", "main")
	if err != nil {
		t.Fatalf("Acquire 1 failed: %v", err)
	}
	if reset1 {
		t.Errorf("expected reset1=false on first acquire")
	}
	if _, err := conn1.ExecContext(ctx, `CREATE TEMP TABLE tmp_tab_session (x INT); INSERT INTO tmp_tab_session VALUES (42);`); err != nil {
		release1()
		t.Fatalf("temp table create failed: %v", err)
	}
	release1()

	// Second acquire on the same tab must see the temp table on the same pinned connection.
	conn2, release2, reset2, err := mgr.Acquire(ctx, "tab-1", "main")
	if err != nil {
		t.Fatalf("Acquire 2 failed: %v", err)
	}
	if reset2 {
		t.Errorf("expected reset2=false on healthy pinned conn")
	}
	var got int
	if err := conn2.QueryRowContext(ctx, `SELECT x FROM tmp_tab_session`).Scan(&got); err != nil {
		release2()
		t.Fatalf("expected temp table to persist across tab session acquires: %v", err)
	}
	release2()
	if got != 42 {
		t.Errorf("expected 42 from temp table, got %d", got)
	}

	mgr.CloseSession("tab-1")
}
