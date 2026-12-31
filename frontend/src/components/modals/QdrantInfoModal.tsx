import React, { useCallback, useEffect, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuX as X,
  LuActivity as Activity,
  LuRefreshCw as RefreshCw,
  LuServer as Server,
  LuTag as Tag,
  LuCamera as Camera,
  LuTriangleAlert as AlertTriangle,
  LuPlus as Plus,
  LuLoaderCircle as Loader2,
  LuDownload as Download,
} from 'react-icons/lu';
import { Dialogs } from '@wailsio/runtime';
import { QueryService, SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

interface QdrantInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  connectionName: string;
  isReadOnly?: boolean;
  onAliasesChanged?: () => void;
}

export const QdrantInfoModal: React.FC<QdrantInfoModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  connectionName,
  isReadOnly = false,
  onAliasesChanged,
}) => {
  const [activeTab, setActiveTab] = useState<'cluster' | 'aliases' | 'snapshots' | 'telemetry'>('cluster');
  const [loading, setLoading] = useState(false);
  const [rootInfo, setRootInfo] = useState<any>(null);
  const [clusterInfo, setClusterInfo] = useState<any>(null);
  const [aliases, setAliases] = useState<Array<{ alias_name: string; collection_name: string }>>([]);
  const [snapshots, setSnapshots] = useState<Array<{ name: string; creation_time?: string; size?: number }>>([]);
  const [telemetry, setTelemetry] = useState<any>(null);
  const [issues, setIssues] = useState<any>(null);
  const [locks, setLocks] = useState<any>(null);
  const [creatingSnap, setCreatingSnap] = useState(false);
  const [downloadingSnap, setDownloadingSnap] = useState<string | null>(null);
  const [swapAlias, setSwapAlias] = useState<{ alias: string; target: string } | null>(null);

  const runRest = useCallback(
    async (sql: string) => {
      const res = await QueryService.ExecuteQuery({
        executionId: `qdrant-info-${Date.now()}`,
        connectionId,
        database: 'default',
        schema: 'default',
        sql,
        limit: 100,
        offset: 0,
      } as any);
      if (res?.error) throw new Error(res.error);
      const raw = res?.rows?.[0]?.[0];
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw);
        } catch {
          return raw;
        }
      }
      return raw;
    },
    [connectionId]
  );

  const fetchAll = useCallback(async () => {
    if (!isOpen || !connectionId) return;
    setLoading(true);
    try {
      const [rootR, clusterR, aliasR, snapR, telR, issR, lockR] = await Promise.all([
        runRest('GET /').catch(() => null),
        runRest('GET /cluster').catch(() => null),
        runRest('GET /aliases').catch(() => null),
        runRest('GET /snapshots').catch(() => null),
        runRest('GET /telemetry').catch(() => null),
        runRest('GET /issues').catch(() => null),
        runRest('GET /locks').catch(() => null),
      ]);
      setRootInfo(rootR);
      setClusterInfo(clusterR?.result ?? clusterR);
      setAliases(Array.isArray(aliasR?.result?.aliases) ? aliasR.result.aliases : []);
      setSnapshots(Array.isArray(snapR?.result) ? snapR.result : []);
      setTelemetry(telR?.result ?? telR);
      setIssues(issR?.result ?? issR);
      setLocks(lockR?.result ?? lockR);
    } finally {
      setLoading(false);
    }
  }, [isOpen, connectionId, runRest]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab('cluster');
      fetchAll();
    }
  }, [isOpen, fetchAll]);

  if (!isOpen) return null;

  const handleCreateFullSnapshot = async () => {
    setCreatingSnap(true);
    try {
      await runRest('POST /snapshots?wait=true');
      alertSuccess('Full storage snapshot created.', 'Snapshot Created');
      await fetchAll();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Snapshot Failed');
    } finally {
      setCreatingSnap(false);
    }
  };

  const handleDownloadFullSnapshot = async (snapName: string) => {
    try {
      const savePath = await Dialogs.SaveFile({
        Title: 'Save Full Qdrant Snapshot',
        Filename: snapName,
        CanCreateDirectories: true,
        Filters: [{ DisplayName: 'Snapshot Files (*.snapshot)', Pattern: '*.snapshot' }],
      });
      if (!savePath || typeof savePath !== 'string') return;
      setDownloadingSnap(snapName);
      const bytes = await SchemaService.DownloadQdrantSnapshot(connectionId, '', snapName, savePath);
      alertSuccess(`Saved snapshot (${(bytes / (1024 * 1024)).toFixed(2)} MB) to ${savePath}`, 'Download Complete');
    } catch (err: any) {
      alertError(err?.message || String(err), 'Download Failed');
    } finally {
      setDownloadingSnap(null);
    }
  };

  const handleToggleWriteLock = async () => {
    const nextWrite = !(locks?.write === true);
    if (nextWrite) {
      const ok = await confirmDialog({
        title: 'Enable Qdrant Write Lock',
        message: 'Enabling write lock blocks all point/collection writes across this Qdrant instance. Continue?',
        confirmLabel: 'Enable Write Lock',
        isDanger: true,
      });
      if (!ok) return;
    }
    try {
      await runRest(
        `POST /locks\n${JSON.stringify({
          write: nextWrite,
          error_message: nextWrite ? 'Write lock enabled via Koda DB' : '',
        })}`
      );
      alertSuccess(`Write lock ${nextWrite ? 'enabled' : 'disabled'}.`, 'Locks Updated');
      await fetchAll();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Update Write Lock');
    }
  };

  const handleDeleteFullSnapshot = async (snapName: string) => {
    const ok = await confirmDialog({
      title: 'Delete Full Snapshot',
      message: `Permanently delete full storage snapshot "${snapName}"?`,
      confirmLabel: 'Delete Snapshot',
      isDanger: true,
    });
    if (!ok) return;
    try {
      await runRest(`DELETE /snapshots/${encodeURIComponent(snapName)}`);
      alertSuccess(`Deleted full snapshot "${snapName}".`, 'Snapshot Deleted');
      await fetchAll();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Delete Snapshot Failed');
    }
  };

  const handleSwapAliasTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!swapAlias || !swapAlias.target.trim()) return;
    try {
      const body = JSON.stringify({
        actions: [
          { delete_alias: { alias_name: swapAlias.alias } },
          { create_alias: { alias_name: swapAlias.alias, collection_name: swapAlias.target.trim() } },
        ],
      });
      await runRest(`POST /collections/aliases\n${body}`);
      alertSuccess(`Alias "${swapAlias.alias}" switched to "${swapAlias.target.trim()}".`, 'Alias Swapped');
      setSwapAlias(null);
      await fetchAll();
      onAliasesChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Alias Swap Failed');
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/65 backdrop-blur-[2px] select-none" className="w-full max-w-3xl max-h-[88vh] rounded-xl border border-border-strong bg-surface text-foreground shadow-2xl text-xs">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-strong bg-background shrink-0">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-destructive" />
            <span className="font-semibold text-foreground text-sm">Qdrant Server &amp; Cluster</span>
            <span className="text-muted-foreground font-mono">— {connectionName}</span>
            {rootInfo?.version && (
              <span className="px-2 py-0.5 rounded bg-success/15 text-success border border-success/30 font-mono text-2xs">
                v{rootInfo.version}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchAll}
              disabled={loading}
              className="p-1.5 rounded text-muted-foreground hover:text-white hover:bg-elevated cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded text-muted-foreground hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-border bg-background">
          {(
            [
              { id: 'cluster', label: 'Cluster & Version', icon: Server },
              { id: 'aliases', label: `Aliases (${aliases.length})`, icon: Tag },
              { id: 'snapshots', label: `Full Snapshots (${snapshots.length})`, icon: Camera },
              { id: 'telemetry', label: 'Telemetry & Issues', icon: AlertTriangle },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-label font-medium border-b-2 transition-colors cursor-pointer ${
                  activeTab === t.id
                    ? 'border-primary text-primary-hover'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="size-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {activeTab === 'cluster' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="text-2xs text-muted-foreground">Version</div>
                  <div className="font-mono text-sm font-semibold text-foreground mt-0.5">
                    {rootInfo?.version || '-'}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="text-2xs text-muted-foreground">Cluster Status</div>
                  <div className="font-mono text-sm font-semibold text-success mt-0.5">
                    {clusterInfo?.status || 'disabled (single node)'}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="text-2xs text-muted-foreground">Peer ID</div>
                  <div className="font-mono text-xs text-foreground mt-0.5 truncate">
                    {clusterInfo?.peer_id ?? '-'}
                  </div>
                </div>
              </div>
              {!isReadOnly && (
                <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                  <div>
                    <span className="font-medium text-foreground">Instance Write Lock: </span>
                    <span className={locks?.write ? 'text-destructive font-semibold' : 'text-success font-semibold'}>
                      {locks?.write ? 'LOCKED (Read-Only)' : 'Unlocked'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleWriteLock}
                    className={`px-2.5 py-1 rounded text-label font-medium cursor-pointer ${
                      locks?.write
                        ? 'bg-accent-emerald-strong hover:bg-success text-white'
                        : 'bg-accent-rose-strong/20 hover:bg-accent-rose-strong/35 text-destructive border border-destructive/40'
                    }`}
                  >
                    {locks?.write ? 'Unlock Writes' : 'Enable Write Lock'}
                  </button>
                </div>
              )}
              <pre className="rounded-lg border border-border bg-surface-alt p-3 text-label font-mono text-foreground overflow-auto max-h-80 select-text">
                {JSON.stringify({ server: rootInfo, cluster: clusterInfo, locks }, null, 2)}
              </pre>
            </div>
          )}

          {activeTab === 'aliases' && (
            <div className="space-y-3">
              {swapAlias && (
                <form
                  onSubmit={handleSwapAliasTarget}
                  className="flex items-center gap-2 p-2.5 rounded-lg border border-accent-cyan/40 bg-accent-cyan-deep/20"
                >
                  <span className="font-mono text-accent-cyan-soft shrink-0">{swapAlias.alias} →</span>
                  <input
                    type="text"
                    value={swapAlias.target}
                    onChange={(e) => setSwapAlias({ ...swapAlias, target: e.target.value })}
                    placeholder="New target collection name"
                    className="flex-1 rounded border border-border-strong bg-surface-alt px-2.5 py-1 font-mono text-foreground"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1 rounded bg-accent-cyan hover:bg-accent-cyan text-white font-medium cursor-pointer"
                  >
                    Atomic Swap
                  </button>
                  <button
                    type="button"
                    onClick={() => setSwapAlias(null)}
                    className="px-2 py-1 rounded bg-elevated text-foreground cursor-pointer"
                  >
                    Cancel
                  </button>
                </form>
              )}
              <div className="rounded-lg border border-border bg-background overflow-hidden">
                {aliases.length === 0 ? (
                  <div className="p-6 text-center text-muted-foreground">No collection aliases configured.</div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border bg-surface text-2xs uppercase text-muted-foreground">
                        <th className="py-2 px-3">Alias Name</th>
                        <th className="py-2 px-3">Target Collection</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {aliases.map((a) => (
                        <tr key={a.alias_name}>
                          <td className="py-2 px-3 font-mono text-accent-cyan-soft">{a.alias_name}</td>
                          <td className="py-2 px-3 font-mono text-foreground">{a.collection_name}</td>
                          <td className="py-2 px-3 text-right">
                            {!isReadOnly && (
                              <button
                                type="button"
                                onClick={() => setSwapAlias({ alias: a.alias_name, target: a.collection_name })}
                                className="px-2 py-0.5 rounded bg-accent-cyan/20 hover:bg-accent-cyan/35 text-accent-cyan-soft border border-accent-cyan/30 text-2xs cursor-pointer"
                              >
                                Switch Target
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {activeTab === 'snapshots' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Full instance storage snapshots</span>
                {!isReadOnly && (
                  <button
                    type="button"
                    disabled={creatingSnap}
                    onClick={handleCreateFullSnapshot}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-white font-medium cursor-pointer"
                  >
                    {creatingSnap ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                    <span>Create Full Snapshot</span>
                  </button>
                )}
              </div>
              <div className="rounded-lg border border-border bg-background overflow-hidden">
                {snapshots.length === 0 ? (
                  <div className="p-6 text-center text-muted-foreground">No full storage snapshots found.</div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border bg-surface text-2xs uppercase text-muted-foreground">
                        <th className="py-2 px-3">Snapshot Name</th>
                        <th className="py-2 px-3">Created</th>
                        <th className="py-2 px-3">Size</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {snapshots.map((s) => (
                        <tr key={s.name}>
                          <td className="py-2 px-3 font-mono text-foreground">{s.name}</td>
                          <td className="py-2 px-3 font-mono text-muted-foreground">{s.creation_time || '-'}</td>
                          <td className="py-2 px-3 font-mono text-foreground">
                            {s.size ? `${(s.size / (1024 * 1024)).toFixed(2)} MB` : '-'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={downloadingSnap === s.name}
                                onClick={() => handleDownloadFullSnapshot(s.name)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary/20 hover:bg-primary/35 text-primary-hover border border-primary/30 text-2xs cursor-pointer disabled:opacity-50"
                              >
                                {downloadingSnap === s.name ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <Download className="size-3" />
                                )}
                                <span>Download</span>
                              </button>
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFullSnapshot(s.name)}
                                  className="px-2 py-0.5 rounded bg-accent-rose-strong/20 hover:bg-accent-rose-strong/35 text-destructive border border-destructive/30 text-2xs cursor-pointer"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {activeTab === 'telemetry' && (
            <div className="space-y-3">
              {issues && (
                <div className="rounded-lg border border-warning/30 bg-accent-amber-deep/20 p-3">
                  <div className="text-label font-semibold text-warning mb-1">Issues</div>
                  <pre className="text-label font-mono text-foreground overflow-auto max-h-32 select-text">
                    {JSON.stringify(issues, null, 2)}
                  </pre>
                </div>
              )}
              <pre className="rounded-lg border border-border bg-surface-alt p-3 text-label font-mono text-success overflow-auto max-h-96 select-text">
                {JSON.stringify(telemetry, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </Dialog>
  );
};
