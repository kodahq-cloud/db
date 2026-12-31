import React, { useState } from 'react';
import { useWorkspaceSessionStore } from '../../stores/useWorkspaceSessionStore';
import { useWorkbenchStore } from '../../stores/useWorkbenchStore';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { WorkspaceItem, parseWorkspaceConnectionIds } from '../../types/domain';
import { WorkspaceConnectionFilterModal } from '../modals/WorkspaceConnectionFilterModal';
import {
  LuBriefcase as Briefcase,
  LuPlus as Plus,
  LuPencil as Pencil,
  LuTrash2 as Trash2,
  LuCheck as Check,
  LuX as X,
  LuLayers as Layers,
  LuSearch as Search,
  LuSparkles as Sparkles,
  LuFileCode as FileCode,
  LuTable as Table,
  LuFilter as Filter,
} from 'react-icons/lu';
import { confirmDialog } from '../../stores/useAlertStore';

export const WorkspaceList: React.FC = () => {
  const {
    workspaces,
    activeWorkspaceId,
    createBlankWorkspace,
    switchWorkspace,
    renameWorkspace,
    deleteWorkspace,
    loadWorkspaces,
    hasLoaded,
    isLoading,
  } = useWorkspaceSessionStore();

  React.useEffect(() => {
    if (!hasLoaded && !isLoading) {
      loadWorkspaces();
    }
  }, [hasLoaded, isLoading, loadWorkspaces]);

  const { tabs, activeTabId } = useWorkbenchStore();
  const totalConnectionsCount = useConnectionStore((s) => s.connections.length);

  const [filterText, setFilterText] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [filterModalWorkspace, setFilterModalWorkspace] = useState<WorkspaceItem | null>(null);

  // Inline Rename state
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [editNameVal, setEditNameVal] = useState('');

  const handleStartRename = (id: string, currentName: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditingWorkspaceId(id);
    setEditNameVal(currentName);
  };

  const handleConfirmRename = async (id: string) => {
    if (editNameVal.trim()) {
      await renameWorkspace(id, editNameVal.trim());
    }
    setEditingWorkspaceId(null);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkspaceName.trim()) return;

    // Snapshot current workspace tabs first
    const currentTabs = useWorkbenchStore.getState().tabs;
    const currentActiveId = useWorkbenchStore.getState().activeTabId;
    if (activeWorkspaceId) {
      await useWorkspaceSessionStore.getState().saveCurrentWorkspace(currentTabs, currentActiveId);
    }

    const createdId = await createBlankWorkspace(newWorkspaceName.trim());
    if (createdId) {
      // Clear tabs for the new blank workspace
      useWorkbenchStore.setState({ tabs: [], activeTabId: null });
      setIsCreating(false);
      setNewWorkspaceName('');
    }
  };

  const handleSwitch = async (targetId: string) => {
    if (targetId === activeWorkspaceId) return;

    await switchWorkspace(
      targetId,
      () => ({
        tabs: useWorkbenchStore.getState().tabs,
        activeTabId: useWorkbenchStore.getState().activeTabId,
      }),
      (newTabs, newActiveId) => {
        useWorkbenchStore.setState({
          tabs: newTabs,
          activeTabId: newActiveId,
        });
      }
    );
  };

  const handleDelete = async (id: string, name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await confirmDialog({
      title: 'Delete Workspace',
      message: `Are you sure you want to delete workspace "${name}"? All saved tabs and view conditions in this workspace will be removed.`,
      confirmLabel: 'Delete',
      isDanger: true,
    });
    if (!ok) return;

    await deleteWorkspace(id, () => {
      // If deleted workspace was active, reset tabs or load next active
      const nextWs = useWorkspaceSessionStore.getState().workspaces.find((w) => w.isActive);
      if (nextWs) {
        let parsedTabs: any[] = [];
        try {
          parsedTabs = JSON.parse(nextWs.tabsJson || '[]');
        } catch {}
        const defaultActiveId = parsedTabs.length > 0 ? (parsedTabs[0]?.id as string) : null;
        useWorkbenchStore.setState({
          tabs: parsedTabs,
          activeTabId: nextWs.activeTabId || defaultActiveId,
        });
      } else {
        useWorkbenchStore.setState({ tabs: [], activeTabId: null });
      }
    });
  };

  const filtered = workspaces.filter((w) =>
    w.name.toLowerCase().includes(filterText.toLowerCase())
  );

  return (
    <div className="flex h-full flex-col bg-surface text-xs select-none relative">
      {/* Search & Actions Bar */}
      <div className="p-2 border-b border-border flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="size-3 text-muted-foreground absolute left-2 top-2 pointer-events-none" />
          <input
            type="text"
            placeholder="Filter workspaces..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            className="w-full rounded bg-surface-alt pl-6 pr-2 py-1 text-label text-foreground border border-border focus:border-primary focus:outline-hidden"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setIsCreating(true);
            setNewWorkspaceName(`Workspace ${workspaces.length + 1}`);
          }}
          className="flex items-center gap-1 h-6 px-2 rounded bg-primary hover:bg-primary-hover text-white font-medium text-label cursor-pointer transition-colors shrink-0 shadow-xs"
          title="Create New Blank Workspace"
        >
          <Plus className="size-3 stroke-[2.5]" />
          <span>New</span>
        </button>
      </div>

      {/* Creation Modal / In-place Box */}
      {isCreating && (
        <form
          onSubmit={handleCreateSubmit}
          className="p-3 bg-background border-b border-border flex flex-col gap-2.5 animate-in fade-in slide-in-from-top-2 duration-150"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground text-label flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-primary" />
              New Blank Workspace
            </span>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="p-0.5 text-muted-foreground hover:text-white rounded hover:bg-elevated"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <input
            type="text"
            autoFocus
            value={newWorkspaceName}
            onChange={(e) => setNewWorkspaceName(e.target.value)}
            placeholder="Workspace name..."
            className="w-full rounded bg-surface-alt px-2.5 py-1 text-xs text-white border border-primary/50 focus:border-primary focus:outline-hidden"
          />

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="px-2 py-0.5 rounded text-label text-muted-foreground hover:text-white hover:bg-elevated"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-2.5 py-0.5 rounded bg-primary hover:bg-primary-hover text-white font-medium text-label shadow-xs"
            >
              Create
            </button>
          </div>
        </form>
      )}

      {/* Workspaces List */}
      <div className="flex-1 overflow-auto p-2 space-y-1.5">
        {filtered.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">
            <Briefcase className="size-8 mx-auto mb-2 text-muted-foreground/75 stroke-[1.5]" />
            <p>No workspaces found</p>
            <button
              onClick={() => {
                setIsCreating(true);
                setNewWorkspaceName(`Workspace ${workspaces.length + 1}`);
              }}
              className="mt-2 text-primary hover:underline cursor-pointer text-label"
            >
              + Create Blank Workspace
            </button>
          </div>
        ) : (
          filtered.map((ws) => {
            const isActive = ws.id === activeWorkspaceId;
            let tabCount = 0;
            let tabPreviews: Array<{ title: string; type: string }> = [];
            try {
              const parsed = JSON.parse(ws.tabsJson || '[]');
              tabCount = parsed.length;
              tabPreviews = parsed.slice(0, 3);
            } catch {}

            const isEditingThis = editingWorkspaceId === ws.id;
            const allowedIds = parseWorkspaceConnectionIds(ws.connectionIdsJson);
            const isFiltered = allowedIds !== null;

            return (
              <div
                key={ws.id}
                onClick={() => handleSwitch(ws.id)}
                className={`group relative rounded-lg border p-2.5 cursor-pointer transition-all ${
                  isActive
                    ? 'bg-elevated border-primary/60 shadow-sm'
                    : 'bg-background border-border hover:bg-hover hover:border-border-strong'
                }`}
              >
                {/* Active Indicator Strip */}
                <div
                  className={`absolute left-0 top-2 bottom-2 w-1 rounded-r bg-primary-hover ${
                    isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-40'
                  }`}
                />

                <div className="flex items-start justify-between gap-2 pl-1.5">
                  <div className="flex-1 min-w-0">
                    {isEditingThis ? (
                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editNameVal}
                          onChange={(e) => setEditNameVal(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleConfirmRename(ws.id);
                            if (e.key === 'Escape') setEditingWorkspaceId(null);
                          }}
                          className="w-full bg-surface-alt border border-primary rounded px-1.5 py-0.5 text-xs text-white outline-hidden"
                        />
                        <button
                          type="button"
                          onClick={() => handleConfirmRename(ws.id)}
                          className="p-1 rounded text-success hover:bg-accent-emerald-deep"
                        >
                          <Check className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingWorkspaceId(null)}
                          className="p-1 rounded text-muted-foreground hover:bg-elevated"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span
                          onDoubleClick={(e) => handleStartRename(ws.id, ws.name, e)}
                          className={`font-semibold truncate text-xs ${
                            isActive ? 'text-white' : 'text-foreground'
                          }`}
                          title="Double-click to rename"
                        >
                          {ws.name}
                        </span>
                        {isActive && (
                          <span className="px-1.5 py-0.2 rounded bg-primary-hover/20 text-primary-hover border border-primary/30 font-mono text-3xs font-bold uppercase tracking-wider shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-2 mt-1 text-2xs text-muted-foreground font-mono flex-wrap">
                      <span className="flex items-center gap-1">
                        <Layers className="size-3 text-muted-foreground" />
                        {tabCount} tab{tabCount !== 1 ? 's' : ''}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFilterModalWorkspace(ws);
                        }}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-3xs font-sans transition-colors cursor-pointer ${
                          isFiltered
                            ? 'bg-primary-hover/15 text-primary-hover border border-primary/30 hover:bg-primary-hover/25'
                            : 'bg-surface-alt text-muted-foreground border border-border hover:text-foreground hover:border-border-strong'
                        }`}
                        title="Filter which connections appear in this workspace"
                      >
                        <Filter className="size-2.5" />
                        <span>
                          {isFiltered
                            ? `${allowedIds.length}/${totalConnectionsCount} conns`
                            : 'All conns'}
                        </span>
                      </button>
                      {isActive && (
                        <span className="text-accent-emerald/90 text-2xs font-sans flex items-center gap-1">
                          <span className="size-1.5 rounded-full bg-accent-emerald animate-pulse" />
                          Auto-saving
                        </span>
                      )}
                    </div>

                    {/* Previews of open tabs */}
                    {tabPreviews.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 mt-1.5">
                        {tabPreviews.map((t, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 max-w-[120px] px-1.5 py-0.5 rounded bg-surface-alt border border-border text-3xs text-muted-foreground truncate"
                          >
                            {t.type === 'worksheet' ? (
                              <FileCode className="size-2.5 text-primary shrink-0" />
                            ) : (
                              <Table className="size-2.5 text-success shrink-0" />
                            )}
                            <span className="truncate">{t.title}</span>
                          </span>
                        ))}
                        {tabCount > 3 && (
                          <span className="text-3xs text-muted-foreground font-mono">
                            +{tabCount - 3} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Quick Action Buttons on Hover */}
                  {!isEditingThis && (
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFilterModalWorkspace(ws);
                        }}
                        className={`p-1 rounded transition-colors ${
                          isFiltered
                            ? 'text-primary hover:text-primary-hover hover:bg-hover'
                            : 'text-muted-foreground hover:text-white hover:bg-hover'
                        }`}
                        title="Filter Connections"
                      >
                        <Filter className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleStartRename(ws.id, ws.name, e)}
                        className="p-1 rounded text-muted-foreground hover:text-white hover:bg-hover transition-colors"
                        title="Rename Workspace"
                      >
                        <Pencil className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleDelete(ws.id, ws.name, e)}
                        className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-hover transition-colors"
                        title="Delete Workspace"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <WorkspaceConnectionFilterModal
        isOpen={Boolean(filterModalWorkspace)}
        onClose={() => setFilterModalWorkspace(null)}
        workspace={filterModalWorkspace}
      />
    </div>
  );
};

