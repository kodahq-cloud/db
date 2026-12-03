CREATE TABLE IF NOT EXISTS connection_folders (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    color       TEXT NOT NULL DEFAULT '#3b82f6',
    parent_id   TEXT REFERENCES connection_folders(id) ON DELETE CASCADE,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS app_settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS connections (
    id              TEXT PRIMARY KEY,
    folder_id       TEXT REFERENCES connection_folders(id) ON DELETE SET NULL,
    name            TEXT NOT NULL,
    driver          TEXT NOT NULL,
    env_type        TEXT NOT NULL DEFAULT 'local',
    color_tag       TEXT NOT NULL DEFAULT '#3b82f6',
    is_read_only    INTEGER NOT NULL DEFAULT 0,
    tx_mode         TEXT NOT NULL DEFAULT 'auto',
    host            TEXT NOT NULL DEFAULT 'localhost',
    port            INTEGER NOT NULL DEFAULT 5432,
    username        TEXT NOT NULL DEFAULT '',
    database_name   TEXT NOT NULL DEFAULT '',
    file_path       TEXT NOT NULL DEFAULT '',
    ssl_mode        TEXT NOT NULL DEFAULT 'disable',
    ssl_ca_path     TEXT NOT NULL DEFAULT '',
    ssl_cert_path   TEXT NOT NULL DEFAULT '',
    ssl_key_path    TEXT NOT NULL DEFAULT '',
    ssh_enabled     INTEGER NOT NULL DEFAULT 0,
    ssh_host        TEXT NOT NULL DEFAULT '',
    ssh_port        INTEGER NOT NULL DEFAULT 22,
    ssh_user        TEXT NOT NULL DEFAULT '',
    ssh_auth_type   TEXT NOT NULL DEFAULT 'key',
    ssh_key_path    TEXT NOT NULL DEFAULT '',
    options_json    TEXT NOT NULL DEFAULT '{}',
    protocol        TEXT NOT NULL DEFAULT '',
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS worksheets (
    id              TEXT PRIMARY KEY,
    connection_id   TEXT REFERENCES connections(id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    content         TEXT NOT NULL DEFAULT '',
    target_database TEXT NOT NULL DEFAULT '',
    target_schema   TEXT NOT NULL DEFAULT '',
    is_pinned       INTEGER NOT NULL DEFAULT 0,
    cursor_line     INTEGER NOT NULL DEFAULT 1,
    cursor_col      INTEGER NOT NULL DEFAULT 1,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS query_history (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    connection_id   TEXT NOT NULL,
    database_name   TEXT NOT NULL DEFAULT '',
    schema_name     TEXT NOT NULL DEFAULT '',
    sql_text        TEXT NOT NULL,
    duration_ms     INTEGER NOT NULL DEFAULT 0,
    rows_affected   INTEGER NOT NULL DEFAULT 0,
    status          TEXT NOT NULL,
    error_message   TEXT NOT NULL DEFAULT '',
    executed_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_query_history_conn_time ON query_history(connection_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS schema_cache (
    connection_id     TEXT NOT NULL,
    database_name     TEXT NOT NULL,
    schema_name       TEXT NOT NULL,
    object_type       TEXT NOT NULL,
    object_name       TEXT NOT NULL,
    columns_json      TEXT NOT NULL DEFAULT '[]',
    indexes_json      TEXT NOT NULL DEFAULT '[]',
    foreign_keys_json TEXT NOT NULL DEFAULT '[]',
    row_estimate      INTEGER NOT NULL DEFAULT 0,
    synced_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (connection_id, database_name, schema_name, object_type, object_name)
);

CREATE TABLE IF NOT EXISTS workspaces (
    id                  TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    description         TEXT NOT NULL DEFAULT '',
    icon                TEXT NOT NULL DEFAULT 'briefcase',
    color_tag           TEXT NOT NULL DEFAULT '#3b82f6',
    is_active           INTEGER NOT NULL DEFAULT 0,
    tabs_json           TEXT NOT NULL DEFAULT '[]',
    active_tab_id       TEXT NOT NULL DEFAULT '',
    connection_ids_json TEXT NOT NULL DEFAULT '',
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_workspaces_active ON workspaces(is_active);

CREATE TABLE IF NOT EXISTS query_snippets (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sql_text    TEXT NOT NULL,
    driver      TEXT NOT NULL DEFAULT '',
    tags        TEXT NOT NULL DEFAULT '',
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
