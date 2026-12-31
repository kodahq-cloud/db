import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  LuSparkles as Sparkles,
  LuSettings as SettingsIcon,
  LuBookmark as Bookmark,
  LuGitCompare as GitCompare,
  LuArrowLeftRight as ArrowLeftRight,
  LuCircleHelp as HelpCircle,
  LuSearch as Search,
  LuMinus as Minus,
  LuSquare as Square,
  LuCopy as Copy,
  LuX as X,
  LuMaximize2 as Maximize2,
  LuChevronDown as ChevronDown,
  LuCrown as Crown,
  LuLogOut as LogOut,
  LuLogIn as LogIn,
  LuClock as Clock,
  LuTriangleAlert as AlertTriangle,
  LuReceipt as Receipt,
} from 'react-icons/lu';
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
      className={`flex h-10 items-center justify-between border-b border-border bg-background select-none ${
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
                  className="flex size-3 items-center justify-center rounded-full bg-window-close hover:bg-window-close/90 text-black/80 transition-opacity cursor-pointer"
                  title="Close"
                  aria-label="Close window"
                >
                  <X className="size-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                </button>
                <button
                  type="button"
                  onClick={handleMinimize}
                  className="flex size-3 items-center justify-center rounded-full bg-window-min hover:bg-window-min/90 text-black/80 transition-opacity cursor-pointer"
                  title="Minimize"
                  aria-label="Minimize window"
                >
                  <Minus className="size-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                </button>
                <button
                  type="button"
                  onClick={handleToggleMaximize}
                  className="flex size-3 items-center justify-center rounded-full bg-window-max hover:bg-window-max/90 text-black/80 transition-opacity cursor-pointer"
                  title={isMaximised ? 'Restore' : 'Zoom / Maximize'}
                  aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
                >
                  <Maximize2 className="size-1.5 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                </button>
              </div>
              <div className="h-4 w-px bg-elevated" />
            </>
          )}

          <KodaDBLogo variant="full" size={24} />
          <div className="h-4 w-px bg-elevated" />
          <WorkspaceSelector />
        </div>
      </div>

      {/* Center: Centered Quick Actions (Search, Snippets, Schema Diff) */}
      <div className="flex items-center gap-1.5 shrink-0 px-2" style={noDragStyle}>
        {/* Search Everywhere Icon Button */}
        <button
          type="button"
          onClick={() => useWorkbenchStore.getState().setSearchEverywhereOpen(true)}
          className="flex items-center justify-center rounded-md p-1.5 text-muted-foreground hover:bg-white/[0.06] hover:text-foreground transition-colors cursor-pointer"
          title={`Search Everywhere (${isMac ? '⌘P' : 'Ctrl+P'})`}
          aria-label="Search Everywhere"
        >
          <Search className="size-3.5" />
        </button>

        {/* Snippets Icon Button */}
        <button
          type="button"
          onClick={onOpenSnippets}
          className="flex items-center justify-center rounded-md p-1.5 text-muted-foreground hover:bg-white/[0.06] hover:text-foreground transition-colors cursor-pointer"
          title="Snippets"
          aria-label="Snippets"
        >
          <Bookmark className="size-3.5" />
        </button>

        {/* Schema Diff Icon Button */}
        <button
          type="button"
          onClick={onOpenSchemaDiff}
          className="flex items-center justify-center rounded-md p-1.5 text-muted-foreground hover:bg-white/[0.06] hover:text-foreground transition-colors cursor-pointer"
          title="Schema Diff"
          aria-label="Schema Diff"
        >
          <GitCompare className="size-3.5" />
        </button>

        {/* Data Diff & Sync Icon Button */}
        <button
          type="button"
          onClick={onOpenDataDiff}
          className="flex items-center justify-center rounded-md p-1.5 text-muted-foreground hover:bg-white/[0.06] hover:text-foreground transition-colors cursor-pointer"
          title="Data Compare & Sync"
          aria-label="Data Compare & Sync"
        >
          <ArrowLeftRight className="size-3.5" />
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
              className="flex items-center gap-1.5 rounded-full bg-primary/20 hover:bg-primary/30 border border-primary/40 px-2.5 py-0.5 text-label font-medium text-primary-hover hover:text-accent-blue-soft transition-colors cursor-pointer shadow-xs"
              title={`Update ${updateInfo.latestVersion} available — Click to open update menu`}
              aria-label={`Update ${updateInfo.latestVersion} available`}
            >
              <Sparkles className="size-3 text-primary" />
              <span>Update Koda DB</span>
            </button>
          )}

          {/* Upgrade to Pro / Renew CTA */}
          {isFreeUser && (
            <button
              type="button"
              onClick={() => openPlanModal()}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-success/15 hover:bg-accent-emerald/25 text-success border border-success/30 text-label font-bold transition-colors cursor-pointer shrink-0"
              title="Upgrade to Pro"
            >
              <Crown className="size-3" />
              <span>Upgrade to Pro</span>
            </button>
          )}

          {isExpiringSoon && (
            <button
              type="button"
              onClick={() => openPlanModal()}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-warning/15 hover:bg-accent-amber/25 text-warning border border-warning/30 text-label font-bold transition-colors cursor-pointer shrink-0"
              title="Renew Pro"
            >
              <Clock className="size-3" />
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
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-destructive/15 hover:bg-accent-rose/25 text-destructive border border-destructive/30 text-label font-bold transition-colors cursor-pointer shrink-0"
              title="Renew Pro"
            >
              <AlertTriangle className="size-3" />
              <span>Pro Expired · Renew</span>
            </button>
          )}

          {/* Server Online / Offline Status Indicator (left of user name) */}
          {user?.is_guest ? (
            <div
              data-testid="status-guest"
              className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 rounded-full bg-warning/10 border border-accent-amber/25 text-warning text-label font-semibold tracking-wide select-none shrink-0"
              title={t('topbar.guestMode', 'Guest Mode')}
            >
              <span className="size-1.5 rounded-full bg-warning shrink-0" />
              <span className="hidden md:inline">{t('topbar.guestMode', 'Guest Mode')}</span>
            </div>
          ) : isOnline ? (
            <div
              data-testid="status-online"
              className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 rounded-full bg-success/10 border border-success/30 text-success text-label font-semibold tracking-wide select-none shrink-0"
              title="Connected to server"
            >
              <span className="size-1.5 rounded-full bg-accent-emerald animate-pulse shrink-0" />
              <span className="hidden md:inline">{t('topbar.online', 'Online')}</span>
            </div>
          ) : (
            <div
              data-testid="status-offline"
              className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 rounded-full bg-destructive/10 border border-destructive/30 text-destructive text-label font-semibold tracking-wide select-none animate-pulse shrink-0"
              title="Offline - Server unreachable"
            >
              <span className="size-1.5 rounded-full bg-accent-rose shrink-0" />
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
              <span className="hidden sm:inline-block text-xs font-semibold text-foreground truncate max-w-[100px]">
                {user?.name ? user.name.trim().split(' ')[0] : 'Developer'}
              </span>
              <div className="relative size-6 rounded-full bg-success/15 flex items-center justify-center border border-success/30 text-success font-bold text-label shrink-0">
                {user?.name ? user.name.charAt(0).toUpperCase() : 'D'}
                {updateInfo?.hasUpdate && (
                  <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-accent-emerald animate-pulse" />
                )}
              </div>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </button>

            {showUserDropdown && (
              <div className="absolute right-0 top-full mt-2 w-56 rounded-xl border border-border bg-elevated shadow-2xl z-50 py-1.5 text-xs text-foreground">
                <div className="px-3.5 py-2 border-b border-border">
                  <div className="flex items-center justify-between gap-1.5">
                    <p className="font-semibold text-white truncate">
                      {user?.name || 'Developer'}
                    </p>
                    {(!user || user.is_guest) ? (
                      <span className="px-1.5 py-0.5 bg-warning/15 text-warning text-3xs font-bold rounded">
                        OFFLINE
                      </span>
                    ) : isProActive ? (
                      <span className="px-1.5 py-0.5 bg-success/15 text-success text-3xs font-bold rounded">
                        PRO
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 bg-neutral-tint/60 text-foreground text-3xs font-bold rounded">
                        FREE
                      </span>
                    )}
                  </div>
                  <p className="text-label text-muted-foreground truncate mt-0.5">
                    {user?.email || 'guest@local'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserDropdown(false);
                    openInvoicesModal();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-foreground hover:bg-white/[0.06] transition-colors text-left cursor-pointer"
                >
                  <Receipt className="size-4 text-muted-foreground" />
                  <span>{t('header.invoices', 'Invoices')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserDropdown(false);
                    useSettingsStore.getState().openSettings();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-foreground hover:bg-white/[0.06] transition-colors text-left cursor-pointer"
                >
                  <SettingsIcon className="size-4 text-muted-foreground" />
                  <span>{t('header.settings', 'Settings')}</span>
                  {updateInfo?.hasUpdate && (
                    <span className="ml-auto size-1.5 rounded-full bg-accent-emerald" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserDropdown(false);
                    onOpenHelp('quickstart');
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-foreground hover:bg-white/[0.06] transition-colors text-left cursor-pointer"
                >
                  <HelpCircle className="size-4 text-muted-foreground" />
                  <span>{t('header.help', 'Help')}</span>
                </button>

                <div className="border-t border-border my-1" />

                {!user || user.is_guest ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserDropdown(false);
                      openAuthModal('login');
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-success hover:bg-success/10 transition-colors text-left cursor-pointer font-medium"
                  >
                    <LogIn className="size-4" />
                    <span>{t('header.signInSync', 'Sign In / Sync Account')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserDropdown(false);
                      logout();
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-destructive hover:bg-destructive/10 transition-colors text-left cursor-pointer"
                  >
                    <LogOut className="size-4" />
                    <span>{t('header.logout', 'Logout')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Windows Window Controls (Minimize, Maximize/Restore, Close) */}
        {!controlsOnLeft && (
          <div className="flex items-center h-full border-l border-border">
            <button
              type="button"
              onClick={handleMinimize}
              className="flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-white/[0.07] hover:text-foreground transition-colors cursor-pointer"
              title="Minimize"
              aria-label="Minimize window"
            >
              <Minus className="size-3.5" />
            </button>

            <button
              type="button"
              onClick={handleToggleMaximize}
              className="flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-white/[0.07] hover:text-foreground transition-colors cursor-pointer"
              title={isMaximised ? 'Restore' : 'Maximize'}
              aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
            >
              {isMaximised ? (
                <Copy className="size-3 rotate-90" />
              ) : (
                <Square className="size-3" />
              )}
            </button>

            <button
              type="button"
              onClick={handleCloseWindow}
              className="flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-accent-rose-strong hover:text-white transition-colors cursor-pointer"
              title="Close"
              aria-label="Close window"
            >
              <X className="size-4" />
            </button>
          </div>
        )}
        </div>
      </div>
    </header>
  );
};
