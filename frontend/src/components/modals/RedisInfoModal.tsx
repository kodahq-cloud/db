import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  RefreshCw,
  Activity,
  HardDrive,
  Users,
  Zap,
  Database,
  Search,
  Clock,
  BarChart3,
  Trash2,
  Play,
  Square,
  AlertTriangle,
  Code,
  Upload,
} from 'lucide-react';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';
import { quoteRedisArg } from '../../utils/redisQuote';

interface RedisInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  connectionName: string;
  isReadOnly?: boolean;
}

interface SlowlogEntry {
  id: number;
  timestamp: number;
  durationUs: number;
  command: string;
  clientAddr: string;
  clientName: string;
}

interface MemoryKeySample {
  key: string;
  type: string;
  bytes: number | null;
  prefix: string;
}

interface PrefixMemorySummary {
  prefix: string;
  count: number;
  totalBytes: number;
  avgBytes: number;
  maxBytes: number;
  sharePct: number;
}

interface RedisFunctionDef {
  name: string;
  description: string;
  flags: string[];
}

interface RedisFunctionLibrary {
  libraryName: string;
  engine: string;
  functions: RedisFunctionDef[];
  libraryCode: string;
}

interface RedisFunctionStats {
  engines: Record<string, { librariesCount: number; functionsCount: number }>;
  runningScript: string | null;
}

const DIAGNOSTIC_TABS = ['Overview', 'Slowlog', 'Memory / Big Keys', 'Functions (Lua)'] as const;

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || Number.isNaN(bytes)) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDurationUs(us: number): string {
  if (!Number.isFinite(us)) return '0 µs';
  if (us >= 1_000_000) return `${(us / 1_000_000).toFixed(2)} s`;
  if (us >= 1000) return `${(us / 1000).toFixed(2)} ms`;
  return `${us} µs`;
}

function extractKeyPrefix(key: string): string {
  const idx = key.indexOf(':');
  if (idx > 0) {
    return `${key.slice(0, idx)}:*`;
  }
  return '(no prefix)';
}

function parseSlowlogRow(row: any[] | null): SlowlogEntry | null {
  if (!Array.isArray(row) || row.length === 0) return null;

  // Handle direct 4-6 column format if ever returned by driver
  if (row.length >= 4 && (Array.isArray(row[3]) || row.length >= 6)) {
    const cmdVal = row[3];
    return {
      id: Number(row[0]) || 0,
      timestamp: Number(row[1]) || 0,
      durationUs: Number(row[2]) || 0,
      command: Array.isArray(cmdVal) ? cmdVal.map(String).join(' ') : String(cmdVal ?? ''),
      clientAddr: row.length > 4 ? String(row[4] ?? '') : '',
      clientName: row.length > 5 ? String(row[5] ?? '') : '',
    };
  }

  // Standard driver format: [#, jsonString]
  const raw = row.length >= 2 ? row[1] : row[0];
  let parsed: any = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[')) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed) || parsed.length < 4) return null;

  const cmdPart = parsed[3];
  const command = Array.isArray(cmdPart)
    ? cmdPart.map((c: any) => String(c ?? '')).join(' ')
    : String(cmdPart ?? '');

  return {
    id: Number(parsed[0]) || 0,
    timestamp: Number(parsed[1]) || 0,
    durationUs: Number(parsed[2]) || 0,
    command,
    clientAddr: parsed.length > 4 && parsed[4] !== '(nil)' ? String(parsed[4] ?? '') : '',
    clientName: parsed.length > 5 && parsed[5] !== '(nil)' ? String(parsed[5] ?? '') : '',
  };
}

function tryParseJson(val: any): any {
  if (typeof val !== 'string') return val;
  const t = val.trim();
  if ((t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'))) {
    try {
      return JSON.parse(t);
    } catch {
      return val;
    }
  }
  return val;
}

function kvToObject(raw: any): Record<string, any> {
  const val = tryParseJson(raw);
  if (Array.isArray(val)) {
    const obj: Record<string, any> = {};
    for (let i = 0; i + 1 < val.length; i += 2) {
      obj[String(val[i])] = val[i + 1];
    }
    return obj;
  }
  if (val && typeof val === 'object') {
    return val as Record<string, any>;
  }
  return {};
}

function parseFunctionListRows(rows: any[][]): RedisFunctionLibrary[] {
  if (!Array.isArray(rows)) return [];
  const libs: RedisFunctionLibrary[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length === 0) continue;
    const raw = row.length >= 2 ? row[1] : row[0];
    const obj = kvToObject(raw);
    const libraryName = String(obj.library_name ?? '').trim();
    if (!libraryName) continue;
    const engine = String(obj.engine ?? 'LUA');
    const libraryCode = obj.library_code != null && obj.library_code !== '(nil)' ? String(obj.library_code) : '';
    const rawFuncs = Array.isArray(tryParseJson(obj.functions)) ? tryParseJson(obj.functions) : [];
    const functions: RedisFunctionDef[] = rawFuncs.map((f: any) => {
      const fObj = kvToObject(f);
      const rawFlags = tryParseJson(fObj.flags);
      return {
        name: String(fObj.name ?? ''),
        description: fObj.description && fObj.description !== '(nil)' ? String(fObj.description) : '',
        flags: Array.isArray(rawFlags) ? rawFlags.map(String) : [],
      };
    });
    libs.push({ libraryName, engine, functions, libraryCode });
  }
  return libs;
}

function parseFunctionStatsRows(rows: any[][]): RedisFunctionStats {
  const stats: RedisFunctionStats = { engines: {}, runningScript: null };
  if (!Array.isArray(rows) || rows.length === 0) return stats;

  const kv: Record<string, any> = {};
  const firstKey = String(rows[0]?.[0] ?? '');
  if (firstKey === 'engines' || firstKey === 'running_script') {
    for (const row of rows) {
      if (Array.isArray(row) && row.length >= 2) {
        kv[String(row[0])] = row[1];
      }
    }
  } else {
    for (let i = 0; i + 1 < rows.length; i += 2) {
      const k = String(rows[i]?.[1] ?? rows[i]?.[0] ?? '');
      const v = rows[i + 1]?.[1] ?? rows[i + 1]?.[0];
      if (k) kv[k] = v;
    }
  }

  if (kv.running_script && kv.running_script !== '(nil)' && kv.running_script !== 'null') {
    const rs = tryParseJson(kv.running_script);
    if (rs != null) {
      stats.runningScript = typeof rs === 'string' ? rs : JSON.stringify(rs);
    }
  }

  const enginesObj = kvToObject(kv.engines);
  for (const [engName, engVal] of Object.entries(enginesObj)) {
    const eObj = kvToObject(engVal);
    stats.engines[engName] = {
      librariesCount: Number(eObj.libraries_count ?? 0) || 0,
      functionsCount: Number(eObj.functions_count ?? 0) || 0,
    };
  }
  return stats;
}

export const RedisInfoModal: React.FC<RedisInfoModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  connectionName,
  isReadOnly = false,
}) => {
  const [loading, setLoading] = useState(false);
  const [infoMap, setInfoMap] = useState<Record<string, Record<string, string>>>({});
  const [selectedSection, setSelectedSection] = useState<string>('Overview');
  const [searchQuery, setSearchQuery] = useState('');

  // Slowlog state
  const [slowlogLoading, setSlowlogLoading] = useState(false);
  const [slowlogResetting, setSlowlogResetting] = useState(false);
  const [slowlogEntries, setSlowlogEntries] = useState<SlowlogEntry[]>([]);
  const [slowlogTotalLen, setSlowlogTotalLen] = useState<number | null>(null);
  const [slowlogError, setSlowlogError] = useState<string | null>(null);
  const [slowlogLoadedForConn, setSlowlogLoadedForConn] = useState<string | null>(null);
  const [slowlogFilter, setSlowlogFilter] = useState('');

  // Memory / Big Keys state
  const [memoryDb, setMemoryDb] = useState<string>('db0');
  const [memoryScanning, setMemoryScanning] = useState(false);
  const [memorySamples, setMemorySamples] = useState<MemoryKeySample[]>([]);
  const [memoryNextCursor, setMemoryNextCursor] = useState<string>('0');
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [memoryLoadedForConn, setMemoryLoadedForConn] = useState<string | null>(null);
  const [memoryFilter, setMemoryFilter] = useState('');
  const [memoryProgress, setMemoryProgress] = useState<{ scanned: number; total: number } | null>(null);
  const memoryCancelRef = useRef(false);

  // Functions (Lua) state (Redis 7+)
  const [functionsLoading, setFunctionsLoading] = useState(false);
  const [functionsError, setFunctionsError] = useState<string | null>(null);
  const [functionsLoadedForConn, setFunctionsLoadedForConn] = useState<string | null>(null);
  const [functionLibraries, setFunctionLibraries] = useState<RedisFunctionLibrary[]>([]);
  const [functionStats, setFunctionStats] = useState<RedisFunctionStats | null>(null);
  const [selectedLibraryName, setSelectedLibraryName] = useState<string | null>(null);
  const [functionFilter, setFunctionFilter] = useState('');
  const [showLoadFunctionForm, setShowLoadFunctionForm] = useState(false);
  const [loadFunctionCode, setLoadFunctionCode] = useState(
    `#!lua name=mylib\nredis.register_function('hello', function(keys, args)\n  return 'Hello from Redis Lua Function'\nend)`
  );
  const [loadFunctionReplace, setLoadFunctionReplace] = useState(true);
  const [isLoadingFunction, setIsLoadingFunction] = useState(false);
  const [deletingLibrary, setDeletingLibrary] = useState<string | null>(null);

  const fetchInfo = async () => {
    if (!connectionId) return;
    setLoading(true);
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: 'info-' + Date.now(),
        connectionId,
        database: 'db0',
        sql: 'INFO',
        limit: 1000,
        offset: 0,
      } as any);

      if (res?.error) {
        alertError(`Failed to fetch Redis info: ${res.error}`);
        return;
      }

      // Parse structured or raw info
      const sections: Record<string, Record<string, string>> = {};
      if (res?.rows && res.rows.length > 0) {
        // If driver returned Section, Property, Value
        if (res.columns && res.columns.length === 3) {
          res.rows.forEach(([section, prop, val]: any) => {
            const sec = String(section || 'General');
            if (!sections[sec]) sections[sec] = {};
            sections[sec][String(prop)] = String(val);
          });
        } else {
          // Parse from single raw string result
          const raw = String(res.rows[0]?.[0] || '');
          let curSec = 'General';
          raw.split('\n').forEach((line) => {
            const trimmed = line.trim();
            if (!trimmed) return;
            if (trimmed.startsWith('#')) {
              curSec = trimmed.replace('#', '').trim();
              return;
            }
            const idx = trimmed.indexOf(':');
            if (idx !== -1) {
              const k = trimmed.slice(0, idx).trim();
              const v = trimmed.slice(idx + 1).trim();
              if (!sections[curSec]) sections[curSec] = {};
              sections[curSec][k] = v;
            }
          });
        }
      }
      setInfoMap(sections);
    } catch (e: any) {
      alertError(e?.message || 'Error fetching Redis INFO');
    } finally {
      setLoading(false);
    }
  };

  const fetchSlowlog = useCallback(async () => {
    if (!connectionId) return;
    setSlowlogLoading(true);
    setSlowlogError(null);
    try {
      const [getRes, lenRes] = await Promise.all([
        QueryService.ExecuteQuery({
          executionId: 'slowlog-get-' + Date.now(),
          connectionId,
          database: 'db0',
          sql: 'SLOWLOG GET 50',
          limit: 200,
          offset: 0,
        } as any),
        QueryService.ExecuteQuery({
          executionId: 'slowlog-len-' + Date.now(),
          connectionId,
          database: 'db0',
          sql: 'SLOWLOG LEN',
          limit: 10,
          offset: 0,
        } as any).catch(() => null),
      ]);

      if (getRes?.error) {
        setSlowlogError(getRes.error);
        setSlowlogEntries([]);
        return;
      }

      const parsed: SlowlogEntry[] = [];
      for (const row of getRes?.rows || []) {
        const entry = parseSlowlogRow(row);
        if (entry) parsed.push(entry);
      }
      setSlowlogEntries(parsed);
      setSlowlogLoadedForConn(connectionId);

      if (lenRes && !lenRes.error && lenRes.rows && lenRes.rows.length > 0) {
        const rawLen = Number(lenRes.rows[0]?.[0]);
        setSlowlogTotalLen(Number.isFinite(rawLen) ? rawLen : parsed.length);
      } else {
        setSlowlogTotalLen(parsed.length);
      }
    } catch (e: any) {
      setSlowlogError(e?.message || 'Error fetching Redis SLOWLOG');
    } finally {
      setSlowlogLoading(false);
    }
  }, [connectionId]);

  const handleResetSlowlog = async () => {
    if (isReadOnly || !connectionId) return;
    const confirmed = await confirmDialog({
      title: 'Reset Slowlog',
      message: 'Clear all entries from the Redis slow query log (`SLOWLOG RESET`)?',
      confirmLabel: 'Reset Slowlog',
    });
    if (!confirmed) return;

    setSlowlogResetting(true);
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: 'slowlog-reset-' + Date.now(),
        connectionId,
        database: 'db0',
        sql: 'SLOWLOG RESET',
        limit: 10,
        offset: 0,
      } as any);
      if (res?.error) {
        alertError(`Failed to reset slowlog: ${res.error}`);
        return;
      }
      alertSuccess('Slowlog cleared.');
      await fetchSlowlog();
    } catch (e: any) {
      alertError(e?.message || 'Failed to reset slowlog');
    } finally {
      setSlowlogResetting(false);
    }
  };

  const scanMemoryKeys = useCallback(
    async (startCursor = '0', append = false) => {
      if (!connectionId) return;
      memoryCancelRef.current = false;
      setMemoryScanning(true);
      setMemoryError(null);
      setMemoryProgress(null);

      try {
        const scanRes = await QueryService.ExecuteQuery({
          executionId: 'mem-scan-' + Date.now(),
          connectionId,
          database: memoryDb,
          sql: `SCAN ${startCursor} COUNT 200`,
          limit: 500,
          offset: 0,
        } as any);

        if (scanRes?.error) {
          setMemoryError(scanRes.error);
          return;
        }

        const keys: string[] = [];
        let nextCur = '0';
        for (const row of scanRes?.rows || []) {
          if (!row) continue;
          if (row.length >= 3) {
            nextCur = String(row[0] ?? '0');
            const k = String(row[2] ?? '');
            if (k) keys.push(k);
          } else if (row.length >= 1) {
            const k = String(row[row.length - 1] ?? '');
            if (k) keys.push(k);
          }
        }
        setMemoryNextCursor(nextCur);

        if (keys.length === 0) {
          if (!append) setMemorySamples([]);
          setMemoryLoadedForConn(connectionId);
          return;
        }

        const BATCH_SIZE = 25;
        const collected: MemoryKeySample[] = [];
        setMemoryProgress({ scanned: 0, total: keys.length });

        for (let i = 0; i < keys.length; i += BATCH_SIZE) {
          if (memoryCancelRef.current) break;
          const batch = keys.slice(i, i + BATCH_SIZE);
          const cmds = batch
            .flatMap((k) => {
              const qk = quoteRedisArg(k);
              return [`MEMORY USAGE ${qk} SAMPLES 5`, `TYPE ${qk}`];
            })
            .join('\n');

          const batchRes = await QueryService.ExecuteQuery({
            executionId: `mem-batch-${Date.now()}-${i}`,
            connectionId,
            database: memoryDb,
            sql: cmds,
            limit: 100,
            offset: 0,
          } as any);

          if (batchRes?.error) {
            setMemoryError(batchRes.error);
            break;
          }

          const stmtResults = batchRes?.results || [];
          for (let j = 0; j < batch.length; j++) {
            const key = batch[j];
            const memStmt = stmtResults[j * 2];
            const typeStmt = stmtResults[j * 2 + 1];

            let bytes: number | null = null;
            if (memStmt && !memStmt.error && memStmt.rows && memStmt.rows.length > 0) {
              const rawMem = memStmt.rows[0]?.[0];
              if (rawMem !== '(nil)' && rawMem != null) {
                const n = Number(rawMem);
                if (Number.isFinite(n)) bytes = n;
              }
            }

            let keyType = 'unknown';
            if (typeStmt && !typeStmt.error && typeStmt.rows && typeStmt.rows.length > 0) {
              keyType = String(typeStmt.rows[0]?.[0] || 'unknown');
            }

            collected.push({
              key,
              type: keyType,
              bytes,
              prefix: extractKeyPrefix(key),
            });
          }

          setMemoryProgress({ scanned: Math.min(i + batch.length, keys.length), total: keys.length });
        }

        setMemorySamples((prev) => {
          if (!append) return collected;
          const byKey = new Map<string, MemoryKeySample>();
          for (const item of prev) byKey.set(item.key, item);
          for (const item of collected) byKey.set(item.key, item);
          return Array.from(byKey.values());
        });
        setMemoryLoadedForConn(connectionId);
      } catch (e: any) {
        setMemoryError(e?.message || 'Error scanning Redis memory usage');
      } finally {
        setMemoryScanning(false);
        setMemoryProgress(null);
      }
    },
    [connectionId, memoryDb]
  );

  const fetchFunctions = useCallback(async () => {
    if (!connectionId) return;
    setFunctionsLoading(true);
    setFunctionsError(null);
    try {
      const [listRes, statsRes] = await Promise.all([
        QueryService.ExecuteQuery({
          executionId: 'fn-list-' + Date.now(),
          connectionId,
          database: 'db0',
          sql: 'FUNCTION LIST WITHCODE',
          limit: 500,
          offset: 0,
        } as any),
        QueryService.ExecuteQuery({
          executionId: 'fn-stats-' + Date.now(),
          connectionId,
          database: 'db0',
          sql: 'FUNCTION STATS',
          limit: 100,
          offset: 0,
        } as any).catch(() => null),
      ]);

      if (listRes?.error) {
        setFunctionsError(listRes.error);
        setFunctionLibraries([]);
        setFunctionStats(null);
        return;
      }

      const libs = parseFunctionListRows((listRes?.rows || []) as any[][]);
      setFunctionLibraries(libs);
      setFunctionsLoadedForConn(connectionId);
      setSelectedLibraryName((prev) =>
        prev && libs.some((l) => l.libraryName === prev) ? prev : libs[0]?.libraryName ?? null
      );

      if (statsRes && !statsRes.error && statsRes.rows) {
        setFunctionStats(parseFunctionStatsRows(statsRes.rows as any[][]));
      } else {
        setFunctionStats(null);
      }
    } catch (e: any) {
      setFunctionsError(e?.message || 'Error fetching Redis Lua functions');
    } finally {
      setFunctionsLoading(false);
    }
  }, [connectionId]);

  const handleLoadFunctionLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly || !connectionId) return;
    const code = loadFunctionCode.trim();
    if (!code) {
      alertError('Function library code cannot be empty.');
      return;
    }
    setIsLoadingFunction(true);
    try {
      const sql = `FUNCTION LOAD ${loadFunctionReplace ? 'REPLACE ' : ''}${quoteRedisArg(code)}`;
      const res = await QueryService.ExecuteQuery({
        executionId: 'fn-load-' + Date.now(),
        connectionId,
        database: 'db0',
        sql,
        limit: 10,
        offset: 0,
      } as any);
      if (res?.error) {
        alertError(`Failed to load function library: ${res.error}`);
        return;
      }
      alertSuccess('Lua function library loaded.');
      setShowLoadFunctionForm(false);
      await fetchFunctions();
    } catch (err: any) {
      alertError(err?.message || 'Failed to load function library');
    } finally {
      setIsLoadingFunction(false);
    }
  };

  const handleDeleteFunctionLibrary = async (libName: string) => {
    if (isReadOnly || !connectionId) return;
    const confirmed = await confirmDialog({
      title: 'Delete Function Library',
      message: `Delete Redis Lua function library "${libName}" (\`FUNCTION DELETE\`)?`,
      confirmLabel: 'Delete Library',
    });
    if (!confirmed) return;

    setDeletingLibrary(libName);
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: 'fn-del-' + Date.now(),
        connectionId,
        database: 'db0',
        sql: `FUNCTION DELETE ${quoteRedisArg(libName)}`,
        limit: 10,
        offset: 0,
      } as any);
      if (res?.error) {
        alertError(`Failed to delete library "${libName}": ${res.error}`);
        return;
      }
      alertSuccess(`Library "${libName}" deleted.`);
      await fetchFunctions();
    } catch (err: any) {
      alertError(err?.message || 'Failed to delete library');
    } finally {
      setDeletingLibrary(null);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchInfo();
    } else {
      memoryCancelRef.current = true;
    }
  }, [isOpen, connectionId]);

  useEffect(() => {
    if (!isOpen || !connectionId) return;
    if (selectedSection === 'Slowlog' && slowlogLoadedForConn !== connectionId && !slowlogLoading) {
      fetchSlowlog();
    } else if (
      selectedSection === 'Memory / Big Keys' &&
      memoryLoadedForConn !== connectionId &&
      !memoryScanning
    ) {
      scanMemoryKeys('0', false);
    } else if (
      selectedSection === 'Functions (Lua)' &&
      functionsLoadedForConn !== connectionId &&
      !functionsLoading
    ) {
      fetchFunctions();
    }
  }, [
    isOpen,
    connectionId,
    selectedSection,
    slowlogLoadedForConn,
    slowlogLoading,
    memoryLoadedForConn,
    memoryScanning,
    functionsLoadedForConn,
    functionsLoading,
    fetchSlowlog,
    scanMemoryKeys,
    fetchFunctions,
  ]);

  // Key stats extraction
  const stats = useMemo(() => {
    const server = infoMap['Server'] || {};
    const memory = infoMap['Memory'] || {};
    const clients = infoMap['Clients'] || {};
    const stat = infoMap['Stats'] || {};
    const keyspace = infoMap['Keyspace'] || {};

    let totalKeys = 0;
    const dbKeysList: { db: string; keys: string; expires: string }[] = [];
    Object.entries(keyspace).forEach(([db, val]) => {
      const kMatch = val.match(/keys=(\d+)/);
      const eMatch = val.match(/expires=(\d+)/);
      const kCount = kMatch ? parseInt(kMatch[1], 10) : 0;
      totalKeys += kCount;
      dbKeysList.push({
        db,
        keys: kMatch ? kMatch[1] : '0',
        expires: eMatch ? eMatch[1] : '0',
      });
    });

    const uptimeSec = parseInt(server['uptime_in_seconds'] || '0', 10);
    const uptimeStr =
      uptimeSec > 86400
        ? `${Math.floor(uptimeSec / 86400)}d ${Math.floor((uptimeSec % 86400) / 3600)}h`
        : `${Math.floor(uptimeSec / 3600)}h ${Math.floor((uptimeSec % 3600) / 60)}m`;

    return {
      version: server['redis_version'] || 'Unknown',
      mode: server['redis_mode'] || 'standalone',
      os: server['os'] || 'Linux',
      uptime: uptimeStr,
      port: server['tcp_port'] || '6379',
      usedMemory: memory['used_memory_human'] || '0B',
      peakMemory: memory['used_memory_peak_human'] || '0B',
      connectedClients: clients['connected_clients'] || '0',
      blockedClients: clients['blocked_clients'] || '0',
      opsPerSec: stat['instantaneous_ops_per_sec'] || '0',
      totalCommands: stat['total_commands_processed'] || '0',
      totalKeys,
      dbKeysList,
    };
  }, [infoMap]);

  const filteredSlowlog = useMemo(() => {
    const q = slowlogFilter.trim().toLowerCase();
    if (!q) return slowlogEntries;
    return slowlogEntries.filter(
      (e) =>
        e.command.toLowerCase().includes(q) ||
        e.clientAddr.toLowerCase().includes(q) ||
        e.clientName.toLowerCase().includes(q) ||
        String(e.id).includes(q)
    );
  }, [slowlogEntries, slowlogFilter]);

  const memoryAnalysis = useMemo(() => {
    const prefixMap = new Map<
      string,
      { count: number; measuredCount: number; totalBytes: number; maxBytes: number }
    >();
    let grandTotalBytes = 0;

    for (const s of memorySamples) {
      const bytes = s.bytes ?? 0;
      if (s.bytes != null) grandTotalBytes += bytes;
      const cur = prefixMap.get(s.prefix) || {
        count: 0,
        measuredCount: 0,
        totalBytes: 0,
        maxBytes: 0,
      };
      cur.count += 1;
      if (s.bytes != null) {
        cur.measuredCount += 1;
        cur.totalBytes += bytes;
        if (bytes > cur.maxBytes) cur.maxBytes = bytes;
      }
      prefixMap.set(s.prefix, cur);
    }

    const prefixes: PrefixMemorySummary[] = Array.from(prefixMap.entries())
      .map(([prefix, agg]) => ({
        prefix,
        count: agg.count,
        totalBytes: agg.totalBytes,
        avgBytes: agg.measuredCount > 0 ? Math.round(agg.totalBytes / agg.measuredCount) : 0,
        maxBytes: agg.maxBytes,
        sharePct: grandTotalBytes > 0 ? (agg.totalBytes / grandTotalBytes) * 100 : 0,
      }))
      .sort((a, b) => b.totalBytes - a.totalBytes || b.count - a.count);

    const q = memoryFilter.trim().toLowerCase();
    const sortedKeys = [...memorySamples]
      .filter((s) =>
        q
          ? s.key.toLowerCase().includes(q) ||
            s.type.toLowerCase().includes(q) ||
            s.prefix.toLowerCase().includes(q)
          : true
      )
      .sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1));

    return {
      grandTotalBytes,
      prefixes,
      largestKeys: sortedKeys.slice(0, 50),
      totalFilteredKeys: sortedKeys.length,
    };
  }, [memorySamples, memoryFilter]);

  if (!isOpen) return null;

  const infoSections = Object.keys(infoMap);
  const handleHeaderRefresh = () => {
    if (selectedSection === 'Slowlog') {
      fetchSlowlog();
    } else if (selectedSection === 'Memory / Big Keys') {
      scanMemoryKeys('0', false);
    } else if (selectedSection === 'Functions (Lua)') {
      fetchFunctions();
    } else {
      fetchInfo();
    }
  };
  const isHeaderRefreshing =
    selectedSection === 'Slowlog'
      ? slowlogLoading
      : selectedSection === 'Memory / Big Keys'
        ? memoryScanning
        : selectedSection === 'Functions (Lua)'
          ? functionsLoading
          : loading;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in duration-150"
    >
      <div className="w-full max-w-4xl h-[85vh] rounded-xl border border-[var(--koda-border-strong)] bg-[var(--koda-surface)] shadow-2xl flex flex-col overflow-hidden text-[var(--koda-text)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--koda-border)] px-5 py-3.5 bg-[#1e2029]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-red-500/15 text-red-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[var(--koda-text)] flex items-center gap-2">
                <span>Redis Server Info & Stats</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-red-500/15 text-red-300 font-semibold border border-red-500/30">
                  v{stats.version}
                </span>
              </h3>
              <p className="text-[11px] text-[var(--koda-text-muted)] font-mono">
                Connection: {connectionName} ({stats.mode}, port {stats.port})
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleHeaderRefresh}
              disabled={isHeaderRefreshing}
              className="p-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-[var(--koda-bg)] hover:bg-[#20222a] text-[var(--koda-text)] text-xs font-medium cursor-pointer transition-colors"
              title={`Refresh ${selectedSection}`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isHeaderRefreshing ? 'animate-spin text-[var(--koda-accent)]' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-[var(--koda-text-muted)] hover:bg-[var(--koda-elevated)] hover:text-[var(--koda-text)] transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content with Sidebar Tabs */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left Navigation */}
          <div className="w-48 border-r border-[var(--koda-border)] bg-[var(--koda-bg)] p-2 space-y-0.5 overflow-y-auto">
            {DIAGNOSTIC_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setSelectedSection(tab)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer text-left ${
                  selectedSection === tab
                    ? 'bg-[var(--koda-accent)]/20 text-[var(--koda-accent)] border border-[var(--koda-accent)]/30'
                    : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-[#1e2029]'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  {tab === 'Overview' && <Activity className="h-3.5 w-3.5 shrink-0" />}
                  {tab === 'Slowlog' && <Clock className="h-3.5 w-3.5 shrink-0" />}
                  {tab === 'Memory / Big Keys' && <BarChart3 className="h-3.5 w-3.5 shrink-0" />}
                  {tab === 'Functions (Lua)' && <Code className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{tab}</span>
                </span>
                {tab === 'Slowlog' && slowlogTotalLen !== null && (
                  <span className="text-[10px] text-zinc-500 font-mono">{slowlogTotalLen}</span>
                )}
                {tab === 'Memory / Big Keys' && memorySamples.length > 0 && (
                  <span className="text-[10px] text-zinc-500 font-mono">{memorySamples.length}</span>
                )}
                {tab === 'Functions (Lua)' && functionLibraries.length > 0 && (
                  <span className="text-[10px] text-zinc-500 font-mono">{functionLibraries.length}</span>
                )}
              </button>
            ))}

            {infoSections.length > 0 && (
              <div className="pt-2 pb-1 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
                INFO Sections
              </div>
            )}

            {infoSections.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setSelectedSection(sec)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer text-left ${
                  selectedSection === sec
                    ? 'bg-[var(--koda-accent)]/20 text-[var(--koda-accent)] border border-[var(--koda-accent)]/30'
                    : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-[#1e2029]'
                }`}
              >
                <span>{sec}</span>
                {infoMap[sec] && (
                  <span className="text-[10px] text-zinc-500 font-mono">
                    {Object.keys(infoMap[sec]).length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Right Main Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {selectedSection === 'Overview' ? (
              <>
                {/* Metric Cards Grid */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-3 space-y-1">
                    <span className="text-[11px] text-[var(--koda-text-muted)] uppercase font-semibold flex items-center gap-1.5">
                      <HardDrive className="h-3.5 w-3.5 text-[var(--koda-accent)]" />
                      <span>Used Memory</span>
                    </span>
                    <div className="text-lg font-bold text-white font-mono">{stats.usedMemory}</div>
                    <div className="text-[10px] text-zinc-500 font-mono">Peak: {stats.peakMemory}</div>
                  </div>

                  <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-3 space-y-1">
                    <span className="text-[11px] text-[var(--koda-text-muted)] uppercase font-semibold flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Clients</span>
                    </span>
                    <div className="text-lg font-bold text-white font-mono">{stats.connectedClients}</div>
                    <div className="text-[10px] text-zinc-500 font-mono">Blocked: {stats.blockedClients}</div>
                  </div>

                  <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-3 space-y-1">
                    <span className="text-[11px] text-[var(--koda-text-muted)] uppercase font-semibold flex items-center gap-1.5">
                      <Zap className="h-3.5 w-3.5 text-amber-400" />
                      <span>Throughput</span>
                    </span>
                    <div className="text-lg font-bold text-white font-mono">{stats.opsPerSec} ops/s</div>
                    <div className="text-[10px] text-zinc-500 font-mono">Total: {Number(stats.totalCommands).toLocaleString()}</div>
                  </div>

                  <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-3 space-y-1">
                    <span className="text-[11px] text-[var(--koda-text-muted)] uppercase font-semibold flex items-center gap-1.5">
                      <Database className="h-3.5 w-3.5 text-purple-400" />
                      <span>Total Keys</span>
                    </span>
                    <div className="text-lg font-bold text-white font-mono">{stats.totalKeys}</div>
                    <div className="text-[10px] text-zinc-500 font-mono">Uptime: {stats.uptime}</div>
                  </div>
                </div>

                {/* Databases Keyspace Table */}
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[var(--koda-border)] bg-[#16171f] flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--koda-text)]">Active Databases Keyspace</span>
                    <span className="text-[11px] text-[var(--koda-text-muted)] font-mono">{stats.dbKeysList.length} db(s) populated</span>
                  </div>
                  <div className="p-3">
                    {stats.dbKeysList.length === 0 ? (
                      <p className="text-xs text-zinc-500 italic py-2 text-center">No keys currently in database.</p>
                    ) : (
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        {stats.dbKeysList.map((dbInfo) => (
                          <div key={dbInfo.db} className="rounded border border-[#242630] bg-[#0f1015] p-2.5">
                            <span className="font-mono text-xs font-bold text-amber-300">{dbInfo.db}</span>
                            <div className="mt-1 flex items-center justify-between text-xs text-[var(--koda-text-muted)]">
                              <span>Keys:</span>
                              <span className="font-mono font-medium text-white">{dbInfo.keys}</span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-zinc-500">
                              <span>Expires:</span>
                              <span className="font-mono">{dbInfo.expires}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Quick Server Info Grid */}
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-4 space-y-3">
                  <span className="text-xs font-semibold text-[var(--koda-text)]">Server Environment</span>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-zinc-500 block text-[10px] uppercase">Redis Version</span>
                      <span className="font-mono font-medium text-[var(--koda-text)]">{stats.version}</span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px] uppercase">OS Platform</span>
                      <span className="font-mono font-medium text-[var(--koda-text)]">{stats.os}</span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px] uppercase">Process Uptime</span>
                      <span className="font-mono font-medium text-[var(--koda-text)]">{stats.uptime}</span>
                    </div>
                  </div>
                </div>
              </>
            ) : selectedSection === 'Slowlog' ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider">
                      Slow Query Log
                    </h4>
                    <span className="px-2 py-0.5 rounded bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] text-[11px] font-mono text-[var(--koda-text-muted)]">
                      {slowlogEntries.length}
                      {slowlogTotalLen !== null ? ` / ${slowlogTotalLen}` : ''} entries
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative w-56">
                      <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        placeholder="Filter command or client..."
                        value={slowlogFilter}
                        onChange={(e) => setSlowlogFilter(e.target.value)}
                        className="w-full bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] focus:border-[var(--koda-accent)] pl-8 pr-2.5 py-1 text-xs text-white rounded-lg outline-none font-mono"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={fetchSlowlog}
                      disabled={slowlogLoading}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--koda-border-strong)] bg-[var(--koda-bg)] hover:bg-[#20222a] text-[var(--koda-text)] text-xs font-medium cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${slowlogLoading ? 'animate-spin text-[var(--koda-accent)]' : ''}`}
                      />
                      <span>Refresh</span>
                    </button>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={handleResetSlowlog}
                        disabled={slowlogResetting || slowlogLoading}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-300 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                </div>

                {slowlogError && (
                  <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{slowlogError}</span>
                  </div>
                )}

                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#16171f] border-b border-[var(--koda-border)] text-[var(--koda-text-muted)] font-semibold">
                        <tr>
                          <th className="px-3 py-2 w-16">ID</th>
                          <th className="px-3 py-2 w-40">Timestamp</th>
                          <th className="px-3 py-2 w-28">Duration</th>
                          <th className="px-3 py-2">Command</th>
                          <th className="px-3 py-2 w-36">Client IP</th>
                          <th className="px-3 py-2 w-28">Client Name</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1e2029] font-mono">
                        {slowlogLoading && slowlogEntries.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                              Loading slowlog entries...
                            </td>
                          </tr>
                        ) : filteredSlowlog.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                              {slowlogEntries.length === 0
                                ? 'No slowlog entries recorded.'
                                : 'No entries match the current filter.'}
                            </td>
                          </tr>
                        ) : (
                          filteredSlowlog.map((entry) => {
                            const durClass =
                              entry.durationUs >= 100_000
                                ? 'text-red-400'
                                : entry.durationUs >= 10_000
                                  ? 'text-amber-300'
                                  : 'text-emerald-400';
                            const tsText = entry.timestamp
                              ? new Date(entry.timestamp * 1000).toLocaleString()
                              : '-';
                            return (
                              <tr key={entry.id} className="hover:bg-[#181922] transition-colors">
                                <td className="px-3 py-2 text-[var(--koda-text-muted)]">#{entry.id}</td>
                                <td className="px-3 py-2 text-[var(--koda-text-muted)] text-[11px] whitespace-nowrap">
                                  {tsText}
                                </td>
                                <td className={`px-3 py-2 font-semibold whitespace-nowrap ${durClass}`}>
                                  {formatDurationUs(entry.durationUs)}
                                  <span className="block text-[10px] text-zinc-500 font-normal">
                                    {entry.durationUs.toLocaleString()} µs
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-[var(--koda-text)] break-all select-all">
                                  {entry.command || '-'}
                                </td>
                                <td className="px-3 py-2 text-[var(--koda-text-muted)] whitespace-nowrap">
                                  {entry.clientAddr || '-'}
                                </td>
                                <td className="px-3 py-2 text-[var(--koda-text-muted)] truncate max-w-[140px]">
                                  {entry.clientName || '-'}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : selectedSection === 'Memory / Big Keys' ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider">
                      Memory & Big Keys Analyzer
                    </h4>
                    <span className="px-2 py-0.5 rounded bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] text-[11px] font-mono text-[var(--koda-text-muted)]">
                      {memorySamples.length} keys · {formatBytes(memoryAnalysis.grandTotalBytes)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={memoryDb}
                      onChange={(e) => setMemoryDb(e.target.value)}
                      disabled={memoryScanning}
                      className="bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] rounded-lg px-2 py-1 text-xs font-mono text-[var(--koda-text)] outline-none focus:border-[var(--koda-accent)]"
                    >
                      {(stats.dbKeysList.length > 0
                        ? stats.dbKeysList.map((d) => d.db)
                        : ['db0']
                      ).map((dbName) => (
                        <option key={dbName} value={dbName}>
                          {dbName}
                        </option>
                      ))}
                    </select>

                    {memoryScanning ? (
                      <button
                        type="button"
                        onClick={() => {
                          memoryCancelRef.current = true;
                        }}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-300 text-xs font-medium cursor-pointer transition-colors"
                      >
                        <Square className="h-3 w-3" />
                        <span>
                          Cancel
                          {memoryProgress
                            ? ` (${memoryProgress.scanned}/${memoryProgress.total})`
                            : ''}
                        </span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => scanMemoryKeys('0', false)}
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--koda-accent)]/30 bg-[var(--koda-accent)]/20 hover:bg-[var(--koda-accent)]/30 text-[var(--koda-accent-hover)] text-xs font-medium cursor-pointer transition-colors"
                        >
                          <Play className="h-3 w-3" />
                          <span>Scan Sample (200)</span>
                        </button>
                        {memoryNextCursor !== '0' && memorySamples.length > 0 && (
                          <button
                            type="button"
                            onClick={() => scanMemoryKeys(memoryNextCursor, true)}
                            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--koda-border-strong)] bg-[var(--koda-bg)] hover:bg-[#20222a] text-[var(--koda-text)] text-xs font-medium cursor-pointer transition-colors"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>Scan Next 200</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {memoryError && (
                  <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{memoryError}</span>
                  </div>
                )}

                {/* Prefix Memory Aggregation */}
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[var(--koda-border)] bg-[#16171f] flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--koda-text)]">
                      Memory by Key Prefix (split on `:`)
                    </span>
                    <span className="text-[11px] text-[var(--koda-text-muted)] font-mono">
                      {memoryAnalysis.prefixes.length} prefix(es)
                    </span>
                  </div>
                  <div className="overflow-x-auto max-h-60 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#16171f] border-b border-[var(--koda-border)] text-[var(--koda-text-muted)] font-semibold sticky top-0">
                        <tr>
                          <th className="px-3 py-2">Prefix</th>
                          <th className="px-3 py-2 text-right">Keys</th>
                          <th className="px-3 py-2 text-right">Total</th>
                          <th className="px-3 py-2 text-right">Avg</th>
                          <th className="px-3 py-2 text-right">Max</th>
                          <th className="px-3 py-2 w-32">Share</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1e2029] font-mono">
                        {memoryScanning && memoryAnalysis.prefixes.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                              Scanning keys and measuring memory usage...
                            </td>
                          </tr>
                        ) : memoryAnalysis.prefixes.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                              No keys sampled yet. Click &quot;Scan Sample (200)&quot; to analyze.
                            </td>
                          </tr>
                        ) : (
                          memoryAnalysis.prefixes.map((p) => (
                            <tr key={p.prefix} className="hover:bg-[#181922] transition-colors">
                              <td className="px-3 py-2 text-amber-300 font-semibold">{p.prefix}</td>
                              <td className="px-3 py-2 text-right text-[var(--koda-text)]">{p.count}</td>
                              <td className="px-3 py-2 text-right text-[var(--koda-text)] font-semibold">
                                {formatBytes(p.totalBytes)}
                              </td>
                              <td className="px-3 py-2 text-right text-[var(--koda-text-muted)]">
                                {formatBytes(p.avgBytes)}
                              </td>
                              <td className="px-3 py-2 text-right text-[var(--koda-text)]">
                                {formatBytes(p.maxBytes)}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-1.5 rounded-full bg-[#1e2029] overflow-hidden">
                                    <div
                                      className="h-full bg-[var(--koda-accent-hover)] rounded-full"
                                      style={{ width: `${Math.min(100, Math.max(2, p.sharePct))}%` }}
                                    />
                                  </div>
                                  <span className="text-[10px] text-[var(--koda-text-muted)] w-10 text-right">
                                    {p.sharePct.toFixed(1)}%
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Largest Keys Table */}
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[var(--koda-border)] bg-[#16171f] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--koda-text)]">
                      Largest Sampled Keys (Top {memoryAnalysis.largestKeys.length})
                    </span>
                    <div className="relative w-56">
                      <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        placeholder="Filter keys or type..."
                        value={memoryFilter}
                        onChange={(e) => setMemoryFilter(e.target.value)}
                        className="w-full bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] focus:border-[var(--koda-accent)] pl-8 pr-2.5 py-1 text-xs text-white rounded-lg outline-none font-mono"
                      />
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#16171f] border-b border-[var(--koda-border)] text-[var(--koda-text-muted)] font-semibold">
                        <tr>
                          <th className="px-3 py-2 w-12">#</th>
                          <th className="px-3 py-2">Key</th>
                          <th className="px-3 py-2 w-24">Type</th>
                          <th className="px-3 py-2 w-28">Prefix</th>
                          <th className="px-3 py-2 w-32 text-right">Memory</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1e2029] font-mono">
                        {memoryAnalysis.largestKeys.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                              {memoryScanning ? 'Scanning keys...' : 'No keys to display.'}
                            </td>
                          </tr>
                        ) : (
                          memoryAnalysis.largestKeys.map((item, idx) => (
                            <tr key={item.key} className="hover:bg-[#181922] transition-colors">
                              <td className="px-3 py-2 text-zinc-500">{idx + 1}</td>
                              <td className="px-3 py-2 text-[var(--koda-text)] break-all select-all">
                                {item.key}
                              </td>
                              <td className="px-3 py-2">
                                <span className="px-1.5 py-0.5 rounded bg-[#1e2029] text-[var(--koda-text)] text-[10px] uppercase">
                                  {item.type}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-[var(--koda-text-muted)] truncate max-w-[140px]">
                                {item.prefix}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold text-[var(--koda-accent-hover)] whitespace-nowrap">
                                {formatBytes(item.bytes)}
                                {item.bytes != null && (
                                  <span className="block text-[10px] text-zinc-500 font-normal">
                                    {item.bytes.toLocaleString()} B
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : selectedSection === 'Functions (Lua)' ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider flex items-center gap-2">
                      <span>Redis 7+ Lua Functions &amp; Libraries</span>
                      {functionStats &&
                        Object.entries(functionStats.engines).map(([eng, st]) => (
                          <span
                            key={eng}
                            className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 font-mono text-[10px] normal-case"
                          >
                            {eng}: {st.librariesCount} libs · {st.functionsCount} funcs
                          </span>
                        ))}
                    </h4>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      Inspected via <span className="font-mono text-[var(--koda-text-muted)]">FUNCTION LIST WITHCODE</span> &amp;{' '}
                      <span className="font-mono text-[var(--koda-text-muted)]">FUNCTION STATS</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative w-48">
                      <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-2.5 top-1.5" />
                      <input
                        type="text"
                        placeholder="Filter libraries/funcs..."
                        value={functionFilter}
                        onChange={(e) => setFunctionFilter(e.target.value)}
                        className="w-full bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] focus:border-[var(--koda-accent)] pl-8 pr-2.5 py-1 text-xs text-white rounded-lg outline-none font-mono"
                      />
                    </div>
                    {!isReadOnly ? (
                      <button
                        type="button"
                        onClick={() => setShowLoadFunctionForm((v) => !v)}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--koda-accent)]/20 hover:bg-[var(--koda-accent)]/30 text-[var(--koda-accent-hover)] border border-[var(--koda-accent)]/30 text-xs font-medium cursor-pointer transition-colors"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{showLoadFunctionForm ? 'Cancel Load' : 'Load Library'}</span>
                      </button>
                    ) : (
                      <span className="px-2 py-1 rounded bg-zinc-800/80 text-[var(--koda-text-muted)] text-[10px] font-mono border border-zinc-700/60">
                        Read-Only
                      </span>
                    )}
                  </div>
                </div>

                {functionStats?.runningScript && (
                  <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-mono">
                    Running script: {functionStats.runningScript}
                  </div>
                )}

                {showLoadFunctionForm && !isReadOnly && (
                  <form
                    onSubmit={handleLoadFunctionLibrary}
                    className="rounded-lg border border-[var(--koda-accent)]/30 bg-[var(--koda-surface-alt)] p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--koda-text)]">
                        Load Lua Library (<span className="font-mono text-[var(--koda-accent-hover)]">FUNCTION LOAD</span>)
                      </span>
                      <label className="flex items-center gap-1.5 text-[11px] text-[var(--koda-text)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={loadFunctionReplace}
                          onChange={(e) => setLoadFunctionReplace(e.target.checked)}
                          className="rounded"
                        />
                        <span className="font-mono">REPLACE</span>
                      </label>
                    </div>
                    <textarea
                      rows={6}
                      value={loadFunctionCode}
                      onChange={(e) => setLoadFunctionCode(e.target.value)}
                      placeholder="#!lua name=mylib&#10;redis.register_function('myfunc', function(keys, args) return 'ok' end)"
                      className="w-full bg-[#0d0e12] border border-[var(--koda-border)] focus:border-[var(--koda-accent)] rounded-lg p-2.5 text-xs text-[var(--koda-text)] font-mono outline-none resize-y"
                      spellCheck={false}
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowLoadFunctionForm(false)}
                        className="px-3 py-1 rounded text-xs text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isLoadingFunction}
                        className="flex items-center gap-1.5 px-3 py-1 rounded bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{isLoadingFunction ? 'Loading...' : 'Execute FUNCTION LOAD'}</span>
                      </button>
                    </div>
                  </form>
                )}

                {functionsError ? (
                  <div className="p-3 rounded-lg bg-rose-950/30 border border-rose-500/30 text-rose-200 text-xs flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">Unable to load Redis Functions</div>
                      <div className="text-[11px] text-rose-300/80 font-mono mt-0.5">{functionsError}</div>
                      <div className="text-[11px] text-[var(--koda-text-muted)] mt-1">
                        Requires Redis 7.0+ / Valkey with Functions support.
                      </div>
                    </div>
                  </div>
                ) : functionsLoading && functionLibraries.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500 font-mono">
                    Loading Lua function libraries...
                  </div>
                ) : (() => {
                  const q = functionFilter.trim().toLowerCase();
                  const filteredLibs = functionLibraries.filter((lib) =>
                    q
                      ? lib.libraryName.toLowerCase().includes(q) ||
                        lib.functions.some((f) => f.name.toLowerCase().includes(q))
                      : true
                  );
                  if (filteredLibs.length === 0) {
                    return (
                      <div className="py-10 text-center text-xs text-zinc-500 border border-[var(--koda-border)] rounded-lg bg-[var(--koda-surface-alt)]">
                        {functionLibraries.length === 0
                          ? 'No Lua function libraries registered on this server.'
                          : `No libraries matching "${functionFilter}".`}
                      </div>
                    );
                  }
                  const activeLib =
                    filteredLibs.find((l) => l.libraryName === selectedLibraryName) || filteredLibs[0];
                  return (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="space-y-1.5">
                        {filteredLibs.map((lib) => {
                          const isSelected = activeLib?.libraryName === lib.libraryName;
                          return (
                            <div
                              key={lib.libraryName}
                              onClick={() => setSelectedLibraryName(lib.libraryName)}
                              className={`p-2.5 rounded-lg border cursor-pointer transition-colors ${
                                isSelected
                                  ? 'border-[var(--koda-accent)]/50 bg-[var(--koda-accent-hover)]/10'
                                  : 'border-[var(--koda-border)] bg-[var(--koda-surface-alt)] hover:bg-[#181922]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-xs font-semibold text-[var(--koda-text)] truncate">
                                  {lib.libraryName}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-[#1e2029] text-[10px] font-mono text-purple-300 shrink-0">
                                  {lib.engine}
                                </span>
                              </div>
                              <div className="flex items-center justify-between mt-1.5 text-[10px] text-[var(--koda-text-muted)] font-mono">
                                <span>{lib.functions.length} function(s)</span>
                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    disabled={deletingLibrary === lib.libraryName}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteFunctionLibrary(lib.libraryName);
                                    }}
                                    className="text-zinc-500 hover:text-rose-400 p-0.5 cursor-pointer disabled:opacity-40"
                                    title={`Delete library ${lib.libraryName}`}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {activeLib && (
                        <div className="md:col-span-2 space-y-3">
                          <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-3 space-y-2">
                            <div className="text-xs font-semibold text-[var(--koda-text)] flex items-center justify-between">
                              <span className="font-mono">{activeLib.libraryName} — Registered Functions</span>
                              <span className="text-[10px] text-zinc-500 font-mono">
                                {activeLib.functions.length} total
                              </span>
                            </div>
                            {activeLib.functions.length === 0 ? (
                              <div className="text-[11px] text-zinc-500">No functions listed.</div>
                            ) : (
                              <div className="divide-y divide-[#1e2029]">
                                {activeLib.functions.map((fn) => (
                                  <div key={fn.name} className="py-1.5 flex items-start justify-between gap-2">
                                    <div>
                                      <div className="font-mono text-xs text-emerald-300 font-semibold">
                                        {fn.name}
                                      </div>
                                      {fn.description && (
                                        <div className="text-[11px] text-[var(--koda-text-muted)] mt-0.5">{fn.description}</div>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap gap-1 justify-end">
                                      {fn.flags.map((fl) => (
                                        <span
                                          key={fl}
                                          className="px-1.5 py-0.5 rounded bg-[var(--koda-accent-hover)]/15 text-[var(--koda-accent-hover)] border border-[var(--koda-accent)]/30 font-mono text-[10px]"
                                        >
                                          {fl}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] overflow-hidden">
                            <div className="px-3 py-2 border-b border-[var(--koda-border)] bg-[#16171f] flex items-center justify-between">
                              <span className="text-[11px] font-semibold text-[var(--koda-text)] font-mono">
                                Library Source Code (WITHCODE)
                              </span>
                              {activeLib.libraryCode && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(activeLib.libraryCode);
                                    alertSuccess('Library code copied to clipboard.');
                                  }}
                                  className="text-[10px] text-[var(--koda-accent)] hover:text-[var(--koda-accent-hover)] font-medium cursor-pointer"
                                >
                                  Copy Code
                                </button>
                              )}
                            </div>
                            <pre className="p-3 text-[11px] font-mono text-[var(--koda-text)] overflow-x-auto max-h-72 whitespace-pre-wrap break-words">
                              {activeLib.libraryCode || '-- (no source code returned)'}
                            </pre>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : (
              /* Specific Section Key-Value Table */
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider">
                    {selectedSection} Properties
                  </h4>
                  <div className="relative w-64">
                    <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      placeholder="Filter properties..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] focus:border-[var(--koda-accent)] pl-8 pr-2.5 py-1 text-xs text-white rounded-lg outline-none font-mono"
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#16171f] border-b border-[var(--koda-border)] text-[var(--koda-text-muted)] font-semibold">
                      <tr>
                        <th className="px-4 py-2 w-1/3">Property</th>
                        <th className="px-4 py-2">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1e2029] font-mono">
                      {Object.entries(infoMap[selectedSection] || {})
                        .filter(([k, v]) =>
                          searchQuery ? k.toLowerCase().includes(searchQuery.toLowerCase()) || v.toLowerCase().includes(searchQuery.toLowerCase()) : true
                        )
                        .map(([k, v]) => (
                          <tr key={k} className="hover:bg-[#181922] transition-colors">
                            <td className="px-4 py-2 text-[var(--koda-text-muted)] select-all">{k}</td>
                            <td className="px-4 py-2 text-[var(--koda-text)] font-semibold select-all break-all">{v}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

