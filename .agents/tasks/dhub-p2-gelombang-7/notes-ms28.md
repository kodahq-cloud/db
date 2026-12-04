# MS-28 notes
Already present: frontend `ExplainPlanPanel.tsx` `parseShowPlanXml` (RelOp tree with PhysicalOp, EstimateRows, ActualRows, cost) and backend plain `EXPLAIN` -> `SET SHOWPLAN_XML ON`.
Done:
- mssql.go: `EXPLAIN ANALYZE <sql>` now uses `SET STATISTICS XML ON` (OFF in defer), executes the query, and `keepShowplanResult` keeps only the last result set with column `Microsoft SQL Server 2005 XML Showplan`. Helpers: `parseMSSQLExplain`, `isMSSQLReadOnlySelect` (backend rejects non-SELECT / SELECT INTO / DML / multi-statement), added `regexp` import.
- SqlWorksheet.tsx: mssql Analyze now sends `EXPLAIN ANALYZE ` for SELECT/WITH-SELECT only, else shows "Analyze Blocked" alert; plain Explain unchanged.
- Tests: TestParseMSSQLExplain, TestIsMSSQLReadOnlySelect, TestKeepShowplanResult.
- plan_mssql.md MS-28 criterion marked [x].
Ran: `go vet ./internal/driver/mssql/`, `go test ./internal/driver/mssql/ ./internal/services/` OK; `npx tsc --noEmit` clean. No providers changed, no Wire regen. Not committed. (gofmt -l flags mssql_test.go; file was already unformatted, left alone.)
Deferred: not tested against a real SQL Server; ExplainPlanPanel not changed (assumes its existing parser handles the actual-plan XML, which carries ActualRows); the executor's row-limit wrapping may alter the analyzed query text for plain SELECTs.
