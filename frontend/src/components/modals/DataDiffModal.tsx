import React, { useState, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuX as X,
  LuArrowLeftRight as ArrowLeftRight,
  LuPlay as Play,
  LuCopy as Copy,
  LuCheck as Check,
  LuCircleAlert as AlertCircle,
  LuPlus as Plus,
  LuMinus as Minus,
  LuRefreshCw as RefreshCw,
  LuCloudUpload as UploadCloud,
} from 'react-icons/lu';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { SchemaService, QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';
import { buildAlertConnectionContext } from '../../types/domain';

interface DataDiffModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenInConsole?: (sql: string, connectionId: string, database: string, schema: string) => void;
}

export const DataDiffModal: React.FC<DataDiffModalProps> = ({
  isOpen,
  onClose,
  onOpenInConsole,
}) => {
  const { connections, activeConnectionId, activeDatabase, activeSchema } = useConnectionStore();

  const [srcConnId, setSrcConnId] = useState('');
  const [srcDB, setSrcDB] = useState('');
  const [srcSchema, setSrcSchema] = useState('');
  const [srcTable, setSrcTable] = useState('');
  const [srcDBs, setSrcDBs] = useState<string[]>([]);
  const [srcSchemas, setSrcSchemas] = useState<string[]>([]);
  const [srcTables, setSrcTables] = useState<string[]>([]);

  const [dstConnId, setDstConnId] = useState('');
  const [dstDB, setDstDB] = useState('');
  const [dstSchema, setDstSchema] = useState('');
  const [dstTable, setDstTable] = useState('');
  const [dstDBs, setDstDBs] = useState<string[]>([]);
  const [dstSchemas, setDstSchemas] = useState<string[]>([]);
  const [dstTables, setDstTables] = useState<string[]>([]);

  const [keyColsInput, setKeyColsInput] = useState('');
  const [overridingSystemValue, setOverridingSystemValue] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'added' | 'modified' | 'removed'>('all');
  const [isComparing, setIsComparing] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [diffResult, setDiffResult] = useState<any>(null);
  const [copied, setCopied] = useState(false);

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
    if (!srcConnId || !srcDB) return;
    let cancelled = false;
    SchemaService.GetObjects(srcConnId, srcDB, srcSchema)
      .then((objs) => {
        if (cancelled) return;
        const tbls = (objs || []).filter((o: any) => o.type === 'table').map((o: any) => o.name);
        setSrcTables(tbls);
        if (tbls.length > 0 && !tbls.includes(srcTable)) setSrcTable(tbls[0]);
      })
      .catch(() => { if (!cancelled) setSrcTables([]); });
    return () => { cancelled = true; };
  }, [srcConnId, srcDB, srcSchema]);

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

  useEffect(() => {
    if (!dstConnId || !dstDB) return;
    let cancelled = false;
    SchemaService.GetObjects(dstConnId, dstDB, dstSchema)
      .then((objs) => {
        if (cancelled) return;
        const tbls = (objs || []).filter((o: any) => o.type === 'table').map((o: any) => o.name);
        setDstTables(tbls);
        if (tbls.length > 0 && !tbls.includes(dstTable)) {
          setDstTable(srcTable && tbls.includes(srcTable) ? srcTable : tbls[0]);
        }
      })
      .catch(() => { if (!cancelled) setDstTables([]); });
    return () => { cancelled = true; };
  }, [dstConnId, dstDB, dstSchema]);

  if (!isOpen) return null;

  const handleCompare = async () => {
    if (!srcConnId || !srcTable || !dstConnId || !dstTable) {
      alertError('Please select source and target connections and tables.');
      return;
    }
    setIsComparing(true);
    setDiffResult(null);
    try {
      const keyCols = keyColsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await (SchemaService as any).CompareTableData({
        srcConnId,
        srcDb: srcDB,
        srcSchema,
        srcTable,
        dstConnId,
        dstDb: dstDB,
        dstSchema,
        dstTable,
        keyCols,
        limit: 2000,
        overridingSystemValue,
      });
      setDiffResult(res);
    } catch (err: any) {
      alertError(err?.message || String(err), 'Data Compare Failed');
    } finally {
      setIsComparing(false);
    }
  };

  const handleCopySql = async () => {
    if (!diffResult?.syncSql) return;
    try {
      await navigator.clipboard.writeText(diffResult.syncSql);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const handleApplySync = async () => {
    if (!diffResult?.syncChanges?.length) return;
    const dstConn = connections.find((c) => c.id === dstConnId);
    if (dstConn?.isReadOnly) {
      alertError(`Target connection "${dstConn.name}" is Read-Only.`, 'Sync Blocked');
      return;
    }

    const ok = await confirmDialog({
      title: 'Apply Data Sync to Target?',
      message: `Apply ${diffResult.syncChanges.length} change(s) (${diffResult.added} inserts, ${diffResult.modified} updates, ${diffResult.removed} deletes) to "${dstTable}"?`,
      connectionContext: buildAlertConnectionContext(dstConn, {
        database: dstDB,
        schema: dstSchema,
        targetName: dstTable,
        targetLabel: 'Table',
      }),
      confirmLabel: 'Apply Sync',
      isDanger: true,
    });
    if (!ok) return;

    setIsSyncing(true);
    try {
      const affected = await QueryService.SubmitChanges(
        dstConnId,
        dstDB,
        dstSchema,
        dstTable,
        diffResult.syncChanges
      );
      alertSuccess(`Successfully synced ${affected} row(s) to "${dstTable}".`, 'Data Sync Complete');
      handleCompare();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Data Sync Failed');
    } finally {
      setIsSyncing(false);
    }
  };

  const filteredDiffs = (diffResult?.rowDiffs || []).filter((d: any) =>
    statusFilter === 'all' ? true : d.status === statusFilter
  );

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-5xl max-h-[90vh] rounded-xl border border-border bg-background shadow-2xl text-foreground">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5 bg-surface">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-accent-cyan/15 text-accent-cyan">
              <ArrowLeftRight className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground">Data Compare &amp; Table Sync</h2>
              <p className="text-label text-muted-foreground">
                Compare row data between two tables and generate or apply sync DML
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Selectors */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 border-b border-border bg-background">
          {/* Source */}
          <div className="p-3 rounded-lg border border-border bg-background space-y-2">
            <div className="text-2xs font-bold uppercase tracking-wider text-success">
              Source (Reference)
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={srcConnId}
                onChange={(e) => setSrcConnId(e.target.value)}
                className="col-span-2 rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden"
              >
                <option value="">Select Connection...</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.driver})
                  </option>
                ))}
              </select>
              {(() => {
                const sDrv = connections.find((c) => c.id === srcConnId)?.driver;
                if (sDrv === 'elasticsearch' || sDrv === 'qdrant') return null;
                return (
                  <>
                    <select
                      value={srcDB}
                      onChange={(e) => setSrcDB(e.target.value)}
                      className="rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden"
                    >
                      {srcDBs.map((db) => (
                        <option key={db} value={db}>
                          {db}
                        </option>
                      ))}
                    </select>
                    <select
                      value={srcSchema}
                      onChange={(e) => setSrcSchema(e.target.value)}
                      className="rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden"
                    >
                      {srcSchemas.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </>
                );
              })()}
              <select
                value={srcTable}
                onChange={(e) => setSrcTable(e.target.value)}
                className="col-span-2 rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden font-mono"
              >
                <option value="">Select Source Table / Index...</option>
                {srcTables.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Target */}
          <div className="p-3 rounded-lg border border-border bg-background space-y-2">
            <div className="text-2xs font-bold uppercase tracking-wider text-primary">
              Target (To Sync)
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={dstConnId}
                onChange={(e) => setDstConnId(e.target.value)}
                className="col-span-2 rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden"
              >
                <option value="">Select Connection...</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.driver})
                  </option>
                ))}
              </select>
              {(() => {
                const dDrv = connections.find((c) => c.id === dstConnId)?.driver;
                if (dDrv === 'elasticsearch' || dDrv === 'qdrant') return null;
                return (
                  <>
                    <select
                      value={dstDB}
                      onChange={(e) => setDstDB(e.target.value)}
                      className="rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden"
                    >
                      {dstDBs.map((db) => (
                        <option key={db} value={db}>
                          {db}
                        </option>
                      ))}
                    </select>
                    <select
                      value={dstSchema}
                      onChange={(e) => setDstSchema(e.target.value)}
                      className="rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden"
                    >
                      {dstSchemas.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </>
                );
              })()}
              <select
                value={dstTable}
                onChange={(e) => setDstTable(e.target.value)}
                className="col-span-2 rounded border border-border bg-elevated px-2 py-1.5 text-foreground outline-hidden font-mono"
              >
                <option value="">Select Target Table...</option>
                {dstTables.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Key Columns + Compare Button */}
          <div className="md:col-span-2 flex flex-wrap items-center gap-2 pt-1">
            <input
              type="text"
              value={keyColsInput}
              onChange={(e) => setKeyColsInput(e.target.value)}
              placeholder="Key columns (optional, comma-separated; defaults to Primary Key)"
              className="flex-1 min-w-[240px] rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs text-foreground placeholder-neutral-tint outline-hidden focus:border-accent-cyan"
            />
            {connections.find((c) => c.id === dstConnId)?.driver === 'postgres' && (
              <label className="flex items-center gap-1.5 text-label text-foreground cursor-pointer select-none px-1">
                <input
                  type="checkbox"
                  checked={overridingSystemValue}
                  onChange={(e) => setOverridingSystemValue(e.target.checked)}
                  className="accent-accent-cyan cursor-pointer"
                />
                <span>OVERRIDING SYSTEM VALUE</span>
              </label>
            )}
            <button
              type="button"
              onClick={handleCompare}
              disabled={isComparing || !srcTable || !dstTable}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-accent-cyan hover:bg-accent-cyan disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {isComparing ? (
                <RefreshCw className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              <span>{isComparing ? 'Comparing...' : 'Compare Data'}</span>
            </button>
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {!diffResult ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              Select source and target tables above and click <strong>Compare Data</strong>.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded bg-elevated text-foreground font-mono">
                    Identical: {diffResult.identical}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStatusFilter(statusFilter === 'added' ? 'all' : 'added')}
                    className={`px-2.5 py-1 rounded font-mono cursor-pointer border ${
                      statusFilter === 'added'
                        ? 'bg-success/20 border-success text-success'
                        : 'bg-accent-emerald-deep/30 border-accent-emerald-deep/40 text-success'
                    }`}
                  >
                    + Added: {diffResult.added}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter(statusFilter === 'modified' ? 'all' : 'modified')}
                    className={`px-2.5 py-1 rounded font-mono cursor-pointer border ${
                      statusFilter === 'modified'
                        ? 'bg-warning/20 border-accent-amber text-warning'
                        : 'bg-accent-amber-deep/30 border-accent-amber-deep/40 text-warning'
                    }`}
                  >
                    ~ Modified: {diffResult.modified}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter(statusFilter === 'removed' ? 'all' : 'removed')}
                    className={`px-2.5 py-1 rounded font-mono cursor-pointer border ${
                      statusFilter === 'removed'
                        ? 'bg-destructive/20 border-accent-rose text-destructive'
                        : 'bg-destructive/15 border-accent-rose-deep/40 text-destructive'
                    }`}
                  >
                    - Removed: {diffResult.removed}
                  </button>
                </div>

                {diffResult.truncated && (
                  <span className="flex items-center gap-1 text-label text-warning">
                    <AlertCircle className="size-3.5" />
                    Showing first 2,000 rows per table
                  </span>
                )}
              </div>

              {filteredDiffs.length === 0 ? (
                <div className="py-8 text-center text-xs text-success bg-accent-emerald-deep/20 border border-accent-emerald-deep/30 rounded-lg">
                  Tables are in sync for the selected filter!
                </div>
              ) : (
                <div className="rounded-lg border border-border overflow-hidden divide-y divide-border">
                  {filteredDiffs.slice(0, 200).map((d: any, idx: number) => (
                    <div key={`${d.key}-${idx}`} className="p-2.5 bg-background text-xs space-y-1.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 font-mono">
                          {d.status === 'added' && <Plus className="size-3.5 text-success" />}
                          {d.status === 'removed' && <Minus className="size-3.5 text-destructive" />}
                          {d.status === 'modified' && (
                            <ArrowLeftRight className="size-3.5 text-warning" />
                          )}
                          <span className="font-semibold text-foreground">
                            Key ({(diffResult.keyColumns || []).join(', ')}): {d.key}
                          </span>
                        </div>
                        <span className="text-2xs uppercase font-bold tracking-wider text-muted-foreground">
                          {d.status}
                        </span>
                      </div>

                      {d.status === 'added' && d.srcRow && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-5 text-label font-mono">
                          {Object.entries(d.srcRow).slice(0, 6).map(([col, val]) => (
                            <div key={col} className="px-2 py-1 rounded bg-surface-alt border border-accent-emerald-deep/40 flex flex-col">
                              <span className="text-muted-foreground">{col}</span>
                              <span className="text-success truncate">
                                {val == null ? 'NULL' : typeof val === 'object' ? JSON.stringify(val) : String(val)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {d.status === 'removed' && d.dstRow && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-5 text-label font-mono">
                          {Object.entries(d.dstRow).slice(0, 6).map(([col, val]) => (
                            <div key={col} className="px-2 py-1 rounded bg-surface-alt border border-accent-rose-deep/40 flex flex-col">
                              <span className="text-muted-foreground">{col}</span>
                              <span className="text-destructive line-through truncate">
                                {val == null ? 'NULL' : typeof val === 'object' ? JSON.stringify(val) : String(val)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {d.status === 'modified' && d.diffFields?.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-5 text-label font-mono">
                          {d.diffFields.map((f: string) => (
                            <div
                              key={f}
                              className="px-2 py-1 rounded bg-surface-alt border border-border flex flex-col"
                            >
                              <span className="text-muted-foreground">{f}</span>
                              <span className="text-destructive line-through truncate">
                                {d.dstRow?.[f] == null
                                  ? 'NULL'
                                  : typeof d.dstRow[f] === 'object'
                                  ? JSON.stringify(d.dstRow[f])
                                  : String(d.dstRow[f])}
                              </span>
                              <span className="text-success truncate">
                                {d.srcRow?.[f] == null
                                  ? 'NULL'
                                  : typeof d.srcRow[f] === 'object'
                                  ? JSON.stringify(d.srcRow[f])
                                  : String(d.srcRow[f])}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {filteredDiffs.length > 200 && (
                    <div className="p-2.5 text-center text-label text-warning bg-accent-amber-deep/20">
                      Showing first 200 of {filteredDiffs.length} diff rows. Use Sync SQL or filter by status to inspect more.
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {diffResult?.syncSql && (
          <div className="flex items-center justify-between border-t border-border px-5 py-3 bg-surface">
            <div className="text-label text-muted-foreground">
              {diffResult.syncChanges?.length || 0} sync statement(s) generated
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopySql}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-elevated hover:bg-hover text-foreground text-xs font-medium cursor-pointer"
              >
                {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Sync SQL'}</span>
              </button>
              {onOpenInConsole && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenInConsole(diffResult.syncSql, dstConnId, dstDB, dstSchema);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-primary/20 hover:bg-primary/30 border border-primary/40 text-primary-hover text-xs font-medium cursor-pointer"
                >
                  Open in Console
                </button>
              )}
              <button
                type="button"
                onClick={handleApplySync}
                disabled={isSyncing}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <UploadCloud className="size-3.5" />
                <span>{isSyncing ? 'Syncing...' : 'Apply Sync to Target'}</span>
              </button>
            </div>
          </div>
        )}
      </Dialog>
  );
};
