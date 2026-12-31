import React from 'react';
import { LuTerminal as Terminal, LuPlus as Plus, LuSearch as Search, LuBookOpen as BookOpen, LuDatabase as Database } from 'react-icons/lu';
import { HelpTab } from '../../stores/useWorkbenchStore';

export interface EmptyWorkbenchStateProps {
  isMac: boolean;
  searchShortcutLabel: string;
  onNewConnection: () => void;
  onOpenSearchEverywhere: () => void;
  onOpenHelp: (tab: HelpTab) => void;
}

export const EmptyWorkbenchState: React.FC<EmptyWorkbenchStateProps> = ({
  isMac,
  searchShortcutLabel,
  onNewConnection,
  onOpenSearchEverywhere,
  onOpenHelp,
}) => {
  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground select-none">
      <Terminal className="size-10 text-muted-foreground/75 mb-3 stroke-[1.5]" />
      <h3 className="text-sm font-semibold text-foreground">No Open Tabs</h3>
      <p className="text-xs text-muted-foreground mt-1 max-w-md">
        Select a table from Database Explorer, right-click a connection to open a Query Console, or explore the User Guide to get started.
      </p>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onNewConnection}
          className="flex items-center gap-1.5 rounded-lg bg-primary/90 hover:bg-primary-hover px-3 py-1.5 text-xs font-medium text-white transition-colors cursor-pointer shadow-xs"
        >
          <Plus className="size-3.5" />
          <span>New Connection</span>
        </button>

        <button
          type="button"
          onClick={onOpenSearchEverywhere}
          className="flex items-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-border-strong px-3 py-1.5 text-xs text-foreground hover:text-white transition-colors cursor-pointer"
        >
          <Search className="size-3.5 text-success" />
          <span>Search Everywhere</span>
          <kbd className="rounded bg-background border border-border-strong px-1.5 py-0.5 text-2xs font-mono text-muted-foreground">
            {searchShortcutLabel}
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => onOpenHelp('quickstart')}
          className="flex items-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-border-strong px-3 py-1.5 text-xs text-foreground hover:text-white transition-colors cursor-pointer"
        >
          <BookOpen className="size-3.5 text-primary" />
          <span>User Guide &amp; Help</span>
          <kbd className="rounded bg-background border border-border-strong px-1.5 py-0.5 text-2xs font-mono text-muted-foreground">
            {isMac ? '⌘H' : 'Ctrl+H'}
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => onOpenHelp('databases')}
          className="flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-border-strong px-3 py-1.5 text-xs text-foreground hover:text-white transition-colors cursor-pointer"
        >
          <Database className="size-3.5 text-warning" />
          <span>Database Query Guide</span>
        </button>
      </div>
    </div>
  );
};
