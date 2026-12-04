# Activity Monitor notes (MS-29, OR-26, CH-16)
Finding: frontend/src/components/monitor/ActivityMonitor.tsx already contains all three implementations in HEAD (13e215c); no source edit was needed. Frontend-only, no Go/Wire changes.
- MS-29: sys.dm_exec_sessions LEFT JOIN dm_exec_requests query with wait_type, blocking id, open tx count, idle toggle ("Include Idle"); KILL validates integer SPID > 50.
- OR-26: V$SESSION + V$SQLAREA query with EVENT and [BLOCKED BY n]; ORA-00942 friendly message; SID,SERIAL# format validated before ALTER SYSTEM KILL SESSION.
- CH-16: chTab tabs Queries/Mutations/Active Merges/Replicas with the plan queries; Kill Mutation only for is_done=0 rows and hidden when connection.isReadOnly; values quote-escaped.
Done here: marked the criteria [x] in plan_mssql.md, plan_oracle.md, plan_clickhouse.md.
Ran: `npx tsc --noEmit` in frontend: clean.
Deferred: manual verification against live SQL Server/Oracle/ClickHouse (plans call for manual tests); no unit tests added (logic is inline SQL in a React component). Not committed.
