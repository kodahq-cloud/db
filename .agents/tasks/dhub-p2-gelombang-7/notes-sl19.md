# SL-19 notes
Done:
- `internal/driver/sqlite/sqlite.go`: `RebuildTempTableName`, `(*SQLiteDriver).RebuildTable(ctx, db, table, newCreateSQL, columnMap) (skipped []string, err error)`.
  Runs on one pooled conn: foreign_keys OFF (old value restored via defer), BEGIN IMMEDIATE, save index/trigger SQL, create new table (newCreateSQL must create `_dhub_new_<t>`, qualified with db if not main), INSERT..SELECT from columnMap (new col -> expression), DROP old, RENAME (legacy_alter_table=ON during drop/rename so views/triggers mentioning the table don't break rename; instead of dropping/recreating views), recreate indexes/triggers (failures returned in `skipped`), foreign_key_check -> ROLLBACK + error listing violations, COMMIT. Any error rolls back.
- Deviation: signature returns `([]string, error)` so skipped objects can be reported to the user.
- Tests in sqlite_test.go: TestRebuildTableChangeType, TestRebuildTableKeepsIndexesTriggers, TestRebuildTableFKViolationRollsBack. `go test ./internal/driver/sqlite/` -> 25 passed.
- plan_sqlite.md: SL-19 rollback criterion ticked; first criterion left open with a note.
Deferred:
- No service/Wails binding and no Wire change (no providers changed). CreateTableModal still emits the 12-step script (from SL-11 work) executed via normal Execute, without the FK check/rollback guarantees; switching Save to call RebuildTable (needs a service method + wailsjs binding + building columnMap in the modal) is not done.
- Not committed (per instruction).
