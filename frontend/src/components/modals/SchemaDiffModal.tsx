import React, { useState, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuGitCompare as GitCompare, LuPlay as Play, LuCopy as Copy, LuCheck as Check, LuCircleAlert as AlertCircle, LuPlus as Plus, LuMinus as Minus, LuRefreshCw as RefreshCw } from 'react-icons/lu';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess } from '../../stores/useAlertStore';

interface SchemaDiffModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenInConsole?: (sql: string, connectionId: string, database: string, schema: string) => void;
}

export const SchemaDiffModal: React.FC<SchemaDiffModalProps> = ({
  isOpen,
  onClose,
  onOpenInConsole,
}) => {
  const { connections, activeConnectionId, activeDatabase, activeSchema } = useConnectionStore();

  const [srcConnId, setSrcConnId] = useState('');
  const [srcDB, setSrcDB] = useState('');
  const [srcSchema, setSrcSchema] = useState('');
  const [srcDBs, setSrcDBs] = useState<string[]>([]);
  const [srcSchemas, setSrcSchemas] = useState<string[]>([]);

  const [dstConnId, setDstConnId] = useState('');
  const [dstDB, setDstDB] = useState('');
  const [dstSchema, setDstSchema] = useState('');
  const [dstDBs, setDstDBs] = useState<string[]>([]);
  const [dstSchemas, setDstSchemas] = useState<string[]>([]);

  const [isComparing, setIsComparing] = useState(false);
  const [diffResult, setDiffResult] = useState<any>(null);
  const [copied, setCopied] = useState(false);
  const [wrapInTx, setWrapInTx] = useState(true);

  useEffect(() => {
    if (!isOpen) return;
    if (activeConnectionId) {
      setSrcConnId(activeConnectionId);
      setSrcDB(activeDatabase || '');
      setSrcSchema(activeSchema || '');
      if (!dstConnId) {
        setDstConnId(activeConnectionId);
        setDstDB(activeDatabase || '');
        setDstSchema(activeSchema || '');
      }
    }
  }, [isOpen, activeConnectionId, activeDatabase, activeSchema]);

  useEffect(() => {
    if (!srcConnId) return;
    let cancelled = false;
    SchemaService.GetDatabases(srcConnId)
      .then((dbs) => {
        if (cancelled) return;
        setSrcDBs(dbs || []);
        if (dbs && dbs.length > 0 && !dbs.includes(srcDB)) setSrcDB(dbs[0]);
      })
      .catch(() => { if (!cancelled) setSrcDBs([]); });
    return () => { cancelled = true; };
  }, [srcConnId]);

  useEffect(() => {
    if (!srcConnId || !srcDB) return;
    let cancelled = false;
    SchemaService.GetSchemas(srcConnId, srcDB)
      .then((schemas) => {
        if (cancelled) return;
        setSrcSchemas(schemas || []);
        if (schemas && schemas.length > 0 && !schemas.includes(srcSchema)) setSrcSchema(schemas[0]);
      })
      .catch(() => { if (!cancelled) setSrcSchemas([]); });
    return () => { cancelled = true; };
  }, [srcConnId, srcDB]);

  useEffect(() => {
    if (!dstConnId) return;
    let cancelled = false;
    SchemaService.GetDatabases(dstConnId)
      .then((dbs) => {
        if (cancelled) return;
        setDstDBs(dbs || []);
        if (dbs && dbs.length > 0 && !dbs.includes(dstDB)) setDstDB(dbs[0]);
      })
      .catch(() => { if (!cancelled) setDstDBs([]); });
    return () => { cancelled = true; };
  }, [dstConnId]);

  useEffect(() => {
    if (!dstConnId || !dstDB) return;
    let cancelled = false;
    SchemaService.GetSchemas(dstConnId, dstDB)
      .then((schemas) => {
        if (cancelled) return;
        setDstSchemas(schemas || []);
        if (schemas && schemas.length > 0 && !schemas.includes(dstSchema)) setDstSchema(schemas[0]);
      })
      .catch(() => { if (!cancelled) setDstSchemas([]); });
    return () => { cancelled = true; };
  }, [dstConnId, dstDB]);

  const effectiveMigrationSql = React.useMemo(() => {
    const raw = diffResult?.migrationSql || '';
    if (!raw) return '';
    const dDrv = connections.find((c) => c.id === dstConnId)?.driver;
    if (wrapInTx && (dDrv === 'postgres' || dDrv === 'sqlite')) {
      return `BEGIN;\n\n${raw}\n\nCOMMIT;`;
    }
    return raw;
  }, [diffResult?.migrationSql, wrapInTx, connections, dstConnId]);

  if (!isOpen) return null;

  const handleCompare = async () => {
    if (!srcConnId || !dstConnId) {
      alertError('Please select both source and target connections.');
      return;
    }
    setIsComparing(true);
    setDiffResult(null);
    try {
      const res = await (SchemaService as any).CompareSchemas(
        srcConnId,
        srcDB,
        srcSchema,
        dstConnId,
        dstDB,
        dstSchema
      );
      setDiffResult(res);
    } catch (err: any) {
      alertError(err?.message || String(err), 'Schema Compare Failed');
    } finally {
      setIsComparing(false);
    }
  };

  const handleCopySql = async () => {
    if (!effectiveMigrationSql) return;
    try {
      await navigator.clipboard.writeText(effectiveMigrationSql);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      alertSuccess('Migration SQL copied to clipboard.');
    } catch {}
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/65 backdrop-blur-xs" className="w-[860px] max-w-full max-h-[88vh] rounded-xl bg-surface border border-border text-xs text-foreground shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-background">
          <div className="flex items-center gap-2">
            <GitCompare className="size-4 text-primary" />
            <span className="font-semibold text-sm text-white">Schema Diff & Migration Generator</span>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-white cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        {/* Selectors */}
        <div className="p-4 border-b border-border bg-background grid grid-cols-2 gap-4">
          <div className="space-y-2 p-3 rounded-lg border border-border bg-surface-alt">
            <div className="text-label font-semibold uppercase tracking-wider text-success">
              Source (Reference)
            </div>
            <select
              value={srcConnId}
              onChange={(e) => setSrcConnId(e.target.value)}
              className="w-full rounded bg-surface border border-border px-2.5 py-1.5 text-foreground"
            >
              <option value="">Select Connection...</option>
              {connections.filter((c) => c.driver !== 'redis').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.driver})
                </option>
              ))}
            </select>
            {(() => {
              const sDrv = connections.find((c) => c.id === srcConnId)?.driver;
              if (sDrv === 'elasticsearch' || sDrv === 'qdrant') return null;
              return (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={srcDB}
                    onChange={(e) => setSrcDB(e.target.value)}
                    className="rounded bg-surface border border-border px-2 py-1 text-foreground"
                  >
                    {srcDBs.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <select
                    value={srcSchema}
                    onChange={(e) => setSrcSchema(e.target.value)}
                    className="rounded bg-surface border border-border px-2 py-1 text-foreground"
                  >
                    {srcSchemas.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()}
          </div>

          <div className="space-y-2 p-3 rounded-lg border border-border bg-surface-alt">
            <div className="text-label font-semibold uppercase tracking-wider text-warning">
              Target (To Migrate)
            </div>
            <select
              value={dstConnId}
              onChange={(e) => setDstConnId(e.target.value)}
              className="w-full rounded bg-surface border border-border px-2.5 py-1.5 text-foreground"
            >
              <option value="">Select Connection...</option>
              {connections.filter((c) => c.driver !== 'redis').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.driver})
                </option>
              ))}
            </select>
            {(() => {
              const dDrv = connections.find((c) => c.id === dstConnId)?.driver;
              if (dDrv === 'elasticsearch' || dDrv === 'qdrant') return null;
              return (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={dstDB}
                    onChange={(e) => setDstDB(e.target.value)}
                    className="rounded bg-surface border border-border px-2 py-1 text-foreground"
                  >
                    {dstDBs.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <select
                    value={dstSchema}
                    onChange={(e) => setDstSchema(e.target.value)}
                    className="rounded bg-surface border border-border px-2 py-1 text-foreground"
                  >
                    {dstSchemas.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()}
          </div>
        </div>

        {/* Action Bar */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-background">
          <div className="flex items-center gap-3 text-label">
            {diffResult && (
              <>
                <span className="text-muted-foreground">
                  Identical: <strong className="text-foreground">{diffResult.identical}</strong>
                </span>
                <span className="text-success">
                  Missing in Target: <strong>{diffResult.missingTarget}</strong>
                </span>
                <span className="text-warning">
                  Modified: <strong>{diffResult.modified}</strong>
                </span>
                <span className="text-destructive">
                  Extra in Target: <strong>{diffResult.extraTarget}</strong>
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={handleCompare}
            disabled={isComparing}
            className="flex items-center gap-1.5 rounded bg-primary hover:bg-primary-hover px-3.5 py-1.5 text-white font-medium cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${isComparing ? 'animate-spin' : ''}`} />
            <span>{isComparing ? 'Comparing...' : 'Compare Schemas'}</span>
          </button>
        </div>

        {/* Diff Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!diffResult && !isComparing && (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <GitCompare className="size-8 mb-2 opacity-40" />
              <p>Select Source & Target schemas and click Compare Schemas.</p>
            </div>
          )}

          {diffResult && diffResult.tableDiffs?.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-success">
              <Check className="size-8 mb-2" />
              <p className="font-medium">Both schemas are completely identical!</p>
            </div>
          )}

          {diffResult?.tableDiffs?.map((td: any) => (
            <div
              key={td.tableName}
              className="rounded-lg border border-border bg-background overflow-hidden"
            >
              <div className="flex items-center justify-between px-3 py-2 bg-elevated border-b border-border">
                <span className="font-mono font-semibold text-foreground">{td.tableName}</span>
                <span
                  className={`text-2xs uppercase font-bold px-2 py-0.5 rounded ${
                    td.status === 'missing_in_target'
                      ? 'bg-success/20 text-success'
                      : td.status === 'extra_in_target'
                      ? 'bg-destructive/20 text-destructive'
                      : 'bg-warning/20 text-warning'
                  }`}
                >
                  {td.status.replace(/_/g, ' ')}
                </span>
              </div>
              {td.columnDiffs && td.columnDiffs.length > 0 && (
                <div className="p-2.5 space-y-1">
                  {td.columnDiffs.map((cd: any, i: number) => (
                    <div key={i} className="flex items-center gap-2 text-label font-mono">
                      {cd.status === 'added' && <Plus className="size-3 text-success shrink-0" />}
                      {cd.status === 'removed' && <Minus className="size-3 text-destructive shrink-0" />}
                      {cd.status === 'modified' && (
                        <AlertCircle className="size-3 text-warning shrink-0" />
                      )}
                      <span className="text-foreground font-semibold">{cd.columnName}</span>
                      <span className="text-muted-foreground">{cd.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {diffResult?.migrationSql && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-foreground">Generated Migration Script</span>
                  {(connections.find((c) => c.id === dstConnId)?.driver === 'postgres' ||
                    connections.find((c) => c.id === dstConnId)?.driver === 'sqlite') && (
                    <label className="flex items-center gap-1.5 text-label text-muted-foreground cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={wrapInTx}
                        onChange={(e) => setWrapInTx(e.target.checked)}
                        className="accent-accent-blue cursor-pointer"
                      />
                      <span>Wrap in BEGIN; ... COMMIT;</span>
                    </label>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopySql}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-elevated hover:bg-hover text-foreground cursor-pointer"
                  >
                    {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
                    <span>{copied ? 'Copied' : 'Copy SQL'}</span>
                  </button>
                  {onOpenInConsole && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenInConsole(effectiveMigrationSql, dstConnId, dstDB, dstSchema);
                        onClose();
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-accent-emerald-strong hover:bg-success text-white font-medium cursor-pointer"
                    >
                      <Play className="size-3" />
                      <span>Open in Target Console</span>
                    </button>
                  )}
                </div>
              </div>
              <pre className="p-3 rounded-lg bg-surface-alt border border-border font-mono text-label text-success max-h-56 overflow-auto select-text">
                {effectiveMigrationSql}
              </pre>
            </div>
          )}
        </div>
      </Dialog>
  );
};

