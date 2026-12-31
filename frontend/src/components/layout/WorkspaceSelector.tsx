import React, { useState, useRef, useEffect } from 'react';
import { useWorkspaceSessionStore } from '../../stores/useWorkspaceSessionStore';
import { useWorkbenchStore } from '../../stores/useWorkbenchStore';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { WorkspaceItem, parseWorkspaceConnectionIds } from '../../types/domain';
import { WorkspaceConnectionFilterModal } from '../modals/WorkspaceConnectionFilterModal';
import { LuBriefcase as Briefcase, LuChevronDown as ChevronDown, LuCheck as Check, LuPlus as Plus, LuLayers as Layers, LuFilter as Filter } from 'react-icons/lu';

export const WorkspaceSelector: React.FC = () => {
  const {
    workspaces,
    activeWorkspaceId,
    switchWorkspace,
    createBlankWorkspace,
    loadWorkspaces,
    hasLoaded,
    isLoading,
  } = useWorkspaceSessionStore();

  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [filterModalWorkspace, setFilterModalWorkspace] = useState<WorkspaceItem | null>(null);
  const totalConnectionsCount = useConnectionStore((s) => s.connections.length);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!hasLoaded && !isLoading) {
      loadWorkspaces();
    }
  }, [hasLoaded, isLoading, loadWorkspaces]);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0];
  const displayName = activeWorkspace?.name || 'Default Workspace';

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsCreating(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isCreating && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isCreating]);

  const handleSelectWorkspace = async (wsId: string) => {
    if (wsId === activeWorkspaceId) {
      setIsOpen(false);
      return;
    }
    await switchWorkspace(
      wsId,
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
    setIsOpen(false);
  };

  const handleCreateNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    const newId = await createBlankWorkspace(newWsName.trim());
    if (newId) {
      useWorkbenchStore.setState({
        tabs: [],
        activeTabId: null,
      });
      setNewWsName('');
      setIsCreating(false);
      setIsOpen(false);
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-foreground hover:bg-white/[0.06] hover:text-white cursor-pointer transition-colors group max-w-[220px] ${
          isOpen ? 'bg-white/[0.08] text-white' : ''
        }`}
        title="Active Workspace — Click to switch or create new"
      >
        <Briefcase className="size-3.5 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
        <span className="truncate font-medium text-xs text-foreground group-hover:text-white">
          {displayName}
        </span>
        <ChevronDown
          className={`size-3 text-muted-foreground group-hover:text-foreground transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-foreground' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="absolute left-0 top-full mt-1 z-50 w-64 rounded-md border border-border-strong bg-surface shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-100">
          <div className="px-3 py-1.5 border-b border-border flex items-center justify-between text-label font-semibold text-muted-foreground uppercase tracking-wider bg-background">
            <span>Workspaces</span>
            <span className="text-2xs text-muted-foreground font-normal lowercase">
              {workspaces.length} saved
            </span>
          </div>

          <div className="max-h-60 overflow-y-auto py-1 divide-y divide-border/50">
            {workspaces.map((ws) => {
              const isActive = ws.id === activeWorkspaceId;
              let tabCount = 0;
              try {
                tabCount = JSON.parse(ws.tabsJson || '[]').length;
              } catch {}
              const allowedIds = parseWorkspaceConnectionIds(ws.connectionIdsJson);
              const isFiltered = allowedIds !== null;

              return (
                <div
                  key={ws.id}
                  onClick={() => handleSelectWorkspace(ws.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 text-left hover:bg-hover transition-colors cursor-pointer group ${
                    isActive ? 'bg-primary/10 text-white' : 'text-foreground'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Briefcase
                      className={`size-3.5 shrink-0 ${
                        isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate group-hover:text-white">
                        {ws.name}
                      </div>
                      <div className="text-2xs text-muted-foreground flex items-center gap-1.5 mt-0.5">
                        <span className="flex items-center gap-1">
                          <Layers className="size-2.5" />
                          <span>{tabCount} tabs</span>
                        </span>
                        {isFiltered && (
                          <span className="text-primary font-medium">
                            • {allowedIds.length}/{totalConnectionsCount} conns
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsOpen(false);
                        setFilterModalWorkspace(ws);
                      }}
                      className={`p-1 rounded transition-colors cursor-pointer ${
                        isFiltered
                          ? 'text-primary hover:bg-primary-hover/20'
                          : 'text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground hover:bg-elevated'
                      }`}
                      title="Filter connections in this workspace"
                    >
                      <Filter className="size-3" />
                    </button>
                    {isActive && (
                      <Check className="size-3.5 text-primary shrink-0" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Create New Workspace */}
          <div className="p-2 border-t border-border bg-background">
            {isCreating ? (
              <form onSubmit={handleCreateNew} className="flex flex-col gap-1.5">
                <input
                  ref={inputRef}
                  type="text"
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="New workspace name..."
                  className="w-full px-2 py-1 rounded bg-surface border border-border-strong text-xs text-white placeholder-neutral-tint focus:outline-hidden focus:border-primary"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreating(false);
                      setNewWsName('');
                    }}
                    className="px-2 py-0.5 rounded text-label text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!newWsName.trim()}
                    className="px-2 py-0.5 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 text-label font-medium text-white cursor-pointer shadow-xs"
                  >
                    Create
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setIsCreating(true)}
                className="w-full flex items-center justify-center gap-1.5 py-1 rounded hover:bg-hover text-label font-medium text-primary hover:text-primary-hover transition-colors cursor-pointer"
              >
                <Plus className="size-3" />
                <span>New Blank Workspace</span>
              </button>
            )}
          </div>
        </div>
      )}

      <WorkspaceConnectionFilterModal
        isOpen={Boolean(filterModalWorkspace)}
        onClose={() => setFilterModalWorkspace(null)}
        workspace={filterModalWorkspace}
      />
    </div>
  );
};
