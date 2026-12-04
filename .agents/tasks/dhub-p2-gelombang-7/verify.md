# Verify P2 Gelombang 7
Review finding B1 (SL-19 Save had no rollback; RebuildTable unreachable) fixed:
- `SchemaService.RebuildSqliteTable` (internal/services/schema_service.go) added: read-only check, calls `SQLiteDriver.RebuildTable`.
- `buildSqliteTableRebuildPlan` (frontend/src/utils/sqliteSql.ts) builds newCreateSql, columnMap and postSql (drop restored indexes/triggers, rename, recreate desired).
- CreateTableModal.handleEditTable: for sqlite + requiresRebuild calls `Call.ByName('koda-db/internal/services.SchemaService.RebuildSqliteTable', ...)` (transactional, FK check, rollback), then runs postSql via ExecuteQuery. The preview script is display only. Limitation: postSql step is a separate, non-atomic step (noted in plan_sqlite.md SL-19).

Run after fix:
- `go build .`: OK (`go build ./...` only fails with "function main is undeclared" for placeholder `package main` dirs, pre-existing, unrelated). Stray binary removed.
- `go test ./...`: 557 passed in 33 packages.
- frontend `tsc --noEmit`: no errors. `npm run build`: OK (chunk-size warning only).
- `node --experimental-strip-types --test src/utils/esLifecycleBackfill.test.ts`: 7 pass, 0 fail.
- Plan markers: MS-28/29/30, OR-26, CH-16, SL-19, ES-18/19 ticked. Nothing committed.
