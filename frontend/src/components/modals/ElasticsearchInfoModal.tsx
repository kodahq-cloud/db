import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Activity,
  RefreshCw,
  Server,
  Tag,
  Camera,
  FileCode,
  Clock,
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  RotateCw,
  Plus,
  Trash2,
  RotateCcw,
  Eye,
} from 'lucide-react';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';
import { parseLifecyclePolicies, parseComponentTemplates, LifecyclePolicyEntry, ComponentTemplateEntry } from '../../utils/esLifecycle';
import {
  SnapshotEntry,
  SnapshotStatusSummary,
  buildListSnapshotsCommand,
  buildCreateSnapshotCommand,
  buildSnapshotStatusCommand,
  buildRestoreSnapshotCommand,
  buildDeleteSnapshotCommand,
  parseSnapshotsList,
  parseSnapshotStatus,
} from '../../utils/esSnapshot';

interface ElasticsearchInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  connectionName: string;
  isReadOnly?: boolean;
  onAliasesChanged?: () => void;
}

export const ElasticsearchInfoModal: React.FC<ElasticsearchInfoModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  connectionName,
  isReadOnly = false,
  onAliasesChanged,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'nodes' | 'aliases' | 'templates' | 'lifecycle' | 'snapshots' | 'tasks'>('overview');
  const [loading, setLoading] = useState(false);

  const [rootInfo, setRootInfo] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [allocExplain, setAllocExplain] = useState<string | null>(null);
  const [nodes, setNodes] = useState<any[]>([]);
  const [aliases, setAliases] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [pipelines, setPipelines] = useState<string[]>([]);
  const [componentTemplates, setComponentTemplates] = useState<ComponentTemplateEntry[]>([]);
  const [lifecyclePolicies, setLifecyclePolicies] = useState<LifecyclePolicyEntry[]>([]);
  const [selectedPolicy, setSelectedPolicy] = useState('');
  const [isOpenSearch, setIsOpenSearch] = useState(false);
  const [repos, setRepos] = useState<Array<{ name: string; type: string }>>([]);
  const [selectedRepo, setSelectedRepo] = useState('');
  const [snapshots, setSnapshots] = useState<SnapshotEntry[]>([]);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [snapshotsError, setSnapshotsError] = useState<string | null>(null);
  const [snapshotStatus, setSnapshotStatus] = useState<SnapshotStatusSummary | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  // Create Snapshot form
  const [showCreateSnapshot, setShowCreateSnapshot] = useState(false);
  const [newSnapName, setNewSnapName] = useState('');
  const [newSnapIndices, setNewSnapIndices] = useState('');
  const [newSnapIncludeGlobalState, setNewSnapIncludeGlobalState] = useState(true);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);

  // Restore Snapshot form
  const [restoreTarget, setRestoreTarget] = useState<SnapshotEntry | null>(null);
  const [restoreIndices, setRestoreIndices] = useState('');
  const [restoreRenamePattern, setRestoreRenamePattern] = useState('');
  const [restoreRenameReplacement, setRestoreRenameReplacement] = useState('');
  const [restoreIncludeGlobalState, setRestoreIncludeGlobalState] = useState(false);
  const [restoringSnapshot, setRestoringSnapshot] = useState(false);

  const [tasks, setTasks] = useState<Array<{ taskId: string; action: string; runningTime: string; description: string; cancellable: boolean }>>([]);

  // Atomic Alias Swap form
  const [swapAliasName, setSwapAliasName] = useState('');
  const [swapOldIndex, setSwapOldIndex] = useState('');
  const [swapNewIndex, setSwapNewIndex] = useState('');

  const runRest = useCallback(
    async (sql: string) => {
      const res = await QueryService.ExecuteQuery({
        executionId: `es-info-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        connectionId,
        database: 'default',
        schema: 'default',
        sql,
        limit: 200,
        offset: 0,
      } as any);
      if (res?.error) throw new Error(res.error);
      if (res?.columns && res.columns.length > 1) {
        const cols = res.columns;
        const rowsList = res.rows || [];
        return rowsList.map((r: any[] | null) => {
          const o: Record<string, any> = {};
          cols.forEach((c: any, idx: number) => {
            o[c.name] = r ? r[idx] : null;
          });
          return o;
        });
      }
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
    setAllocExplain(null);
    try {
      const [rootR, healthR, nodesR, aliasR, tmplR, pipeR, repoR, taskR, compR] = await Promise.all([
        runRest('GET /').catch(() => null),
        runRest('GET /_cluster/health').catch(() => null),
        runRest('GET /_cat/nodes?format=json&h=name,ip,master,node.role,heap.percent,ram.percent,cpu,load_1m,disk.used_percent').catch(() => []),
        runRest('GET /_cat/aliases?format=json').catch(() => []),
        runRest('GET /_index_template').catch(() => null),
        runRest('GET /_ingest/pipeline').catch(() => null),
        runRest('GET /_snapshot').catch(() => null),
        runRest('GET /_tasks?detailed=true').catch(() => null),
        runRest('GET /_component_template').catch(() => null),
      ]);
      const openSearchDetected = String(rootR?.version?.distribution || '').toLowerCase() === 'opensearch';
      const policiesR = await runRest(
        openSearchDetected ? 'GET /_plugins/_ism/policies' : 'GET /_ilm/policy'
      ).catch(() => null);
      setIsOpenSearch(openSearchDetected);
      setComponentTemplates(parseComponentTemplates(compR));
      const parsedPolicies = parseLifecyclePolicies(policiesR, openSearchDetected);
      setLifecyclePolicies(parsedPolicies);
      setSelectedPolicy((prev) => (parsedPolicies.some((p) => p.name === prev) ? prev : parsedPolicies[0]?.name || ''));

      setRootInfo(rootR);
      setHealth(healthR);
      setNodes(Array.isArray(nodesR) ? nodesR : []);
      setAliases(Array.isArray(aliasR) ? aliasR : []);

      const tmplList = Array.isArray(tmplR?.index_templates)
        ? tmplR.index_templates.map((t: any) => ({
            name: t.name,
            patterns: Array.isArray(t.index_template?.index_patterns)
              ? t.index_template.index_patterns.join(', ')
              : '',
            priority: t.index_template?.priority ?? '-',
          }))
        : [];
      setTemplates(tmplList);

      setPipelines(pipeR && typeof pipeR === 'object' ? Object.keys(pipeR) : []);

      const repoList =
        repoR && typeof repoR === 'object' && !Array.isArray(repoR)
          ? Object.entries(repoR).map(([name, cfg]: [string, any]) => ({
              name,
              type: String(cfg?.type || 'fs'),
            }))
          : [];
      setRepos(repoList);
      setSelectedRepo((prev) => (repoList.some((r) => r.name === prev) ? prev : repoList[0]?.name || ''));

      const parsedTasks: Array<{ taskId: string; action: string; runningTime: string; description: string; cancellable: boolean }> = [];
      if (taskR?.nodes && typeof taskR.nodes === 'object') {
        for (const nodeObj of Object.values(taskR.nodes) as any[]) {
          if (nodeObj?.tasks && typeof nodeObj.tasks === 'object') {
            for (const [tId, tMeta] of Object.entries(nodeObj.tasks) as [string, any][]) {
              const act = String(tMeta?.action || '');
              if (act.includes('monitor') || act.includes('cluster:monitor')) continue;
              const nanos = Number(tMeta?.running_time_in_nanos || 0);
              parsedTasks.push({
                taskId: tId,
                action: act,
                runningTime: nanos > 1e9 ? `${(nanos / 1e9).toFixed(1)}s` : `${Math.round(nanos / 1e6)}ms`,
                description: String(tMeta?.description || ''),
                cancellable: Boolean(tMeta?.cancellable),
              });
            }
          }
        }
      }
      setTasks(parsedTasks);
    } finally {
      setLoading(false);
    }
  }, [isOpen, connectionId, runRest]);

  const fetchSnapshots = useCallback(
    async (repo: string) => {
      if (!repo) {
        setSnapshots([]);
        setSnapshotsError(null);
        return;
      }
      setSnapshotsLoading(true);
      setSnapshotsError(null);
      try {
        const res = await runRest(buildListSnapshotsCommand(repo));
        setSnapshots(parseSnapshotsList(res));
      } catch (err: any) {
        setSnapshots([]);
        setSnapshotsError(err?.message || String(err));
      } finally {
        setSnapshotsLoading(false);
      }
    },
    [runRest]
  );

  useEffect(() => {
    if (isOpen) {
      setActiveTab('overview');
      setSnapshotStatus(null);
      setRestoreTarget(null);
      setShowCreateSnapshot(false);
      fetchAll();
    }
  }, [isOpen, fetchAll]);

  useEffect(() => {
    if (isOpen && activeTab === 'snapshots' && selectedRepo) {
      setSnapshotStatus(null);
      setRestoreTarget(null);
      fetchSnapshots(selectedRepo);
    }
  }, [isOpen, activeTab, selectedRepo, fetchSnapshots]);

  if (!isOpen) return null;

  const handleExplainUnassigned = async () => {
    try {
      const res = await runRest('GET /_cluster/allocation/explain');
      setAllocExplain(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
    } catch (err: any) {
      setAllocExplain(err?.message || String(err));
    }
  };

  const handleSwapAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!swapAliasName.trim() || !swapOldIndex.trim() || !swapNewIndex.trim()) return;
    try {
      const body = JSON.stringify({
        actions: [
          { remove: { index: swapOldIndex.trim(), alias: swapAliasName.trim() } },
          { add: { index: swapNewIndex.trim(), alias: swapAliasName.trim() } },
        ],
      });
      await runRest(`POST /_aliases\n${body}`);
      alertSuccess(
        `Atomically swapped alias "${swapAliasName}" from "${swapOldIndex}" to "${swapNewIndex}".`,
        'Alias Swapped'
      );
      setSwapAliasName('');
      setSwapOldIndex('');
      setSwapNewIndex('');
      await fetchAll();
      onAliasesChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Alias Swap Failed');
    }
  };

  const handleCancelTask = async (taskId: string) => {
    const ok = await confirmDialog({
      title: 'Cancel Cluster Task',
      message: `Send cancellation request to running task "${taskId}"?`,
      confirmLabel: 'Cancel Task',
      isDanger: true,
    });
    if (!ok) return;
    try {
      await runRest(`POST /_tasks/${encodeURIComponent(taskId)}/_cancel`);
      alertSuccess(`Cancellation sent for task ${taskId}.`, 'Task Cancelled');
      await fetchAll();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Cancel Task');
    }
  };

  const handleCreateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly || !selectedRepo || !newSnapName.trim()) return;
    setCreatingSnapshot(true);
    try {
      const cmd = buildCreateSnapshotCommand({
        repo: selectedRepo,
        name: newSnapName,
        indices: newSnapIndices,
        includeGlobalState: newSnapIncludeGlobalState,
        waitForCompletion: false,
      });
      await runRest(cmd);
      alertSuccess(
        `Snapshot "${newSnapName.trim()}" started in repository "${selectedRepo}".`,
        'Snapshot Started'
      );
      setNewSnapName('');
      setNewSnapIndices('');
      setShowCreateSnapshot(false);
      await fetchSnapshots(selectedRepo);
    } catch (err: any) {
      alertError(err?.message || String(err), 'Create Snapshot Failed');
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleViewSnapshotStatus = async (snapName: string) => {
    if (!selectedRepo || !snapName) return;
    setStatusLoading(true);
    try {
      const res = await runRest(buildSnapshotStatusCommand(selectedRepo, snapName));
      const parsed = parseSnapshotStatus(res);
      if (!parsed) {
        alertError(`No status details returned for snapshot "${snapName}".`, 'Snapshot Status');
        setSnapshotStatus(null);
      } else {
        setSnapshotStatus(parsed);
      }
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Fetch Snapshot Status');
    } finally {
      setStatusLoading(false);
    }
  };

  const handleOpenRestore = (snap: SnapshotEntry) => {
    if (isReadOnly) return;
    setRestoreTarget(snap);
    setRestoreIndices('');
    setRestoreRenamePattern('');
    setRestoreRenameReplacement('');
    setRestoreIncludeGlobalState(false);
  };

  const handleRestoreSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly || !selectedRepo || !restoreTarget) return;
    setRestoringSnapshot(true);
    try {
      const cmd = buildRestoreSnapshotCommand({
        repo: selectedRepo,
        name: restoreTarget.snapshot,
        indices: restoreIndices,
        renamePattern: restoreRenamePattern,
        renameReplacement: restoreRenameReplacement,
        includeGlobalState: restoreIncludeGlobalState,
      });
      await runRest(cmd);
      alertSuccess(
        `Restore initiated for snapshot "${restoreTarget.snapshot}" from "${selectedRepo}".`,
        'Snapshot Restore Started'
      );
      setRestoreTarget(null);
      await fetchSnapshots(selectedRepo);
      onAliasesChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Restore Snapshot Failed');
    } finally {
      setRestoringSnapshot(false);
    }
  };

  const handleDeleteSnapshot = async (snapName: string) => {
    if (isReadOnly || !selectedRepo) return;
    const ok = await confirmDialog({
      title: 'Delete Snapshot',
      message: `Permanently delete snapshot "${snapName}" from repository "${selectedRepo}"?`,
      confirmLabel: 'Delete Snapshot',
      isDanger: true,
    });
    if (!ok) return;
    try {
      await runRest(buildDeleteSnapshotCommand(selectedRepo, snapName));
      alertSuccess(`Snapshot "${snapName}" deleted from "${selectedRepo}".`, 'Snapshot Deleted');
      if (snapshotStatus?.snapshot === snapName) setSnapshotStatus(null);
      if (restoreTarget?.snapshot === snapName) setRestoreTarget(null);
      await fetchSnapshots(selectedRepo);
    } catch (err: any) {
      alertError(err?.message || String(err), 'Delete Snapshot Failed');
    }
  };

  const statusColor =
    health?.status === 'green'
      ? 'text-emerald-400 bg-emerald-500/15 border-emerald-500/30'
      : health?.status === 'yellow'
      ? 'text-amber-300 bg-amber-500/15 border-amber-500/30'
      : health?.status === 'red'
      ? 'text-rose-400 bg-rose-500/15 border-rose-500/30'
      : 'text-[var(--koda-text)] bg-zinc-700/30 border-zinc-600/30';

  const distroLabel =
    rootInfo?.version?.distribution === 'opensearch' ? 'OpenSearch' : 'Elasticsearch';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4 select-none">
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-xl border border-[var(--koda-border-strong)] bg-[#1b1c22] text-[var(--koda-text)] shadow-2xl overflow-hidden text-xs">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--koda-border-strong)] bg-[var(--koda-bg)] shrink-0">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <span className="font-semibold text-[var(--koda-text)] text-sm">{distroLabel} Cluster &amp; Info</span>
            <span className="text-zinc-500 font-mono">— {connectionName}</span>
            {rootInfo?.version?.number && (
              <span className="px-2 py-0.5 rounded bg-[var(--koda-accent-hover)]/15 text-[var(--koda-accent-hover)] border border-[var(--koda-accent)]/30 font-mono text-[10px]">
                v{rootInfo.version.number}
              </span>
            )}
            {health?.status && (
              <span className={`px-2 py-0.5 rounded border font-mono text-[10px] uppercase font-bold ${statusColor}`}>
                {health.status}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchAll}
              disabled={loading}
              className="p-1.5 rounded text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-elevated)] cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded text-[var(--koda-text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-[#272934] bg-[var(--koda-bg)] overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Cluster Health', icon: Activity },
              { id: 'nodes', label: `Nodes (${nodes.length})`, icon: Server },
              { id: 'aliases', label: `Aliases (${aliases.length})`, icon: Tag },
              { id: 'templates', label: `Templates & Pipelines`, icon: FileCode },
              { id: 'lifecycle', label: `${isOpenSearch ? 'ISM' : 'ILM'} Policies (${lifecyclePolicies.length})`, icon: RotateCw },
              { id: 'snapshots', label: `Snapshots (${repos.length})`, icon: Camera },
              { id: 'tasks', label: `Running Tasks (${tasks.length})`, icon: Clock },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-[11px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === t.id
                    ? 'border-[var(--koda-accent)] text-[var(--koda-accent-hover)]'
                    : 'border-transparent text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === 'overview' && (
            <div className="space-y-3">
              <div className="grid grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Cluster Name</div>
                  <div className="font-mono text-sm font-semibold text-[var(--koda-text)] mt-0.5 truncate">
                    {health?.cluster_name || rootInfo?.cluster_name || '-'}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Engine &amp; Lucene</div>
                  <div className="font-mono text-xs font-semibold text-[var(--koda-text)] mt-0.5">
                    {distroLabel} {rootInfo?.version?.number || ''} (Lucene {rootInfo?.version?.lucene_version || '-'})
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Nodes / Data Nodes</div>
                  <div className="font-mono text-sm font-semibold text-emerald-300 mt-0.5">
                    {health?.number_of_nodes ?? '-'} / {health?.number_of_data_nodes ?? '-'}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Active Shards %</div>
                  <div className="font-mono text-sm font-semibold text-[var(--koda-accent-hover)] mt-0.5">
                    {health?.active_shards_percent_as_number != null
                      ? `${Number(health.active_shards_percent_as_number).toFixed(1)}%`
                      : '-'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Active Primary Shards</div>
                  <div className="font-mono text-sm font-semibold text-[var(--koda-text)] mt-0.5">
                    {health?.active_primary_shards ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Total Active Shards</div>
                  <div className="font-mono text-sm font-semibold text-[var(--koda-text)] mt-0.5">
                    {health?.active_shards ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Relocating / Initializing</div>
                  <div className="font-mono text-sm font-semibold text-[var(--koda-text)] mt-0.5">
                    {health?.relocating_shards ?? 0} / {health?.initializing_shards ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                  <div className="text-[10px] text-zinc-500">Unassigned Shards</div>
                  <div
                    className={`font-mono text-sm font-semibold mt-0.5 ${
                      (health?.unassigned_shards ?? 0) > 0 ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  >
                    {health?.unassigned_shards ?? 0}
                  </div>
                </div>
              </div>

              {(health?.unassigned_shards ?? 0) > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-amber-300 font-medium">
                      <AlertTriangle className="h-4 w-4" />
                      <span>{health.unassigned_shards} unassigned shard(s) detected in cluster</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleExplainUnassigned}
                      className="px-2.5 py-1 rounded bg-amber-600/30 hover:bg-amber-600/40 text-amber-200 border border-amber-500/40 text-[11px] font-medium cursor-pointer"
                    >
                      Explain Unassigned Shards
                    </button>
                  </div>
                  {allocExplain && (
                    <pre className="max-h-48 overflow-auto rounded bg-[#101116] p-2.5 font-mono text-[11px] text-amber-200 whitespace-pre-wrap">
                      {allocExplain}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'nodes' && (
            <div className="rounded-lg border border-[var(--koda-border)] overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[var(--koda-bg)] text-[var(--koda-text-muted)] border-b border-[var(--koda-border)] text-[11px]">
                  <tr>
                    <th className="py-2 px-3">Node Name</th>
                    <th className="py-2 px-3">IP</th>
                    <th className="py-2 px-3">Roles</th>
                    <th className="py-2 px-3">Heap %</th>
                    <th className="py-2 px-3">RAM %</th>
                    <th className="py-2 px-3">CPU %</th>
                    <th className="py-2 px-3">Disk %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#232630] font-mono text-[11px]">
                  {nodes.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-zinc-500 font-sans">
                        No node telemetry available
                      </td>
                    </tr>
                  ) : (
                    nodes.map((n, i) => (
                      <tr key={i} className="hover:bg-[#222530]/60">
                        <td className="py-2 px-3 text-[var(--koda-text)] font-semibold">
                          {n.name} {n.master === '*' && <span className="text-amber-400">★</span>}
                        </td>
                        <td className="py-2 px-3 text-[var(--koda-text-muted)]">{n.ip}</td>
                        <td className="py-2 px-3 text-[var(--koda-accent-hover)]">{n['node.role'] || '-'}</td>
                        <td className="py-2 px-3">{n['heap.percent'] ? `${n['heap.percent']}%` : '-'}</td>
                        <td className="py-2 px-3">{n['ram.percent'] ? `${n['ram.percent']}%` : '-'}</td>
                        <td className="py-2 px-3">{n.cpu ? `${n.cpu}%` : '-'}</td>
                        <td className="py-2 px-3">{n['disk.used_percent'] ? `${n['disk.used_percent']}%` : '-'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'aliases' && (
            <div className="space-y-4">
              {!isReadOnly && (
                <form
                  onSubmit={handleSwapAlias}
                  className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3 space-y-2"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--koda-text)]">
                    <ArrowLeftRight className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Zero-Downtime Atomic Alias Swap (POST /_aliases)</span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    <input
                      type="text"
                      placeholder="Alias name"
                      value={swapAliasName}
                      onChange={(e) => setSwapAliasName(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono"
                    />
                    <input
                      type="text"
                      placeholder="From old index"
                      value={swapOldIndex}
                      onChange={(e) => setSwapOldIndex(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono"
                    />
                    <input
                      type="text"
                      placeholder="To new index"
                      value={swapNewIndex}
                      onChange={(e) => setSwapNewIndex(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono"
                    />
                    <button
                      type="submit"
                      disabled={!swapAliasName.trim() || !swapOldIndex.trim() || !swapNewIndex.trim()}
                      className="px-3 py-1.5 rounded bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      Swap Alias Target
                    </button>
                  </div>
                </form>
              )}

              <div className="rounded-lg border border-[var(--koda-border)] overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[var(--koda-bg)] text-[var(--koda-text-muted)] border-b border-[var(--koda-border)] text-[11px]">
                    <tr>
                      <th className="py-2 px-3">Alias</th>
                      <th className="py-2 px-3">Target Index</th>
                      <th className="py-2 px-3">Write Index</th>
                      <th className="py-2 px-3">Routing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232630] font-mono text-[11px]">
                    {aliases.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-zinc-500 font-sans">
                          No cluster aliases found
                        </td>
                      </tr>
                    ) : (
                      aliases.map((a, idx) => (
                        <tr key={idx} className="hover:bg-[#222530]/60">
                          <td className="py-2 px-3 text-cyan-300 font-semibold">{a.alias}</td>
                          <td className="py-2 px-3 text-[var(--koda-text)]">{a.index}</td>
                          <td className="py-2 px-3">{a['is_write_index'] || '-'}</td>
                          <td className="py-2 px-3 text-[var(--koda-text-muted)]">{a['routing.index'] || '-'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'templates' && (
            <div className="space-y-4">
              <div>
                <div className="text-[11px] font-semibold text-[var(--koda-text)] mb-2">
                  Index Templates ({templates.length})
                </div>
                <div className="rounded-lg border border-[var(--koda-border)] overflow-hidden max-h-52 overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-[var(--koda-bg)] text-[var(--koda-text-muted)] border-b border-[var(--koda-border)] text-[11px]">
                      <tr>
                        <th className="py-2 px-3">Template Name</th>
                        <th className="py-2 px-3">Index Patterns</th>
                        <th className="py-2 px-3">Priority</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#232630] font-mono text-[11px]">
                      {templates.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-zinc-500 font-sans">
                            No index templates found
                          </td>
                        </tr>
                      ) : (
                        templates.map((t) => (
                          <tr key={t.name} className="hover:bg-[#222530]/60">
                            <td className="py-1.5 px-3 text-[var(--koda-text)]">{t.name}</td>
                            <td className="py-1.5 px-3 text-amber-300">{t.patterns}</td>
                            <td className="py-1.5 px-3 text-[var(--koda-text-muted)]">{t.priority}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-[var(--koda-text)] mb-2">
                  Component Templates ({componentTemplates.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {componentTemplates.length === 0 ? (
                    <span className="text-zinc-500 italic">No component templates registered</span>
                  ) : (
                    componentTemplates.map((c) => (
                      <span
                        key={c.name}
                        title={JSON.stringify(c.raw, null, 2)}
                        className="px-2 py-1 rounded bg-[var(--koda-bg)] border border-[var(--koda-border)] font-mono text-[11px] text-[var(--koda-text)]"
                      >
                        {c.name}
                        <span className="ml-1.5 text-zinc-500">
                          {[c.hasMappings && 'mappings', c.hasSettings && 'settings', c.hasAliases && 'aliases']
                            .filter(Boolean)
                            .join('+')}
                        </span>
                      </span>
                    ))
                  )}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-[var(--koda-text)] mb-2">
                  Ingest Pipelines ({pipelines.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {pipelines.length === 0 ? (
                    <span className="text-zinc-500 italic">No ingest pipelines registered</span>
                  ) : (
                    pipelines.map((p) => (
                      <span
                        key={p}
                        className="px-2 py-1 rounded bg-[var(--koda-bg)] border border-[var(--koda-border)] font-mono text-[11px] text-[var(--koda-text)]"
                      >
                        {p}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'lifecycle' && (
            <div className="space-y-3">
              <div className="text-[11px] font-semibold text-[var(--koda-text)]">
                {isOpenSearch ? 'ISM Policies' : 'ILM Policies'} ({lifecyclePolicies.length})
              </div>
              {lifecyclePolicies.length === 0 ? (
                <div className="text-zinc-500 italic">
                  No {isOpenSearch ? 'ISM' : 'ILM'} policies found (or the feature is unavailable on this cluster).
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {lifecyclePolicies.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => setSelectedPolicy(p.name)}
                        className={`px-2 py-1 rounded border font-mono text-[11px] cursor-pointer ${
                          selectedPolicy === p.name
                            ? 'bg-[var(--koda-accent)]/25 border-[var(--koda-accent)]/50 text-blue-200'
                            : 'bg-[var(--koda-bg)] border-[var(--koda-border)] text-[var(--koda-text)] hover:text-white'
                        }`}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                  <pre className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-3 max-h-80 overflow-auto font-mono text-[11px] text-[var(--koda-text)]">
                    {JSON.stringify(lifecyclePolicies.find((p) => p.name === selectedPolicy)?.raw ?? null, null, 2)}
                  </pre>
                </>
              )}
            </div>
          )}
          {activeTab === 'snapshots' && (
            <div className="space-y-4">
              {/* Repository selector & actions bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[var(--koda-text-muted)]">Repository:</span>
                  {repos.length === 0 ? (
                    <span className="text-[11px] text-zinc-500">None registered (GET /_snapshot)</span>
                  ) : (
                    <select
                      value={selectedRepo}
                      onChange={(e) => setSelectedRepo(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1 text-[var(--koda-text)] font-mono text-[11px]"
                    >
                      {repos.map((r) => (
                        <option key={r.name} value={r.name}>
                          {r.name} ({r.type})
                        </option>
                      ))}
                    </select>
                  )}
                  {selectedRepo && (
                    <button
                      type="button"
                      onClick={() => fetchSnapshots(selectedRepo)}
                      disabled={snapshotsLoading}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#222530] hover:bg-[#2a2e3c] text-[var(--koda-text)] border border-[#323645] text-[11px] cursor-pointer disabled:opacity-50"
                      title="Refresh snapshots in selected repository"
                    >
                      <RefreshCw className={`h-3 w-3 ${snapshotsLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  )}
                </div>

                {!isReadOnly && selectedRepo && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateSnapshot((v) => !v);
                      if (!newSnapName) {
                        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                        setNewSnapName(`snap-${ts}`);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create Snapshot</span>
                  </button>
                )}
              </div>

              {/* Create Snapshot form */}
              {!isReadOnly && showCreateSnapshot && selectedRepo && (
                <form
                  onSubmit={handleCreateSnapshot}
                  className="rounded-lg border border-emerald-500/30 bg-[var(--koda-bg)] p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-emerald-300">
                      Create Snapshot in <code className="text-[var(--koda-text)]">{selectedRepo}</code>{' '}
                      <span className="text-zinc-500 font-normal">(wait_for_completion=false)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCreateSnapshot(false)}
                      className="text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] text-[11px] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Snapshot name (e.g. snap-20261204)"
                      value={newSnapName}
                      onChange={(e) => setNewSnapName(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono text-[11px]"
                    />
                    <input
                      type="text"
                      placeholder="Indices (optional, e.g. logs-*,orders — blank = all)"
                      value={newSnapIndices}
                      onChange={(e) => setNewSnapIndices(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono text-[11px]"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--koda-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newSnapIncludeGlobalState}
                        onChange={(e) => setNewSnapIncludeGlobalState(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span>Include global cluster state</span>
                    </label>
                    <button
                      type="submit"
                      disabled={creatingSnapshot || !newSnapName.trim()}
                      className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      {creatingSnapshot ? 'Starting...' : 'Start Snapshot'}
                    </button>
                  </div>
                </form>
              )}

              {/* Restore Snapshot form */}
              {!isReadOnly && restoreTarget && selectedRepo && (
                <form
                  onSubmit={handleRestoreSnapshot}
                  className="rounded-lg border border-[var(--koda-accent)]/30 bg-[var(--koda-bg)] p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[var(--koda-accent-hover)]">
                      Restore Snapshot <code className="text-[var(--koda-text)]">{restoreTarget.snapshot}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => setRestoreTarget(null)}
                      className="text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] text-[11px] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Indices (optional, blank = all in snapshot)"
                      value={restoreIndices}
                      onChange={(e) => setRestoreIndices(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono text-[11px]"
                    />
                    <input
                      type="text"
                      placeholder="Rename pattern (regex, e.g. (.+))"
                      value={restoreRenamePattern}
                      onChange={(e) => setRestoreRenamePattern(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono text-[11px]"
                    />
                    <input
                      type="text"
                      placeholder="Rename replacement (e.g. restored-$1)"
                      value={restoreRenameReplacement}
                      onChange={(e) => setRestoreRenameReplacement(e.target.value)}
                      className="rounded bg-[#1b1c22] border border-[var(--koda-border-strong)] px-2.5 py-1.5 text-[var(--koda-text)] font-mono text-[11px]"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--koda-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={restoreIncludeGlobalState}
                        onChange={(e) => setRestoreIncludeGlobalState(e.target.checked)}
                        className="accent-blue-500"
                      />
                      <span>Include global cluster state</span>
                    </label>
                    <button
                      type="submit"
                      disabled={restoringSnapshot}
                      className="px-3 py-1.5 rounded bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-medium text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      {restoringSnapshot ? 'Restoring...' : 'Restore Snapshot'}
                    </button>
                  </div>
                </form>
              )}

              {/* Snapshot Status / Progress card */}
              {(statusLoading || snapshotStatus) && (
                <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[var(--koda-text)]">
                      Snapshot Status:{' '}
                      <code className="text-cyan-300">{snapshotStatus?.snapshot || '...'}</code>
                    </span>
                    <div className="flex items-center gap-2">
                      {snapshotStatus && (
                        <button
                          type="button"
                          onClick={() => handleViewSnapshotStatus(snapshotStatus.snapshot)}
                          disabled={statusLoading}
                          className="text-[11px] text-[var(--koda-accent-hover)] hover:text-blue-200 cursor-pointer"
                        >
                          Refresh Status
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSnapshotStatus(null)}
                        className="text-[11px] text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                  {statusLoading && !snapshotStatus ? (
                    <div className="text-[11px] text-[var(--koda-text-muted)]">Loading snapshot status...</div>
                  ) : (
                    snapshotStatus && (
                      <div className="space-y-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-3 font-mono">
                          <span className="px-2 py-0.5 rounded bg-[var(--koda-accent-hover)]/15 text-[var(--koda-accent-hover)] border border-[var(--koda-accent)]/30">
                            {snapshotStatus.state}
                          </span>
                          <span className="text-[var(--koda-text)]">
                            Shards: {snapshotStatus.shardsDone}/{snapshotStatus.shardsTotal}
                            {snapshotStatus.shardsFailed > 0 && (
                              <span className="text-rose-400 ml-1">
                                ({snapshotStatus.shardsFailed} failed)
                              </span>
                            )}
                          </span>
                          {snapshotStatus.bytesTotal > 0 && (
                            <span className="text-[var(--koda-text-muted)]">
                              Bytes: {(snapshotStatus.bytesProcessed / (1024 * 1024)).toFixed(1)} MB /{' '}
                              {(snapshotStatus.bytesTotal / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          )}
                          {snapshotStatus.percent !== null && (
                            <span className="text-emerald-300 font-semibold">
                              {snapshotStatus.percent}%
                            </span>
                          )}
                        </div>
                        {snapshotStatus.percent !== null && (
                          <div className="w-full h-1.5 rounded-full bg-[#232630] overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 transition-all"
                              style={{ width: `${snapshotStatus.percent}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>
              )}

              {/* Snapshots Error */}
              {snapshotsError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300 font-mono">
                  {snapshotsError}
                </div>
              )}

              {/* Snapshots Table */}
              <div className="rounded-lg border border-[var(--koda-border)] overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[var(--koda-bg)] text-[var(--koda-text-muted)] border-b border-[var(--koda-border)] text-[11px]">
                    <tr>
                      <th className="py-2 px-3">Snapshot</th>
                      <th className="py-2 px-3">State</th>
                      <th className="py-2 px-3">Started</th>
                      <th className="py-2 px-3">Duration</th>
                      <th className="py-2 px-3">Version</th>
                      <th className="py-2 px-3">Indices</th>
                      <th className="py-2 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232630] font-mono text-[11px]">
                    {repos.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-zinc-500 font-sans">
                          No snapshot repositories registered on this cluster
                        </td>
                      </tr>
                    ) : snapshotsLoading ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-[var(--koda-text-muted)] font-sans">
                          Loading snapshots for "{selectedRepo}"...
                        </td>
                      </tr>
                    ) : snapshots.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-zinc-500 font-sans">
                          No snapshots found in repository "{selectedRepo}"
                        </td>
                      </tr>
                    ) : (
                      snapshots.map((s) => {
                        const stateCls =
                          s.state === 'SUCCESS'
                            ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30'
                            : s.state === 'IN_PROGRESS'
                            ? 'text-[var(--koda-accent-hover)] bg-[var(--koda-accent-hover)]/15 border-[var(--koda-accent)]/30'
                            : s.state === 'PARTIAL'
                            ? 'text-amber-300 bg-amber-500/15 border-amber-500/30'
                            : 'text-rose-300 bg-rose-500/15 border-rose-500/30';
                        return (
                          <tr key={s.uuid || s.snapshot} className="hover:bg-[#222530]/60">
                            <td className="py-2 px-3 text-[var(--koda-text)] font-medium" title={s.uuid || s.snapshot}>
                              {s.snapshot}
                            </td>
                            <td className="py-2 px-3">
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] ${stateCls}`}>
                                {s.state}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-[var(--koda-text-muted)] font-sans">
                              {s.startTime ? new Date(s.startTime).toLocaleString() : '-'}
                            </td>
                            <td className="py-2 px-3 text-amber-300">{s.durationFormatted}</td>
                            <td className="py-2 px-3 text-[var(--koda-text-muted)]">{s.version || '-'}</td>
                            <td
                              className="py-2 px-3 text-[var(--koda-text)] max-w-[180px] truncate"
                              title={s.indices.join(', ')}
                            >
                              {s.indices.length > 0
                                ? `${s.indices.length} (${s.indices.slice(0, 3).join(', ')}${
                                    s.indices.length > 3 ? ', ...' : ''
                                  })`
                                : '0'}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleViewSnapshotStatus(s.snapshot)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#222530] hover:bg-[#2c3040] text-[var(--koda-text)] border border-[#323645] text-[10px] cursor-pointer"
                                  title="View snapshot status / progress"
                                >
                                  <Eye className="h-3 w-3" />
                                  <span>Status</span>
                                </button>
                                {!isReadOnly && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenRestore(s)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--koda-accent)]/20 hover:bg-[var(--koda-accent)]/30 text-[var(--koda-accent-hover)] border border-[var(--koda-accent)]/30 text-[10px] cursor-pointer"
                                      title="Restore snapshot"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      <span>Restore</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSnapshot(s.snapshot)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-[10px] cursor-pointer"
                                      title="Delete snapshot"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'tasks' && (
            <div className="rounded-lg border border-[var(--koda-border)] overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[var(--koda-bg)] text-[var(--koda-text-muted)] border-b border-[var(--koda-border)] text-[11px]">
                  <tr>
                    <th className="py-2 px-3">Task ID</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Duration</th>
                    <th className="py-2 px-3">Description</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#232630] font-mono text-[11px]">
                  {tasks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-zinc-500 font-sans">
                        No active long-running tasks
                      </td>
                    </tr>
                  ) : (
                    tasks.map((t) => (
                      <tr key={t.taskId} className="hover:bg-[#222530]/60">
                        <td className="py-2 px-3 text-[var(--koda-text)]">{t.taskId}</td>
                        <td className="py-2 px-3 text-[var(--koda-accent-hover)]">{t.action}</td>
                        <td className="py-2 px-3 text-amber-300">{t.runningTime}</td>
                        <td className="py-2 px-3 text-[var(--koda-text-muted)] truncate max-w-xs" title={t.description}>
                          {t.description || '-'}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {t.cancellable && !isReadOnly && (
                            <button
                              type="button"
                              onClick={() => handleCancelTask(t.taskId)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-[10px] cursor-pointer"
                            >
                              <Ban className="h-3 w-3" />
                              <span>Cancel</span>
                            </button>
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
    </div>
  );
};
