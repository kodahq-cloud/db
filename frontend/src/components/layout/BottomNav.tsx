import React, { useState } from 'react';
import { Database, Briefcase, HelpCircle, Settings, Code2, LogOut, Menu } from 'lucide-react';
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
        className="shrink-0 flex items-stretch justify-around bg-[#14151a] border-t border-[#272932] px-2 pt-1.5 z-40"
        style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }}
        aria-label="Primary navigation"
      >
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onSelectTab('explorer');
          }}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10.5px] font-medium ${
            isPanelOpen && activeTab === 'explorer' && !menuOpen
              ? 'text-blue-400 bg-blue-500/15'
              : 'text-zinc-400'
          }`}
        >
          <Database className="h-4 w-4" />
          <span>Explorer</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onSelectTab('workspaces');
          }}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10.5px] font-medium ${
            isPanelOpen && activeTab === 'workspaces' && !menuOpen
              ? 'text-blue-400 bg-blue-500/15'
              : 'text-zinc-400'
          }`}
        >
          <Briefcase className="h-4 w-4" />
          <span>Workspaces</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onOpenSnippets();
          }}
          className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10.5px] font-medium text-zinc-400"
        >
          <Code2 className="h-4 w-4" />
          <span>Snippets</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onOpenHelp();
          }}
          className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10.5px] font-medium text-zinc-400"
        >
          <HelpCircle className="h-4 w-4" />
          <span>Help</span>
        </button>

        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10.5px] font-medium ${
            menuOpen ? 'text-blue-400 bg-blue-500/15' : 'text-zinc-400'
          }`}
        >
          <Menu className="h-4 w-4" />
          <span>Menu</span>
        </button>
      </nav>

      {menuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-full bg-[#14151a] border-t border-[#272932] rounded-t-2xl px-4 pt-3 space-y-3"
            style={{ paddingBottom: 'max(18px, env(safe-area-inset-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-[#2b2e3a] mx-auto" />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSettings();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#1c1e26] border border-[#2b2e3a] text-xs font-medium text-zinc-200"
              >
                <Settings className="h-4 w-4 text-zinc-400" />
                <span>Settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenHelp();
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#1c1e26] border border-[#2b2e3a] text-xs font-medium text-zinc-200"
              >
                <HelpCircle className="h-4 w-4 text-zinc-400" />
                <span>Help</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
                className="col-span-2 flex items-center justify-center gap-2.5 p-3 rounded-xl bg-[#1c1e26] border border-red-500/30 text-xs font-medium text-red-400"
              >
                <LogOut className="h-4 w-4" />
                <span>Log out</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
