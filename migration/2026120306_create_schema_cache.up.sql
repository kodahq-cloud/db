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
