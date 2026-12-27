package store

import (
	"database/sql"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kodahq-cloud/db/migration"
	"github.com/kodahq-cloud/db/internal/config"
	_ "modernc.org/sqlite"
)

const (
	maxHistoryPerConnection = 500
	maxHistorySQLBytes      = 64 * 1024
)

type LocalStore struct {
	db                 *sql.DB
	historyInsertCount atomic.Int64
	vaultMu            sync.Mutex
	mutationMu         sync.RWMutex
	onMutation         func()
}

// SetOnMutation registers a listener invoked after local syncable writes.
func (s *LocalStore) SetOnMutation(fn func()) {
	s.mutationMu.Lock()
	s.onMutation = fn
	s.mutationMu.Unlock()
}

func (s *LocalStore) notifyMutation() {
	s.mutationMu.RLock()
	fn := s.onMutation
	s.mutationMu.RUnlock()
	if fn != nil {
		fn()
	}
}

func NewLocalStore() (*LocalStore, error) {
	dbPath, err := config.GetDBPath()
	if err != nil {
		return nil, err
	}
	return NewLocalStoreWithPath(dbPath)
}

func NewLocalStoreWithPath(dbPath string) (*LocalStore, error) {
	if dbPath != ":memory:" {
		if err := migration.RunMigrations(dbPath); err != nil {
			return nil, fmt.Errorf("failed to run migrations: %w", err)
		}
	}

	dsn := dbPath
	if dbPath != ":memory:" {
		if !strings.Contains(dbPath, "?") {
			dsn = dbPath + "?_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)"
		} else if !strings.Contains(dbPath, "busy_timeout") {
			dsn = dbPath + "&_pragma=busy_timeout(10000)"
		}
	}

	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to open sqlite store: %w", err)
	}

	// In SQLite embedded storage, serializing database access through 1 open connection
	// with a 10s busy_timeout and WAL mode completely eliminates OS-level write lock contention (SQLITE_BUSY).
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	db.SetConnMaxLifetime(0)

	if dbPath == ":memory:" {
		if err := migration.RunMigrationsOnDB(db); err != nil {
			db.Close()
			return nil, fmt.Errorf("failed to run migrations: %w", err)
		}
	}

	s := &LocalStore{db: db}
	if err := s.configureAndClean(); err != nil {
		db.Close()
		return nil, fmt.Errorf("failed to configure sqlite store: %w", err)
	}

	return s, nil
}

func (s *LocalStore) Close() error {
	if s.db != nil {
		return s.db.Close()
	}
	return nil
}

func (s *LocalStore) DB() *sql.DB {
	return s.db
}

func (s *LocalStore) migrate() error {
	if err := migration.RunMigrationsOnDB(s.db); err != nil {
		return err
	}
	return s.configureAndClean()
}

func (s *LocalStore) configureAndClean() error {
	pragmas := []string{
		`PRAGMA journal_mode=WAL;`,
		`PRAGMA synchronous=NORMAL;`,
		`PRAGMA foreign_keys=ON;`,
		`PRAGMA busy_timeout=10000;`, // wait up to 10s if table is locked
		`PRAGMA cache_size=-2000;`,   // cap page cache at ~2MB
		`PRAGMA temp_store=FILE;`,
	}

	for _, q := range pragmas {
		if _, err := s.db.Exec(q); err != nil {
			return fmt.Errorf("sqlite pragma failed: %w (SQL: %s)", err, q)
		}
	}

	// Ensure legacy columns exist on databases created before golang-migrate
	_, _ = s.db.Exec(`ALTER TABLE connection_folders ADD COLUMN color TEXT NOT NULL DEFAULT '#3b82f6';`)
	_, _ = s.db.Exec(`ALTER TABLE connections ADD COLUMN env_type TEXT NOT NULL DEFAULT 'local';`)
	_, _ = s.db.Exec(`ALTER TABLE workspaces ADD COLUMN connection_ids_json TEXT NOT NULL DEFAULT '';`)
	_, _ = s.db.Exec(`ALTER TABLE connections ADD COLUMN protocol TEXT NOT NULL DEFAULT '';`)
	_, _ = s.db.Exec(`ALTER TABLE vault_entries ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;`)

	// Clean up duplicate schema_cache rows where empty or artificial schemas were stored
	_, _ = s.db.Exec(`DELETE FROM schema_cache
		WHERE rowid NOT IN (
			SELECT rowid FROM (
				SELECT rowid,
					ROW_NUMBER() OVER (
						PARTITION BY connection_id, database_name,
							CASE
								WHEN schema_name = '' OR schema_name = 'main' OR schema_name = database_name THEN ''
								ELSE schema_name
							END,
							object_type, object_name
						ORDER BY (schema_name != '' AND schema_name != 'main') DESC,
							(columns_json != '[]' AND columns_json != 'null' AND columns_json != '') DESC,
							rowid DESC
					) as rn
				FROM schema_cache
			) WHERE rn = 1
		);`)

	return nil
}

func (s *LocalStore) GetSettings() (map[string]string, error) {
	rows, err := s.db.Query(`SELECT key, value FROM app_settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	res := make(map[string]string)
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			continue
		}
		res[k] = v
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return res, nil
}

func (s *LocalStore) SaveSetting(key, value string) error {
	query := `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
	_, err := s.db.Exec(query, key, value)
	return err
}

type QueryHistoryEntry struct {
	ID           int64     `json:"id"`
	ConnectionID string    `json:"connectionId"`
	DatabaseName string    `json:"databaseName"`
	SchemaName   string    `json:"schemaName"`
	SQLText      string    `json:"sqlText"`
	DurationMs   int64     `json:"durationMs"`
	RowsAffected int64     `json:"rowsAffected"`
	Status       string    `json:"status"`
	ErrorMessage string    `json:"errorMessage"`
	ExecutedAt   time.Time `json:"executedAt"`
}

func (s *LocalStore) RecordQueryHistory(entry QueryHistoryEntry) error {
	query := `INSERT INTO query_history (connection_id, database_name, schema_name, sql_text, duration_ms, rows_affected, status, error_message, executed_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
	// Redact before truncating so a cut-off literal cannot leave part of a password behind.
	sqlText := RedactSQLSecrets(entry.SQLText)
	if len(sqlText) > maxHistorySQLBytes {
		sqlText = sqlText[:maxHistorySQLBytes]
	}
	// Driver errors quote the failing statement, so they can contain the same secrets.
	errorMessage := RedactSQLSecrets(entry.ErrorMessage)
	if _, err := s.db.Exec(query, entry.ConnectionID, entry.DatabaseName, entry.SchemaName, sqlText, entry.DurationMs, entry.RowsAffected, entry.Status, errorMessage); err != nil {
		return err
	}

	// Keep only the most recent entries per connection; prune every 25 inserts to avoid
	// holding the single-writer SQLite lock on every query execution.
	if s.historyInsertCount.Add(1)%25 == 0 {
		_, err := s.db.Exec(`DELETE FROM query_history WHERE connection_id = ? AND id NOT IN (
			SELECT id FROM query_history WHERE connection_id = ? ORDER BY id DESC LIMIT ?)`,
			entry.ConnectionID, entry.ConnectionID, maxHistoryPerConnection)
		return err
	}
	return nil
}

func (s *LocalStore) GetRecentHistory(connectionID string, limit int) ([]QueryHistoryEntry, error) {
	if limit <= 0 {
		limit = 50
	}
	query := `SELECT id, connection_id, database_name, schema_name, sql_text, duration_ms, rows_affected, status, error_message, executed_at
		FROM query_history WHERE connection_id = ? ORDER BY executed_at DESC LIMIT ?`
	rows, err := s.db.Query(query, connectionID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []QueryHistoryEntry
	for rows.Next() {
		var e QueryHistoryEntry
		if err := rows.Scan(&e.ID, &e.ConnectionID, &e.DatabaseName, &e.SchemaName, &e.SQLText, &e.DurationMs, &e.RowsAffected, &e.Status, &e.ErrorMessage, &e.ExecutedAt); err != nil {
			continue
		}
		entries = append(entries, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return entries, nil
}

