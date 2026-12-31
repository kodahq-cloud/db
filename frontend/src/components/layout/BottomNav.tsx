import React, { useState } from 'react';
import { LuDatabase as Database, LuBriefcase as Briefcase, LuCircleHelp as HelpCircle, LuSettings as Settings, LuCodeXml as Code2, LuLogOut as LogOut, LuMenu as Menu } from 'react-icons/lu';
import type { LeftSidebarTab } from './LeftSidebar';

interface BottomNavProps {
  activeTab: LeftSidebarTab;
  isPanelOpen: boolean;
  onSelectTab: (tab: LeftSidebarTab) => void;
  onOpenSnippets: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onLogout: () => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  isPanelOpen,
  onSelectTab,
  onOpenSnippets,
  onOpenSettings,
  onOpenHelp,
  onLogout,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      <nav
        className="shrink-0 flex items-stretch justify-around bg-background border-t border-border px-2 pt-1.5 z-40"
        style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }}
        aria-label="Primary navigation"
      >
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onSelectTab('explorer');
          }}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-2xs font-medium ${
            isPanelOpen && activeTab === 'explorer' && !menuOpen
              ? 'text-primary bg-primary-hover/15'
              : 'text-muted-foreground'
          }`}
        >
          <Database className="size-4" />
          <span>Explorer</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onSelectTab('workspaces');
          }}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-2xs font-medium ${
            isPanelOpen && activeTab === 'workspaces' && !menuOpen
              ? 'text-primary bg-primary-hover/15'
              : 'text-muted-foreground'
          }`}
        >
          <Briefcase className="size-4" />
          <span>Workspaces</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onOpenSnippets();
          }}
          className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-2xs font-medium text-muted-foreground"
        >
          <Code2 className="size-4" />
          <span>Snippets</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onOpenHelp();
          }}
          className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-2xs font-medium text-muted-foreground"
        >
          <HelpCircle className="size-4" />
          <span>Help</span>
        </button>

        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-2xs font-medium ${
            menuOpen ? 'text-primary bg-primary-hover/15' : 'text-muted-foreground'
          }`}
        >
          <Menu className="size-4" />
          <span>Menu</span>
        </button>
      </nav>

      {menuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-full bg-background border-t border-border rounded-t-2xl px-4 pt-3 space-y-3"
            style={{ paddingBottom: 'max(18px, env(safe-area-inset-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-elevated mx-auto" />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSettings();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-elevated border border-border-strong text-xs font-medium text-foreground"
              >
                <Settings className="size-4 text-muted-foreground" />
                <span>Settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenHelp();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-elevated border border-border-strong text-xs font-medium text-foreground"
              >
                <HelpCircle className="size-4 text-muted-foreground" />
                <span>Help</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
                className="col-span-2 flex items-center justify-center gap-2.5 p-3 rounded-xl bg-elevated border border-destructive/30 text-xs font-medium text-destructive"
              >
                <LogOut className="size-4" />
                <span>Log out</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
