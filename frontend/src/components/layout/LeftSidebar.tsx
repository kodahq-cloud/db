import React from 'react';
import { DatabaseExplorer } from './DatabaseExplorer';
import { WorkspaceList } from './WorkspaceList';
import { LuDatabase as Database, LuBriefcase as Briefcase, LuPlus as Plus, LuX as X } from 'react-icons/lu';
import { Popover } from '../common/Popover';

export type LeftSidebarTab = 'explorer' | 'workspaces';

const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.userAgent || navigator.platform);

interface LeftSidebarProps {
  activeTab: LeftSidebarTab;
  onTabChange: (tab: LeftSidebarTab) => void;
  onCollapse?: () => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  activeTab,
  onTabChange,
  onCollapse,
}) => {
  return (
    <div className="flex h-full flex-col bg-surface text-xs select-none relative overflow-hidden">
      {/* Unified Tab Bar Header (Symmetric to RightSidebar) */}
      <div className="flex h-10 items-center justify-between border-b border-border px-2 bg-background shrink-0">
        {/* Switcher Buttons: Explorer & Workspaces */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onTabChange('explorer')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors cursor-pointer select-none ${
              activeTab === 'explorer'
                ? 'bg-elevated text-white font-medium border border-border'
                : 'text-muted-foreground hover:text-foreground hover:bg-surface'
            }`}
            title="Database Explorer Tree"
          >
            <Database className="size-3.5 text-primary" />
            <span>Explorer</span>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('workspaces')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors cursor-pointer select-none ${
              activeTab === 'workspaces'
                ? 'bg-elevated text-white font-medium border border-border'
                : 'text-muted-foreground hover:text-foreground hover:bg-surface'
            }`}
            title="Saved Workspaces / Sessions"
          >
            <Briefcase className="size-3.5 text-primary" />
            <span>Workspaces</span>
          </button>
        </div>

        {/* Right Header Controls */}
        <div className="flex items-center gap-1">
          {onCollapse && (
            <Popover
              content="Close Left Sidebar"
              shortcut={isMac ? '⌘B' : 'Ctrl+B'}
              side="bottom"
              align="end"
            >
              <button
                type="button"
                onClick={onCollapse}
                className="rounded p-1 text-muted-foreground hover:bg-elevated hover:text-white transition-colors cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            </Popover>
          )}
        </div>
      </div>

      {/* Body Views */}
      <div className="flex-1 min-h-0 overflow-hidden relative">
        {activeTab === 'explorer' ? (
          <DatabaseExplorer onCollapse={onCollapse} />
        ) : (
          <WorkspaceList />
        )}
      </div>
    </div>
  );
};

