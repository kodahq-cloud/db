package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/kodahq-cloud/db/internal/crypto"
)

// VaultTable represents a named key-value table inside a koda-db vault connection.
type VaultTable struct {
	ID           string    `json:"id"`
	ConnectionID string    `json:"connectionId"`
	Name         string    `json:"name"`
	EntryCount   int64     `json:"entryCount,omitempty"`
	TotalBytes   int64     `json:"totalBytes,omitempty"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// VaultEntry represents a single encrypted key-value pair inside a vault table.
type VaultEntry struct {
	ID           string    `json:"id"`
	ConnectionID string    `json:"connectionId"`
	TableID      string    `json:"tableId,omitempty"`
	TableName    string    `json:"tableName"`
	Key          string    `json:"key"`
	Value        string    `json:"value"`
	SortOrder    int       `json:"sortOrder"`
	EncSize      int       `json:"encSize,omitempty"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// VaultAAD binds an encrypted value to its exact (connection_id, table_name, key_name).
func VaultAAD(connectionID, tableName, key string) string {
	return connectionID + "\x00" + tableName + "\x00" + key
}

// LockVault acquires the store-level mutex protecting multi-step vault operations.
func (s *LocalStore) LockVault() {
	s.vaultMu.Lock()
}

// UnlockVault releases the store-level vault mutex.
func (s *LocalStore) UnlockVault() {
	s.vaultMu.Unlock()
}

func normalizeVaultTable(tableName string) string {
	t := strings.TrimSpace(tableName)
	if t == "" {
		return "default"
	}
	return t
}

// CreateVaultTable creates a vault table if it does not already exist.
func (s *LocalStore) CreateVaultTable(ctx context.Context, connectionID, tableName string) (*VaultTable, error) {
	if strings.TrimSpace(connectionID) == "" {
		return nil, errors.New("connection id is required")
	}
	tableName = strings.TrimSpace(tableName)
	if tableName == "" {
		return nil, errors.New("table name is required")
	}

	var existing VaultTable
	err := s.db.QueryRowContext(ctx,
		`SELECT id, connection_id, table_name, created_at, updated_at
		 FROM vault_tables WHERE connection_id = ? AND table_name = ?`,
		connectionID, tableName,
	).Scan(&existing.ID, &existing.ConnectionID, &existing.Name, &existing.CreatedAt, &existing.UpdatedAt)
	if err == nil {
		return &existing, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}

	id := newUUIDv7()
	_, err = s.db.ExecContext(ctx,
		`INSERT INTO vault_tables (id, connection_id, table_name, created_at, updated_at)
		 VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
		id, connectionID, tableName,
	)
	if err != nil {
		return nil, err
	}
	s.notifyMutation()
	return &VaultTable{
		ID:           id,
		ConnectionID: connectionID,
		Name:         tableName,
		CreatedAt:    time.Now().UTC(),
		UpdatedAt:    time.Now().UTC(),
	}, nil
}

// DropVaultTable removes a vault table and all of its encrypted key-value entries.
func (s *LocalStore) DropVaultTable(ctx context.Context, connectionID, tableName string) (bool, error) {
	tableName = strings.TrimSpace(tableName)
	if tableName == "" {
		return false, errors.New("table name is required")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx,
		`DELETE FROM vault_entries WHERE connection_id = ? AND table_name = ?`,
		connectionID, tableName,
	)
	if err != nil {
		return false, err
	}
	res, err := tx.ExecContext(ctx,
		`DELETE FROM vault_tables WHERE connection_id = ? AND table_name = ?`,
		connectionID, tableName,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	if err := tx.Commit(); err != nil {
		return false, err
	}
	if n > 0 {
		s.notifyMutation()
	}
	return n > 0, nil
}

// ListVaultTables returns all tables for a vault connection with entry counts and total encrypted size.
func (s *LocalStore) ListVaultTables(ctx context.Context, connectionID string) ([]VaultTable, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT t.id, t.connection_id, t.table_name, t.created_at, t.updated_at,
		        COUNT(e.id) AS entry_count,
		        COALESCE(SUM(LENGTH(e.value_enc)), 0) AS total_bytes
		 FROM vault_tables t
		 LEFT JOIN vault_entries e
		   ON e.connection_id = t.connection_id AND e.table_name = t.table_name
		 WHERE t.connection_id = ?
		 GROUP BY t.id, t.connection_id, t.table_name, t.created_at, t.updated_at
		 ORDER BY t.table_name`,
		connectionID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var tables []VaultTable
	for rows.Next() {
		var tb VaultTable
		if err := rows.Scan(&tb.ID, &tb.ConnectionID, &tb.Name, &tb.CreatedAt, &tb.UpdatedAt, &tb.EntryCount, &tb.TotalBytes); err != nil {
			continue
		}
		tables = append(tables, tb)
	}
	return tables, rows.Err()
}

// SetVaultEntry encrypts and upserts a key-value pair into a vault table (creating the table if needed).
func (s *LocalStore) SetVaultEntry(ctx context.Context, entry VaultEntry) error {
	if strings.TrimSpace(entry.ConnectionID) == "" {
		return errors.New("connection id is required")
	}
	if entry.Key == "" {
		return errors.New("vault key cannot be empty")
	}
	entry.TableName = normalizeVaultTable(entry.TableName)
	if entry.ID == "" {
		entry.ID = newUUIDv7()
	}

	if _, err := s.CreateVaultTable(ctx, entry.ConnectionID, entry.TableName); err != nil {
		return err
	}

	aad := VaultAAD(entry.ConnectionID, entry.TableName, entry.Key)
	encValue, err := crypto.EncryptVaultValue(entry.Value, aad)
	if err != nil {
		return fmt.Errorf("failed to encrypt vault value: %w", err)
	}

	var nextOrder int
	_ = s.db.QueryRowContext(ctx,
		`SELECT COALESCE(MAX(sort_order), -1) + 1 FROM vault_entries WHERE connection_id = ? AND table_name = ?`,
		entry.ConnectionID, entry.TableName,
	).Scan(&nextOrder)

	_, err = s.db.ExecContext(ctx,
		`INSERT INTO vault_entries (id, connection_id, table_name, key_name, value_enc, sort_order, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		 ON CONFLICT(connection_id, table_name, key_name) DO UPDATE SET
		   value_enc = excluded.value_enc,
		   updated_at = CURRENT_TIMESTAMP`,
		entry.ID, entry.ConnectionID, entry.TableName, entry.Key, encValue, nextOrder,
	)
	if err == nil {
		s.notifyMutation()
	}
	return err
}

// GetVaultEntry retrieves and decrypts a single key-value entry from a vault table. Returns (nil, nil) if missing.
func (s *LocalStore) GetVaultEntry(ctx context.Context, connectionID, tableName, key string) (*VaultEntry, error) {
	tableName = normalizeVaultTable(tableName)
	var e VaultEntry
	var encValue string
	err := s.db.QueryRowContext(ctx,
		`SELECT id, connection_id, table_name, key_name, value_enc, created_at, updated_at
		 FROM vault_entries WHERE connection_id = ? AND table_name = ? AND key_name = ?`,
		connectionID, tableName, key,
	).Scan(&e.ID, &e.ConnectionID, &e.TableName, &e.Key, &encValue, &e.CreatedAt, &e.UpdatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}

	aad := VaultAAD(e.ConnectionID, e.TableName, e.Key)
	plain, err := crypto.DecryptVaultValue(encValue, aad)
	if err != nil {
		return nil, fmt.Errorf("failed to decrypt vault value for key %q: %w", e.Key, err)
	}
	e.Value = plain
	e.EncSize = len(encValue)
	return &e, nil
}

// DeleteVaultEntry deletes a single key-value entry from a vault table.
func (s *LocalStore) DeleteVaultEntry(ctx context.Context, connectionID, tableName, key string) (bool, error) {
	res, err := s.db.ExecContext(ctx,
		`DELETE FROM vault_entries WHERE connection_id = ? AND table_name = ? AND key_name = ?`,
		connectionID, normalizeVaultTable(tableName), key,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		s.notifyMutation()
	}
	return n > 0, nil
}

// RenameVaultEntry renames a key within a table, re-encrypting its value with the new AAD while preserving order.
func (s *LocalStore) RenameVaultEntry(ctx context.Context, connectionID, tableName, oldKey, newKey string) error {
	tableName = normalizeVaultTable(tableName)
	newKey = strings.TrimSpace(newKey)
	if newKey == "" {
		return errors.New("new key cannot be empty")
	}
	if oldKey == newKey {
		return nil
	}

	var id, encValue string
	var sortOrder int
	var createdAt time.Time
	err := s.db.QueryRowContext(ctx,
		`SELECT id, value_enc, sort_order, created_at
		 FROM vault_entries WHERE connection_id = ? AND table_name = ? AND key_name = ?`,
		connectionID, tableName, oldKey,
	).Scan(&id, &encValue, &sortOrder, &createdAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("key %q not found", oldKey)
		}
		return err
	}

	var exists int
	if err := s.db.QueryRowContext(ctx,
		`SELECT 1 FROM vault_entries WHERE connection_id = ? AND table_name = ? AND key_name = ?`,
		connectionID, tableName, newKey,
	).Scan(&exists); err == nil {
		return fmt.Errorf("key %q already exists", newKey)
	}

	plain, err := crypto.DecryptVaultValue(encValue, VaultAAD(connectionID, tableName, oldKey))
	if err != nil {
		return fmt.Errorf("failed to decrypt vault value for rename: %w", err)
	}
	newEnc, err := crypto.EncryptVaultValue(plain, VaultAAD(connectionID, tableName, newKey))
	if err != nil {
		return fmt.Errorf("failed to re-encrypt vault value for rename: %w", err)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx,
		`UPDATE vault_entries SET key_name = ?, value_enc = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
		newKey, newEnc, id,
	); err != nil {
		return err
	}
	return tx.Commit()
}

// ReorderVaultEntries updates sort_order for the given ordered list of keys in a single transaction.
func (s *LocalStore) ReorderVaultEntries(ctx context.Context, connectionID, tableName string, orderedKeys []string) error {
	tableName = normalizeVaultTable(tableName)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx,
		`UPDATE vault_entries SET sort_order = ? WHERE connection_id = ? AND table_name = ? AND key_name = ?`,
	)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for idx, key := range orderedKeys {
		if _, err := stmt.ExecContext(ctx, idx, connectionID, tableName, key); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ListVaultEntries returns all entries for a vault connection and table ordered by sort_order ASC, created_at ASC, rowid ASC.
// Set decryptValues=false when only key names/sizes are needed.
func (s *LocalStore) ListVaultEntries(ctx context.Context, connectionID, tableName string, decryptValues bool) ([]VaultEntry, error) {
	var (
		rows *sql.Rows
		err  error
	)
	if tableName != "" {
		rows, err = s.db.QueryContext(ctx,
			`SELECT id, connection_id, table_name, key_name, value_enc, COALESCE(sort_order, 0), created_at, updated_at
			 FROM vault_entries WHERE connection_id = ? AND table_name = ?
			 ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
			connectionID, normalizeVaultTable(tableName),
		)
	} else {
		rows, err = s.db.QueryContext(ctx,
			`SELECT id, connection_id, table_name, key_name, value_enc, COALESCE(sort_order, 0), created_at, updated_at
			 FROM vault_entries WHERE connection_id = ?
			 ORDER BY table_name ASC, sort_order ASC, created_at ASC, rowid ASC`,
			connectionID,
		)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []VaultEntry
	for rows.Next() {
		var e VaultEntry
		var encValue string
		if err := rows.Scan(&e.ID, &e.ConnectionID, &e.TableName, &e.Key, &encValue, &e.SortOrder, &e.CreatedAt, &e.UpdatedAt); err != nil {
			continue
		}
		e.EncSize = len(encValue)
		if decryptValues {
			aad := VaultAAD(e.ConnectionID, e.TableName, e.Key)
			plain, decErr := crypto.DecryptVaultValue(encValue, aad)
			if decErr != nil {
				continue
			}
			e.Value = plain
		}
		entries = append(entries, e)
	}
	return entries, rows.Err()
}

// ListAllVaultTablesForSync returns all vault tables across all vault connections for E2E sync.
func (s *LocalStore) ListAllVaultTablesForSync(ctx context.Context) ([]VaultTable, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, connection_id, table_name, created_at, updated_at
		 FROM vault_tables ORDER BY connection_id, table_name`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var tables []VaultTable
	for rows.Next() {
		var tb VaultTable
		if err := rows.Scan(&tb.ID, &tb.ConnectionID, &tb.Name, &tb.CreatedAt, &tb.UpdatedAt); err != nil {
			continue
		}
		tables = append(tables, tb)
	}
	return tables, rows.Err()
}

// UpsertVaultTableFromSync inserts or updates a vault table received from E2E cloud sync.
func (s *LocalStore) UpsertVaultTableFromSync(ctx context.Context, tb VaultTable) error {
	if tb.ID == "" || strings.TrimSpace(tb.ConnectionID) == "" || strings.TrimSpace(tb.Name) == "" {
		return errors.New("vault table id, connection_id, and name are required")
	}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO vault_tables (id, connection_id, table_name, created_at, updated_at)
		 VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		 ON CONFLICT(id) DO UPDATE SET
		   connection_id = excluded.connection_id,
		   table_name = excluded.table_name,
		   updated_at = CURRENT_TIMESTAMP`,
		tb.ID, tb.ConnectionID, strings.TrimSpace(tb.Name),
	)
	return err
}

// DeleteVaultTableByID deletes a vault table (and its entries) by UUID.
func (s *LocalStore) DeleteVaultTableByID(ctx context.Context, id string) error {
	var connID, tableName string
	err := s.db.QueryRowContext(ctx,
		`SELECT connection_id, table_name FROM vault_tables WHERE id = ?`, id,
	).Scan(&connID, &tableName)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}
	_, err = s.DropVaultTable(ctx, connID, tableName)
	return err
}

// DeleteVaultEntryByID deletes a vault entry by UUID.
func (s *LocalStore) DeleteVaultEntryByID(ctx context.Context, id string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM vault_entries WHERE id = ?`, id)
	if err == nil {
		s.notifyMutation()
	}
	return err
}

// ListAllVaultEntriesForSync returns all decrypted vault entries across all vault connections for E2E sync.
func (s *LocalStore) ListAllVaultEntriesForSync(ctx context.Context) ([]VaultEntry, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT e.id, e.connection_id, COALESCE(t.id, ''), e.table_name, e.key_name, e.value_enc, e.created_at, e.updated_at
		 FROM vault_entries e
		 LEFT JOIN vault_tables t ON t.connection_id = e.connection_id AND t.table_name = e.table_name
		 ORDER BY e.connection_id, e.table_name, e.key_name`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []VaultEntry
	for rows.Next() {
		var e VaultEntry
		var encValue string
		if err := rows.Scan(&e.ID, &e.ConnectionID, &e.TableID, &e.TableName, &e.Key, &encValue, &e.CreatedAt, &e.UpdatedAt); err != nil {
			continue
		}
		aad := VaultAAD(e.ConnectionID, e.TableName, e.Key)
		plain, decErr := crypto.DecryptVaultValue(encValue, aad)
		if decErr != nil {
			continue
		}
		e.Value = plain
		e.EncSize = len(encValue)
		entries = append(entries, e)
	}
	return entries, rows.Err()
}
