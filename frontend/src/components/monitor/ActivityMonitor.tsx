import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  Activity,
  RefreshCw,
  Search,
  Square,
  AlertCircle,
  Play,
  Pause,
  Copy,
  Check,
} from 'lucide-react';
import { ConnectionConfig, WorkbenchTab, resolveConnectionEnv } from '../../types/domain';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertSuccess, alertError, confirmDialog } from '../../stores/useAlertStore';

interface ActivityMonitorProps {
  tab: WorkbenchTab;
  connection: ConnectionConfig | null;
}

interface ProcessRow {
  id: string;
  user: string;
  host: string;
  database: string;
  command: string;
  time: string;
  state: string;
  info: string;
  meta?: {
    chDatabase?: string;
    chTable?: string;
    chMutationId?: string;
    isDone?: boolean;
  };
}

export const ActivityMonitor: React.FC<ActivityMonitorProps> = ({ connection }) => {
  const [processes, setProcesses] = useState<ProcessRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pgTab, setPgTab] = useState<'sessions' | 'locks' | 'stats' | 'bloat' | 'replication'>('sessions');
  const [mysqlTab, setMysqlTab] = useState<'processes' | 'trx' | 'locks' | 'status' | 'variables' | 'innodb' | 'replica'>('processes');
  const [chTab, setChTab] = useState<'queries' | 'mutations' | 'merges' | 'replicas'>('queries');
  const [mssqlShowIdle, setMssqlShowIdle] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedInnodb, setCopiedInnodb] = useState(false);
  const innodbPreRef = useRef<HTMLPreElement>(null);

  const loadProcesses = useCallback(async () => {
    if (!connection || connection.driver === 'sqlite') {
      setProcesses([]);
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    const execId = `activity-${Date.now()}`;
    const drv = connection.driver;
    const isMssql = drv === 'mssql' || (drv as string) === 'sqlserver';
    const targetDb =
      connection.databaseName ||
      (drv === 'postgres'
        ? 'postgres'
        : isMssql
        ? 'master'
        : drv === 'clickhouse'
        ? 'default'
        : drv === 'oracle'
        ? 'ORCL'
        : drv === 'redis'
        ? 'db0'
        : drv === 'mongodb'
        ? 'admin'
        : '');
    const targetSchema = drv === 'postgres' ? 'public' : isMssql ? 'dbo' : '';

    let sql = '';
    // Older-server fallbacks tried in order when `sql` fails (MySQL < 8.0.22 / 5.7, older MariaDB)
    let fallbackSqls: string[] = [];
    if (drv === 'mysql' || drv === 'mariadb') {
      if (mysqlTab === 'trx') {
        sql = `SELECT trx_mysql_thread_id AS id, COALESCE(trx_state, '') AS user, COALESCE(trx_operation_state, '') AS host, '' AS db, 'TRX' AS command, TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS time, CONCAT('locks:', trx_rows_locked, ' mod:', trx_rows_modified) AS state, COALESCE(trx_query, '') AS info FROM information_schema.innodb_trx ORDER BY trx_started ASC;`;
      } else if (mysqlTab === 'locks') {
        const lockWaitsInfoSchema = `SELECT r.trx_mysql_thread_id AS id, CONCAT('blocked_by:', b.trx_mysql_thread_id) AS user, '' AS host, '' AS db, 'LOCK_WAIT' AS command, TIMESTAMPDIFF(SECOND, r.trx_started, NOW()) AS time, COALESCE(r.trx_state, '') AS state, COALESCE(r.trx_query, '') AS info FROM information_schema.innodb_lock_waits w JOIN information_schema.innodb_trx r ON r.trx_id = w.requesting_trx_id JOIN information_schema.innodb_trx b ON b.trx_id = w.blocking_trx_id;`;
        if (drv !== 'mariadb') fallbackSqls = [lockWaitsInfoSchema];
        sql =
          drv === 'mariadb'
            ? `SELECT r.trx_mysql_thread_id AS id, CONCAT('blocked_by:', b.trx_mysql_thread_id) AS user, '' AS host, '' AS db, 'LOCK_WAIT' AS command, TIMESTAMPDIFF(SECOND, r.trx_started, NOW()) AS time, COALESCE(r.trx_state, '') AS state, COALESCE(r.trx_query, '') AS info FROM information_schema.innodb_lock_waits w JOIN information_schema.innodb_trx r ON r.trx_id = w.requesting_trx_id JOIN information_schema.innodb_trx b ON b.trx_id = w.blocking_trx_id;`
            : `SELECT r.trx_mysql_thread_id AS id, CONCAT('blocked_by:', b.trx_mysql_thread_id) AS user, '' AS host, '' AS db, 'LOCK_WAIT' AS command, TIMESTAMPDIFF(SECOND, r.trx_started, NOW()) AS time, COALESCE(r.trx_state, '') AS state, COALESCE(r.trx_query, '') AS info FROM performance_schema.data_lock_waits w JOIN information_schema.innodb_trx r ON r.trx_id = w.REQUESTING_ENGINE_TRANSACTION_ID JOIN information_schema.innodb_trx b ON b.trx_id = w.BLOCKING_ENGINE_TRANSACTION_ID;`;
      } else if (mysqlTab === 'status') {
        sql = `SHOW GLOBAL STATUS;`;
      } else if (mysqlTab === 'variables') {
        sql = `SHOW GLOBAL VARIABLES;`;
      } else if (mysqlTab === 'innodb') {
        sql = `SHOW ENGINE INNODB STATUS;`;
      } else if (mysqlTab === 'replica') {
        if (drv === 'mariadb') {
          sql = `SHOW ALL REPLICAS STATUS;`;
          fallbackSqls = [`SHOW ALL SLAVES STATUS;`];
        } else {
          sql = `SHOW REPLICA STATUS;`;
          fallbackSqls = [`SHOW SLAVE STATUS;`];
        }
      } else {
        sql = `SELECT ID AS id, USER AS user, HOST AS host, COALESCE(DB, '') AS db, COMMAND AS command, TIME AS time, COALESCE(STATE, '') AS state, COALESCE(INFO, '') AS info FROM information_schema.processlist WHERE ID <> CONNECTION_ID() ORDER BY TIME DESC;`;
      }
    } else if (drv === 'postgres') {
      if (pgTab === 'locks') {
        sql = `SELECT l.pid, COALESCE(a.usename, ''), COALESCE(a.datname, ''), l.locktype || ' (' || l.mode || ')', 0, CASE WHEN l.granted THEN 'granted' ELSE 'WAITING' END, COALESCE(c.relname::text, l.relation::text, '') || ' | ' || COALESCE(a.query, '') FROM pg_locks l LEFT JOIN pg_stat_activity a ON a.pid = l.pid LEFT JOIN pg_class c ON c.oid = l.relation WHERE l.pid <> pg_backend_pid() ORDER BY l.granted ASC, l.pid LIMIT 300;`;
      } else if (pgTab === 'stats') {
        sql = `SELECT datid, datname, 'backends:' || numbackends, 'commits:' || xact_commit, 0, 'rollbacks:' || xact_rollback || ' deadlocks:' || deadlocks, 'hit:' || blks_hit || ' read:' || blks_read FROM pg_stat_database WHERE datname IS NOT NULL ORDER BY numbackends DESC, datname;`;
      } else if (pgTab === 'bloat') {
        sql = `SELECT s.relid, s.schemaname, s.relname, 'dead:' || s.n_dead_tup, s.n_live_tup, 'seq:' || s.seq_scan || ' idx:' || s.idx_scan, pg_size_pretty(pg_total_relation_size(s.relid)) || COALESCE(' | unused_idx: ' || (SELECT string_agg(indexrelname, ', ') FROM pg_stat_user_indexes i WHERE i.relid = s.relid AND i.idx_scan = 0), '') FROM pg_stat_user_tables s ORDER BY s.n_dead_tup DESC, pg_total_relation_size(s.relid) DESC LIMIT 200;`;
      } else if (pgTab === 'replication') {
        sql = `SELECT COALESCE(slot_name, 'slot'), COALESCE(plugin, 'physical'), COALESCE(database, '-'), slot_type, 0, CASE WHEN active THEN 'active' ELSE 'inactive' END, 'restart_lsn:' || COALESCE(restart_lsn::text, '-') || ' retained:' || pg_size_pretty(COALESCE(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn), 0)) FROM pg_replication_slots ORDER BY slot_name;`;
      } else {
        sql = `SELECT pid, COALESCE(usename, '') || CASE WHEN COALESCE(application_name, '') <> '' THEN ' [' || application_name || ']' ELSE '' END, COALESCE(client_addr::text, 'local'), COALESCE(datname, ''), COALESCE(NULLIF(COALESCE(wait_event_type, '') || CASE WHEN wait_event IS NOT NULL THEN ':' || wait_event ELSE '' END, ''), COALESCE(backend_type, '')), COALESCE(EXTRACT(EPOCH FROM (now() - query_start))::int, 0), COALESCE(state, '') || CASE WHEN cardinality(pg_blocking_pids(pid)) > 0 THEN ' [BLOCKED BY ' || array_to_string(pg_blocking_pids(pid), ',') || ']' ELSE '' END, COALESCE(query, '') FROM pg_stat_activity WHERE pid <> pg_backend_pid() ORDER BY query_start DESC NULLS LAST;`;
      }
    } else if (isMssql) {
      const idleFilter = mssqlShowIdle
        ? ''
        : ' AND (r.session_id IS NOT NULL OR s.open_transaction_count > 0 OR COALESCE(r.blocking_session_id, 0) > 0)';
      sql = `SELECT s.session_id, COALESCE(s.login_name, '') + CASE WHEN COALESCE(s.program_name, '') <> '' THEN ' [' + s.program_name + ']' ELSE '' END, COALESCE(s.host_name, ''), COALESCE(DB_NAME(s.database_id), ''), COALESCE(r.command, ''), COALESCE(r.total_elapsed_time / 1000, 0), COALESCE(r.status, s.status, '') + CASE WHEN r.wait_type IS NOT NULL AND r.wait_type <> '' THEN ' (' + r.wait_type + ')' ELSE '' END + CASE WHEN s.open_transaction_count > 0 THEN ' [tx:' + CAST(s.open_transaction_count AS VARCHAR(10)) + ']' ELSE '' END + CASE WHEN COALESCE(r.blocking_session_id, 0) > 0 THEN ' [BLOCKED BY ' + CAST(r.blocking_session_id AS VARCHAR(10)) + ']' ELSE '' END, COALESCE(t.text, '') FROM sys.dm_exec_sessions s LEFT JOIN sys.dm_exec_requests r ON s.session_id = r.session_id LEFT JOIN sys.dm_exec_connections c ON s.session_id = c.session_id OUTER APPLY sys.dm_exec_sql_text(COALESCE(r.sql_handle, c.most_recent_sql_handle)) t WHERE s.is_user_process = 1 AND s.session_id <> @@SPID${idleFilter} ORDER BY CASE WHEN COALESCE(r.blocking_session_id, 0) > 0 THEN 0 ELSE 1 END, COALESCE(r.total_elapsed_time, 0) DESC, s.open_transaction_count DESC, s.session_id ASC;`;
    } else if (drv === 'clickhouse') {
      if (chTab === 'mutations') {
        sql = `SELECT concat(database, '.', table, ':', mutation_id) AS id, database, table, create_time, parts_to_do, CASE WHEN is_done = 1 THEN 'DONE' WHEN latest_fail_reason != '' THEN concat('FAILED: ', latest_fail_reason) ELSE 'RUNNING' END AS state, command, is_done, mutation_id FROM system.mutations ORDER BY is_done ASC, create_time DESC LIMIT 200;`;
      } else if (chTab === 'merges') {
        sql = `SELECT result_part_name AS id, database, table, round(elapsed, 1) AS sec, concat(toString(round(progress * 100, 1)), '%') AS progress, concat('parts:', toString(num_parts), ' size:', formatReadableSize(total_size_bytes_compressed), ' mem:', formatReadableSize(memory_usage)) AS state, merge_type FROM system.merges ORDER BY elapsed DESC;`;
      } else if (chTab === 'replicas') {
        sql = `SELECT concat(database, '.', table) AS id, replica_name, CASE WHEN is_readonly = 1 THEN 'READONLY' WHEN is_session_expired = 1 THEN 'EXPIRED' ELSE 'OK' END AS state, queue_size, absolute_delay, total_replicas, active_replicas, zookeeper_exception FROM system.replicas ORDER BY is_readonly DESC, absolute_delay DESC LIMIT 200;`;
      } else {
        sql = `SELECT query_id, user, toString(address), current_database, 'Query', round(elapsed, 2), concat('rows:', formatReadableQuantity(read_rows), ' mem:', formatReadableSize(memory_usage), ' peak:', formatReadableSize(peak_memory_usage)), query FROM system.processes WHERE query_id != currentQueryID() ORDER BY elapsed DESC;`;
      }
    } else if (drv === 'oracle') {
      sql = `SELECT s.SID || ',' || s.SERIAL#, s.USERNAME, s.MACHINE, s.SCHEMANAME, s.COMMAND, s.LAST_CALL_ET, s.STATUS || CASE WHEN s.EVENT IS NOT NULL THEN ' (' || s.EVENT || ')' ELSE '' END || CASE WHEN s.BLOCKING_SESSION IS NOT NULL THEN ' [BLOCKED BY ' || s.BLOCKING_SESSION || ']' ELSE '' END, COALESCE(q.SQL_TEXT, s.SQL_ID) FROM V$SESSION s LEFT JOIN V$SQLAREA q ON s.SQL_ID = q.SQL_ID WHERE s.TYPE = 'USER' AND s.SID <> SYS_CONTEXT('USERENV', 'SID') ORDER BY s.LAST_CALL_ET DESC`;
    } else if (drv === 'redis') {
      sql = 'CLIENT LIST';
    } else if (drv === 'mongodb') {
      sql = '{"currentOp": true, "active": true}';
    }

    try {
      const isFullListTab = (drv === 'mysql' || drv === 'mariadb') && (mysqlTab === 'variables' || mysqlTab === 'status');
      const runSql = async (q: string): Promise<any> => {
        const r: any = await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql: q,
          // SHOW GLOBAL VARIABLES has >650 rows on MySQL 8; do not truncate at 500
          limit: isFullListTab ? 5000 : 500,
          offset: 0,
        } as any);
        if (r?.error) {
          throw new Error(r.error);
        }
        return r;
      };

      let res: any;
      {
        const attempts = [sql, ...fallbackSqls];
        let lastErr: unknown;
        for (const q of attempts) {
          try {
            res = await runSql(q);
            lastErr = undefined;
            break;
          } catch (e) {
            lastErr = e;
          }
        }
        if (lastErr !== undefined) throw lastErr;
      }

      const rows: any[] = res?.rows || [];
      if (drv === 'redis') {
        const rawText = String(rows[0]?.[0] ?? '');
        const lines = rawText
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const parsed: ProcessRow[] = lines.map((line, i) => {
          const kv: Record<string, string> = {};
          line.split(/\s+/).forEach((part) => {
            const idx = part.indexOf('=');
            if (idx !== -1) kv[part.slice(0, idx)] = part.slice(idx + 1);
          });
          return {
            id: kv.id || String(i + 1),
            user: kv.user || 'default',
            host: kv.addr || '',
            database: `db${kv.db || '0'}`,
            command: kv.cmd || '',
            time: kv.age ? `${kv.age}s` : '0s',
            state: kv.flags || '',
            info: kv.name || line,
          };
        });
        setProcesses(parsed);
      } else if (drv === 'mysql' || drv === 'mariadb') {
        if (mysqlTab === 'status' || mysqlTab === 'variables') {
          const parsed: ProcessRow[] = rows.map((r, i) => ({
            id: String(i + 1),
            user: mysqlTab === 'status' ? 'STATUS' : 'VAR',
            host: '',
            database: '',
            command: String(r[0] ?? ''),
            time: '',
            state: String(r[0] ?? ''),
            info: String(r[1] ?? ''),
          }));
          setProcesses(parsed);
        } else if (mysqlTab === 'innodb') {
          const parsed: ProcessRow[] = rows.map((r, i) => ({
            id: String(i + 1),
            user: String(r[0] ?? 'InnoDB'),
            host: '',
            database: '',
            command: String(r[1] ?? 'STATUS'),
            time: '',
            state: 'ENGINE',
            info: String(r[2] ?? ''),
          }));
          setProcesses(parsed);
        } else if (mysqlTab === 'replica') {
          const cols: string[] = (res?.columns || []).map((c: any) => String(c.name || ''));
          const parsed: ProcessRow[] = [];
          rows.forEach((r, rIdx) => {
            cols.forEach((cName, cIdx) => {
              parsed.push({
                id: `${rIdx + 1}.${cIdx + 1}`,
                user: 'REPLICA',
                host: '',
                database: '',
                command: cName,
                time: '',
                state: cName,
                info: String(r[cIdx] ?? ''),
              });
            });
          });
          setProcesses(parsed);
        } else {
          const cols: string[] = (res?.columns || []).map((c: any) => String(c.name || '').toLowerCase());
          const idxOf = (name: string, fallback: number) => {
            const found = cols.indexOf(name);
            return found !== -1 ? found : fallback;
          };
          const parsed: ProcessRow[] = rows.map((r) => ({
            id: String(r[idxOf('id', 0)] ?? ''),
            user: String(r[idxOf('user', 1)] ?? ''),
            host: String(r[idxOf('host', 2)] ?? ''),
            database: String(r[idxOf('db', 3)] ?? ''),
            command: String(r[idxOf('command', 4)] ?? ''),
            time: `${String(r[idxOf('time', 5)] ?? 0)}s`,
            state: String(r[idxOf('state', 6)] ?? ''),
            info: String(r[idxOf('info', 7)] ?? ''),
          }));
          setProcesses(parsed);
        }
      } else if (drv === 'mongodb') {
        const cols: string[] = (res?.columns || []).map((c: any) => String(c.name || ''));
        const inprogIdx = cols.indexOf('inprog');
        let ops: any[] = [];
        if (inprogIdx !== -1 && rows[0]?.[inprogIdx]) {
          const rawInprog = rows[0][inprogIdx];
          if (typeof rawInprog === 'string') {
            try {
              const parsedArr = JSON.parse(rawInprog);
              if (Array.isArray(parsedArr)) ops = parsedArr;
            } catch {}
          } else if (Array.isArray(rawInprog)) {
            ops = rawInprog;
          }
        }
        const parsed: ProcessRow[] = ops.map((op: any) => ({
          id: String(op.opid ?? ''),
          user: String(op.effectiveUsers?.[0]?.user || op.desc || ''),
          host: String(op.client || ''),
          database: String(op.ns || 'admin'),
          command: String(op.op || ''),
          time: `${String(op.secs_running ?? 0)}s`,
          state: op.waitingForLock ? 'waitingLock' : op.active ? 'active' : 'idle',
          info: op.command ? JSON.stringify(op.command) : String(op.msg || ''),
        }));
        setProcesses(parsed);
      } else if (drv === 'clickhouse' && chTab !== 'queries') {
        if (chTab === 'mutations') {
          const parsed: ProcessRow[] = rows.map((r) => {
            const db = String(r[1] ?? '');
            const tbl = String(r[2] ?? '');
            const isDoneVal = Number(r[7] ?? 0) === 1;
            const mutId = String(r[8] ?? '');
            return {
              id: String(r[0] ?? ''),
              user: `parts:${String(r[4] ?? 0)}`,
              host: '',
              database: db && tbl ? `${db}.${tbl}` : db || tbl,
              command: 'MUTATION',
              time: String(r[3] ?? ''),
              state: String(r[5] ?? ''),
              info: String(r[6] ?? ''),
              meta: {
                chDatabase: db,
                chTable: tbl,
                chMutationId: mutId,
                isDone: isDoneVal,
              },
            };
          });
          setProcesses(parsed);
        } else if (chTab === 'merges') {
          const parsed: ProcessRow[] = rows.map((r) => {
            const db = String(r[1] ?? '');
            const tbl = String(r[2] ?? '');
            return {
              id: String(r[0] ?? ''),
              user: String(r[6] ?? 'MERGE'),
              host: '',
              database: db && tbl ? `${db}.${tbl}` : db || tbl,
              command: String(r[6] ?? 'MERGE'),
              time: `${String(r[3] ?? 0)}s`,
              state: String(r[4] ?? ''),
              info: String(r[5] ?? ''),
            };
          });
          setProcesses(parsed);
        } else if (chTab === 'replicas') {
          const parsed: ProcessRow[] = rows.map((r) => ({
            id: String(r[0] ?? ''),
            user: String(r[1] ?? ''),
            host: '',
            database: `rep:${String(r[6] ?? 0)}/${String(r[5] ?? 0)}`,
            command: 'REPLICA',
            time: `${String(r[4] ?? 0)}s`,
            state: `${String(r[2] ?? '')} (q:${String(r[3] ?? 0)})`,
            info: String(r[7] ?? '') || 'Healthy',
          }));
          setProcesses(parsed);
        }
      } else {
        const parsed: ProcessRow[] = rows.map((r) => ({
          id: String(r[0] ?? ''),
          user: String(r[1] ?? ''),
          host: String(r[2] ?? ''),
          database: String(r[3] ?? ''),
          command: String(r[4] ?? ''),
          time: `${String(r[5] ?? 0)}s`,
          state: String(r[6] ?? ''),
          info: String(r[7] ?? ''),
        }));
        setProcesses(parsed);
      }
    } catch (err: any) {
      const rawMsg = err?.message || String(err);
      if (drv === 'oracle' && rawMsg.toUpperCase().includes('ORA-00942')) {
        setErrorMessage(
          `Oracle Activity Monitor requires SELECT privileges on V$SESSION and V$SQLAREA (or SELECT_CATALOG_ROLE) to inspect global sessions. (${rawMsg})`
        );
      } else {
        setErrorMessage(rawMsg);
      }
    } finally {
      setIsLoading(false);
    }
  }, [connection, pgTab, mysqlTab, chTab, mssqlShowIdle]);

  useEffect(() => {
    loadProcesses();
  }, [loadProcesses]);

  useEffect(() => {
    if (!autoRefresh) return;
    let inFlight = false;
    const timer = setInterval(() => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      Promise.resolve(loadProcesses()).finally(() => {
        inFlight = false;
      });
    }, 3000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadProcesses]);

  const handleKillProcess = async (proc: ProcessRow, queryOnly = false) => {
    if (!connection || connection.isReadOnly) return;
    const drv = connection.driver;
    const isMssql = drv === 'mssql' || (drv as string) === 'sqlserver';
    if ((drv === 'mysql' || drv === 'mariadb') && !/^\d+$/.test(String(proc.id).trim())) {
      alertError(`Invalid process ID "${proc.id}".`);
      return;
    }
    if (isMssql) {
      const spid = Number(String(proc.id).trim());
      if (!Number.isInteger(spid) || spid <= 50) {
        alertError(`Invalid or protected SQL Server SPID "${proc.id}". System SPIDs (<= 50) cannot be killed.`);
        return;
      }
    }
    if (drv === 'oracle' && !/^\d+,\d+$/.test(String(proc.id).trim())) {
      alertError(`Invalid Oracle session identifier "${proc.id}" (expected SID,SERIAL#).`);
      return;
    }
    const isMutationKill = drv === 'clickhouse' && chTab === 'mutations';
    if (isMutationKill && (!proc.meta?.chDatabase || !proc.meta?.chTable || !proc.meta?.chMutationId)) {
      alertError(`Missing mutation metadata for "${proc.id}".`);
      return;
    }
    const actionLabel = isMutationKill ? 'Kill Mutation' : queryOnly ? 'Cancel Query' : 'Kill Process';
    const ok = await confirmDialog({
      title: isMutationKill
        ? 'Kill ClickHouse Mutation'
        : queryOnly
        ? 'Cancel Running Query'
        : 'Terminate Process / Query',
      message: isMutationKill
        ? `Are you sure you want to kill mutation "${proc.meta?.chMutationId}" on ${proc.meta?.chDatabase}.${proc.meta?.chTable}?`
        : queryOnly
        ? `Are you sure you want to cancel the running query on session "${proc.id}" (${proc.user || 'unknown'})? The connection will remain open.`
        : `Are you sure you want to kill session "${proc.id}" (${proc.user || 'unknown'})?`,
      confirmLabel: actionLabel,
      isDanger: true,
    });
    if (!ok) return;

    let killSql = '';
    if (drv === 'mysql' || drv === 'mariadb') {
      killSql = queryOnly ? `KILL QUERY ${String(proc.id).trim()};` : `KILL ${String(proc.id).trim()};`;
    } else if (drv === 'postgres') {
      killSql = `SELECT pg_terminate_backend(${proc.id});`;
    } else if (isMssql) {
      killSql = `KILL ${Number(String(proc.id).trim())};`;
    } else if (drv === 'clickhouse') {
      if (isMutationKill && proc.meta) {
        const db = (proc.meta.chDatabase || '').replace(/'/g, "''");
        const tbl = (proc.meta.chTable || '').replace(/'/g, "''");
        const mutId = (proc.meta.chMutationId || '').replace(/'/g, "''");
        killSql = `KILL MUTATION WHERE database = '${db}' AND table = '${tbl}' AND mutation_id = '${mutId}';`;
      } else {
        killSql = `KILL QUERY WHERE query_id = '${proc.id.replace(/'/g, "''")}';`;
      }
    } else if (drv === 'oracle') {
      killSql = `ALTER SYSTEM KILL SESSION '${proc.id.trim().replace(/'/g, "''")}' IMMEDIATE`;
    } else if (drv === 'redis') {
      killSql = `CLIENT KILL ID ${proc.id}`;
    } else if (drv === 'mongodb') {
      const opId = String(proc.id).trim();
      if (!opId) {
        alertError(`Invalid MongoDB operation ID "${proc.id}".`);
        return;
      }
      killSql = /^\d+$/.test(opId)
        ? `db.killOp(${opId});`
        : `db.killOp(${JSON.stringify(opId)});`;
    } else {
      alertError(`Kill process is not supported for ${drv}.`);
      return;
    }

    try {
      const res: any = await QueryService.ExecuteQuery({
        executionId: `kill-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database:
          connection.databaseName ||
          (drv === 'postgres'
            ? 'postgres'
            : isMssql
            ? 'master'
            : drv === 'clickhouse'
            ? 'default'
            : drv === 'oracle'
            ? 'ORCL'
            : ''),
        schema: drv === 'postgres' ? 'public' : isMssql ? 'dbo' : '',
        sql: killSql,
        limit: 10,
        offset: 0,
      } as any);
      if (drv === 'postgres' && res?.rows?.[0]?.[0] === false) {
        alertError(`pg_terminate_backend(${proc.id}) returned false (insufficient privileges or process already exited).`, 'Terminate Unsuccessful');
      } else {
        alertSuccess(isMutationKill ? `Killed mutation ${proc.meta?.chMutationId}.` : `Terminated process ${proc.id}.`);
      }
      await loadProcesses();
    } catch (err: any) {
      alertError(err?.message || String(err), isMutationKill ? 'Failed to Kill Mutation' : 'Failed to Terminate Process');
    }
  };

  const handleCancelPgQuery = async (proc: ProcessRow) => {
    if (!connection || connection.isReadOnly || connection.driver !== 'postgres') return;
    try {
      const res: any = await QueryService.ExecuteQuery({
        executionId: `cancel-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: connection.databaseName || 'postgres',
        schema: 'public',
        sql: `SELECT pg_cancel_backend(${proc.id});`,
        limit: 10,
        offset: 0,
      } as any);
      if (res?.rows?.[0]?.[0] === false) {
        alertError(`pg_cancel_backend(${proc.id}) returned false (insufficient privileges or query already finished).`, 'Cancel Unsuccessful');
      } else {
        alertSuccess(`Sent cancel signal to query PID ${proc.id}.`);
      }
      await loadProcesses();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Cancel Query');
    }
  };

  const filteredProcesses = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return processes;
    return processes.filter(
      (p) =>
        p.id.toLowerCase().includes(q) ||
        p.user.toLowerCase().includes(q) ||
        p.database.toLowerCase().includes(q) ||
        p.state.toLowerCase().includes(q) ||
        p.info.toLowerCase().includes(q)
    );
  }, [processes, searchQuery]);

  if (!connection) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[var(--koda-surface)] text-zinc-500 text-sm">
        Connection not found.
      </div>
    );
  }

  if (connection.driver === 'sqlite') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[var(--koda-surface)] text-[var(--koda-text-muted)] text-xs p-6 text-center">
        <Activity className="h-8 w-8 text-zinc-500 mb-2" />
        <p className="font-semibold text-[var(--koda-text)]">SQLite Activity Monitor</p>
        <p className="text-zinc-500 mt-1">SQLite is an embedded file database and does not run a server process list.</p>
      </div>
    );
  }

  const connEnv = resolveConnectionEnv(connection);

  return (
    <div className="flex-1 flex flex-col bg-[var(--koda-surface)] text-[var(--koda-text)] min-h-0 select-none">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-400">
            <Activity className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-xs font-semibold text-white truncate">
              {connection.name} — Activity Monitor
            </h2>
            <span className="text-[10px] font-mono uppercase bg-[var(--koda-elevated)] text-[var(--koda-text-muted)] px-1.5 py-0.5 rounded border border-[#2e313d]">
              {connection.driver}
            </span>
            {connEnv !== 'local' && (
              <span
                className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border ${
                  connEnv === 'prod'
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {connEnv}
              </span>
            )}
            <span className="text-[11px] text-[var(--koda-text-muted)] font-mono">
              • {processes.length} active
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {(connection.driver === 'mysql' || connection.driver === 'mariadb') && (
            <div className="flex items-center rounded bg-[var(--koda-surface)] border border-[var(--koda-border)] p-0.5 text-[11px]">
              {(
                [
                  { id: 'processes', label: 'Processes' },
                  { id: 'trx', label: 'Transactions' },
                  { id: 'locks', label: 'Lock Waits' },
                  { id: 'status', label: 'Status' },
                  { id: 'variables', label: 'Variables' },
                  { id: 'innodb', label: 'InnoDB' },
                  { id: 'replica', label: 'Replication' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMysqlTab(t.id)}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    mysqlTab === t.id ? 'bg-[var(--koda-accent)] text-white font-medium' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {connection.driver === 'postgres' && (
            <div className="flex items-center rounded bg-[var(--koda-surface)] border border-[var(--koda-border)] p-0.5 text-[11px]">
              {(
                [
                  { id: 'sessions', label: 'Sessions' },
                  { id: 'locks', label: 'Locks' },
                  { id: 'stats', label: 'DB Stats' },
                  { id: 'bloat', label: 'Bloat & Indexes' },
                  { id: 'replication', label: 'Replication' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPgTab(t.id)}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    pgTab === t.id
                      ? 'bg-[var(--koda-accent)] text-white font-medium'
                      : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {connection.driver === 'clickhouse' && (
            <div className="flex items-center rounded bg-[var(--koda-surface)] border border-[var(--koda-border)] p-0.5 text-[11px]">
              {(
                [
                  { id: 'queries', label: 'Queries' },
                  { id: 'mutations', label: 'Mutations' },
                  { id: 'merges', label: 'Active Merges' },
                  { id: 'replicas', label: 'Replicas' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setChTab(t.id)}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    chTab === t.id
                      ? 'bg-[var(--koda-accent)] text-white font-medium'
                      : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {(connection.driver === 'mssql' || (connection.driver as string) === 'sqlserver') && (
            <button
              type="button"
              onClick={() => setMssqlShowIdle((v) => !v)}
              className={`px-2.5 py-1 rounded text-xs border transition-colors cursor-pointer ${
                mssqlShowIdle
                  ? 'bg-[var(--koda-accent)]/20 border-[var(--koda-accent)]/40 text-[var(--koda-accent-hover)]'
                  : 'bg-[var(--koda-elevated)] hover:bg-[#2c303c] border-[var(--koda-border)] text-[var(--koda-text)]'
              }`}
              title="Toggle idle user sessions (sessions with open transactions are always shown)"
            >
              {mssqlShowIdle ? 'Showing Idle' : 'Include Idle'}
            </button>
          )}
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 h-3.5 w-3.5 text-zinc-500 pointer-events-none" />
            <input
              type="text"
              placeholder="Filter PID, user, query..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-[var(--koda-surface)] pl-8 pr-3 py-1 rounded text-xs text-[var(--koda-text)] placeholder-zinc-500 border border-[var(--koda-border)] focus:border-[var(--koda-accent)] focus:outline-none w-52"
            />
          </div>

          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs border transition-colors cursor-pointer ${
              autoRefresh
                ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                : 'bg-[var(--koda-elevated)] hover:bg-[#2c303c] border-[var(--koda-border)] text-[var(--koda-text)]'
            }`}
            title="Toggle 3s Auto-Refresh"
          >
            {autoRefresh ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{autoRefresh ? 'Live (3s)' : 'Auto'}</span>
          </button>

          <button
            type="button"
            onClick={loadProcesses}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs bg-[var(--koda-elevated)] hover:bg-[#2c303c] text-[var(--koda-text)] border border-[var(--koda-border)] transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-[var(--koda-accent)]' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="mx-4 mt-3 p-3 rounded-lg bg-rose-950/40 border border-rose-800/50 text-rose-200 text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
          <span className="truncate">{errorMessage}</span>
        </div>
      )}

      {/* Process Table / InnoDB Status Report */}
      <div className="flex-1 overflow-auto p-4 min-h-0 flex flex-col">
        {(connection.driver === 'mysql' || connection.driver === 'mariadb') && mysqlTab === 'innodb' ? (
          (() => {
            const fullReport = processes.map((p) => p.info).filter(Boolean).join('\n\n');
            const handleCopyInnodb = async () => {
              if (!fullReport) return;
              try {
                await navigator.clipboard.writeText(fullReport);
                setCopiedInnodb(true);
                setTimeout(() => setCopiedInnodb(false), 2000);
              } catch (err: any) {
                alertError('Copy Failed', err?.message || 'Failed to copy InnoDB status report');
              }
            };
            const jumpToSection = (sectionMarker: string) => {
              const pre = innodbPreRef.current;
              if (!pre || !fullReport) return;
              const idx = fullReport.indexOf(sectionMarker);
              if (idx === -1) return;
              const linesBefore = fullReport.slice(0, idx).split('\n').length - 1;
              const totalLines = fullReport.split('\n').length;
              if (totalLines > 0) {
                pre.scrollTop = Math.max(0, (linesBefore / totalLines) * pre.scrollHeight - 16);
              }
            };
            const hasDeadlockSection = fullReport.includes('LATEST DETECTED DEADLOCK');
            const hasTrxSection = fullReport.includes('TRANSACTIONS');

            return (
              <div className="flex-1 flex flex-col min-h-0 rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] overflow-hidden shadow-sm">
                <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--koda-border)] bg-[var(--koda-surface)] shrink-0 gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs text-[var(--koda-text)] font-medium">
                    <span>InnoDB Engine Status</span>
                    {fullReport && (
                      <span className="text-[11px] text-zinc-500 font-mono">
                        ({fullReport.split('\n').length.toLocaleString()} lines · {fullReport.length.toLocaleString()} chars)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {hasDeadlockSection && (
                      <button
                        type="button"
                        onClick={() => jumpToSection('LATEST DETECTED DEADLOCK')}
                        className="px-2 py-1 rounded bg-[#232631] hover:bg-[#2d3140] text-amber-300 border border-amber-500/30 text-[11px] font-sans transition-colors cursor-pointer"
                      >
                        Jump to Deadlock
                      </button>
                    )}
                    {hasTrxSection && (
                      <button
                        type="button"
                        onClick={() => jumpToSection('TRANSACTIONS')}
                        className="px-2 py-1 rounded bg-[#232631] hover:bg-[#2d3140] text-[var(--koda-text)] border border-[var(--koda-border-strong)] text-[11px] font-sans transition-colors cursor-pointer"
                      >
                        Jump to Transactions
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyInnodb}
                      disabled={!fullReport}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--koda-accent)]/20 hover:bg-[var(--koda-accent)] text-[var(--koda-accent-hover)] hover:text-white border border-[var(--koda-accent)]/30 disabled:opacity-40 disabled:pointer-events-none text-[11px] font-sans transition-colors cursor-pointer"
                    >
                      {copiedInnodb ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedInnodb ? 'Copied!' : 'Copy Full Report'}</span>
                    </button>
                  </div>
                </div>
                {fullReport ? (
                  <pre
                    ref={innodbPreRef}
                    className="flex-1 min-h-0 p-4 whitespace-pre-wrap font-mono text-xs text-[var(--koda-text)] overflow-auto select-text leading-relaxed"
                  >
                    {fullReport}
                  </pre>
                ) : (
                  <div className="py-10 text-center text-zinc-500 text-xs font-sans">
                    {isLoading ? 'Loading InnoDB engine status...' : 'No InnoDB status output returned'}
                  </div>
                )}
              </div>
            );
          })()
        ) : (
        <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] overflow-hidden shadow-sm">
          <table className="w-full text-left text-xs border-collapse font-mono">
            <thead>
              <tr className="border-b border-[var(--koda-border)] bg-[var(--koda-surface)] text-[var(--koda-text-muted)] font-sans font-medium">
                <th className="py-2 px-3">PID / ID</th>
                <th className="py-2 px-3">User</th>
                <th className="py-2 px-3">Database</th>
                <th className="py-2 px-3">Time</th>
                <th className="py-2 px-3">State</th>
                <th className="py-2 px-3">Query / Info</th>
                <th className="py-2 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#23252f]">
              {filteredProcesses.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-zinc-500 font-sans">
                    {isLoading ? 'Loading server processes...' : 'No active processes found'}
                  </td>
                </tr>
              ) : (
                filteredProcesses.map((p, i) => (
                  <tr key={`${p.id}-${i}`} className="hover:bg-[#1d1f27] transition-colors">
                    <td className="py-2 px-3 text-cyan-300 font-semibold whitespace-nowrap">{p.id}</td>
                    <td className="py-2 px-3 text-[var(--koda-text)] whitespace-nowrap">{p.user || '-'}</td>
                    <td className="py-2 px-3 text-[var(--koda-text)] whitespace-nowrap">{p.database || '-'}</td>
                    <td className="py-2 px-3 text-amber-300 whitespace-nowrap">{p.time}</td>
                    <td className="py-2 px-3 text-[var(--koda-text-muted)] whitespace-nowrap">{p.state || p.command || '-'}</td>
                    <td className="py-2 px-3 text-[var(--koda-text)] max-w-md truncate select-text" title={p.info}>
                      {p.info || '-'}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {!connection.isReadOnly &&
                        (connection.driver !== 'postgres' || pgTab === 'sessions' || pgTab === 'locks') &&
                        ((connection.driver !== 'mysql' && connection.driver !== 'mariadb') ||
                          (mysqlTab !== 'status' &&
                            mysqlTab !== 'variables' &&
                            mysqlTab !== 'innodb' &&
                            mysqlTab !== 'replica')) &&
                        (connection.driver !== 'clickhouse' ||
                          chTab === 'queries' ||
                          (chTab === 'mutations' && !p.meta?.isDone)) && (
                        <div className="inline-flex items-center gap-1">
                          {connection.driver === 'postgres' && (
                            <button
                              type="button"
                              onClick={() => handleCancelPgQuery(p)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600/20 hover:bg-amber-600 text-amber-300 hover:text-white border border-amber-500/30 text-[11px] font-sans transition-colors cursor-pointer"
                              title="Cancel active query (pg_cancel_backend)"
                            >
                              <span>Cancel</span>
                            </button>
                          )}
                          {(connection.driver === 'mysql' || connection.driver === 'mariadb') && (
                            <button
                              type="button"
                              onClick={() => handleKillProcess(p, true)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600/20 hover:bg-amber-600 text-amber-300 hover:text-white border border-amber-500/30 text-[11px] font-sans transition-colors cursor-pointer"
                              title="Cancel active query without closing the connection (KILL QUERY)"
                            >
                              <span>Kill Query</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleKillProcess(p)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 text-[11px] font-sans transition-colors cursor-pointer"
                            title={
                              connection.driver === 'postgres'
                                ? 'Terminate backend (pg_terminate_backend)'
                                : connection.driver === 'clickhouse' && chTab === 'mutations'
                                ? 'Kill this mutation (KILL MUTATION)'
                                : 'Terminate this session/query'
                            }
                          >
                            <Square className="h-2.5 w-2.5" />
                            <span>
                              {connection.driver === 'clickhouse' && chTab === 'mutations'
                                ? 'Kill Mutation'
                                : 'Kill'}
                            </span>
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        )}
      </div>
    </div>
  );
};
