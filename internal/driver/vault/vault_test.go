package vault

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/kodahq-cloud/db/internal/crypto"
	"github.com/kodahq-cloud/db/internal/driver"
	"github.com/kodahq-cloud/db/internal/store"
)

func setupTestVault(t *testing.T, readOnly bool) (*store.LocalStore, *VaultDriver, string, *int) {
	t.Helper()

	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("XDG_CONFIG_HOME", tmpHome)
	crypto.ResetMasterKeyCache()

	s, err := store.NewLocalStoreWithPath(":memory:")
	if err != nil {
		t.Fatalf("failed to create local store: %v", err)
	}
	t.Cleanup(func() {
		crypto.ResetMasterKeyCache()
		_ = s.Close()
	})

	connID, err := s.SaveConnection(context.Background(), store.ConnectionConfig{
		Name:         "My Vault",
		Driver:       "vault",
		DatabaseName: "main",
		IsReadOnly:   readOnly,
	})
	if err != nil {
		t.Fatalf("failed to save vault connection: %v", err)
	}

	changes := 0
	drv, err := NewVaultDriver(s, connID, "main", readOnly, func() {
		changes++
	})
	if err != nil {
		t.Fatalf("failed to create vault driver: %v", err)
	}

	_ = os.MkdirAll(tmpHome, 0700)
	return s, drv, connID, &changes
}

func execOK(t *testing.T, drv *VaultDriver, cmd string) *driver.QueryResult {
	t.Helper()
	res, err := drv.Execute(context.Background(), driver.QueryRequest{
		Database: "main",
		SQL:      cmd,
	})
	if err != nil {
		t.Fatalf("command %q failed: %v", cmd, err)
	}
	if res.Error != "" {
		t.Fatalf("command %q returned error: %s", cmd, res.Error)
	}
	return res
}

func TestVaultTablesAndEncryptionAtRest(t *testing.T) {
	s, drv, connID, changes := setupTestVault(t, false)
	ctx := context.Background()
	secret := "super-secret-api-token-98765"

	execOK(t, drv, "CREATE TABLE api_keys")
	execOK(t, drv, `SET api_keys stripe_key "`+secret+`"`)
	if *changes != 2 {
		t.Fatalf("expected onChange to be called twice, got %d", *changes)
	}

	// ListObjects should expose the created table with RowEstimate=1.
	objs, err := drv.ListObjects(ctx, "main", "main")
	if err != nil || len(objs) != 1 || objs[0].Name != "api_keys" || objs[0].Type != "table" || objs[0].RowEstimate != 1 {
		t.Fatalf("unexpected ListObjects result: %#v err=%v", objs, err)
	}

	// Raw SQLite row MUST be encrypted and MUST NOT contain plaintext.
	var rawEnc string
	err = s.DB().QueryRowContext(ctx,
		`SELECT value_enc FROM vault_entries WHERE connection_id = ? AND table_name = 'api_keys' AND key_name = 'stripe_key'`,
		connID,
	).Scan(&rawEnc)
	if err != nil {
		t.Fatalf("failed to query raw vault row: %v", err)
	}
	if rawEnc == "" || rawEnc == secret || strings.Contains(rawEnc, secret) {
		t.Fatalf("vault value was not encrypted at rest: %q", rawEnc)
	}
	if !strings.HasPrefix(rawEnc, "v1:") {
		t.Fatalf("expected v1: ciphertext prefix, got %q", rawEnc)
	}

	// Wrong AAD must fail decryption.
	if _, err := crypto.DecryptVaultValue(rawEnc, store.VaultAAD(connID, "api_keys", "other_key")); err == nil {
		t.Fatal("expected decryption with mismatched AAD to fail")
	}

	// GET returns the decrypted value.
	res := execOK(t, drv, "GET api_keys stripe_key")
	if len(res.Rows) != 1 || res.Rows[0][0] != secret {
		t.Fatalf("unexpected GET result: %#v", res.Rows)
	}

	// SELECT * FROM api_keys works for DataGrid.
	sel := execOK(t, drv, "SELECT * FROM api_keys")
	if len(sel.Rows) != 1 || sel.Rows[0][0] != "stripe_key" || sel.Rows[0][1] != secret || !sel.IsEditable {
		t.Fatalf("unexpected SELECT result: %#v", sel)
	}

	// DEL and DROP TABLE.
	execOK(t, drv, "DEL api_keys stripe_key")
	if res := execOK(t, drv, "GET api_keys stripe_key"); res.Rows[0][0] != nil {
		t.Fatalf("expected nil after DEL, got %#v", res.Rows)
	}
	execOK(t, drv, "DROP TABLE api_keys")
	objs, err = drv.ListObjects(ctx, "main", "main")
	if err != nil || len(objs) != 0 {
		t.Fatalf("expected 0 tables after DROP TABLE, got %#v err=%v", objs, err)
	}
}

func TestVaultReadOnlyAndApplyChanges(t *testing.T) {
	_, roDrv, _, _ := setupTestVault(t, true)
	res, err := roDrv.Execute(context.Background(), driver.QueryRequest{
		Database: "main",
		SQL:      "SET env_prod KEY val",
	})
	if err != nil {
		t.Fatalf("unexpected transport error: %v", err)
	}
	if res.Error == "" || !strings.Contains(strings.ToLower(res.Error), "read-only") {
		t.Fatalf("expected read-only error, got %q", res.Error)
	}

	_, rwDrv, _, changes := setupTestVault(t, false)
	affected, err := rwDrv.ApplyChanges(context.Background(), "main", "main", "env_prod", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"key": "DB_PASS", "value": "secret-123"}},
	})
	if err != nil || affected != 1 || *changes != 1 {
		t.Fatalf("ApplyChanges failed: affected=%d changes=%d err=%v", affected, *changes, err)
	}
	got := execOK(t, rwDrv, "GET env_prod DB_PASS")
	if got.Rows[0][0] != "secret-123" {
		t.Fatalf("unexpected value after ApplyChanges: %#v", got.Rows)
	}
}
