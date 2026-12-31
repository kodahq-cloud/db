import React, { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import { Call } from '@wailsio/runtime';
import * as QueryService from '../../../bindings/github.com/kodahq-cloud/db/internal/services/queryservice';
import {
  LuX as X,
  LuSparkles as Sparkles,
  LuRefreshCw as RefreshCw,
  LuTrash2 as Trash2,
  LuRotateCw as RotateCw,
  LuTerminal as Terminal,
  LuPlay as Play,
  LuTriangleAlert as AlertTriangle,
  LuCircleCheck as CheckCircle2,
  LuLayers as Layers,
  LuLoaderCircle as Loader2,
} from 'react-icons/lu';
import { getMaxIndexDimsForKind, getOpclassFor, PgVectorKind } from '../../utils/pgvector';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

export interface PgVectorIndexModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  schema: string;
  tableName: string;
  onOpenInConsole?: (sql: string) => void;
  onChanged?: () => void;
}

interface PgVectorStatus {
  installed: boolean;
  installedVersion: string;
  defaultVersion: string;
  schema: string;
  supportsHnsw: boolean;
  supportsParallelHnsw: boolean;
  supportsHalfvec: boolean;
  supportsSparsevec: boolean;
  supportsBit: boolean;
  supportsL1: boolean;
  supportsIterative: boolean;
  hasPgTrgm: boolean;
}

interface PgVectorColumnInfo {
  name: string;
  dataType: string;
  kind: PgVectorKind;
  dims: number;
}

interface PgVectorIndexInfo {
  indexName: string;
  method: string;
  columnOrExpr: string;
  opclass: string;
  withParams: Record<string, string>;
  wherePredicate: string;
  isExpressionQuantized: boolean;
  isValid: boolean;
  sizePretty: string;
  idxScan: number;
  definition: string;
}

interface PgVectorProgressInfo {
  indexName: string;
  phase: string;
  tuplesDone: number;
  tuplesTotal: number;
  blocksDone: number;
  blocksTotal: number;
  percent: number;
}

interface TableVectorOverview {
  columns: PgVectorColumnInfo[];
  indexes: PgVectorIndexInfo[];
  inProgress: PgVectorProgressInfo[];
  rowEstimate: number;
}

function qIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export const PgVectorIndexModal: React.FC<PgVectorIndexModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  schema,
  tableName,
  onOpenInConsole,
  onChanged,
}) => {
  const [activeTab, setActiveTab] = useState<'existing' | 'create'>('existing');
  const [status, setStatus] = useState<PgVectorStatus | null>(null);
  const [overview, setOverview] = useState<TableVectorOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [availableSchemas, setAvailableSchemas] = useState<string[]>(['public']);
  const [installSchema, setInstallSchema] = useState<string>('public');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(null);

  // Create / Advise form state
  const [selectedCol, setSelectedCol] = useState('');
  const [method, setMethod] = useState<'hnsw' | 'ivfflat'>('hnsw');
  const [metric, setMetric] = useState<'cosine' | 'l2' | 'ip' | 'l1' | 'hamming' | 'jaccard'>('cosine');
  const [quantization, setQuantization] = useState<'none' | 'halfvec' | 'binary'>('none');
  const [opclass, setOpclass] = useState('vector_cosine_ops');
  const [indexName, setIndexName] = useState('');
  const [withM, setWithM] = useState('16');
  const [withEfConstruction, setWithEfConstruction] = useState('64');
  const [withLists, setWithLists] = useState('100');
  const [whereClause, setWhereClause] = useState('');
  const [concurrently, setConcurrently] = useState(true);
  const [maintenanceWorkMem, setMaintenanceWorkMem] = useState('');
  const [maxParallelWorkers, setMaxParallelWorkers] = useState('');

  const loadAll = async (silent = false) => {
    if (!connectionId || !tableName) return;
    if (!silent) {
      setLoading(true);
      setLoadError(null);
    }
    try {
      const [statusRes, overviewRes, schemasRes] = await Promise.allSettled([
        Call.ByName('github.com/kodahq-cloud/db/internal/services.SchemaService.GetPgVectorStatus', connectionId, database || 'postgres'),
        Call.ByName(
          'github.com/kodahq-cloud/db/internal/services.SchemaService.GetTableVectorOverview',
          connectionId,
          database || 'postgres',
          schema || 'public',
          tableName
        ),
        Call.ByName('github.com/kodahq-cloud/db/internal/services.SchemaService.GetSchemas', connectionId, database || 'postgres'),
      ]);

      const errors: string[] = [];

      if (schemasRes.status === 'fulfilled' && Array.isArray(schemasRes.value)) {
        const fetched = (schemasRes.value as string[]).filter((s) => typeof s === 'string' && s.trim().length > 0);
        const unique = Array.from(new Set(fetched.length > 0 ? fetched : ['public']));
        setAvailableSchemas(unique);
        setInstallSchema((prev) => (prev && unique.includes(prev) ? prev : unique.includes('public') ? 'public' : unique[0]));
      }

      if (statusRes.status === 'fulfilled') {
        setStatus(statusRes.value as PgVectorStatus);
      } else {
        setStatus(null);
        const err: any = statusRes.reason;
        errors.push(err?.message || String(err));
      }

      if (overviewRes.status === 'fulfilled') {
        const ovTyped = overviewRes.value as TableVectorOverview;
        setOverview(ovTyped);
        if (ovTyped?.columns?.length && !selectedCol) {
          const first = ovTyped.columns[0];
          setSelectedCol(first.name);
          const recLists = Math.max(
            10,
            Math.round(
              (ovTyped.rowEstimate || 0) < 1_000_000
                ? Math.max(1000, ovTyped.rowEstimate || 1000) / 1000
                : Math.sqrt(ovTyped.rowEstimate || 1000)
            )
          );
          setWithLists(String(recLists));
          if (first.kind === 'bit') {
            setMetric('hamming');
            setOpclass(getOpclassFor('bit', 'hamming') || 'bit_hamming_ops');
          } else {
            setOpclass(getOpclassFor(first.kind, 'cosine') || 'vector_cosine_ops');
          }
        }
      } else {
        const err: any = overviewRes.reason;
        errors.push(err?.message || String(err));
      }

      if (errors.length > 0) {
        const msg = errors.join(' | ');
        setLoadError(msg);
        if (!silent) alertError('pgvector Error', msg);
      } else {
        setLoadError(null);
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      setLoadError(msg);
      if (!silent) alertError('pgvector Error', msg);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    loadAll();
  }, [isOpen, connectionId, database, schema, tableName]);

  // Poll pg_stat_progress_create_index every 2s while index builds are in progress
  useEffect(() => {
    if (!isOpen || (!overview?.inProgress?.length && busyAction === null)) return;
    const timer = window.setInterval(() => {
      loadAll(true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [isOpen, overview?.inProgress?.length, busyAction, connectionId, database, schema, tableName]);

  const activeColMeta = useMemo(
    () => overview?.columns?.find((c) => c.name === selectedCol) || overview?.columns?.[0],
    [overview, selectedCol]
  );

  const effectiveKind: PgVectorKind = useMemo(() => {
    if (quantization === 'halfvec') return 'halfvec';
    if (quantization === 'binary') return 'bit';
    return activeColMeta?.kind || 'vector';
  }, [quantization, activeColMeta]);

  useEffect(() => {
    const nextOp = getOpclassFor(effectiveKind, metric);
    if (nextOp) setOpclass(nextOp);
  }, [effectiveKind, metric]);

  const dims = activeColMeta?.dims || 0;
  const maxDims = getMaxIndexDimsForKind(effectiveKind);
  const exceedsDimsLimit = dims > 0 && dims > maxDims;
  const rowEstimate = overview?.rowEstimate || 0;
  const recommendedLists = Math.max(
    10,
    Math.round(rowEstimate < 1_000_000 ? Math.max(1000, rowEstimate) / 1000 : Math.sqrt(Math.max(100, rowEstimate)))
  );
  const estimatedBuildMemMb = useMemo(() => {
    if (!dims || !rowEstimate) return null;
    // Rough rule of thumb for HNSW graph: ~ (dims * 4 + m * 8) bytes per vector
    const mVal = parseInt(withM || '16', 10) || 16;
    const bytesPerRow = effectiveKind === 'halfvec' ? dims * 2 + mVal * 8 : effectiveKind === 'bit' ? Math.ceil(dims / 8) + mVal * 8 : dims * 4 + mVal * 8;
    return Math.max(64, Math.ceil((bytesPerRow * rowEstimate) / (1024 * 1024) * 1.3));
  }, [dims, rowEstimate, withM, effectiveKind]);

  const generatedSql = useMemo(() => {
    const col = selectedCol || activeColMeta?.name || 'embedding';
    const schPrefix = schema ? `${qIdent(schema)}.` : '';
    const tblRef = `${schPrefix}${qIdent(tableName)}`;
    const autoName = indexName.trim() || `idx_${tableName}_${col}_${method}${quantization !== 'none' ? `_${quantization}` : ''}`;
    let expr = qIdent(col);
    if (quantization === 'halfvec' && dims > 0) {
      expr = `(${expr}::halfvec(${dims}))`;
    } else if (quantization === 'binary' && dims > 0) {
      expr = `(binary_quantize(${expr})::bit(${dims}))`;
    }
    const withParts: string[] = [];
    if (method === 'hnsw') {
      if (withM.trim()) withParts.push(`m = ${withM.trim()}`);
      if (withEfConstruction.trim()) withParts.push(`ef_construction = ${withEfConstruction.trim()}`);
    } else {
      if (withLists.trim()) withParts.push(`lists = ${withLists.trim()}`);
    }
    const withClause = withParts.length > 0 ? ` WITH (${withParts.join(', ')})` : '';
    const whereSql = whereClause.trim() ? ` WHERE ${whereClause.trim()}` : '';
    const concSql = concurrently ? 'CONCURRENTLY ' : '';
    const createSql = `CREATE INDEX ${concSql}${qIdent(autoName)} ON ${tblRef} USING ${method} (${expr} ${opclass})${withClause}${whereSql};`;

    const prefixLines: string[] = [];
    const suffixLines: string[] = [];
    if (maintenanceWorkMem.trim()) {
      const memLiteral = maintenanceWorkMem.trim().replace(/'/g, "''");
      prefixLines.push(`SET maintenance_work_mem = '${memLiteral}';`);
      suffixLines.unshift('RESET maintenance_work_mem;');
    }
    if (maxParallelWorkers.trim()) {
      const workersVal = parseInt(maxParallelWorkers.trim(), 10);
      if (Number.isFinite(workersVal) && workersVal >= 0) {
        prefixLines.push(`SET max_parallel_maintenance_workers = ${workersVal};`);
        suffixLines.unshift('RESET max_parallel_maintenance_workers;');
      }
    }
    return [...prefixLines, createSql, ...suffixLines].join('\n');
  }, [selectedCol, activeColMeta, schema, tableName, indexName, method, quantization, dims, withM, withEfConstruction, withLists, opclass, whereClause, concurrently, maintenanceWorkMem, maxParallelWorkers]);

  if (!isOpen) return null;

  const execSql = async (sql: string, label: string, switchTabOnSuccess?: 'existing' | 'create') => {
    const executionId = `pgvec-idx-${Date.now()}`;
    setBusyAction(label);
    setActiveExecutionId(executionId);
    try {
      const res: any = await QueryService.ExecuteQuery({
        executionId,
        connectionId,
        database: database || 'postgres',
        schema: schema || 'public',
        sql,
        limit: 100,
        offset: 0,
        timeoutSeconds: -1,
      } as any);
      if (res?.error) {
        alertError(label, res.error);
        await loadAll(true);
        return;
      }
      alertSuccess(label, 'Completed successfully.');
      if (switchTabOnSuccess) setActiveTab(switchTabOnSuccess);
      await loadAll();
      onChanged?.();
    } catch (err: any) {
      alertError(label, err?.message || String(err));
      await loadAll(true);
    } finally {
      setActiveExecutionId(null);
      setBusyAction(null);
    }
  };

  const handleCancelBuild = async () => {
    if (!activeExecutionId) return;
    try {
      await QueryService.CancelQuery(activeExecutionId);
      await loadAll(true);
    } catch (err: any) {
      alertError('Cancel Build', err?.message || String(err));
    }
  };

  const handleInstallOrUpgrade = async (action: 'install' | 'upgrade') => {
    setBusyAction(action);
    try {
      if (action === 'install') {
        const targetSchema = installSchema.trim() || 'public';
        const res: any = await QueryService.ExecuteQuery({
          executionId: `pgvec-ext-${Date.now()}`,
          connectionId,
          database: database || 'postgres',
          schema: targetSchema,
          sql: `CREATE EXTENSION IF NOT EXISTS vector SCHEMA ${qIdent(targetSchema)};`,
          limit: 100,
          offset: 0,
          timeoutSeconds: -1,
        } as any);
        if (res?.error) {
          throw new Error(res.error);
        }
        alertSuccess('pgvector', `Extension installed in schema "${targetSchema}" successfully.`);
      } else {
        const st = await Call.ByName(
          'github.com/kodahq-cloud/db/internal/services.SchemaService.InstallOrUpgradePgVector',
          connectionId,
          database || 'postgres',
          action
        );
        setStatus(st as PgVectorStatus);
        alertSuccess('pgvector', 'Extension upgraded successfully.');
      }
      await loadAll();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setLoadError(msg);
      alertError('pgvector Extension', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDropIndex = async (idx: PgVectorIndexInfo) => {
    const ok = await confirmDialog({
      title: 'Drop Vector Index',
      message: `Drop index "${idx.indexName}" CONCURRENTLY?`,
      confirmLabel: 'Drop Index',
    });
    if (!ok) return;
    const schPrefix = schema ? `${qIdent(schema)}.` : '';
    await execSql(`DROP INDEX CONCURRENTLY IF EXISTS ${schPrefix}${qIdent(idx.indexName)};`, 'Drop Vector Index');
  };

  const handleReindex = async (idx: PgVectorIndexInfo) => {
    const schPrefix = schema ? `${qIdent(schema)}.` : '';
    await execSql(`REINDEX INDEX CONCURRENTLY ${schPrefix}${qIdent(idx.indexName)};`, 'Reindex Vector Index');
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/65 backdrop-blur-[2px]" className="w-full max-w-3xl rounded-xl border border-border bg-background text-foreground shadow-2xl max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-surface">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-7 rounded-lg bg-success/15 border border-success/30 flex items-center justify-center shrink-0">
              <Layers className="size-4 text-success" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white truncate">
                pgvector Index Manager & Advisor
              </h3>
              <p className="text-label font-mono text-muted-foreground truncate">
                {schema ? `${schema}.` : ''}{tableName}
                {overview ? ` • ~${overview.rowEstimate.toLocaleString()} rows` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {status && (
              status.installed ? (
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-full text-2xs font-mono bg-success/15 text-success border border-success/30">
                    vector v{status.installedVersion}{status.schema ? ` (${status.schema})` : ''}
                  </span>
                  {status.defaultVersion && status.installedVersion !== status.defaultVersion && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleInstallOrUpgrade('upgrade')}
                      className="px-2 py-0.5 rounded text-2xs bg-warning/20 text-warning border border-warning/40 hover:bg-accent-amber/30 cursor-pointer"
                    >
                      Upgrade to v{status.defaultVersion}
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <select
                    value={installSchema}
                    onChange={(e) => setInstallSchema(e.target.value)}
                    disabled={busyAction !== null}
                    title="Target schema for pgvector extension"
                    className="h-6 rounded border border-border-strong bg-background px-1.5 text-label font-mono text-foreground focus:border-success focus:outline-hidden"
                  >
                    {availableSchemas.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleInstallOrUpgrade('install')}
                    className="px-2.5 py-1 rounded text-label font-medium bg-accent-emerald-strong hover:bg-success text-white cursor-pointer disabled:opacity-50"
                  >
                    Install pgvector Extension
                  </button>
                </div>
              )
            )}
            <button
              type="button"
              onClick={() => loadAll()}
              disabled={loading}
              className="p-1.5 rounded text-muted-foreground hover:text-white hover:bg-hover cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-muted-foreground hover:text-white hover:bg-hover cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-border bg-background">
          <button
            type="button"
            onClick={() => setActiveTab('existing')}
            className={`px-3 py-1.5 text-xs font-medium rounded-t-md border-b-2 transition-colors cursor-pointer ${
              activeTab === 'existing'
                ? 'border-accent-emerald text-success bg-elevated'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Existing Vector Indexes ({overview?.indexes?.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('create')}
            className={`px-3 py-1.5 text-xs font-medium rounded-t-md border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'create'
                ? 'border-accent-emerald text-success bg-elevated'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Sparkles className="size-3" />
            <span>Create / Advise Index</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loadError && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="size-4 text-destructive shrink-0 mt-0.5" />
                <div className="text-xs text-destructive break-words">
                  <span className="font-semibold">Failed to load pgvector status: </span>
                  {loadError}
                </div>
              </div>
              <button
                type="button"
                onClick={() => loadAll()}
                disabled={loading}
                className="px-2 py-1 rounded text-label font-medium bg-destructive/20 hover:bg-accent-rose/30 text-accent-rose-soft border border-destructive/40 shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* Live build progress */}
          {((overview?.inProgress && overview.inProgress.length > 0) || (busyAction !== null && activeExecutionId !== null)) && (
            <div className="rounded-lg border border-primary/35 bg-primary-hover/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-primary-hover">
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>
                    {overview?.inProgress?.length
                      ? 'Index Build in Progress (pg_stat_progress_create_index)'
                      : `${busyAction} in Progress...`}
                  </span>
                </div>
                {activeExecutionId && (
                  <button
                    type="button"
                    onClick={handleCancelBuild}
                    className="px-2.5 py-1 rounded text-label font-medium bg-destructive/20 border border-destructive/40 text-destructive hover:bg-accent-rose/30 cursor-pointer"
                  >
                    Cancel Build
                  </button>
                )}
              </div>
              {overview?.inProgress?.map((p, i) => (
                <div key={i} className="space-y-1">
                  <div className="flex justify-between text-label font-mono text-foreground">
                    <span>{p.indexName || 'building index'} — {p.phase}</span>
                    <span>{p.percent.toFixed(1)}% ({p.tuplesDone.toLocaleString()}/{p.tuplesTotal.toLocaleString()} tuples)</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                    <div
                      className="h-full bg-primary-hover transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(2, p.percent))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'existing' ? (
            <>
              {loading && !overview ? (
                <div className="py-10 text-center text-xs text-muted-foreground">Loading vector indexes...</div>
              ) : !overview?.indexes?.length ? (
                <div className="rounded-lg border border-dashed border-border p-6 text-center space-y-2">
                  <p className="text-xs text-foreground">No pgvector indexes (HNSW or IVFFlat) found on this table.</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('create')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-accent-emerald-strong hover:bg-success text-xs font-medium text-white cursor-pointer"
                  >
                    <Sparkles className="size-3.5" />
                    <span>Design & Create Vector Index</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {overview.indexes.map((idx) => (
                    <div
                      key={idx.indexName}
                      className="rounded-lg border border-border bg-surface p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono font-semibold text-white">{idx.indexName}</span>
                            <span className="px-1.5 py-0.5 rounded text-2xs font-mono uppercase bg-success/15 text-success border border-success/30">
                              {idx.method}
                            </span>
                            {idx.isValid ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-2xs bg-success/10 text-success">
                                <CheckCircle2 className="size-3" /> VALID
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-2xs bg-destructive/20 text-destructive border border-destructive/40">
                                <AlertTriangle className="size-3" /> INVALID (needs REINDEX)
                              </span>
                            )}
                            {idx.isExpressionQuantized && (
                              <span className="px-1.5 py-0.5 rounded text-2xs bg-accent-purple/15 text-accent-purple-soft border border-accent-purple/30">
                                Quantized Expression
                              </span>
                            )}
                          </div>
                          <div className="text-label font-mono text-muted-foreground">
                            Target: <span className="text-foreground">{idx.columnOrExpr}</span> • Opclass:{' '}
                            <span className="text-accent-cyan-soft">{idx.opclass || 'default'}</span> • Size:{' '}
                            <span className="text-foreground">{idx.sizePretty || '0 bytes'}</span> • Scans:{' '}
                            <span className="text-foreground">{idx.idxScan.toLocaleString()}</span>
                          </div>
                          {idx.wherePredicate && (
                            <div className="text-label font-mono text-warning">
                              WHERE {idx.wherePredicate}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleReindex(idx)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-label border cursor-pointer ${
                              !idx.isValid
                                ? 'bg-warning/20 border-warning/40 text-warning hover:bg-accent-amber/30'
                                : 'bg-elevated border-border-strong text-foreground hover:bg-elevated'
                            }`}
                            title="REINDEX INDEX CONCURRENTLY"
                          >
                            <RotateCw className="size-3" />
                            <span>Reindex</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleDropIndex(idx)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-label bg-destructive/15 border border-accent-rose/35 text-destructive hover:bg-accent-rose/25 cursor-pointer"
                            title="DROP INDEX CONCURRENTLY"
                          >
                            <Trash2 className="size-3" />
                            <span>Drop</span>
                          </button>
                        </div>
                      </div>
                      <pre className="text-2xs font-mono text-muted-foreground bg-surface-alt rounded p-2 overflow-x-auto border border-border">
                        {idx.definition}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              {/* Advisor Card */}
              <div className="rounded-lg border border-accent-emerald/25 bg-accent-emerald/5 p-3 space-y-1.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-success">
                  <Sparkles className="size-3.5" />
                  <span>Index Advisor</span>
                </div>
                <p className="text-label text-foreground">
                  Table has <strong className="text-white">~{rowEstimate.toLocaleString()}</strong> rows
                  {activeColMeta ? (
                    <>
                      {' '}and column <code className="text-accent-cyan-soft">{activeColMeta.name}</code> is{' '}
                      <code className="text-accent-cyan-soft">{activeColMeta.dataType}</code> ({dims || '?'} dims).
                    </>
                  ) : '.'}{' '}
                  {rowEstimate < 100_000
                    ? 'HNSW is recommended for best recall/QPS without requiring a training step.'
                    : `HNSW gives best recall/QPS; IVFFlat builds faster with recommended lists = ${recommendedLists}.`}
                  {estimatedBuildMemMb && method === 'hnsw'
                    ? ` Estimated HNSW graph memory: ~${estimatedBuildMemMb} MB (consider increasing maintenance_work_mem before building).`
                    : ''}
                </p>
                {exceedsDimsLimit && (
                  <div className="mt-1 rounded bg-warning/15 border border-warning/40 px-2.5 py-1.5 text-label text-warning">
                    Warning: {dims} dims exceeds the {maxDims}-dim limit for {effectiveKind}. Choose{' '}
                    <strong>Scalar Halfvec</strong> (up to 4,000 dims) or <strong>Binary Quantize</strong> (up to 64,000 bits).
                  </div>
                )}
              </div>

              {/* Form */}
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">Vector Column</span>
                  <select
                    value={selectedCol}
                    onChange={(e) => setSelectedCol(e.target.value)}
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                  >
                    {(overview?.columns || []).map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name} ({c.dataType})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">Index Name (optional)</span>
                  <input
                    type="text"
                    value={indexName}
                    onChange={(e) => setIndexName(e.target.value)}
                    placeholder={`idx_${tableName}_${selectedCol || 'vec'}_${method}`}
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">Index Method</span>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as 'hnsw' | 'ivfflat')}
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border text-foreground"
                  >
                    <option value="hnsw">HNSW (recommended)</option>
                    <option value="ivfflat">IVFFlat (fast build)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">Distance Metric</span>
                  <select
                    value={metric}
                    onChange={(e) => setMetric(e.target.value as any)}
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border text-foreground"
                  >
                    <option value="cosine">Cosine (&lt;=&gt;)</option>
                    <option value="l2">L2 / Euclidean (&lt;-&gt;)</option>
                    <option value="ip">Inner Product (&lt;#&gt;)</option>
                    <option value="l1">L1 / Manhattan (&lt;+&gt;)</option>
                    <option value="hamming">Hamming (&lt;~&gt; bit)</option>
                    <option value="jaccard">Jaccard (&lt;%&gt; bit)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">Quantization</span>
                  <select
                    value={quantization}
                    onChange={(e) => setQuantization(e.target.value as any)}
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border text-foreground"
                  >
                    <option value="none">None (native column type)</option>
                    <option value="halfvec">Scalar Halfvec (col::halfvec(dims))</option>
                    <option value="binary">Binary Quantize (binary_quantize(col)::bit(dims))</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">Operator Class</span>
                  <input
                    type="text"
                    value={opclass}
                    onChange={(e) => setOpclass(e.target.value)}
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-accent-cyan-soft"
                  />
                </label>
              </div>

              {method === 'hnsw' ? (
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="text-label text-muted-foreground">HNSW m (max connections/layer)</span>
                    <input
                      type="number"
                      min={2}
                      max={100}
                      value={withM}
                      onChange={(e) => setWithM(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-label text-muted-foreground">HNSW ef_construction</span>
                    <input
                      type="number"
                      min={4}
                      max={1000}
                      value={withEfConstruction}
                      onChange={(e) => setWithEfConstruction(e.target.value)}
                      className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                    />
                  </label>
                </div>
              ) : (
                <label className="block space-y-1 text-xs">
                  <span className="text-label text-muted-foreground">IVFFlat lists (recommended: {recommendedLists})</span>
                  <input
                    type="number"
                    min={1}
                    value={withLists}
                    onChange={(e) => setWithLists(e.target.value)}
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                  />
                </label>
              )}

              <label className="block space-y-1 text-xs">
                <span className="text-label text-muted-foreground">Partial Index WHERE Predicate (optional)</span>
                <input
                  type="text"
                  value={whereClause}
                  onChange={(e) => setWhereClause(e.target.value)}
                  placeholder="e.g. tenant_id = 42 AND deleted_at IS NULL"
                  className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                />
              </label>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">
                    maintenance_work_mem (optional{estimatedBuildMemMb ? `, est. ~${estimatedBuildMemMb}MB` : ''})
                  </span>
                  <input
                    type="text"
                    value={maintenanceWorkMem}
                    onChange={(e) => setMaintenanceWorkMem(e.target.value)}
                    placeholder="e.g. 512MB, 2GB"
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-label text-muted-foreground">max_parallel_maintenance_workers (optional)</span>
                  <input
                    type="number"
                    min={0}
                    max={64}
                    value={maxParallelWorkers}
                    onChange={(e) => setMaxParallelWorkers(e.target.value)}
                    placeholder="e.g. 4"
                    className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={concurrently}
                  onChange={(e) => setConcurrently(e.target.checked)}
                  className="rounded border-border bg-elevated accent-accent-emerald"
                />
                <span>CREATE INDEX CONCURRENTLY (non-blocking, cannot run inside transaction)</span>
              </label>

              {/* SQL Preview */}
              <div className="space-y-1">
                <div className="text-label text-muted-foreground">Generated DDL Preview</div>
                <pre className="text-label font-mono text-success bg-surface-alt rounded-lg p-3 border border-border overflow-x-auto whitespace-pre-wrap">
                  {generatedSql}
                </pre>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {onOpenInConsole && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenInConsole(generatedSql);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-elevated hover:bg-hover border border-border-strong text-xs text-foreground cursor-pointer"
                  >
                    <Terminal className="size-3.5" />
                    <span>Open in Console</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction !== null || exceedsDimsLimit}
                  onClick={() => execSql(generatedSql, 'Create Vector Index', 'existing')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                >
                  <Play className="size-3.5" />
                  <span>{busyAction === 'Create Vector Index' ? 'Creating...' : 'Create Index Now'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </Dialog>
  );
};
