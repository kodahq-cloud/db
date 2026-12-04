# MS-30 notes
Already in working tree from earlier waves (not modified by me): `buildDropDatabaseSQL`, `CloseDatabasePool`, `MSSQLDriver.DropDatabase` (mssql.go), `SchemaService.DropDatabase` (schema_service.go), and tests in mssql_test.go (TestBuildDropDatabaseSQL, TestDropDatabase).
Done in this step:
- DatabaseExplorer.tsx `handleDeleteDatabase`: for mssql, after the first confirm, a second confirm "Close & Drop" calls `SchemaService.DropDatabase(conn, db, true)` via `Call.ByName` (pool close + SINGLE_USER WITH ROLLBACK IMMEDIATE + DROP from master). Removed the now-dead mssql branches of the generic path.
- plan_mssql.md: MS-30 criterion marked [x].
Ran: `go vet` + `go test ./internal/driver/mssql/ ./internal/services/` OK; `npx tsc --noEmit` in frontend clean. No providers changed, no Wire regen. Not committed.
Deferred: AlertModal has no checkbox, so "Close existing connections" is a second confirm dialog (cancel aborts the drop; no non-closing drop path for mssql in UI). Wails binding file schemaservice.ts not regenerated (Call.ByName used, as with pgvector); real-server drop not tested.
