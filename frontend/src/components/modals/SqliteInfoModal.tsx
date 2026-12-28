import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Database,
  RefreshCw,
  HardDrive,
  Sliders,
  Lock,
  Check,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';
import { sqliteQuoteIdentifier } from '../../utils/sqliteSql';

interface SqliteInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  connectionName: string;
  database?: string;
  isReadOnly?: boolean;
}

interface SqlitePragmaState {
  sqliteVersion: string;
  filePath: string;
  pageSize: number | null;
  pageCount: number | null;
  freelistCount: number | null;
  encoding: string;
  journalMode: string;
  synchronous: string;
  foreignKeys: string;
  cacheSize: string;
  tempStore: string;
  autoVacuum: string;
  userVersion: string;
  applicationId: string;
}

const JOURNAL_MODES = ['DELETE', 'TRUNCATE', 'PERSIST', 'MEMORY', 'WAL', 'OFF'] as const;

const SYNCHRONOUS_OPTIONS = [
  { value: '0', label: '0 — OFF' },
  { value: '1', label: '1 — NORMAL' },
  { value: '2', label: '2 — FULL' },
  { value: '3', label: '3 — EXTRA' },
] as const;

const FOREIGN_KEYS_OPTIONS = [
  { value: '0', label: '0 — OFF' },
  { value: '1', label: '1 — ON' },
] as const;

const TEMP_STORE_OPTIONS = [
  { value: '0', label: '0 — DEFAULT' },
  { value: '1', label: '1 — FILE' },
  { value: '2', label: '2 — MEMORY' },
] as const;

const AUTO_VACUUM_OPTIONS = [
  { value: '0', label: '0 — NONE' },
  { value: '1', label: '1 — FULL' },
  { value: '2', label: '2 — INCREMENTAL' },
] as const;

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || Number.isNaN(bytes) || bytes < 0) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function firstScalar(res: any): string {
  const val = res?.rows?.[0]?.[0];
  return val == null ? '' : String(val);
}

function firstInt(res: any): number | null {
  const raw = firstScalar(res);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export const SqliteInfoModal: React.FC<SqliteInfoModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  connectionName,
  database = 'main',
  isReadOnly = false,
}) => {
  const targetDb = database || 'main';
  const qDb = sqliteQuoteIdentifier(targetDb);

  const [loading, setLoading] = useState(false);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<SqlitePragmaState>({
    sqliteVersion: '',
    filePath: '',
    pageSize: null,
    pageCount: null,
    freelistCount: null,
    encoding: '',
    journalMode: '',
    synchronous: '',
    foreignKeys: '',
    cacheSize: '',
    tempStore: '',
    autoVacuum: '',
    userVersion: '',
    applicationId: '',
  });

  // Editable draft values
  const [draftJournalMode, setDraftJournalMode] = useState('');
  const [draftSynchronous, setDraftSynchronous] = useState('');
  const [draftForeignKeys, setDraftForeignKeys] = useState('');
  const [draftCacheSize, setDraftCacheSize] = useState('');
  const [draftTempStore, setDraftTempStore] = useState('');
  const [draftAutoVacuum, setDraftAutoVacuum] = useState('');
  const [draftUserVersion, setDraftUserVersion] = useState('');
  const [draftApplicationId, setDraftApplicationId] = useState('');

  const execSql = useCallback(
    async (sql: string) => {
      return QueryService.ExecuteQuery({
        executionId: `sqlite-info-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        connectionId,
        database: targetDb,
        schema: targetDb,
        sql,
        limit: 200,
        offset: 0,
        skipHistory: true,
      } as any);
    },
    [connectionId, targetDb]
  );

  const loadAll = useCallback(async () => {
    if (!isOpen || !connectionId) return;
    setLoading(true);
    setError(null);

    try {
      const [
        versionRes,
        dbListRes,
        pageSizeRes,
        pageCountRes,
        freelistRes,
        encodingRes,
        journalRes,
        syncRes,
        fkRes,
        cacheRes,
        tempStoreRes,
        autoVacRes,
        userVerRes,
        appIdRes,
      ] = await Promise.allSettled([
        execSql('SELECT sqlite_version();'),
        execSql('PRAGMA database_list;'),
        execSql(`PRAGMA ${qDb}.page_size;`),
        execSql(`PRAGMA ${qDb}.page_count;`),
        execSql(`PRAGMA ${qDb}.freelist_count;`),
        execSql('PRAGMA encoding;'),
        execSql(`PRAGMA ${qDb}.journal_mode;`),
        execSql(`PRAGMA ${qDb}.synchronous;`),
        execSql('PRAGMA foreign_keys;'),
        execSql(`PRAGMA ${qDb}.cache_size;`),
        execSql('PRAGMA temp_store;'),
        execSql(`PRAGMA ${qDb}.auto_vacuum;`),
        execSql(`PRAGMA ${qDb}.user_version;`),
        execSql(`PRAGMA ${qDb}.application_id;`),
      ]);

      let filePath = '';
      if (dbListRes.status === 'fulfilled' && dbListRes.value?.rows) {
        const match = dbListRes.value.rows.find(
          (r: any[] | null) => String(r?.[1] ?? '').toLowerCase() === targetDb.toLowerCase()
        );
        if (match) {
          filePath = match[2] ? String(match[2]) : ':memory:';
        }
      }

      const next: SqlitePragmaState = {
        sqliteVersion: versionRes.status === 'fulfilled' ? firstScalar(versionRes.value) : '',
        filePath,
        pageSize: pageSizeRes.status === 'fulfilled' ? firstInt(pageSizeRes.value) : null,
        pageCount: pageCountRes.status === 'fulfilled' ? firstInt(pageCountRes.value) : null,
        freelistCount: freelistRes.status === 'fulfilled' ? firstInt(freelistRes.value) : null,
        encoding: encodingRes.status === 'fulfilled' ? firstScalar(encodingRes.value) : '',
        journalMode:
          journalRes.status === 'fulfilled' ? firstScalar(journalRes.value).toUpperCase() : '',
        synchronous: syncRes.status === 'fulfilled' ? firstScalar(syncRes.value) : '',
        foreignKeys: fkRes.status === 'fulfilled' ? firstScalar(fkRes.value) : '',
        cacheSize: cacheRes.status === 'fulfilled' ? firstScalar(cacheRes.value) : '',
        tempStore: tempStoreRes.status === 'fulfilled' ? firstScalar(tempStoreRes.value) : '',
        autoVacuum: autoVacRes.status === 'fulfilled' ? firstScalar(autoVacRes.value) : '',
        userVersion: userVerRes.status === 'fulfilled' ? firstScalar(userVerRes.value) : '',
        applicationId: appIdRes.status === 'fulfilled' ? firstScalar(appIdRes.value) : '',
      };

      setInfo(next);
      setDraftJournalMode(next.journalMode);
      setDraftSynchronous(next.synchronous);
      setDraftForeignKeys(next.foreignKeys);
      setDraftCacheSize(next.cacheSize);
      setDraftTempStore(next.tempStore);
      setDraftAutoVacuum(next.autoVacuum);
      setDraftUserVersion(next.userVersion);
      setDraftApplicationId(next.applicationId);
    } catch (err: any) {
      setError(err?.message || 'Failed to inspect SQLite database PRAGMAs.');
    } finally {
      setLoading(false);
    }
  }, [isOpen, connectionId, execSql, qDb, targetDb]);

  useEffect(() => {
    if (isOpen) {
      loadAll();
    }
  }, [isOpen, loadAll]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const applyPragma = async (key: string, sql: string, label: string) => {
    if (isReadOnly) {
      alertError('This connection is read-only. PRAGMA changes are disabled.', 'Read-Only Connection');
      return;
    }
    setApplyingKey(key);
    try {
      const res = await execSql(sql);
      if (res?.error) {
        alertError(`Failed to update ${label}: ${res.error}`, 'PRAGMA Error');
        return;
      }
      alertSuccess(`Updated ${label}.`, 'PRAGMA Updated');
      await loadAll();
    } catch (err: any) {
      alertError(`Failed to update ${label}: ${err?.message || err}`, 'PRAGMA Error');
    } finally {
      setApplyingKey(null);
    }
  };

  const handleApplyIntPragma = (
    key: string,
    pragmaName: string,
    rawVal: string,
    scoped: boolean
  ) => {
    const trimmed = rawVal.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      alertError(`${pragmaName} must be an integer.`, 'Invalid Value');
      return;
    }
    const target = scoped ? `${qDb}.${pragmaName}` : pragmaName;
    applyPragma(key, `PRAGMA ${target} = ${trimmed};`, `${pragmaName} = ${trimmed}`);
  };

  const handleRunVacuum = async () => {
    if (isReadOnly) return;
    const confirmed = await confirmDialog({
      title: 'Run VACUUM',
      message: `Run VACUUM on "${targetDb}"? This rewrites the database file to reclaim free pages and apply auto_vacuum changes.`,
      confirmLabel: 'Run VACUUM',
    });
    if (!confirmed) return;

    const sql = targetDb === 'main' ? 'VACUUM;' : `VACUUM ${qDb};`;
    await applyPragma('vacuum', sql, `VACUUM (${targetDb})`);
  };

  if (!isOpen) return null;

  const totalBytes =
    info.pageSize != null && info.pageCount != null ? info.pageSize * info.pageCount : null;
  const freeBytes =
    info.pageSize != null && info.freelistCount != null ? info.pageSize * info.freelistCount : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl bg-[#181a20] border border-[#2b2d36] shadow-2xl overflow-hidden text-[var(--koda-text)]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--koda-border)] bg-[#1e2028]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-400">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">
                  SQLite Info &amp; PRAGMAs
                </h2>
                <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-[var(--koda-elevated)] text-[var(--koda-text)] border border-[#353844]">
                  {targetDb}
                </span>
                {isReadOnly && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    <Lock className="w-2.5 h-2.5" />
                    Read-Only
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--koda-text-muted)] truncate">{connectionName}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAll}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--koda-elevated)] hover:bg-[#2f323d] text-[var(--koda-text)] border border-[#343744] disabled:opacity-50 transition-colors cursor-pointer"
              title="Refresh PRAGMAs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-elevated)] transition-colors cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {isReadOnly && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-200 text-xs">
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Connection is read-only. You can inspect database statistics and PRAGMA values, but
                PRAGMA writes are disabled.
              </span>
            </div>
          )}

          {/* Storage & File Overview */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--koda-text-muted)]">
              <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
              <span>Database Overview</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-lg bg-[#1e2028] border border-[#2b2d36]">
                <div className="text-[11px] text-[var(--koda-text-muted)]">SQLite Version</div>
                <div className="mt-1 text-sm font-mono font-semibold text-white">
                  {info.sqliteVersion || (loading ? '...' : 'N/A')}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#1e2028] border border-[#2b2d36]">
                <div className="text-[11px] text-[var(--koda-text-muted)]">Estimated Size</div>
                <div className="mt-1 text-sm font-mono font-semibold text-cyan-300">
                  {formatBytes(totalBytes)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#1e2028] border border-[#2b2d36]">
                <div className="text-[11px] text-[var(--koda-text-muted)]">Page Size / Count</div>
                <div className="mt-1 text-sm font-mono font-semibold text-white">
                  {info.pageSize != null ? `${info.pageSize} B` : 'N/A'} /{' '}
                  {info.pageCount != null ? info.pageCount.toLocaleString() : 'N/A'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#1e2028] border border-[#2b2d36]">
                <div className="text-[11px] text-[var(--koda-text-muted)]">Freelist Pages</div>
                <div className="mt-1 text-sm font-mono font-semibold text-amber-300">
                  {info.freelistCount != null
                    ? `${info.freelistCount.toLocaleString()} (${formatBytes(freeBytes)})`
                    : 'N/A'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="sm:col-span-2 p-2.5 rounded-lg bg-[#1e2028] border border-[#2b2d36] flex items-center justify-between gap-2">
                <span className="text-[var(--koda-text-muted)] shrink-0">File Path</span>
                <span
                  className="font-mono text-[var(--koda-text)] truncate text-right"
                  title={info.filePath || 'N/A'}
                >
                  {info.filePath || (loading ? '...' : 'N/A')}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#1e2028] border border-[#2b2d36] flex items-center justify-between gap-2">
                <span className="text-[var(--koda-text-muted)]">Encoding</span>
                <span className="font-mono text-[var(--koda-text)]">
                  {info.encoding || (loading ? '...' : 'N/A')}
                </span>
              </div>
            </div>
          </section>

          {/* PRAGMA Editor */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--koda-text-muted)]">
                <Sliders className="w-3.5 h-3.5 text-emerald-400" />
                <span>PRAGMA Inspector &amp; Editor</span>
              </div>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={handleRunVacuum}
                  disabled={applyingKey !== null}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[var(--koda-elevated)] hover:bg-[#2f323d] text-amber-300 border border-[#343744] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {applyingKey === 'vacuum' ? 'Running VACUUM...' : 'Run VACUUM'}
                </button>
              )}
            </div>

            <div className="rounded-lg border border-[#2b2d36] bg-[#1e2028] divide-y divide-[#272932]">
              {/* journal_mode */}
              <PragmaSelectRow
                name="journal_mode"
                description="Controls how transactions are logged (WAL recommended for concurrency)."
                value={draftJournalMode}
                originalValue={info.journalMode}
                options={JOURNAL_MODES.map((m) => ({ value: m, label: m }))}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'journal_mode'}
                onChange={setDraftJournalMode}
                onApply={() => {
                  if (!JOURNAL_MODES.includes(draftJournalMode as any)) return;
                  applyPragma(
                    'journal_mode',
                    `PRAGMA ${qDb}.journal_mode = ${draftJournalMode};`,
                    `journal_mode = ${draftJournalMode}`
                  );
                }}
              />

              {/* synchronous */}
              <PragmaSelectRow
                name="synchronous"
                description="Disk sync durability level (NORMAL is typical with WAL; FULL for max safety)."
                value={draftSynchronous}
                originalValue={info.synchronous}
                options={[...SYNCHRONOUS_OPTIONS]}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'synchronous'}
                onChange={setDraftSynchronous}
                onApply={() =>
                  applyPragma(
                    'synchronous',
                    `PRAGMA ${qDb}.synchronous = ${draftSynchronous};`,
                    `synchronous = ${draftSynchronous}`
                  )
                }
              />

              {/* foreign_keys */}
              <PragmaSelectRow
                name="foreign_keys"
                description="Enforces foreign key constraints on this connection."
                value={draftForeignKeys}
                originalValue={info.foreignKeys}
                options={[...FOREIGN_KEYS_OPTIONS]}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'foreign_keys'}
                onChange={setDraftForeignKeys}
                onApply={() =>
                  applyPragma(
                    'foreign_keys',
                    `PRAGMA foreign_keys = ${draftForeignKeys};`,
                    `foreign_keys = ${draftForeignKeys}`
                  )
                }
              />

              {/* cache_size */}
              <PragmaInputRow
                name="cache_size"
                description="Page cache size (positive = pages, negative = KiB, e.g. -2000 for 2 MB)."
                value={draftCacheSize}
                originalValue={info.cacheSize}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'cache_size'}
                onChange={setDraftCacheSize}
                onApply={() => handleApplyIntPragma('cache_size', 'cache_size', draftCacheSize, true)}
              />

              {/* temp_store */}
              <PragmaSelectRow
                name="temp_store"
                description="Where temporary tables and indices are stored."
                value={draftTempStore}
                originalValue={info.tempStore}
                options={[...TEMP_STORE_OPTIONS]}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'temp_store'}
                onChange={setDraftTempStore}
                onApply={() =>
                  applyPragma(
                    'temp_store',
                    `PRAGMA temp_store = ${draftTempStore};`,
                    `temp_store = ${draftTempStore}`
                  )
                }
              />

              {/* auto_vacuum */}
              <PragmaSelectRow
                name="auto_vacuum"
                description="Space reclamation mode (changing on an existing DB requires VACUUM)."
                value={draftAutoVacuum}
                originalValue={info.autoVacuum}
                options={[...AUTO_VACUUM_OPTIONS]}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'auto_vacuum'}
                onChange={setDraftAutoVacuum}
                onApply={() =>
                  applyPragma(
                    'auto_vacuum',
                    `PRAGMA ${qDb}.auto_vacuum = ${draftAutoVacuum};`,
                    `auto_vacuum = ${draftAutoVacuum}`
                  )
                }
              />

              {/* user_version */}
              <PragmaInputRow
                name="user_version"
                description="32-bit integer stored in database header for application schema versioning."
                value={draftUserVersion}
                originalValue={info.userVersion}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'user_version'}
                onChange={setDraftUserVersion}
                onApply={() =>
                  handleApplyIntPragma('user_version', 'user_version', draftUserVersion, true)
                }
              />

              {/* application_id */}
              <PragmaInputRow
                name="application_id"
                description="32-bit integer stored in database header to identify the application."
                value={draftApplicationId}
                originalValue={info.applicationId}
                disabled={isReadOnly || loading}
                applying={applyingKey === 'application_id'}
                onChange={setDraftApplicationId}
                onApply={() =>
                  handleApplyIntPragma('application_id', 'application_id', draftApplicationId, true)
                }
              />
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-5 py-3 border-t border-[var(--koda-border)] bg-[#1e2028]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--koda-elevated)] hover:bg-[#2f323d] text-[var(--koda-text)] border border-[#343744] transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

interface PragmaSelectRowProps {
  name: string;
  description: string;
  value: string;
  originalValue: string;
  options: { value: string; label: string }[];
  disabled: boolean;
  applying: boolean;
  onChange: (val: string) => void;
  onApply: () => void;
}

const PragmaSelectRow: React.FC<PragmaSelectRowProps> = ({
  name,
  description,
  value,
  originalValue,
  options,
  disabled,
  applying,
  onChange,
  onApply,
}) => {
  const isDirty = value !== originalValue && value !== '';
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-white">{name}</span>
          {originalValue && (
            <span className="text-[10px] font-mono text-[var(--koda-text-muted)]">
              current: {originalValue}
            </span>
          )}
        </div>
        <p className="text-[11px] text-[var(--koda-text-muted)] mt-0.5">{description}</p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled || applying}
          className="h-7 px-2 rounded bg-[#14161b] border border-[#343744] text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none disabled:opacity-50"
        >
          {value && !options.some((o) => o.value === value) && (
            <option value={value}>{value}</option>
          )}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onApply}
          disabled={disabled || applying || !isDirty}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white disabled:bg-[var(--koda-elevated)] disabled:text-zinc-500 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          {applying ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
          <span>Apply</span>
        </button>
      </div>
    </div>
  );
};

interface PragmaInputRowProps {
  name: string;
  description: string;
  value: string;
  originalValue: string;
  disabled: boolean;
  applying: boolean;
  onChange: (val: string) => void;
  onApply: () => void;
}

const PragmaInputRow: React.FC<PragmaInputRowProps> = ({
  name,
  description,
  value,
  originalValue,
  disabled,
  applying,
  onChange,
  onApply,
}) => {
  const isDirty = value.trim() !== originalValue.trim() && value.trim() !== '';
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-white">{name}</span>
          {originalValue !== '' && (
            <span className="text-[10px] font-mono text-[var(--koda-text-muted)]">
              current: {originalValue}
            </span>
          )}
        </div>
        <p className="text-[11px] text-[var(--koda-text-muted)] mt-0.5">{description}</p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled || applying}
          className="w-28 h-7 px-2 rounded bg-[#14161b] border border-[#343744] text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          onClick={onApply}
          disabled={disabled || applying || !isDirty}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white disabled:bg-[var(--koda-elevated)] disabled:text-zinc-500 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          {applying ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
          <span>Apply</span>
        </button>
      </div>
    </div>
  );
};
