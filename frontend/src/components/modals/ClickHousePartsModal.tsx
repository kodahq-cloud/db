import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as QueryService from '../../../bindings/github.com/kodahq-cloud/db/internal/services/queryservice';
import {
  X,
  HardDrive,
  RefreshCw,
  Layers,
  Database,
  Columns,
  Archive,
  Zap,
  Unlink,
  Link2,
  Trash2,
  Search,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

export interface ClickHousePartsModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  table: string;
  isReadOnly?: boolean;
}

interface PartRow {
  partition: string;
  partitionId: string;
  name: string;
  rows: number;
  bytesOnDisk: number;
  compressedBytes: number;
  uncompressedBytes: number;
  compressionRatio: number;
  active: boolean;
  engine: string;
  minTime: string;
  maxTime: string;
}

interface PartitionSummary {
  partition: string;
  partitionId: string;
  activeParts: number;
  inactiveParts: number;
  totalRows: number;
  bytesOnDisk: number;
  compressedBytes: number;
  uncompressedBytes: number;
  compressionRatio: number;
  engine: string;
}

interface DetachedPartRow {
  partitionId: string;
  name: string;
  disk: string;
  reason: string;
  bytesOnDisk: number;
}

interface ColumnCompressionRow {
  column: string;
  type: string;
  compressedBytes: number;
  uncompressedBytes: number;
  compressionRatio: number;
}

type ActiveTab = 'partitions' | 'parts' | 'detached' | 'columns';

const escapeChString = (val: string): string =>
  val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const quoteChIdent = (ident: string): string =>
  `\`${ident.replace(/`/g, '``')}\``;

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(2)} ${units[idx]}`;
};

const formatNumber = (n: number): string =>
  Number.isFinite(n) ? n.toLocaleString() : '0';

const toNum = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

export const ClickHousePartsModal: React.FC<ClickHousePartsModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  table,
  isReadOnly = false,
}) => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('partitions');
  const [parts, setParts] = useState<PartRow[]>([]);
  const [detachedParts, setDetachedParts] = useState<DetachedPartRow[]>([]);
  const [columnStats, setColumnStats] = useState<ColumnCompressionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showInactiveParts, setShowInactiveParts] = useState(false);

  const effectiveDb = database || 'default';
  const qualifiedTable = `${quoteChIdent(effectiveDb)}.${quoteChIdent(table)}`;

  const runQuery = useCallback(
    async (sql: string, limit = 1000) => {
      const res: any = await QueryService.ExecuteQuery({
        executionId: `ch-parts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        skipHistory: true,
        connectionId,
        database: effectiveDb,
        schema: '',
        sql,
        limit,
        offset: 0,
        timeoutSeconds: 30,
      } as any);
      if (res?.error) {
        throw new Error(res.error);
      }
      return (res?.rows || []) as any[][];
    },
    [connectionId, effectiveDb]
  );

  const loadData = useCallback(async () => {
    if (!isOpen || !connectionId || !table) return;
    setLoading(true);
    setError(null);

    const dbEsc = escapeChString(effectiveDb);
    const tblEsc = escapeChString(table);

    const partsSql = `
      SELECT
        toString(partition) AS partition,
        toString(partition_id) AS partition_id,
        name,
        rows,
        bytes_on_disk,
        data_compressed_bytes,
        data_uncompressed_bytes,
        CASE
          WHEN data_compressed_bytes > 0 THEN round(data_uncompressed_bytes / data_compressed_bytes, 2)
          ELSE 0
        END AS compression_ratio,
        active,
        engine,
        toString(min_time) AS min_time,
        toString(max_time) AS max_time
      FROM system.parts
      WHERE database = '${dbEsc}' AND table = '${tblEsc}'
      ORDER BY partition_id DESC, active DESC, name ASC
      LIMIT 1000
    `.trim();

    const detachedSql = `
      SELECT
        toString(partition_id) AS partition_id,
        name,
        disk,
        reason,
        bytes_on_disk
      FROM system.detached_parts
      WHERE database = '${dbEsc}' AND table = '${tblEsc}'
      ORDER BY partition_id DESC, name ASC
      LIMIT 500
    `.trim();

    const columnsSql = `
      SELECT
        column,
        any(type) AS column_type,
        sum(column_data_compressed_bytes) AS compressed_bytes,
        sum(column_data_uncompressed_bytes) AS uncompressed_bytes,
        CASE
          WHEN sum(column_data_compressed_bytes) > 0
          THEN round(sum(column_data_uncompressed_bytes) / sum(column_data_compressed_bytes), 2)
          ELSE 0
        END AS compression_ratio
      FROM system.parts_columns
      WHERE database = '${dbEsc}' AND table = '${tblEsc}' AND active = 1
      GROUP BY column
      ORDER BY compressed_bytes DESC
      LIMIT 500
    `.trim();

    try {
      const [partsRes, detachedRes, colsRes] = await Promise.allSettled([
        runQuery(partsSql, 1000),
        runQuery(detachedSql, 500),
        runQuery(columnsSql, 500),
      ]);

      if (partsRes.status === 'rejected') {
        throw partsRes.reason;
      }

      const parsedParts: PartRow[] = partsRes.value.map((r) => ({
        partition: String(r[0] ?? ''),
        partitionId: String(r[1] ?? ''),
        name: String(r[2] ?? ''),
        rows: toNum(r[3]),
        bytesOnDisk: toNum(r[4]),
        compressedBytes: toNum(r[5]),
        uncompressedBytes: toNum(r[6]),
        compressionRatio: toNum(r[7]),
        active: toNum(r[8]) === 1 || r[8] === true,
        engine: String(r[9] ?? ''),
        minTime: String(r[10] ?? ''),
        maxTime: String(r[11] ?? ''),
      }));
      setParts(parsedParts);

      if (detachedRes.status === 'fulfilled') {
        setDetachedParts(
          detachedRes.value.map((r) => ({
            partitionId: String(r[0] ?? ''),
            name: String(r[1] ?? ''),
            disk: String(r[2] ?? ''),
            reason: String(r[3] ?? ''),
            bytesOnDisk: toNum(r[4]),
          }))
        );
      } else {
        setDetachedParts([]);
      }

      if (colsRes.status === 'fulfilled') {
        setColumnStats(
          colsRes.value.map((r) => ({
            column: String(r[0] ?? ''),
            type: String(r[1] ?? ''),
            compressedBytes: toNum(r[2]),
            uncompressedBytes: toNum(r[3]),
            compressionRatio: toNum(r[4]),
          }))
        );
      } else {
        setColumnStats([]);
      }
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setLoading(false);
    }
  }, [isOpen, connectionId, table, effectiveDb, runQuery]);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    loadData();
  }, [isOpen, loadData]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, busyAction, onClose]);

  const partitions = useMemo<PartitionSummary[]>(() => {
    const map = new Map<string, PartitionSummary>();
    for (const p of parts) {
      const key = p.partitionId || p.partition;
      let existing = map.get(key);
      if (!existing) {
        existing = {
          partition: p.partition,
          partitionId: p.partitionId,
          activeParts: 0,
          inactiveParts: 0,
          totalRows: 0,
          bytesOnDisk: 0,
          compressedBytes: 0,
          uncompressedBytes: 0,
          compressionRatio: 0,
          engine: p.engine,
        };
        map.set(key, existing);
      }
      if (p.active) {
        existing.activeParts += 1;
        existing.totalRows += p.rows;
        existing.bytesOnDisk += p.bytesOnDisk;
        existing.compressedBytes += p.compressedBytes;
        existing.uncompressedBytes += p.uncompressedBytes;
      } else {
        existing.inactiveParts += 1;
      }
    }
    const list = Array.from(map.values());
    for (const item of list) {
      item.compressionRatio =
        item.compressedBytes > 0
          ? Number((item.uncompressedBytes / item.compressedBytes).toFixed(2))
          : 0;
    }
    return list;
  }, [parts]);

  const totals = useMemo(() => {
    let activeParts = 0;
    let totalRows = 0;
    let bytesOnDisk = 0;
    let compressedBytes = 0;
    let uncompressedBytes = 0;
    for (const p of parts) {
      if (!p.active) continue;
      activeParts += 1;
      totalRows += p.rows;
      bytesOnDisk += p.bytesOnDisk;
      compressedBytes += p.compressedBytes;
      uncompressedBytes += p.uncompressedBytes;
    }
    const ratio =
      compressedBytes > 0 ? Number((uncompressedBytes / compressedBytes).toFixed(2)) : 0;
    return {
      partitionCount: partitions.length,
      activeParts,
      totalRows,
      bytesOnDisk,
      compressedBytes,
      uncompressedBytes,
      ratio,
    };
  }, [parts, partitions.length]);

  const filteredPartitions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return partitions;
    return partitions.filter(
      (p) =>
        p.partition.toLowerCase().includes(q) ||
        p.partitionId.toLowerCase().includes(q) ||
        p.engine.toLowerCase().includes(q)
    );
  }, [partitions, searchQuery]);

  const filteredParts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return parts.filter((p) => {
      if (!showInactiveParts && !p.active) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.partition.toLowerCase().includes(q) ||
        p.partitionId.toLowerCase().includes(q) ||
        p.engine.toLowerCase().includes(q)
      );
    });
  }, [parts, searchQuery, showInactiveParts]);

  const filteredDetached = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return detachedParts;
    return detachedParts.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.partitionId.toLowerCase().includes(q) ||
        d.reason.toLowerCase().includes(q)
    );
  }, [detachedParts, searchQuery]);

  const filteredColumns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return columnStats;
    return columnStats.filter(
      (c) =>
        c.column.toLowerCase().includes(q) || c.type.toLowerCase().includes(q)
    );
  }, [columnStats, searchQuery]);

  const maxColumnCompressed = useMemo(
    () => Math.max(1, ...columnStats.map((c) => c.compressedBytes)),
    [columnStats]
  );

  const executePartitionAction = async (
    actionName: string,
    sql: string,
    confirmMessage: string,
    isDanger = false
  ) => {
    if (isReadOnly) {
      alertError('Connection is read-only. Partition mutations are disabled.', 'Read-Only Mode');
      return;
    }

    const confirmed = await confirmDialog({
      title: actionName,
      message: confirmMessage,
      details: sql,
      confirmLabel: actionName,
      isDanger,
    });
    if (!confirmed) return;

    setBusyAction(actionName);
    try {
      await runQuery(sql, 100);
      alertSuccess(`${actionName} completed successfully.`, 'ClickHouse Partition Action');
      await loadData();
    } catch (err: any) {
      alertError(err?.message || String(err), `${actionName} Failed`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleOptimizePartition = (partitionId: string) => {
    const idEsc = escapeChString(partitionId);
    const sql = `OPTIMIZE TABLE ${qualifiedTable} PARTITION ID '${idEsc}' FINAL`;
    executePartitionAction(
      'Optimize Partition',
      sql,
      `Merge all parts in partition "${partitionId}" of ${effectiveDb}.${table} into a single part?`
    );
  };

  const handleOptimizeTable = () => {
    const sql = `OPTIMIZE TABLE ${qualifiedTable} FINAL`;
    executePartitionAction(
      'Optimize Table',
      sql,
      `Run OPTIMIZE TABLE ... FINAL on ${effectiveDb}.${table}? This can be I/O intensive on large tables.`
    );
  };

  const handleDetachPartition = (partitionId: string) => {
    const idEsc = escapeChString(partitionId);
    const sql = `ALTER TABLE ${qualifiedTable} DETACH PARTITION ID '${idEsc}'`;
    executePartitionAction(
      'Detach Partition',
      sql,
      `Detach partition "${partitionId}" from ${effectiveDb}.${table}? Data remains on disk in detached_parts and can be re-attached later.`
    );
  };

  const handleAttachPartition = (partitionId: string) => {
    const idEsc = escapeChString(partitionId);
    const sql = `ALTER TABLE ${qualifiedTable} ATTACH PARTITION ID '${idEsc}'`;
    executePartitionAction(
      'Attach Partition',
      sql,
      `Attach partition "${partitionId}" back to ${effectiveDb}.${table}?`
    );
  };

  const handleDropPartition = (partitionId: string) => {
    const idEsc = escapeChString(partitionId);
    const sql = `ALTER TABLE ${qualifiedTable} DROP PARTITION ID '${idEsc}'`;
    executePartitionAction(
      'Drop Partition',
      sql,
      `PERMANENTLY delete partition "${partitionId}" from ${effectiveDb}.${table}? This action cannot be undone.`,
      true
    );
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={() => !busyAction && onClose()}
    >
      <div
        className="w-full max-w-5xl max-h-[88vh] rounded-2xl border border-[var(--koda-border-strong)] bg-[var(--koda-surface)] shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col overflow-hidden text-xs text-[var(--koda-text)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--koda-border)] bg-[var(--koda-bg)] px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <HardDrive className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-sm text-[var(--koda-text)] truncate">
                  ClickHouse Partition &amp; Parts Manager
                </h3>
                {isReadOnly && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    <ShieldAlert className="h-3 w-3" />
                    Read-Only
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--koda-text-muted)] font-mono truncate">
                {effectiveDb}.{table}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isReadOnly && (
              <button
                onClick={handleOptimizeTable}
                disabled={loading || Boolean(busyAction)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 transition-colors"
                title="Run OPTIMIZE TABLE ... FINAL"
              >
                <Zap className="h-3.5 w-3.5" />
                Optimize Table
              </button>
            )}
            <button
              onClick={loadData}
              disabled={loading || Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-[#1d1f27] px-2.5 py-1.5 text-[11px] font-medium text-[var(--koda-text)] hover:bg-[#252833] disabled:opacity-50 transition-colors"
              title="Refresh parts & compression stats"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={onClose}
              disabled={Boolean(busyAction)}
              className="rounded-lg p-1.5 text-[var(--koda-text-muted)] hover:bg-[#252833] hover:text-[var(--koda-text)] disabled:opacity-50 transition-colors"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 border-b border-[var(--koda-border)] bg-[var(--koda-bg)] px-5 py-2.5 shrink-0">
          <div className="rounded-lg bg-[#1d1f27]/70 border border-[var(--koda-border)] px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Partitions</div>
            <div className="text-sm font-semibold text-[var(--koda-text)] font-mono">
              {formatNumber(totals.partitionCount)}
            </div>
          </div>
          <div className="rounded-lg bg-[#1d1f27]/70 border border-[var(--koda-border)] px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Active Parts</div>
            <div className="text-sm font-semibold text-[var(--koda-text)] font-mono">
              {formatNumber(totals.activeParts)}
            </div>
          </div>
          <div className="rounded-lg bg-[#1d1f27]/70 border border-[var(--koda-border)] px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Total Rows</div>
            <div className="text-sm font-semibold text-[var(--koda-text)] font-mono">
              {formatNumber(totals.totalRows)}
            </div>
          </div>
          <div className="rounded-lg bg-[#1d1f27]/70 border border-[var(--koda-border)] px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Disk Size</div>
            <div className="text-sm font-semibold text-[var(--koda-text)] font-mono">
              {formatBytes(totals.bytesOnDisk)}
            </div>
          </div>
          <div className="rounded-lg bg-[#1d1f27]/70 border border-[var(--koda-border)] px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Compression</div>
            <div className="text-sm font-semibold text-emerald-400 font-mono">
              {totals.ratio > 0 ? `${totals.ratio}x` : '—'}
              {totals.uncompressedBytes > 0 && (
                <span className="ml-1.5 text-[10px] font-normal text-zinc-500">
                  ({formatBytes(totals.compressedBytes)} / {formatBytes(totals.uncompressedBytes)})
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Tabs & Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]/70 px-5 py-2 shrink-0">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setActiveTab('partitions')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'partitions'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'text-[var(--koda-text-muted)] hover:bg-[#22242d] hover:text-[var(--koda-text)] border border-transparent'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Partitions ({partitions.length})
            </button>
            <button
              onClick={() => setActiveTab('parts')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'parts'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'text-[var(--koda-text-muted)] hover:bg-[#22242d] hover:text-[var(--koda-text)] border border-transparent'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              Parts ({parts.length})
            </button>
            <button
              onClick={() => setActiveTab('detached')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'detached'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'text-[var(--koda-text-muted)] hover:bg-[#22242d] hover:text-[var(--koda-text)] border border-transparent'
              }`}
            >
              <Archive className="h-3.5 w-3.5" />
              Detached ({detachedParts.length})
            </button>
            <button
              onClick={() => setActiveTab('columns')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'columns'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'text-[var(--koda-text-muted)] hover:bg-[#22242d] hover:text-[var(--koda-text)] border border-transparent'
              }`}
            >
              <Columns className="h-3.5 w-3.5" />
              Column Compression ({columnStats.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'parts' && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--koda-text-muted)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showInactiveParts}
                  onChange={(e) => setShowInactiveParts(e.target.checked)}
                  className="rounded border-zinc-600 bg-[#1d1f27] text-amber-500 focus:ring-0"
                />
                Show inactive
              </label>
            )}
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter..."
                className="w-48 rounded-lg border border-[var(--koda-border-strong)] bg-[#1d1f27] pl-8 pr-2.5 py-1 text-xs text-[var(--koda-text)] placeholder-zinc-500 focus:border-amber-500/50 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4">
          {busyAction && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Executing {busyAction}...</span>
            </div>
          )}

          {error && (
            <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-rose-300">
              <div className="font-semibold mb-1">Failed to load ClickHouse parts</div>
              <div className="font-mono text-[11px] break-all">{error}</div>
            </div>
          )}

          {loading && parts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-zinc-500 gap-2">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              <span>Querying system.parts &amp; system.parts_columns...</span>
            </div>
          ) : activeTab === 'partitions' ? (
            filteredPartitions.length === 0 ? (
              <div className="py-12 text-center text-zinc-500">
                No active or inactive partitions found for {effectiveDb}.{table}.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[var(--koda-border)]">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--koda-border)] bg-[var(--koda-bg)] text-[11px] text-[var(--koda-text-muted)] uppercase tracking-wider">
                      <th className="px-3 py-2 font-medium">Partition</th>
                      <th className="px-3 py-2 font-medium">ID</th>
                      <th className="px-3 py-2 font-medium text-right">Parts</th>
                      <th className="px-3 py-2 font-medium text-right">Rows</th>
                      <th className="px-3 py-2 font-medium text-right">Disk</th>
                      <th className="px-3 py-2 font-medium text-right">Compressed / Uncomp.</th>
                      <th className="px-3 py-2 font-medium text-right">Ratio</th>
                      <th className="px-3 py-2 font-medium">Engine</th>
                      {!isReadOnly && (
                        <th className="px-3 py-2 font-medium text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#23252f]">
                    {filteredPartitions.map((p) => (
                      <tr key={p.partitionId || p.partition} className="hover:bg-[var(--koda-elevated)]">
                        <td className="px-3 py-2 font-mono text-[var(--koda-text)]">{p.partition || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text-muted)]">{p.partitionId}</td>
                        <td className="px-3 py-2 text-right font-mono">
                          <span className="text-[var(--koda-text)]">{p.activeParts}</span>
                          {p.inactiveParts > 0 && (
                            <span className="text-zinc-500 ml-1">(+{p.inactiveParts})</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text)]">
                          {formatNumber(p.totalRows)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text)]">
                          {formatBytes(p.bytesOnDisk)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text-muted)]">
                          {formatBytes(p.compressedBytes)} / {formatBytes(p.uncompressedBytes)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-400">
                          {p.compressionRatio > 0 ? `${p.compressionRatio}x` : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text-muted)]">{p.engine}</td>
                        {!isReadOnly && (
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={() => handleOptimizePartition(p.partitionId)}
                                disabled={Boolean(busyAction)}
                                className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                                title={`OPTIMIZE TABLE ... PARTITION ID '${p.partitionId}' FINAL`}
                              >
                                <Zap className="h-3 w-3" />
                                Optimize
                              </button>
                              <button
                                onClick={() => handleDetachPartition(p.partitionId)}
                                disabled={Boolean(busyAction)}
                                className="inline-flex items-center gap-1 rounded border border-[#2e313d] bg-[#22242e] px-2 py-1 text-[11px] text-[var(--koda-text)] hover:bg-[#2a2d3a] disabled:opacity-50"
                                title={`DETACH PARTITION ID '${p.partitionId}'`}
                              >
                                <Unlink className="h-3 w-3" />
                                Detach
                              </button>
                              <button
                                onClick={() => handleDropPartition(p.partitionId)}
                                disabled={Boolean(busyAction)}
                                className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                                title={`DROP PARTITION ID '${p.partitionId}'`}
                              >
                                <Trash2 className="h-3 w-3" />
                                Drop
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : activeTab === 'parts' ? (
            filteredParts.length === 0 ? (
              <div className="py-12 text-center text-zinc-500">
                No parts match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[var(--koda-border)]">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--koda-border)] bg-[var(--koda-bg)] text-[11px] text-[var(--koda-text-muted)] uppercase tracking-wider">
                      <th className="px-3 py-2 font-medium">Part Name</th>
                      <th className="px-3 py-2 font-medium">Partition</th>
                      <th className="px-3 py-2 font-medium text-center">Active</th>
                      <th className="px-3 py-2 font-medium text-right">Rows</th>
                      <th className="px-3 py-2 font-medium text-right">Disk</th>
                      <th className="px-3 py-2 font-medium text-right">Compressed</th>
                      <th className="px-3 py-2 font-medium text-right">Uncompressed</th>
                      <th className="px-3 py-2 font-medium text-right">Ratio</th>
                      <th className="px-3 py-2 font-medium">Engine</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#23252f]">
                    {filteredParts.map((p) => (
                      <tr key={p.name} className="hover:bg-[var(--koda-elevated)]">
                        <td className="px-3 py-2 font-mono text-[var(--koda-text)]">{p.name}</td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text-muted)]">{p.partition || p.partitionId}</td>
                        <td className="px-3 py-2 text-center">
                          <span
                            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              p.active
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : 'bg-zinc-700/40 text-[var(--koda-text-muted)] border border-zinc-600/30'
                            }`}
                          >
                            {p.active ? 'active' : 'inactive'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text)]">
                          {formatNumber(p.rows)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text)]">
                          {formatBytes(p.bytesOnDisk)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text-muted)]">
                          {formatBytes(p.compressedBytes)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text-muted)]">
                          {formatBytes(p.uncompressedBytes)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-400">
                          {p.compressionRatio > 0 ? `${p.compressionRatio}x` : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text-muted)]">{p.engine}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : activeTab === 'detached' ? (
            filteredDetached.length === 0 ? (
              <div className="py-12 text-center text-zinc-500">
                No detached parts found for {effectiveDb}.{table}.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[var(--koda-border)]">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--koda-border)] bg-[var(--koda-bg)] text-[11px] text-[var(--koda-text-muted)] uppercase tracking-wider">
                      <th className="px-3 py-2 font-medium">Partition ID</th>
                      <th className="px-3 py-2 font-medium">Part Name</th>
                      <th className="px-3 py-2 font-medium">Disk</th>
                      <th className="px-3 py-2 font-medium">Reason</th>
                      <th className="px-3 py-2 font-medium text-right">Size</th>
                      {!isReadOnly && (
                        <th className="px-3 py-2 font-medium text-right">Action</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#23252f]">
                    {filteredDetached.map((d, idx) => (
                      <tr key={`${d.name}-${idx}`} className="hover:bg-[var(--koda-elevated)]">
                        <td className="px-3 py-2 font-mono text-[var(--koda-text)]">{d.partitionId || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text)]">{d.name}</td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text-muted)]">{d.disk}</td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text-muted)]">{d.reason || 'detached'}</td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text)]">
                          {formatBytes(d.bytesOnDisk)}
                        </td>
                        {!isReadOnly && (
                          <td className="px-3 py-2 text-right">
                            {d.partitionId && (
                              <button
                                onClick={() => handleAttachPartition(d.partitionId)}
                                disabled={Boolean(busyAction)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                                title={`ATTACH PARTITION ID '${d.partitionId}'`}
                              >
                                <Link2 className="h-3 w-3" />
                                Attach Partition
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredColumns.length === 0 ? (
            <div className="py-12 text-center text-zinc-500">
              No column compression statistics available in system.parts_columns.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--koda-border)]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--koda-border)] bg-[var(--koda-bg)] text-[11px] text-[var(--koda-text-muted)] uppercase tracking-wider">
                    <th className="px-3 py-2 font-medium">Column</th>
                    <th className="px-3 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium text-right">Compressed</th>
                    <th className="px-3 py-2 font-medium text-right">Uncompressed</th>
                    <th className="px-3 py-2 font-medium text-right">Ratio</th>
                    <th className="px-3 py-2 font-medium w-44">Relative Footprint</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#23252f]">
                  {filteredColumns.map((col) => {
                    const pct = Math.max(2, Math.round((col.compressedBytes / maxColumnCompressed) * 100));
                    return (
                      <tr key={col.column} className="hover:bg-[var(--koda-elevated)]">
                        <td className="px-3 py-2 font-mono text-[var(--koda-text)]">{col.column}</td>
                        <td className="px-3 py-2 font-mono text-[var(--koda-text-muted)]">{col.type}</td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text)]">
                          {formatBytes(col.compressedBytes)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--koda-text-muted)]">
                          {formatBytes(col.uncompressedBytes)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-400">
                          {col.compressionRatio > 0 ? `${col.compressionRatio}x` : '—'}
                        </td>
                        <td className="px-3 py-2">
                          <div className="h-2 w-full rounded-full bg-[#252833] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-amber-500/80"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
