import React, { useState, useEffect } from 'react';
import {
  LuFileCode as FileCode,
  LuUsers as Users,
  LuTable as Table,
  LuPencil as Pencil,
  LuCopy as Copy,
  LuRefreshCw as RefreshCw,
  LuEraser as Eraser,
  LuTrash2 as Trash2,
  LuX as X,
  LuColumns2 as Columns,
  LuTerminal as Terminal,
  LuChevronRight as ChevronRight,
  LuPlus as Plus,
} from 'react-icons/lu';
import { ConnectionConfig, WorkbenchTab } from '../../types/domain';
import { ConsoleRecord } from '../../stores/useWorkbenchStore';
import { getDriverCapabilities } from '../../utils/driverCapabilities';

export interface TabContextMenuProps {
  isOpen: boolean;
  x: number;
  y: number;
  tab?: WorkbenchTab;
  tabs?: WorkbenchTab[];
  consoles?: ConsoleRecord[];
  activeTabId?: string | null;
  splitTabId?: string | null;
  tabCount?: number;
  resolveTableTabMeta: (tab: WorkbenchTab) => {
    conn?: ConnectionConfig;
    driver: string;
    objectType: string;
  };
  onCloseMenu: () => void;
  onOpenRename: (id: string, title: string) => void;
  onDuplicateTab: (id: string) => void;
  onOpenSplitView?: (id: string) => void;
  onCloseSplitView?: () => void;
  onReloadTableData: (tab: WorkbenchTab) => void;
  onNewConsole?: (tab: WorkbenchTab) => void;
  onSelectConsole?: (consoleRecord: ConsoleRecord) => void;
  onTruncateTable: (tab: WorkbenchTab) => void;
  onDropTable: (tab: WorkbenchTab) => void;
  onCloseTab: (id: string) => void;
  onCloseOtherTabs: (id: string) => void;
  onCloseAllTabs: () => void;
}

export const TabContextMenu: React.FC<TabContextMenuProps> = ({
  isOpen,
  x,
  y,
  tab,
  tabs = [],
  consoles = [],
  activeTabId,
  splitTabId,
  tabCount = 0,
  resolveTableTabMeta,
  onCloseMenu,
  onOpenRename,
  onDuplicateTab,
  onOpenSplitView,
  onCloseSplitView,
  onReloadTableData,
  onNewConsole,
  onSelectConsole,
  onTruncateTable,
  onDropTable,
  onCloseTab,
  onCloseOtherTabs,
  onCloseAllTabs,
}) => {
  const [isConsoleSubmenuOpen, setIsConsoleSubmenuOpen] = useState(false);

  useEffect(() => {
    setIsConsoleSubmenuOpen(false);
  }, [isOpen, tab?.id]);

  if (!isOpen || !tab) return null;

  const isTableTab = tab.type === 'table_data';
  const tableMeta = isTableTab ? resolveTableTabMeta(tab) : null;
  const canMutateTable = Boolean(
    isTableTab && tab.table && !tableMeta?.conn?.isReadOnly && tableMeta?.driver !== 'redis'
  );
  const isView = tableMeta?.objectType === 'view' || tableMeta?.objectType === 'materialized_view';
  const connectionConsoles = isTableTab && tab.connectionId
    ? consoles.filter((c) => c.connectionId === tab.connectionId)
    : [];
  const openSubmenuLeft =
    typeof window !== 'undefined' && x + 190 + 210 > window.innerWidth;

  return (
    <div
      className="fixed z-50 min-w-[190px] rounded-lg border border-border bg-surface/95 backdrop-blur-md p-1 shadow-2xl text-xs text-foreground select-none animate-in fade-in zoom-in-95 duration-100"
      style={{ top: y, left: x }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="px-2.5 py-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground border-b border-border mb-1 truncate flex items-center gap-1.5">
        {tab.type === 'worksheet' ? (
          <FileCode className="size-3 text-primary" />
        ) : tab.type === 'users' ? (
          <Users className="size-3 text-warning" />
        ) : (
          <Table className="size-3 text-success" />
        )}
        <span className="truncate">{tab.title}</span>
      </div>

      {tab.type === 'worksheet' && (
        <>
          <button
            type="button"
            onClick={() => {
              onCloseMenu();
              onOpenRename(tab.id, tab.title);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
          >
            <Pencil className="size-3.5 text-muted-foreground group-hover:text-white" />
            <span>Rename Tab...</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCloseMenu();
              onDuplicateTab(tab.id);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
          >
            <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
            <span>Duplicate Console</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const content = tab.content || '';
              onCloseMenu();
              navigator.clipboard.writeText(content).catch(() => {});
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
          >
            <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
            <span>Copy SQL</span>
          </button>
        </>
      )}

      {isTableTab && (
        <>
          <button
            type="button"
            onClick={() => {
              onCloseMenu();
              onReloadTableData(tab);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
          >
            <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
            <span>Reload Data</span>
          </button>

          <div
            className="relative"
            onMouseEnter={() => setIsConsoleSubmenuOpen(true)}
            onMouseLeave={() => setIsConsoleSubmenuOpen(false)}
          >
            <button
              type="button"
              onClick={() => setIsConsoleSubmenuOpen((prev) => !prev)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md transition-colors text-left cursor-pointer group ${
                isConsoleSubmenuOpen
                  ? 'bg-primary text-white'
                  : 'hover:bg-primary hover:text-white text-foreground'
              }`}
            >
              <span className="flex items-center gap-2">
                <Terminal
                  className={`size-3.5 ${
                    isConsoleSubmenuOpen
                      ? 'text-white'
                      : 'text-muted-foreground group-hover:text-white'
                  }`}
                />
                <span>Console</span>
              </span>
              <ChevronRight
                className={`size-3.5 ${
                  isConsoleSubmenuOpen
                    ? 'text-white'
                    : 'text-muted-foreground group-hover:text-white'
                }`}
              />
            </button>

            {isConsoleSubmenuOpen && (
              <div
                className={`absolute top-0 z-50 ${
                  openSubmenuLeft ? 'right-full pr-1' : 'left-full pl-1'
                }`}
              >
                <div className="min-w-[200px] max-w-[280px] max-h-[260px] overflow-y-auto rounded-lg border border-border bg-surface/95 backdrop-blur-md p-1 shadow-2xl text-xs text-foreground">
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMenu();
                      onNewConsole?.(tab);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Plus className="size-3.5 text-primary group-hover:text-white shrink-0" />
                    <span>New Console</span>
                  </button>

                  {connectionConsoles.length > 0 && (
                    <>
                      <div className="my-1 border-t border-border" />
                      {connectionConsoles.map((consoleRecord) => {
                        const isOpenTab = tabs.some((t) => t.id === consoleRecord.id);
                        return (
                          <button
                            key={consoleRecord.id}
                            type="button"
                            onClick={() => {
                              onCloseMenu();
                              onSelectConsole?.(consoleRecord);
                            }}
                            title={
                              consoleRecord.database
                                ? `${consoleRecord.title} (${consoleRecord.database})`
                                : consoleRecord.title
                            }
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <FileCode className="size-3.5 text-primary group-hover:text-white shrink-0" />
                              <span className="truncate">{consoleRecord.title}</span>
                              {isOpenTab && (
                                <span
                                  className="size-1.5 rounded-full bg-accent-emerald shrink-0"
                                  title="Currently open"
                                />
                              )}
                            </span>
                            {consoleRecord.database && (
                              <span className="text-2xs font-mono text-muted-foreground group-hover:text-accent-blue-soft truncate max-w-[80px] shrink-0">
                                {consoleRecord.database}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <div className="my-1 border-t border-border" />

      {onOpenSplitView && splitTabId !== tab.id && (tab.id !== activeTabId || tabCount > 1) && (
        <button
          type="button"
          onClick={() => {
            onCloseMenu();
            onOpenSplitView(tab.id);
          }}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
        >
          <Columns className="size-3.5 text-accent-cyan group-hover:text-white" />
          <span>Open in Right Sidebar (Split)</span>
        </button>
      )}

      {onCloseSplitView && splitTabId === tab.id && (
        <button
          type="button"
          onClick={() => {
            onCloseMenu();
            onCloseSplitView();
          }}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-elevated hover:text-white text-foreground transition-colors text-left cursor-pointer group"
        >
          <Columns className="size-3.5 text-muted-foreground group-hover:text-white" />
          <span>Close Right Sidebar (Split)</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          onCloseMenu();
          onCloseTab(tab.id);
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
      >
        <X className="size-3.5 text-destructive group-hover:text-white" />
        <span>Close Tab</span>
      </button>

      <button
        type="button"
        onClick={() => {
          onCloseMenu();
          onCloseOtherTabs(tab.id);
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-elevated hover:text-foreground text-muted-foreground transition-colors text-left cursor-pointer group"
      >
        <X className="size-3.5 text-muted-foreground group-hover:text-white" />
        <span>Close Other Tabs</span>
      </button>

      <button
        type="button"
        onClick={() => {
          onCloseMenu();
          onCloseAllTabs();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-elevated hover:text-foreground text-muted-foreground transition-colors text-left cursor-pointer group"
      >
        <X className="size-3.5 text-muted-foreground group-hover:text-white" />
        <span>Close All Tabs</span>
      </button>

      {canMutateTable && (
        <>
          <div className="my-1 border-t border-border" />
          {!isView && (
            <button
              type="button"
              onClick={() => {
                onCloseMenu();
                onTruncateTable(tab);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
            >
              <Eraser className="size-3.5 text-destructive group-hover:text-white" />
              <span>
                {(() => {
                  const caps = getDriverCapabilities(tableMeta?.driver);
                  if (caps.category === 'relational' || caps.category === 'olap') return 'Truncate Table...';
                  if (caps.category === 'document') return 'Clear Collection...';
                  return `Clear All ${caps.recordPluralLabel}...`;
                })()}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onCloseMenu();
              onDropTable(tab);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
          >
            <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
            <span>
              {(() => {
                const caps = getDriverCapabilities(tableMeta?.driver);
                if (caps.category === 'search') return 'Delete Index...';
                if (caps.category === 'document' || caps.category === 'vector') return 'Drop Collection...';
                return `Drop ${tableMeta?.objectType === 'view' ? 'View' : caps.entityLabel}...`;
              })()}
            </span>
          </button>
        </>
      )}
    </div>
  );
};
