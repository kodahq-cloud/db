import React from 'react';
import { LuSparkles as Sparkles, LuCircleHelp as HelpCircle } from 'react-icons/lu';
import { APP_VERSION } from '../../version';
import { HelpTab } from '../../stores/useWorkbenchStore';

export interface WorkbenchStatusBarProps {
  isMac: boolean;
  statusMessage: string;
  currentTx?: { mode: 'auto' | 'manual'; isOpen: boolean; count: number };
  hideTx?: boolean;
  updateInfo: { hasUpdate?: boolean; latestVersion?: string } | null;
  onOpenUpdateModal: () => void;
  onOpenHelp: (tab: HelpTab) => void;
}

export const WorkbenchStatusBar: React.FC<WorkbenchStatusBarProps> = ({
  isMac,
  statusMessage,
  currentTx,
  hideTx = false,
  updateInfo,
  onOpenUpdateModal,
  onOpenHelp,
}) => {
  return (
    <footer className="flex h-6 items-center justify-between border-t border-border px-3 text-label bg-surface-alt text-muted-foreground font-mono">
      <div className="flex items-center gap-3">
        <span className="flex items-center gap-1 text-muted-foreground">
          <span className="size-1.5 rounded-full bg-accent-emerald" />
          {statusMessage}
        </span>
      </div>
      <div className="flex items-center gap-4">
        {!hideTx &&
          (currentTx?.mode === 'manual' ? (
            currentTx.isOpen ? (
              <span
                className="text-warning font-semibold flex items-center gap-1.5"
                title="Active transaction with uncommitted statements"
              >
                <span className="size-1.5 rounded-full bg-warning animate-pulse" />
                <span>Tx: MANUAL (ACTIVE: {currentTx.count})</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Tx: MANUAL (IDLE)</span>
            )
          ) : (
            <span>Tx: AUTO</span>
          ))}
        {updateInfo?.hasUpdate && (
          <button
            type="button"
            onClick={onOpenUpdateModal}
            className="flex items-center gap-1.5 text-success hover:text-success font-semibold cursor-pointer animate-pulse transition-colors"
            title="New version available! Click to view details and install"
          >
            <Sparkles className="size-3" />
            <span>Update ({updateInfo.latestVersion})</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenHelp('quickstart')}
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          title={`Open Help & User Guide (${isMac ? '⌘H' : 'Ctrl+H'})`}
        >
          <HelpCircle className="size-3 text-primary" />
          <span>Help ({isMac ? '⌘H' : 'Ctrl+H'})</span>
        </button>
        <span>Koda DB v{APP_VERSION}</span>
      </div>
    </footer>
  );
};
