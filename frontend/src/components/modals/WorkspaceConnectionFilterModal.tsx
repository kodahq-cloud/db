import React, { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuX as X,
  LuSearch as Search,
  LuFilter as Filter,
  LuFolder as Folder,
  LuCheck as Check,
  LuMinus as Minus,
  LuLayers as Layers,
} from 'react-icons/lu';
import {
  WorkspaceItem,
  ConnectionConfig,
  parseWorkspaceConnectionIds,
  getConnectionEnvInfo,
  formatConnectionLocation,
} from '../../types/domain';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { useWorkspaceSessionStore } from '../../stores/useWorkspaceSessionStore';
import { DbDriverIcon } from '../common/DbDriverIcon';

interface WorkspaceConnectionFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspace: WorkspaceItem | null;
}

export const WorkspaceConnectionFilterModal: React.FC<WorkspaceConnectionFilterModalProps> = ({
  isOpen,
  onClose,
  workspace,
}) => {
  const { connections, folders, connectionFolders } = useConnectionStore();
  const { updateWorkspaceConnectionFilter } = useWorkspaceSessionStore();

  const [mode, setMode] = useState<'all' | 'custom'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchText, setSearchText] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !workspace) return;
    const parsed = parseWorkspaceConnectionIds(workspace.connectionIdsJson);
    if (parsed === null) {
      setMode('all');
      setSelectedIds(new Set(connections.map((c) => c.id)));
    } else {
      setMode('custom');
      setSelectedIds(new Set(parsed));
    }
    setSearchText('');
  }, [isOpen, workspace, connections]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const filteredConnections = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter((c) => {
      const location = formatConnectionLocation(c).toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        c.driver.toLowerCase().includes(q) ||
        location.includes(q) ||
        (c.databaseName || '').toLowerCase().includes(q)
      );
    });
  }, [connections, searchText]);

  const grouped = useMemo(() => {
    const validFolderIds = new Set(folders.map((f) => f.id));
    const byFolder: Array<{
      folderId: string | null;
      folderName: string;
      folderColor?: string;
      items: ConnectionConfig[];
    }> = [];

    folders.forEach((folder) => {
      const items = filteredConnections.filter((c) => connectionFolders[c.id] === folder.id);
      if (items.length > 0) {
        byFolder.push({
          folderId: folder.id,
          folderName: folder.name,
          folderColor: folder.color,
          items,
        });
      }
    });

    const ungrouped = filteredConnections.filter((c) => {
      const fId = connectionFolders[c.id];
      return !fId || !validFolderIds.has(fId);
    });
    if (ungrouped.length > 0) {
      byFolder.push({
        folderId: null,
        folderName: folders.length > 0 ? 'Ungrouped' : 'Connections',
        items: ungrouped,
      });
    }

    return byFolder;
  }, [filteredConnections, folders, connectionFolders]);

  if (!isOpen || !workspace) return null;

  const toggleConnection = (connId: string) => {
    setMode('custom');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(connId)) {
        next.delete(connId);
      } else {
        next.add(connId);
      }
      return next;
    });
  };

  const toggleFolder = (items: ConnectionConfig[]) => {
    setMode('custom');
    const allSelected = items.every((c) => selectedIds.has(c.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        items.forEach((c) => next.delete(c.id));
      } else {
        items.forEach((c) => next.add(c.id));
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setMode('custom');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredConnections.forEach((c) => next.add(c.id));
      return next;
    });
  };

  const handleClearFiltered = () => {
    setMode('custom');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredConnections.forEach((c) => next.delete(c.id));
      return next;
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      if (mode === 'all') {
        await updateWorkspaceConnectionFilter(workspace.id, null);
      } else {
        // Keep only IDs that still exist in connections
        const validIds = new Set(connections.map((c) => c.id));
        const finalIds = Array.from(selectedIds).filter((id) => validIds.has(id));
        await updateWorkspaceConnectionFilter(workspace.id, finalIds);
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const activeSelectedCount = connections.filter((c) => selectedIds.has(c.id)).length;

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnEscape={false} overlayClassName="z-120 bg-black/60 backdrop-blur-[2px]" className="w-full max-w-lg rounded-xl border border-border-strong bg-surface shadow-2xl max-h-[82vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-background">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex size-7 items-center justify-center rounded-lg bg-primary-hover/15 border border-primary/30 text-primary shrink-0">
              <Filter className="size-3.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-white truncate">
                Workspace Connections — {workspace.name}
              </h3>
              <p className="text-label text-muted-foreground truncate">
                Choose which connections appear when this workspace is active
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-elevated hover:text-white transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Mode Selector */}
        <div className="px-4 pt-3 pb-2 border-b border-border bg-background space-y-2.5">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-surface-alt border border-border">
            <button
              type="button"
              onClick={() => {
                setMode('all');
                setSelectedIds(new Set(connections.map((c) => c.id)));
              }}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-label font-medium transition-colors cursor-pointer ${
                mode === 'all'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-hover'
              }`}
            >
              <Layers className="size-3" />
              <span>All Connections ({connections.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('custom')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-label font-medium transition-colors cursor-pointer ${
                mode === 'custom'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-hover'
              }`}
            >
              <Filter className="size-3" />
              <span>Selected Only ({activeSelectedCount})</span>
            </button>
          </div>

          {/* Search & Quick Actions */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-2 pointer-events-none" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search by name, driver, host, database..."
                className="w-full rounded-md bg-surface-alt pl-8 pr-7 py-1.5 text-xs text-foreground border border-border focus:border-primary focus:outline-hidden placeholder-neutral-tint"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className="absolute right-2 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleSelectAllFiltered}
              className="px-2 py-1.5 rounded-md border border-border bg-surface-alt hover:bg-elevated text-label text-foreground hover:text-white transition-colors cursor-pointer shrink-0"
            >
              Select All
            </button>
            <button
              type="button"
              onClick={handleClearFiltered}
              className="px-2 py-1.5 rounded-md border border-border bg-surface-alt hover:bg-elevated text-label text-muted-foreground hover:text-white transition-colors cursor-pointer shrink-0"
            >
              Clear
            </button>
          </div>
        </div>

        {/* Connection List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {connections.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No connections configured yet.
            </div>
          ) : grouped.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No connections match "{searchText}".
            </div>
          ) : (
            grouped.map((group) => {
              const allGroupChecked =
                mode === 'all' || group.items.every((c) => selectedIds.has(c.id));
              const someGroupChecked =
                mode === 'custom' &&
                !allGroupChecked &&
                group.items.some((c) => selectedIds.has(c.id));

              return (
                <div
                  key={group.folderId ?? '__ungrouped__'}
                  className="rounded-lg border border-border bg-background overflow-hidden"
                >
                  {/* Group Header */}
                  <button
                    type="button"
                    onClick={() => toggleFolder(group.items)}
                    className="w-full flex items-center justify-between px-3 py-2 bg-surface border-b border-border hover:bg-hover transition-colors cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`flex size-4 items-center justify-center rounded border transition-colors shrink-0 ${
                          allGroupChecked
                            ? 'bg-primary border-primary text-white'
                            : someGroupChecked
                            ? 'bg-primary/30 border-primary text-primary-hover'
                            : 'bg-surface-alt border-border-strong text-transparent'
                        }`}
                      >
                        {allGroupChecked ? (
                          <Check className="size-3 stroke-[2.5]" />
                        ) : someGroupChecked ? (
                          <Minus className="size-3 stroke-[2.5]" />
                        ) : null}
                      </span>
                      {group.folderId && (
                        <Folder
                          className="size-3.5 shrink-0"
                          style={{ color: group.folderColor || '#3b82f6' }}
                        />
                      )}
                      <span className="text-label font-semibold text-foreground truncate">
                        {group.folderName}
                      </span>
                    </div>
                    <span className="text-2xs font-mono text-muted-foreground shrink-0">
                      {group.items.filter((c) => mode === 'all' || selectedIds.has(c.id)).length}/
                      {group.items.length}
                    </span>
                  </button>

                  {/* Group Items */}
                  <div className="divide-y divide-border">
                    {group.items.map((conn) => {
                      const isChecked = mode === 'all' || selectedIds.has(conn.id);
                      const envInfo = getConnectionEnvInfo(conn);
                      const location = formatConnectionLocation(conn);

                      return (
                        <button
                          key={conn.id}
                          type="button"
                          onClick={() => toggleConnection(conn.id)}
                          className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors cursor-pointer ${
                            isChecked
                              ? 'bg-primary-hover/[0.04] hover:bg-primary-hover/[0.08]'
                              : 'hover:bg-hover opacity-70 hover:opacity-100'
                          }`}
                        >
                          <span
                            className={`flex size-4 items-center justify-center rounded border transition-colors shrink-0 ${
                              isChecked
                                ? 'bg-primary border-primary text-white'
                                : 'bg-surface-alt border-border-strong text-transparent'
                            }`}
                          >
                            {isChecked && <Check className="size-3 stroke-[2.5]" />}
                          </span>

                          <DbDriverIcon driver={conn.driver} className="size-4 shrink-0" />

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-foreground truncate">
                                {conn.name}
                              </span>
                              {envInfo.label && (
                                <span
                                  className="px-1 py-0.2 rounded text-3xs font-bold uppercase tracking-wider shrink-0"
                                  style={{
                                    backgroundColor: `${envInfo.color}20`,
                                    color: envInfo.color,
                                    border: `1px solid ${envInfo.color}40`,
                                  }}
                                >
                                  {envInfo.label}
                                </span>
                              )}
                            </div>
                            <div className="text-2xs text-muted-foreground font-mono truncate">
                              {conn.driver} • {location}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-background">
          <div className="text-label text-muted-foreground">
            {mode === 'all' ? (
              <span>Showing all {connections.length} connections</span>
            ) : (
              <span>
                <span className="text-primary font-semibold">{activeSelectedCount}</span> of{' '}
                {connections.length} connections selected
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md text-xs text-muted-foreground hover:text-white hover:bg-elevated transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="px-3.5 py-1.5 rounded-md bg-primary hover:bg-primary-hover disabled:opacity-50 text-xs font-medium text-white shadow-xs transition-colors cursor-pointer"
            >
              {isSaving ? 'Saving...' : 'Apply Filter'}
            </button>
          </div>
        </div>
      </Dialog>
  );
};
