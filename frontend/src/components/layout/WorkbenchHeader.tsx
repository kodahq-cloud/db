import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Sparkles,
  Settings as SettingsIcon,
  Bookmark,
  GitCompare,
  ArrowLeftRight,
  HelpCircle,
  Search,
  Minus,
  Square,
  Copy,
  X,
  Maximize2,
  ChevronDown,
  Crown,
  LogOut,
  LogIn,
  Clock,
  AlertTriangle,
  Receipt,
} from 'lucide-react';
import { Window, System } from '@wailsio/runtime';
import { KodaDBLogo } from '../common/KodaDBLogo';
import { WorkspaceSelector } from './WorkspaceSelector';
import { HelpTab, useWorkbenchStore } from '../../stores/useWorkbenchStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { authApi } from '../../services/authApi';
import { useI18n } from '../../utils/i18n';
import {
  isUserProActive,
  isUserExpired,
  getSubscriptionDaysRemaining,
} from '../../utils/plan';

export interface WorkbenchHeaderProps {
  isMac: boolean;
  updateInfo: { hasUpdate?: boolean; latestVersion?: string } | null;
  isUpdateModalOpen: boolean;
  onOpenUpdateModal: () => void;
  onOpenSnippets: () => void;
  onOpenSchemaDiff: () => void;
  onOpenDataDiff: () => void;
  onOpenHelp: (tab: HelpTab) => void;
}

const dragStyle = { '--wails-draggable': 'drag' } as React.CSSProperties;
const noDragStyle = { '--wails-draggable': 'no-drag' } as React.CSSProperties;

function detectControlsOnLeft(isMacProp: boolean): boolean {
  try {
    if (System.IsMac() || System.IsLinux()) return true;
    if (System.IsWindows()) return false;
  } catch {}
  if (isMacProp) return true;
  if (typeof navigator !== 'undefined') {
    const ua = `${navigator.userAgent || ''} ${navigator.platform || ''}`;
    if (/Mac|Linux|X11/i.test(ua) && !/Win/i.test(ua)) return true;
  }
  return false;
}

export const WorkbenchHeader: React.FC<WorkbenchHeaderProps> = ({
  isMac,
  updateInfo,
  isUpdateModalOpen,
  onOpenUpdateModal,
  onOpenSnippets,
  onOpenSchemaDiff,
  onOpenDataDiff,
  onOpenHelp,
}) => {
  const [isMaximised, setIsMaximised] = useState(false);
  const [controlsOnLeft, setControlsOnLeft] = useState(() => detectControlsOnLeft(isMac));
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const userDropdownRef = useRef<HTMLDivElement>(null);

  const user = useAuthStore((s) => s.user);
  const openAuthModal = useAuthStore((s) => s.openAuthModal);
  const openPlanModal = useAuthStore((s) => s.openPlanModal);
  const openInvoicesModal = useAuthStore((s) => s.openInvoicesModal);
  const logout = useAuthStore((s) => s.logout);
  const { t } = useI18n();

  const isProActive = isUserProActive(user);
  const isExpiredUser = isUserExpired(user);
  const isFreeUser = !isProActive && !isExpiredUser;
  const daysRemaining = getSubscriptionDaysRemaining(user);
  const isExpiringSoon = daysRemaining !== null && daysRemaining <= 7;

  const checkServerStatus = useCallback(async () => {
    try {
      const online = await authApi.checkServerStatus();
      setIsOnline(Boolean(online));
    } catch {
      setIsOnline(false);
    }
  }, []);

  useEffect(() => {
    if (user?.is_guest) {
      setIsOnline(false);
      return;
    }
    checkServerStatus();
    const interval = setInterval(() => {
      if (!document.hidden) checkServerStatus();
    }, 30000);
    const handleFocus = () => checkServerStatus();
    window.addEventListener('focus', handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [checkServerStatus, user?.is_guest]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userDropdownRef.current && !userDropdownRef.current.contains(e.target as Node)) {
        setShowUserDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setControlsOnLeft(detectControlsOnLeft(isMac));
  }, [isMac]);

  useEffect(() => {
    let mounted = true;
    const syncMaximised = () => {
      Window.IsMaximised()
        .then((val) => {
          if (mounted) setIsMaximised(Boolean(val));
        })
        .catch(() => {});
    };

    syncMaximised();
    window.addEventListener('resize', syncMaximised);
    return () => {
      mounted = false;
      window.removeEventListener('resize', syncMaximised);
    };
  }, []);

  const handleMinimize = async () => {
    try {
      await Window.Minimise();
    } catch {}
  };

  const handleToggleMaximize = async () => {
    try {
      await Window.ToggleMaximise();
      const max = await Window.IsMaximised();
      setIsMaximised(Boolean(max));
    } catch {}
  };

  const handleCloseWindow = async () => {
    try {
      await Window.Close();
    } catch {}
  };

  return (
    <header
      style={dragStyle}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) {
          handleToggleMaximize();
        }
      }}
      className={`flex h-10 items-center justify-between border-b border-[var(--koda-border)] bg-[var(--koda-bg)] select-none ${
        controlsOnLeft ? 'px-3' : 'pl-3 pr-0'
      }`}
    >
      {/* Left: (macOS/Linux Traffic Lights) + App Logo + Workspace Selector */}
      <div
        className="flex flex-1 min-w-0 h-full items-center"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) {
            handleToggleMaximize();
          }
        }}
      >
        <div className="flex items-center gap-3 shrink-0" style={noDragStyle}>
          {controlsOnLeft && (
            <>
              <div className="group/traffic flex items-center gap-2 pr-0.5">
                <button
                  type="button"
                  onClick={handleCloseWindow}
                  className="flex h-3 w-3 items-center justify-center rounded-full bg-[#ff5f57] hover:bg-[#ff5f57]/90 text-black/80 transition-opacity cursor-pointer"
                  title="Close"
                  aria-label="Close window"
                >
                  <X className="h-2 w-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                </button>
                <button
                  type="button"
                  onClick={handleMinimize}
                  className="flex h-3 w-3 items-center justify-center rounded-full bg-[#febc2e] hover:bg-[#febc2e]/90 text-black/80 transition-opacity cursor-pointer"
                  title="Minimize"
                  aria-label="Minimize window"
                >
                  <Minus className="h-2 w-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                </button>
                <button
                  type="button"
                  onClick={handleToggleMaximize}
                  className="flex h-3 w-3 items-center justify-center rounded-full bg-[#28c840] hover:bg-[#28c840]/90 text-black/80 transition-opacity cursor-pointer"
                  title={isMaximised ? 'Restore' : 'Zoom / Maximize'}
                  aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
                >
                  <Maximize2 className="h-1.5 w-1.5 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                </button>
              </div>
              <div className="h-4 w-px bg-[var(--koda-elevated)]" />
            </>
          )}

          <KodaDBLogo variant="full" size={24} />
          <div className="h-4 w-px bg-[var(--koda-elevated)]" />
          <WorkspaceSelector />
        </div>
      </div>

      {/* Center: Centered Quick Actions (Search, Snippets, Schema Diff) */}
      <div className="flex items-center gap-1.5 shrink-0 px-2" style={noDragStyle}>
        {/* Search Everywhere Icon Button */}
        <button
          type="button"
          onClick={() => useWorkbenchStore.getState().setSearchEverywhereOpen(true)}
          className="flex items-center justify-center rounded-md p-1.5 text-[var(--koda-text-muted)] hover:bg-white/[0.06] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
          title={`Search Everywhere (${isMac ? '⌘P' : 'Ctrl+P'})`}
          aria-label="Search Everywhere"
        >
          <Search className="h-3.5 w-3.5" />
        </button>

        {/* Snippets Icon Button */}
        <button
          type="button"
          onClick={onOpenSnippets}
          className="flex items-center justify-center rounded-md p-1.5 text-[var(--koda-text-muted)] hover:bg-white/[0.06] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
          title="Snippets"
          aria-label="Snippets"
        >
          <Bookmark className="h-3.5 w-3.5" />
        </button>

        {/* Schema Diff Icon Button */}
        <button
          type="button"
          onClick={onOpenSchemaDiff}
          className="flex items-center justify-center rounded-md p-1.5 text-[var(--koda-text-muted)] hover:bg-white/[0.06] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
          title="Schema Diff"
          aria-label="Schema Diff"
        >
          <GitCompare className="h-3.5 w-3.5" />
        </button>

        {/* Data Diff & Sync Icon Button */}
        <button
          type="button"
          onClick={onOpenDataDiff}
          className="flex items-center justify-center rounded-md p-1.5 text-[var(--koda-text-muted)] hover:bg-white/[0.06] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
          title="Data Compare & Sync"
          aria-label="Data Compare & Sync"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Right: Update Pill, Upgrade CTA, User Login Menu (with Settings & Help), and (Windows) Window Controls */}
      <div
        className="flex flex-1 min-w-0 h-full items-center justify-end"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) {
            handleToggleMaximize();
          }
        }}
      >
        <div className="flex items-center h-full shrink-0" style={noDragStyle}>
        <div className={`flex items-center gap-2 ${controlsOnLeft ? '' : 'pr-2'}`}>

          {/* Update Shortcut Pill (shown when update is detected & modal is dismissed/closed) */}
          {updateInfo?.hasUpdate && !isUpdateModalOpen && (
            <button
              type="button"
              onClick={onOpenUpdateModal}
              className="flex items-center gap-1.5 rounded-full bg-[var(--koda-accent)]/20 hover:bg-[var(--koda-accent)]/30 border border-[var(--koda-accent)]/40 px-2.5 py-0.5 text-[11px] font-medium text-[var(--koda-accent-hover)] hover:text-blue-200 transition-colors cursor-pointer shadow-xs"
              title={`Update ${updateInfo.latestVersion} available — Click to open update menu`}
              aria-label={`Update ${updateInfo.latestVersion} available`}
            >
              <Sparkles className="h-3 w-3 text-[var(--koda-accent)]" />
              <span>Update Koda DB</span>
            </button>
          )}

          {/* Upgrade to Pro / Renew CTA */}
          {isFreeUser && (
            <button
              type="button"
              onClick={() => openPlanModal()}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/30 text-[11px] font-bold transition-colors cursor-pointer shrink-0"
              title="Upgrade to Pro"
            >
              <Crown className="h-3 w-3" />
              <span>Upgrade to Pro</span>
            </button>
          )}

          {isExpiringSoon && (
            <button
              type="button"
              onClick={() => openPlanModal()}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30 text-[11px] font-bold transition-colors cursor-pointer shrink-0"
              title="Renew Pro"
            >
              <Clock className="h-3 w-3" />
              <span>
                {daysRemaining === 1
                  ? '1 day left · Renew'
                  : `${daysRemaining} days left · Renew`}
              </span>
            </button>
          )}

          {isExpiredUser && (
            <button
              type="button"
              onClick={() => openPlanModal()}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 text-[11px] font-bold transition-colors cursor-pointer shrink-0"
              title="Renew Pro"
            >
              <AlertTriangle className="h-3 w-3" />
              <span>Pro Expired · Renew</span>
            </button>
          )}

          {/* Server Online / Offline Status Indicator (left of user name) */}
          {user?.is_guest ? (
            <div
              data-testid="status-guest"
              className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-400 text-[11px] font-semibold tracking-wide select-none shrink-0"
              title={t('topbar.guestMode', 'Guest Mode')}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
              <span className="hidden md:inline">{t('topbar.guestMode', 'Guest Mode')}</span>
            </div>
          ) : isOnline ? (
            <div
              data-testid="status-online"
              className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold tracking-wide select-none shrink-0"
              title="Connected to server"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span className="hidden md:inline">{t('topbar.online', 'Online')}</span>
            </div>
          ) : (
            <div
              data-testid="status-offline"
              className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-400 text-[11px] font-semibold tracking-wide select-none animate-pulse shrink-0"
              title="Offline - Server unreachable"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
              <span className="hidden md:inline">{t('topbar.offline', 'Offline')}</span>
            </div>
          )}

          {/* User Profile Dropdown */}
          <div ref={userDropdownRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setShowUserDropdown((v) => !v)}
              className="flex items-center gap-1.5 px-1.5 py-1 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
              aria-label="User menu"
            >
              <span className="hidden sm:inline-block text-xs font-semibold text-[var(--koda-text)] truncate max-w-[100px]">
                {user?.name ? user.name.trim().split(' ')[0] : 'Developer'}
              </span>
              <div className="relative w-6 h-6 rounded-full bg-emerald-500/15 flex items-center justify-center border border-emerald-500/30 text-emerald-400 font-bold text-[11px] shrink-0">
                {user?.name ? user.name.charAt(0).toUpperCase() : 'D'}
                {updateInfo?.hasUpdate && (
                  <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                )}
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--koda-text-muted)]" />
            </button>

            {showUserDropdown && (
              <div className="absolute right-0 top-full mt-2 w-56 rounded-xl border border-[var(--koda-border)] bg-[#1A2234] shadow-2xl z-50 py-1.5 text-xs text-[var(--koda-text)]">
                <div className="px-3.5 py-2 border-b border-[var(--koda-border)]">
                  <div className="flex items-center justify-between gap-1.5">
                    <p className="font-semibold text-white truncate">
                      {user?.name || 'Developer'}
                    </p>
                    {(!user || user.is_guest) ? (
                      <span className="px-1.5 py-0.5 bg-amber-500/15 text-amber-400 text-[9px] font-bold rounded">
                        OFFLINE
                      </span>
                    ) : isProActive ? (
                      <span className="px-1.5 py-0.5 bg-emerald-500/15 text-emerald-400 text-[9px] font-bold rounded">
                        PRO
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 bg-zinc-700/60 text-[var(--koda-text)] text-[9px] font-bold rounded">
                        FREE
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--koda-text-muted)] truncate mt-0.5">
                    {user?.email || 'guest@local'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserDropdown(false);
                    openInvoicesModal();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[var(--koda-text)] hover:bg-white/[0.06] transition-colors text-left cursor-pointer"
                >
                  <Receipt className="h-4 w-4 text-[var(--koda-text-muted)]" />
                  <span>{t('header.invoices', 'Invoices')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserDropdown(false);
                    useSettingsStore.getState().openSettings();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[var(--koda-text)] hover:bg-white/[0.06] transition-colors text-left cursor-pointer"
                >
                  <SettingsIcon className="h-4 w-4 text-[var(--koda-text-muted)]" />
                  <span>{t('header.settings', 'Settings')}</span>
                  {updateInfo?.hasUpdate && (
                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserDropdown(false);
                    onOpenHelp('quickstart');
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[var(--koda-text)] hover:bg-white/[0.06] transition-colors text-left cursor-pointer"
                >
                  <HelpCircle className="h-4 w-4 text-[var(--koda-text-muted)]" />
                  <span>{t('header.help', 'Help')}</span>
                </button>

                <div className="border-t border-[var(--koda-border)] my-1" />

                {!user || user.is_guest ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserDropdown(false);
                      openAuthModal('login');
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-emerald-400 hover:bg-emerald-500/10 transition-colors text-left cursor-pointer font-medium"
                  >
                    <LogIn className="h-4 w-4" />
                    <span>{t('header.signInSync', 'Sign In / Sync Account')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserDropdown(false);
                      logout();
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-rose-400 hover:bg-rose-500/10 transition-colors text-left cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>{t('header.logout', 'Logout')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Windows Window Controls (Minimize, Maximize/Restore, Close) */}
        {!controlsOnLeft && (
          <div className="flex items-center h-full border-l border-[#22242e]">
            <button
              type="button"
              onClick={handleMinimize}
              className="flex h-full w-11 items-center justify-center text-[var(--koda-text-muted)] hover:bg-white/[0.07] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
              title="Minimize"
              aria-label="Minimize window"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={handleToggleMaximize}
              className="flex h-full w-11 items-center justify-center text-[var(--koda-text-muted)] hover:bg-white/[0.07] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
              title={isMaximised ? 'Restore' : 'Maximize'}
              aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
            >
              {isMaximised ? (
                <Copy className="h-3 w-3 rotate-90" />
              ) : (
                <Square className="h-3 w-3" />
              )}
            </button>

            <button
              type="button"
              onClick={handleCloseWindow}
              className="flex h-full w-11 items-center justify-center text-[var(--koda-text-muted)] hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
              title="Close"
              aria-label="Close window"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        </div>
      </div>
    </header>
  );
};
