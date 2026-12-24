import { create } from 'zustand';
import { authApi, KodaUser } from '../services/authApi';
import { useConnectionStore } from './useConnectionStore';
import { useWorkspaceSessionStore } from './useWorkspaceSessionStore';
import { useSettingsStore } from './useSettingsStore';

export type KeyStatus = 'unlocked' | 'needs_unlock' | 'needs_setup';
export type AuthModalView = 'login' | 'register' | 'forgot-password';

interface AuthState {
  user: KodaUser | null;
  checkingSession: boolean;
  keyStatus: KeyStatus;
  setupRecoveryCode: string | null;

  isAuthModalOpen: boolean;
  authModalView: AuthModalView;
  authNotice: string | null;

  isPlanModalOpen: boolean;
  planPromptReason: string | null;
  isInvoicesModalOpen: boolean;

  setUser: (user: KodaUser | null) => void;
  setKeyStatus: (status: KeyStatus) => void;
  setSetupRecoveryCode: (code: string | null) => void;
  checkSession: () => Promise<KodaUser | null>;
  syncKeyStatus: (user?: KodaUser | null) => Promise<void>;
  pullAndRefreshLocalState: () => Promise<void>;
  loginGuest: () => Promise<KodaUser | null>;
  logout: () => Promise<void>;
  handleSessionExpired: () => void;

  openAuthModal: (view?: AuthModalView, notice?: string | null) => void;
  closeAuthModal: () => void;
  openPlanModal: (reason?: string | null) => void;
  closePlanModal: () => void;
  openInvoicesModal: () => void;
  closeInvoicesModal: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  checkingSession: true,
  keyStatus: 'unlocked',
  setupRecoveryCode: null,

  isAuthModalOpen: false,
  authModalView: 'login',
  authNotice: null,

  isPlanModalOpen: false,
  planPromptReason: null,
  isInvoicesModalOpen: false,

  setUser: (user) => set({ user }),
  setKeyStatus: (keyStatus) => set({ keyStatus }),
  setSetupRecoveryCode: (setupRecoveryCode) => set({ setupRecoveryCode }),

  checkSession: async () => {
    set({ checkingSession: true });
    try {
      const user = await authApi.getCurrentUser();
      if (user && user.email) {
        set({ user, checkingSession: false });
        await get().syncKeyStatus(user);
        return user;
      }
    } catch {
      // No active session
    }
    set({ user: null, checkingSession: false });
    return null;
  },

  syncKeyStatus: async (userArg) => {
    const user = userArg !== undefined ? userArg : get().user;
    if (!user || user.is_guest) {
      set({ keyStatus: 'unlocked' });
      return;
    }
    try {
      const status = await authApi.getKeyStatus();
      if (status === 'needs_setup') {
        set({ keyStatus: 'needs_setup' });
        try {
          const code = await authApi.setupEncryptionKeys();
          set({ setupRecoveryCode: code });
        } catch (err) {
          console.warn('Failed to setup encryption keys:', err);
        }
        return;
      }
      if (status === 'needs_unlock') {
        set({ keyStatus: 'needs_unlock' });
        return;
      }
    } catch (err) {
      console.warn('Failed to check E2EE key status:', err);
    }
    set({ keyStatus: 'unlocked' });
    // Auto-pull E2E encrypted DB configs once key is unlocked
    get().pullAndRefreshLocalState().catch(() => {});
  },

  pullAndRefreshLocalState: async () => {
    await authApi.pullConfig();
    await Promise.allSettled([
      useConnectionStore.getState().loadConnectionsAndFolders(),
      useWorkspaceSessionStore.getState().loadWorkspaces(),
      useSettingsStore.getState().reloadSettings(),
    ]);
  },

  loginGuest: async () => {
    try {
      const resp = await authApi.loginGuest();
      if (resp?.user) {
        set({ user: resp.user, keyStatus: 'unlocked', isAuthModalOpen: false, authNotice: null });
        return resp.user;
      }
    } catch (err) {
      console.warn('Guest login failed:', err);
    }
    return null;
  },

  logout: async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore
    }
    set({
      user: null,
      keyStatus: 'unlocked',
      setupRecoveryCode: null,
      authNotice: null,
    });
  },

  handleSessionExpired: () => {
    set({
      user: null,
      keyStatus: 'unlocked',
      setupRecoveryCode: null,
      isAuthModalOpen: true,
      authModalView: 'login',
      authNotice: 'Session has expired or is invalid. Please log in again.',
    });
  },

  openAuthModal: (view = 'login', notice = null) =>
    set({ isAuthModalOpen: true, authModalView: view, authNotice: notice }),
  closeAuthModal: () => set({ isAuthModalOpen: false, authNotice: null }),

  openPlanModal: (reason = null) =>
    set({ isPlanModalOpen: true, planPromptReason: reason }),
  closePlanModal: () => set({ isPlanModalOpen: false, planPromptReason: null }),
  openInvoicesModal: () => set({ isInvoicesModalOpen: true }),
  closeInvoicesModal: () => set({ isInvoicesModalOpen: false }),
}));
