CREATE TABLE IF NOT EXISTS vault_tables (
    id            TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    table_name    TEXT NOT NULL,
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (connection_id, table_name),
    FOREIGN KEY (connection_id) REFERENCES connections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS vault_entries (
    id            TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    table_name    TEXT NOT NULL,
    key_name      TEXT NOT NULL,
    value_enc     TEXT NOT NULL DEFAULT '',
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (connection_id, table_name, key_name),
    FOREIGN KEY (connection_id) REFERENCES connections(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_vault_tables_conn ON vault_tables(connection_id);
CREATE INDEX IF NOT EXISTS idx_vault_entries_conn_table ON vault_entries(connection_id, table_name);
