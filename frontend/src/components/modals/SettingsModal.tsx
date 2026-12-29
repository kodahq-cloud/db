import React, { useEffect, useState, useRef } from 'react';
import { APP_DEFAULTS } from '../../config/defaults';
import { applyKodaTheme, getStoredKodaTheme, type KodaThemeId } from '../../../../../core/ui/theme';
import { ThemePicker } from '../../../../../core/ui/ThemePicker';
import { useSettingsStore, type AiProvider } from '../../stores/useSettingsStore';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { useUpdateStore } from '../../stores/useUpdateStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { authApi, type UserSession } from '../../services/authApi';
import { useI18n, SUPPORTED_LANGUAGES, type Language } from '../../utils/i18n';
import { AccountSecurityPanel } from './AccountSecurityPanel';
import {
  isUserProActive,
  isUserExpired,
  getSubscriptionDaysRemaining,
} from '../../utils/plan';
import { useWorkbenchStore } from '../../stores/useWorkbenchStore';
import { alertSuccess, alertError, alertWarning } from '../../stores/useAlertStore';
import { COPY_FORMAT_LABELS, COPY_FORMAT_OPTIONS } from '../grid/CopyFormatSelector';
import { KodaDBLogo } from '../common/KodaDBLogo';
import { APP_VERSION } from '../../version';
import { Dialogs } from '@wailsio/runtime';
import { WorkspaceService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import type { ConfigImportSummary } from '../../../bindings/github.com/kodahq-cloud/db/internal/services/models';

export const SettingsModal: React.FC = () => {
  const {
    isSettingsOpen,
    activeSettingsTab,
    theme,
    defaultPageSize,
    editorFontSize,
    wordWrap,
    showMinimap,
    showAiChat,
    aiProvider,
    aiApiKey,
    aiBaseUrl,
    aiModel,
    copyFormat,
    checkUpdatesOnStartup,
    checkUpdatesPeriodically,
    setCopyFormat,
    closeSettings,
    setActiveSettingsTab,
    setTheme,
    setDefaultPageSize,
    setEditorFontSize,
    setWordWrap,
    setShowMinimap,
    setShowAiChat,
    setAiProvider,
    setAiApiKey,
    setAiBaseUrl,
    setAiModel,
    setCheckUpdatesOnStartup,
    setCheckUpdatesPeriodically,
    resetToDefaults,
    reloadSettings,
  } = useSettingsStore();

  const connections = useConnectionStore((s) => s.connections);
  const folders = useConnectionStore((s) => s.folders);
  const [kodaThemeId, setKodaThemeId] = useState<KodaThemeId>(getStoredKodaTheme());

  const {
    isChecking: isCheckingUpdate,
    updateInfo,
    lastCheckedAt,
    error: updateError,
    isDownloading,
    isReadyToInstall,
    isInstalling,
    downloadProgress,
    checkUpdate,
    openUpdateModal,
    startInAppUpdate,
    applyUpdate,
    downloadUpdate,
  } = useUpdateStore();

  const [customSizeInput, setCustomSizeInput] = useState<string>(String(defaultPageSize));
  const [showAiKey, setShowAiKey] = useState<boolean>(false);
  const [isTestingAi, setIsTestingAi] = useState<boolean>(false);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Export State
  const [exportSettings, setExportSettings] = useState<boolean>(true);
  const [exportConnections, setExportConnections] = useState<boolean>(true);
  const [exportPasswords, setExportPasswords] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Cloud Sync State
  const authUser = useAuthStore((s) => s.user);
  const [syncPasswords, setSyncPasswords] = useState<boolean>(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState<boolean>(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!isSettingsOpen) return;
    authApi
      .getSyncPasswords()
      .then((val) => setSyncPasswords(Boolean(val)))
      .catch(() => {});
  }, [isSettingsOpen]);

  // Import State
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    content: string;
    path?: string;
  } | null>(null);
  const [summary, setSummary] = useState<ConfigImportSummary | null>(null);
  const [isValidating, setIsValidating] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [importSettingsOption, setImportSettingsOption] = useState<boolean>(true);
  const [importConnectionsOption, setImportConnectionsOption] = useState<boolean>(true);
  const [conflictStrategy, setConflictStrategy] = useState<'skip' | 'overwrite' | 'duplicate'>('overwrite');
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [importResult, setImportResult] = useState<{
    settings: number;
    connections: number;
    folders: number;
    errors: string[];
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hasAutoCheckedThisOpenRef = useRef<boolean>(false);

  const setAuthUser = useAuthStore((s) => s.setUser);
  const openAuthModal = useAuthStore((s) => s.openAuthModal);
  const openPlanModal = useAuthStore((s) => s.openPlanModal);
  const { language, setLanguage, t } = useI18n();

  const [showLangDropdown, setShowLangDropdown] = useState(false);
  const langDropdownRef = useRef<HTMLDivElement | null>(null);
  const [savingLanguage, setSavingLanguage] = useState(false);

  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [isRevokingAll, setIsRevokingAll] = useState(false);

  const isSignedInAccount = Boolean(authUser && !authUser.is_guest);

  const fetchSessions = async () => {
    if (!isSignedInAccount) {
      setSessions([]);
      return;
    }
    setIsLoadingSessions(true);
    setSessionsError(null);
    try {
      const list = await authApi.listSessions();
      setSessions(list || []);
    } catch (err: any) {
      setSessionsError(err?.message || 'Failed to load active sessions.');
    } finally {
      setIsLoadingSessions(false);
    }
  };

  useEffect(() => {
    if (isSettingsOpen && activeSettingsTab === 'sessions' && isSignedInAccount) {
      fetchSessions();
    }
  }, [isSettingsOpen, activeSettingsTab, isSignedInAccount]);

  useEffect(() => {
    if (isSettingsOpen && isSignedInAccount && sessions.length === 0 && !isLoadingSessions) {
      fetchSessions();
    }
  }, [isSettingsOpen, isSignedInAccount]);

  useEffect(() => {
    const handleLangClickOutside = (e: MouseEvent) => {
      if (langDropdownRef.current && !langDropdownRef.current.contains(e.target as Node)) {
        setShowLangDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleLangClickOutside);
    return () => document.removeEventListener('mousedown', handleLangClickOutside);
  }, []);

  const handleSelectLanguage = async (selectedLang: Language) => {
    setLanguage(selectedLang);
    setShowLangDropdown(false);
    if (!isSignedInAccount) {
      alertSuccess(t('settings.languageSaved', 'Language preference saved.'));
      return;
    }
    setSavingLanguage(true);
    try {
      const updated = await authApi.updateProfile(
        authUser?.name || '',
        authUser?.timezone || '',
        selectedLang,
        theme
      );
      if (updated) {
        setAuthUser(updated);
      }
      alertSuccess(t('settings.languageSaved', 'Language preference saved.'));
    } catch (err: any) {
      alertWarning(err?.message || 'Saved locally; failed to sync language to account.');
    } finally {
      setSavingLanguage(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    if (!window.confirm(t('settings.confirmSignOutSession', 'Are you sure you want to sign out this session?'))) {
      return;
    }
    setRevokingSessionId(sessionId);
    try {
      await authApi.revokeSession(sessionId);
      await fetchSessions();
      alertSuccess('Session signed out.');
    } catch (err: any) {
      alertError(err?.message || 'Failed to sign out session.');
    } finally {
      setRevokingSessionId(null);
    }
  };

  const handleRevokeAllOther = async () => {
    if (!window.confirm(t('settings.confirmSignOutAllOther', 'Are you sure you want to sign out all other devices?'))) {
      return;
    }
    setIsRevokingAll(true);
    try {
      await authApi.revokeAllOtherSessions();
      await fetchSessions();
      alertSuccess('Signed out all other devices.');
    } catch (err: any) {
      alertError(err?.message || 'Failed to sign out other devices.');
    } finally {
      setIsRevokingAll(false);
    }
  };

  // Users tab state (Profile, Email OTP, Password)
  const [profileName, setProfileName] = useState(authUser?.name || '');
  const [isSavingName, setIsSavingName] = useState(false);
  const [nameMessage, setNameMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [isEditingEmail, setIsEditingEmail] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingEmail, setIsVerifyingEmail] = useState(false);
  const [emailMessage, setEmailMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showOldPass, setShowOldPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setProfileName(authUser?.name || '');
  }, [authUser?.name]);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim() || !isSignedInAccount) return;
    setIsSavingName(true);
    setNameMessage(null);
    try {
      const updated = await authApi.updateProfile(
        profileName.trim(),
        authUser?.timezone || '',
        language || authUser?.language || 'en',
        theme
      );
      if (updated) {
        setAuthUser(updated);
      }
      setNameMessage({ type: 'success', text: 'Display name updated successfully.' });
    } catch (err: any) {
      setNameMessage({ type: 'error', text: err?.message || 'Failed to update display name.' });
    } finally {
      setIsSavingName(false);
    }
  };

  const handleRequestEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setIsSendingOtp(true);
    setEmailMessage(null);
    try {
      await authApi.requestChangeEmail(newEmail.trim());
      setOtpSent(true);
      setEmailMessage({ type: 'success', text: 'Verification OTP sent to your new email.' });
    } catch (err: any) {
      setEmailMessage({ type: 'error', text: err?.message || 'Failed to send verification OTP.' });
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleVerifyEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim() || otpCode.trim().length !== 6) return;
    setIsVerifyingEmail(true);
    setEmailMessage(null);
    try {
      const updated = await authApi.verifyChangeEmail(newEmail.trim(), otpCode.trim());
      if (updated) {
        setAuthUser(updated);
      }
      setIsEditingEmail(false);
      setOtpSent(false);
      setNewEmail('');
      setOtpCode('');
      setEmailMessage({ type: 'success', text: 'Email address updated and verified.' });
    } catch (err: any) {
      setEmailMessage({ type: 'error', text: err?.message || 'Invalid or expired OTP code.' });
    } finally {
      setIsVerifyingEmail(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setPasswordMessage({ type: 'error', text: 'New passwords do not match.' });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordMessage({ type: 'error', text: 'Password must be at least 8 characters.' });
      return;
    }
    setIsUpdatingPassword(true);
    setPasswordMessage(null);
    try {
      await authApi.changePassword(oldPassword, newPassword);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage({ type: 'success', text: 'Password updated successfully.' });
    } catch (err: any) {
      setPasswordMessage({ type: 'error', text: err?.message || 'Failed to update password.' });
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const isProActive = isUserProActive(authUser);
  const isProExpired = isUserExpired(authUser);
  const daysRemaining = getSubscriptionDaysRemaining(authUser);
  const formattedSubscriptionEnd = (() => {
    const raw = authUser?.db_subscription_end_at || authUser?.subscription_end_at;
    if (!raw) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleDateString();
  })();

  // Sync custom input with active defaultPageSize
  useEffect(() => {
    setCustomSizeInput(String(defaultPageSize));
  }, [defaultPageSize]);

  // Handle ESC key to close modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isSettingsOpen) {
        closeSettings();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSettingsOpen, closeSettings]);

  // Populate update status once when Settings opens if not checked yet
  useEffect(() => {
    if (!isSettingsOpen) {
      hasAutoCheckedThisOpenRef.current = false;
      return;
    }
    if (!hasAutoCheckedThisOpenRef.current && !updateInfo && !isCheckingUpdate) {
      hasAutoCheckedThisOpenRef.current = true;
      checkUpdate(true, false);
    }
  }, [isSettingsOpen, updateInfo, isCheckingUpdate, checkUpdate]);

  if (!isSettingsOpen) return null;

  const formatFileSize = (bytes: number): string => {
    if (!bytes || bytes <= 0) return '';
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  };

  const formatPublishedDate = (iso: string): string => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return iso;
    }
  };

  const handleApplyCustomSize = () => {
    const parsed = parseInt(customSizeInput, 10);
    if (!isNaN(parsed) && parsed >= 10 && parsed <= 5000) {
      setDefaultPageSize(parsed);
    } else {
      setCustomSizeInput(String(defaultPageSize));
    }
  };

  const presetSizes = APP_DEFAULTS.pageSizeOptions;

  const handleBrowseSaveConfig = async () => {
    if (!exportSettings && !exportConnections) {
      alertWarning('Please select at least Settings or Connections to export.');
      return;
    }
    setIsExporting(true);
    try {
      const jsonStr = await WorkspaceService.ExportConfig(exportConnections, exportPasswords);
      if (!jsonStr) {
        throw new Error('Export generated empty content.');
      }
      const dateStr = new Date().toISOString().split('T')[0];
      const defaultFilename = `koda-db-config-${dateStr}.json`;

      let savedPath: string | null = null;
      try {
        const chosen = await Dialogs.SaveFile({
          Title: 'Save Koda DB Configuration',
          Filename: defaultFilename,
          CanCreateDirectories: true,
          Filters: [
            { DisplayName: 'JSON Files (*.json)', Pattern: '*.json' },
            { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
          ],
        });
        if (chosen && typeof chosen === 'string' && chosen.trim()) {
          savedPath = chosen.trim();
          await WorkspaceService.SaveConfigFile(savedPath, jsonStr);
        }
      } catch (e) {
        console.warn('Dialogs.SaveFile error or cancelled:', e);
      }

      if (!savedPath) {
        // Fallback to browser blob download
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = defaultFilename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }

      alertSuccess(
        savedPath
          ? `Config exported successfully to ${savedPath}`
          : `Config exported successfully as ${defaultFilename}`
      );
    } catch (err: any) {
      console.error('Export config failed:', err);
      alertError(err?.message || 'Failed to export configuration');
    } finally {
      setIsExporting(false);
    }
  };

  const processSelectedFile = async (fileName: string, content: string, path?: string) => {
    setIsValidating(true);
    setValidationError(null);
    setImportResult(null);
    try {
      const res = await WorkspaceService.ValidateConfigFile(content);
      if (!res) {
        throw new Error('Could not validate configuration file.');
      }
      setSelectedFile({ name: fileName, content, path });
      setSummary(res);
      setImportSettingsOption(res.settingsCount > 0);
      setImportConnectionsOption(res.connectionsCount > 0);
    } catch (err: any) {
      setSelectedFile(null);
      setSummary(null);
      setValidationError(err?.message || 'Invalid configuration file format');
      alertError('Invalid config file: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsValidating(false);
    }
  };

  const handleBrowseImportFile = async () => {
    try {
      const chosen: any = await Dialogs.OpenFile({
        Title: 'Select Koda DB Configuration File',
        CanChooseFiles: true,
        AllowsMultipleSelection: false,
        Filters: [
          { DisplayName: 'JSON Files (*.json)', Pattern: '*.json' },
          { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
        ],
      });
      const picked = Array.isArray(chosen) ? chosen[0] : chosen;
      if (picked && typeof picked === 'string' && picked.trim()) {
        const filePath = picked.trim();
        const content = await WorkspaceService.ReadConfigFile(filePath);
        const fileName = filePath.split(/[\\/]/).pop() || 'config.json';
        await processSelectedFile(fileName, content, filePath);
        return;
      }
    } catch (dialogErr) {
      console.warn('Native OpenFile error or cancelled:', dialogErr);
    }
    // Fallback to hidden file input
    fileInputRef.current?.click();
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await processSelectedFile(file.name, text);
    } catch (err: any) {
      alertError('Failed to read file: ' + err.message);
    } finally {
      e.target.value = '';
    }
  };

  const handleExecuteImport = async () => {
    if (!selectedFile) return;
    if (!importSettingsOption && !importConnectionsOption) {
      alertWarning('Please select at least Settings or Connections to import.');
      return;
    }
    setIsImporting(true);
    try {
      const res = await WorkspaceService.ImportConfig(selectedFile.content, {
        importSettings: importSettingsOption,
        importConnections: importConnectionsOption,
        conflictStrategy,
      });

      if (!res || !res.success) {
        throw new Error(res?.errors?.join(', ') || 'Failed to import configuration.');
      }

      setImportResult({
        settings: res.settingsImported,
        connections: res.connectionsImported,
        folders: res.foldersImported,
        errors: res.errors || [],
      });

      if (importSettingsOption) {
        await reloadSettings();
      }
      if (importConnectionsOption) {
        await useConnectionStore.getState().loadConnectionsAndFolders();
      }

      alertSuccess(
        `Import completed! (${res.settingsImported} settings, ${res.connectionsImported} connections, ${res.foldersImported} folders)`
      );
    } catch (err: any) {
      console.error('Import config failed:', err);
      alertError('Failed to import configuration: ' + (err?.message || String(err)));
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs select-none p-4 animate-in fade-in duration-150"
      onClick={closeSettings}
    >
      <div
        className="w-[90vw] h-[90vh] max-w-[90vw] max-h-[90vh] rounded-xl bg-surface border border-border shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex min-h-13 items-center justify-between border-b border-border px-5 bg-background shrink-0"
        >
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-primary/15 border border-primary/30 text-primary flex items-center justify-center">
              <span className="material-symbols-outlined text-base">settings</span>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                {t('settings.title', 'Settings & Preferences')}
              </h2>
              <p className="text-label text-muted-foreground hidden sm:block">
                Configure theme appearance, data grid display, SQL editor, and preferences
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="hidden sm:inline-block rounded bg-elevated px-1.5 py-0.5 text-2xs text-muted-foreground font-mono border border-border-strong">
              ESC
            </kbd>
            <button
              onClick={closeSettings}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-white hover:bg-hover transition-colors cursor-pointer flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        </div>

        {/* Modal Body: Tabs Sidebar + Content */}
        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          {/* Settings Left Navigation */}
          <div className="w-full md:w-48 border-b md:border-b-0 md:border-r border-border bg-background p-2 md:p-2.5 flex flex-row md:flex-col gap-1 overflow-x-auto md:overflow-y-auto shrink-0">
            <button
              onClick={() => setActiveSettingsTab('appearance')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                activeSettingsTab === 'appearance'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-elevated'
              }`}
            >
              <span className="material-symbols-outlined text-base">palette</span>
              <span>{t('settings.appearance', 'Appearance')}</span>
            </button>

            <button
              onClick={() => setActiveSettingsTab('datagrid')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                activeSettingsTab === 'datagrid'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-elevated'
              }`}
            >
              <span className="material-symbols-outlined text-base">table_chart</span>
              <span>{t('settings.datagrid', 'Data Grid & Query')}</span>
            </button>

            <button
              onClick={() => setActiveSettingsTab('editor')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                activeSettingsTab === 'editor'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-elevated'
              }`}
            >
              <span className="material-symbols-outlined text-base">code</span>
              <span>{t('settings.editor', 'SQL Worksheet')}</span>
            </button>

            <button
              onClick={() => setActiveSettingsTab('sessions')}
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                activeSettingsTab === 'sessions'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-elevated'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-base shrink-0">desktop_windows</span>
                <span>{t('settings.sessions', 'Sessions')}</span>
              </span>
              {isSignedInAccount && sessions.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-2xs font-mono font-semibold border ${
                    activeSettingsTab === 'sessions'
                      ? 'bg-white/20 border-white/30 text-white'
                      : 'bg-primary-hover/15 border-primary/30 text-primary-hover'
                  }`}
                >
                  {sessions.length}/3
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveSettingsTab('users')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                activeSettingsTab === 'users'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-elevated'
              }`}
            >
              <span className="material-symbols-outlined text-base">person</span>
              <span>{t('settings.users', 'Users')}</span>
            </button>

            <button
              onClick={() => setActiveSettingsTab('backup')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                activeSettingsTab === 'backup'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-elevated'
              }`}
            >
              <span className="material-symbols-outlined text-base">swap_vert</span>
              <span>{t('settings.backup', 'Import & Export')}</span>
            </button>

            <button
              onClick={() => setActiveSettingsTab('version')}
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                activeSettingsTab === 'version'
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-elevated'
              }`}
              title={
                updateInfo?.hasUpdate
                  ? `New version ${updateInfo.latestVersion} available!`
                  : undefined
              }
            >
              <span className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-base shrink-0">info</span>
                <span>{t('settings.version', 'Version')}</span>
              </span>
              {updateInfo?.hasUpdate && (
                <span
                  className={`flex items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs font-semibold border ${
                    activeSettingsTab === 'version'
                      ? 'bg-white/20 border-white/35 text-white'
                      : 'bg-success/15 border-success/40 text-success'
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full animate-pulse ${
                      activeSettingsTab === 'version' ? 'bg-accent-emerald-soft' : 'bg-accent-emerald'
                    }`}
                  />
                  <span>New</span>
                </span>
              )}
            </button>
          </div>

          {/* Settings Main Panel */}
          <div className="flex-1 p-5 overflow-y-auto min-h-0 text-xs">
            {activeSettingsTab !== 'version' && updateInfo?.hasUpdate && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent-emerald-deep/30 border border-accent-emerald-strong/40 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-1.5 rounded-lg bg-success/15 border border-success/30 text-success shrink-0">
                    <span className="material-symbols-outlined text-sm">auto_awesome</span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-accent-emerald-soft truncate">
                      Update Available: {updateInfo.latestVersion}
                    </p>
                    <p className="text-2xs text-muted-foreground truncate">
                      Current version v{APP_VERSION.replace(/^v/i, '')} • New release is ready to download and install
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveSettingsTab('version')}
                    className="px-2.5 py-1 rounded-md border border-accent-emerald-strong/40 bg-surface hover:bg-hover text-accent-emerald-soft text-label font-medium transition-colors cursor-pointer"
                  >
                    View Details
                  </button>
                  <button
                    type="button"
                    onClick={openUpdateModal}
                    className="px-2.5 py-1 rounded-md bg-accent-emerald-strong hover:bg-success text-white text-label font-semibold transition-colors cursor-pointer"
                  >
                    Update Now
                  </button>
                </div>
              </div>
            )}

            {/* Appearance Tab */}
            {activeSettingsTab === 'appearance' && (
              <div className="space-y-6">
                <div className="space-y-3 rounded-xl border border-border bg-background p-4">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                      Koda Color Themes
                    </h3>
                    <p className="text-label text-muted-foreground mt-0.5">
                      Shared across Koda API, Koda DB, and Koda Term (6 dark, 4 light).
                    </p>
                  </div>
                  <ThemePicker
                    value={kodaThemeId}
                    onChange={(id) => {
                      setKodaThemeId(id);
                      const applied = applyKodaTheme(id);
                      setTheme(applied.mode);
                    }}
                  />
                </div>

                {/* Language & Region Selection */}
                <div className="p-4 rounded-xl bg-surface border border-border-strong space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                        {t('settings.languageTitle', 'Language & Region')}
                      </label>
                      {savingLanguage && (
                        <span className="text-2xs text-primary flex items-center gap-1">
                          <span className="material-symbols-outlined text-xs animate-spin">progress_activity</span>
                          {t('common.saving', 'Saving...')}
                        </span>
                      )}
                    </div>
                    <p className="text-label text-muted-foreground">
                      {t('settings.languageDesc', 'Select your preferred display language for the Koda DB interface.')}
                    </p>
                  </div>

                  <div ref={langDropdownRef} className="relative max-w-sm">
                    {(() => {
                      const activeLang =
                        SUPPORTED_LANGUAGES.find((l) => l.code === language) || SUPPORTED_LANGUAGES[0];
                      return (
                        <button
                          type="button"
                          data-testid="language-dropdown-btn"
                          aria-haspopup="listbox"
                          aria-expanded={showLangDropdown}
                          onClick={() => setShowLangDropdown((prev) => !prev)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-background hover:bg-hover border border-border-strong focus:border-primary text-xs text-foreground transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="material-symbols-outlined text-base text-muted-foreground shrink-0">language</span>
                            <span className="font-semibold truncate">{activeLang.nativeName}</span>
                            <span className="text-label text-muted-foreground font-mono shrink-0">
                              {activeLang.name} ({activeLang.code.toUpperCase()})
                            </span>
                          </div>
                          <span
                            className={`material-symbols-outlined text-base text-muted-foreground shrink-0 transition-transform ${
                              showLangDropdown ? 'rotate-180' : ''
                            }`}
                          >
                            expand_more
                          </span>
                        </button>
                      );
                    })()}

                    {showLangDropdown && (
                      <div
                        role="listbox"
                        className="absolute left-0 right-0 top-full mt-1.5 bg-elevated border border-border-strong rounded-xl shadow-2xl z-50 py-1 max-h-60 overflow-y-auto"
                      >
                        {SUPPORTED_LANGUAGES.map((lang) => {
                          const isSelected = language === lang.code;
                          return (
                            <button
                              key={lang.code}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => handleSelectLanguage(lang.code)}
                              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-left transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-primary/20 text-primary-hover font-semibold'
                                  : 'text-foreground hover:bg-hover'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="truncate">{lang.nativeName}</span>
                                <span className="text-2xs text-muted-foreground font-mono shrink-0">
                                  {lang.name} ({lang.code.toUpperCase()})
                                </span>
                              </div>
                              {isSelected && <span className="material-symbols-outlined text-sm text-primary shrink-0">check</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-lg bg-accent-blue-deep/20 border border-accent-blue-deep/30 p-3 text-label text-primary-hover/90 leading-relaxed flex items-start gap-2">
                  <span className="material-symbols-outlined text-base text-primary shrink-0 mt-0.5">auto_awesome</span>
                  <span>
                    Your theme preference is saved automatically and persists across sessions.
                  </span>
                </div>
              </div>
            )}

            {/* Sessions Tab (Max 3 concurrent sessions per account) */}
            {activeSettingsTab === 'sessions' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      {t('settings.sessionsTitle', 'Active Sessions')}
                    </h3>
                    <p className="text-label text-muted-foreground mt-0.5">
                      {t(
                        'settings.sessionsSubDesc',
                        'Manage signed-in devices. Koda DB enforces a maximum of 3 concurrent sessions per account.'
                      )}
                    </p>
                  </div>

                  {isSignedInAccount && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={fetchSessions}
                        disabled={isLoadingSessions}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border-strong bg-surface hover:bg-hover text-foreground text-label font-medium transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <span className={`material-symbols-outlined text-sm ${isLoadingSessions ? 'animate-spin' : ''}`}>refresh</span>
                        <span>{t('common.refresh', 'Refresh')}</span>
                      </button>

                      {sessions.filter((s) => !s.is_current).length > 0 && (
                        <button
                          type="button"
                          onClick={handleRevokeAllOther}
                          disabled={isRevokingAll}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-destructive/30 bg-destructive/10 hover:bg-destructive/20 text-destructive text-label font-semibold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">logout</span>
                          <span>
                            {isRevokingAll
                              ? t('settings.signingOut', 'Signing out...')
                              : t('settings.signOutAllOther', 'Sign Out All Other Devices')}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {!isSignedInAccount ? (
                  <div className="p-6 rounded-xl bg-surface border border-border-strong text-center space-y-3">
                    <div className="size-10 mx-auto rounded-xl bg-primary-hover/10 border border-primary/25 flex items-center justify-center text-primary">
                      <span className="material-symbols-outlined text-xl">desktop_windows</span>
                    </div>
                    <p className="text-xs text-foreground max-w-md mx-auto leading-relaxed">
                      {t(
                        'settings.sessionsSignInRequired',
                        'Sign in to your Koda account to view and manage active device sessions (max 3 per account).'
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        closeSettings();
                        openAuthModal('login');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-sm">login</span>
                      <span>{t('settings.signInButton', 'Sign In')}</span>
                    </button>
                  </div>
                ) : (
                  <>
                    {/* 3-Session Slot Capacity Card */}
                    <div className="p-4 rounded-xl bg-surface border border-border-strong space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            {t('settings.sessionsSlotsUsed', 'Active Slots')}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-2xs font-mono font-semibold bg-primary-hover/15 text-primary-hover border border-primary/30">
                            {Math.min(sessions.length, 3)} / 3
                          </span>
                        </div>
                        <span className="text-2xs text-muted-foreground">
                          {t(
                            'settings.sessionsLimitHint',
                            'When you sign in on a 4th device, the oldest active session is automatically signed out.'
                          )}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {[0, 1, 2].map((slotIdx) => {
                          const slotSession = sessions[slotIdx];
                          const isOccupied = Boolean(slotSession);
                          const isCurrent = Boolean(slotSession?.is_current);
                          return (
                            <div
                              key={slotIdx}
                              className={`p-3 rounded-lg border flex items-center gap-2.5 ${
                                isCurrent
                                  ? 'bg-primary/10 border-primary/40'
                                  : isOccupied
                                  ? 'bg-background border-border-strong'
                                  : 'bg-background/50 border-dashed border-border-strong'
                              }`}
                            >
                              <div
                                className={`size-7 rounded-lg flex items-center justify-center shrink-0 ${
                                  isCurrent
                                    ? 'bg-primary text-white'
                                    : isOccupied
                                    ? 'bg-hover text-foreground'
                                    : 'bg-elevated text-muted-foreground/75'
                                }`}
                              >
                                <span className="material-symbols-outlined text-sm">desktop_windows</span>
                              </div>
                              <div className="min-w-0">
                                <p className="text-label font-semibold text-foreground truncate">
                                  {isOccupied
                                    ? slotSession.device_name || `Session ${slotIdx + 1}`
                                    : t('settings.slotAvailable', 'Slot {n} Available').replace(
                                        '{n}',
                                        String(slotIdx + 1)
                                      )}
                                </p>
                                <p className="text-2xs font-mono text-muted-foreground truncate">
                                  {isOccupied
                                    ? isCurrent
                                      ? t('settings.currentSession', 'Current Session')
                                      : t('settings.activeSession', 'Active Session')
                                    : t('settings.slotUnused', 'Unused')}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {sessionsError && (
                      <div className="p-3 rounded-xl text-xs bg-destructive/10 text-destructive border border-accent-rose/25 flex items-center gap-2">
                        <span className="material-symbols-outlined text-base shrink-0">error</span>
                        <span>{sessionsError}</span>
                      </div>
                    )}

                    {/* Connected Devices List */}
                    <div className="space-y-2.5">
                      <h4 className="text-label font-semibold text-muted-foreground uppercase tracking-wider px-0.5">
                        {t('settings.connectedDevices', 'Connected Devices')} ({sessions.length})
                      </h4>

                      {isLoadingSessions && sessions.length === 0 ? (
                        <div className="p-8 rounded-xl bg-surface border border-border-strong text-center space-y-2">
                          <span className="material-symbols-outlined text-2xl mx-auto text-primary animate-spin">progress_activity</span>
                          <p className="text-xs text-muted-foreground">
                            {t('settings.loadingSessions', 'Loading active sessions...')}
                          </p>
                        </div>
                      ) : sessions.length === 0 ? (
                        <div className="p-8 rounded-xl bg-surface border border-border-strong text-center space-y-2">
                          <span className="material-symbols-outlined text-base size-7 mx-auto text-muted-foreground">desktop_windows</span>
                          <p className="text-xs text-muted-foreground">
                            {t('settings.noSessions', 'No active sessions found')}
                          </p>
                        </div>
                      ) : (
                        sessions.map((sess) => {
                          const isRevoking = revokingSessionId === sess.id;
                          const deviceLower = (sess.device_name || '').toLowerCase();
                          const deviceIconName =
                            deviceLower.includes('mac') ||
                            deviceLower.includes('darwin') ||
                            deviceLower.includes('laptop')
                              ? 'laptop_mac'
                              : deviceLower.includes('linux')
                              ? 'terminal'
                              : deviceLower.includes('phone') ||
                                deviceLower.includes('android') ||
                                deviceLower.includes('ios') ||
                                deviceLower.includes('iphone')
                              ? 'smartphone'
                              : 'desktop_windows';

                          return (
                            <div
                              key={sess.id}
                              className={`p-3.5 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                                sess.is_current
                                  ? 'bg-surface border-primary/40 ring-1 ring-accent-blue/20'
                                  : 'bg-surface border-border-strong hover:border-border-strong'
                              }`}
                            >
                              <div className="flex items-start sm:items-center gap-3 min-w-0">
                                <div
                                  className={`size-9 rounded-lg flex items-center justify-center shrink-0 ${
                                    sess.is_current
                                      ? 'bg-primary-hover/15 text-primary border border-primary/25'
                                      : 'bg-background text-muted-foreground border border-border-strong'
                                  }`}
                                >
                                  <span className="material-symbols-outlined text-lg">{deviceIconName}</span>
                                </div>

                                <div className="min-w-0 space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-semibold text-foreground">
                                      {sess.device_name || 'Desktop Client'}
                                    </span>
                                    {sess.is_current && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-success/15 text-success border border-accent-emerald/25">
                                        <span className="material-symbols-outlined text-xs">check_circle</span>
                                        {t('settings.currentDevice', 'Current Device')}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-3 text-label text-muted-foreground font-mono flex-wrap">
                                    {sess.ip_address && <span>IP: {sess.ip_address}</span>}
                                    {sess.last_active_at && (
                                      <span className="flex items-center gap-1">
                                        <span className="material-symbols-outlined text-xs">schedule</span>
                                        {t('settings.lastActive', 'Last Active')}:{' '}
                                        {new Date(sess.last_active_at).toLocaleString()}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {!sess.is_current && (
                                <button
                                  type="button"
                                  onClick={() => handleRevokeSession(sess.id)}
                                  disabled={isRevoking}
                                  className="px-3 py-1.5 rounded-lg border border-destructive/30 bg-destructive/10 hover:bg-destructive/20 text-destructive text-label font-semibold flex items-center gap-1.5 transition-colors cursor-pointer self-end sm:self-center shrink-0 disabled:opacity-50"
                                >
                                  <span className="material-symbols-outlined text-sm">logout</span>
                                  <span>
                                    {isRevoking
                                      ? t('settings.signingOut', 'Signing out...')
                                      : t('settings.signOutSession', 'Sign Out')}
                                  </span>
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Data Grid Tab */}
            {activeSettingsTab === 'datagrid' && (
              <div className="space-y-6">

                <div className="h-[1px] bg-elevated" />

                {/* 2. Default Page Size / Batch Limit */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                      Default Batch / Page Size
                    </label>
                    <span className="font-mono text-primary font-semibold bg-accent-blue-deep/40 border border-accent-blue-deep/40 px-2 py-0.5 rounded text-label">
                      {defaultPageSize} rows / batch
                    </span>
                  </div>
                  <p className="text-label text-muted-foreground mb-3">
                    Define the default number of rows fetched per query batch or page (e.g., 50 or 100 rows).
                  </p>

                  {/* Preset Pills */}
                  <div className="flex flex-wrap gap-2 mb-3">
                    {presetSizes.map((size) => {
                      const isSelected = size === defaultPageSize;
                      return (
                        <button
                          key={size}
                          type="button"
                          onClick={() => setDefaultPageSize(size)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-primary border-primary text-white shadow-xs'
                              : 'bg-surface border-border-strong text-foreground hover:border-border-strong hover:text-white'
                          }`}
                        >
                          {size} rows
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom Number Input */}
                  <div className="flex items-center gap-2 mt-2">
                    <span className="text-label text-muted-foreground">Custom size:</span>
                    <div className="relative flex items-center">
                      <span className="material-symbols-outlined text-xs text-muted-foreground absolute left-2 pointer-events-none">tag</span>
                      <input
                        type="number"
                        min="10"
                        max="5000"
                        step="10"
                        value={customSizeInput}
                        onChange={(e) => setCustomSizeInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleApplyCustomSize();
                        }}
                        className="h-7 w-24 rounded-md bg-surface-alt border border-border-strong pl-6 pr-2 text-xs font-mono text-foreground focus:border-primary focus:outline-hidden"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyCustomSize}
                      className="h-7 px-2.5 rounded-md bg-hover hover:bg-hover border border-border-strong text-foreground text-xs font-medium transition-colors cursor-pointer"
                    >
                      Set Size
                    </button>
                  </div>
                </div>

                <div className="h-[1px] bg-elevated" />

                {/* 3. Default Copy Format */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                      Default Copy Format
                    </label>
                    <span className="font-mono text-accent-sky font-semibold bg-accent-sky-deep/40 border border-accent-sky-deep/40 px-2 py-0.5 rounded text-label">
                      {COPY_FORMAT_LABELS[copyFormat]}
                    </span>
                  </div>
                  <p className="text-label text-muted-foreground mb-3">
                    Format used when copying cells or selected rows from the data grid (Ctrl+C / Cmd+C).
                  </p>

                  <div className="flex flex-wrap gap-2">
                    {COPY_FORMAT_OPTIONS.map((opt) => {
                      const isSelected = opt.id === copyFormat;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCopyFormat(opt.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-primary border-primary text-white shadow-xs'
                              : 'bg-surface border-border-strong text-foreground hover:border-border-strong hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-lg bg-accent-blue-deep/20 border border-accent-blue-deep/30 p-3 text-label text-primary-hover/90 leading-relaxed flex items-start gap-2">
                  <span className="material-symbols-outlined text-base text-primary shrink-0 mt-0.5">auto_awesome</span>
                  <span>
                    These settings apply automatically to new tabs and subsequent queries.
                  </span>
                </div>
              </div>
            )}

            {/* SQL Worksheet Tab */}
            {activeSettingsTab === 'editor' && (
              <div className="space-y-6">
                <div>
                  <label className="text-xs font-semibold text-foreground uppercase tracking-wider block mb-1.5">
                    Editor Font Size
                  </label>
                  <p className="text-label text-muted-foreground mb-3">
                    Font size for the Monaco SQL Worksheet editor.
                  </p>
                  <div className="flex gap-2">
                    {[12, 13, 14, 16].map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setEditorFontSize(size)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer ${
                          editorFontSize === size
                            ? 'bg-primary border-primary text-white'
                            : 'bg-surface border-border-strong text-foreground hover:border-border-strong'
                        }`}
                      >
                        {size}px {size === 13 && '(Default)'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="h-[1px] bg-elevated" />

                <div>
                  <label className="text-xs font-semibold text-foreground uppercase tracking-wider block mb-1.5">
                    Word Wrap
                  </label>
                  <p className="text-label text-muted-foreground mb-3">
                    Wrap long code lines automatically to prevent horizontal scrolling in the editor.
                  </p>
                  <button
                    type="button"
                    onClick={() => setWordWrap(!wordWrap)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      wordWrap
                        ? 'bg-accent-emerald-strong/20 border-success text-success'
                        : 'bg-surface border-border-strong text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {wordWrap ? 'Word Wrap: ON' : 'Word Wrap: OFF'}
                  </button>
                </div>

                <div className="h-[1px] bg-elevated" />

                <div>
                  <label className="text-xs font-semibold text-foreground uppercase tracking-wider block mb-1.5">
                    Editor Minimap
                  </label>
                  <p className="text-label text-muted-foreground mb-3">
                    Show code minimap outline on the right side of the SQL Worksheet editor.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowMinimap(!showMinimap)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      showMinimap
                        ? 'bg-accent-emerald-strong/20 border-success text-success'
                        : 'bg-surface border-border-strong text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {showMinimap ? 'Minimap: ON' : 'Minimap: OFF'}
                  </button>
                </div>
              </div>
            )}

            {/* Version Tab */}
            {activeSettingsTab === 'version' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5">
                    <KodaDBLogo variant="badge" size={44} className="mt-0.5 shrink-0" />
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">Koda DB</h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Modern high-performance Database Client &amp; SQL/NoSQL IDE.
                      </p>
                      <div className="mt-2 inline-flex items-center gap-2 rounded bg-elevated px-2.5 py-1 text-label font-mono text-foreground border border-border-strong">
                        <span>Version {APP_VERSION}</span>
                        <span className="text-muted-foreground">•</span>
                        <span className="text-success">Stable</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      useWorkbenchStore.getState().openHelpModal('quickstart');
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/15 hover:bg-primary/25 text-primary-hover border border-primary/35 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-sm">menu_book</span>
                    <span>Open Help &amp; User Guide (Ctrl+H / ⌘H)</span>
                  </button>
                </div>

                <div className="h-[1px] bg-elevated" />

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                      Software Updates &amp; Release Info
                    </label>
                    {lastCheckedAt && (
                      <span className="flex items-center gap-1 text-2xs text-muted-foreground font-mono">
                        <span className="material-symbols-outlined text-xs text-muted-foreground">schedule</span>
                        <span>Last checked: {lastCheckedAt}</span>
                      </span>
                    )}
                  </div>
                  <p className="text-label text-muted-foreground">
                    Check for new Koda DB releases, inspect changelogs, and install updates directly inside the app.
                  </p>
                </div>

                {/* Version Status Card */}
                <div className="rounded-xl bg-background border border-border p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`p-2 rounded-xl border ${
                          updateInfo?.hasUpdate
                            ? 'bg-success/15 border-success/30 text-success'
                            : 'bg-primary/15 border-primary/30 text-primary'
                        }`}
                      >
                        <span className="material-symbols-outlined text-base">auto_awesome</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-xs font-semibold text-foreground">Update Status</h3>
                          {isCheckingUpdate ? (
                            <span className="px-2 py-0.5 rounded-full text-2xs font-semibold bg-primary-hover/15 text-primary-hover border border-primary/30">
                              Checking...
                            </span>
                          ) : updateInfo?.hasUpdate ? (
                            <span className="px-2 py-0.5 rounded-full text-2xs font-semibold bg-success/15 text-success border border-success/30">
                              New Update Available
                            </span>
                          ) : updateInfo ? (
                            <span className="px-2 py-0.5 rounded-full text-2xs font-semibold bg-elevated/40 text-success border border-accent-emerald/25">
                              Up to Date
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-2xs font-semibold bg-elevated text-muted-foreground border border-border-strong">
                              Not Checked
                            </span>
                          )}
                        </div>
                        <p className="text-label text-muted-foreground mt-0.5">
                          GitHub Releases channel (`tss182/koda-db`) • User Scope
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isCheckingUpdate || isDownloading || isInstalling}
                      onClick={() => checkUpdate(false)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-elevated hover:bg-hover text-foreground border border-border-strong text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <span className={`material-symbols-outlined text-sm ${isCheckingUpdate ? 'animate-spin text-primary' : ''}`}>refresh</span>
                      <span>{isCheckingUpdate ? 'Checking...' : 'Check for Updates'}</span>
                    </button>
                  </div>

                  {/* Current vs Latest Version Comparison */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg bg-surface border border-border">
                      <span className="text-2xs text-muted-foreground uppercase font-medium tracking-wider">
                        Current Version
                      </span>
                      <p className="text-sm font-semibold text-foreground font-mono mt-0.5">
                        v{APP_VERSION.replace(/^v/i, '')}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-surface border border-border">
                      <span
                        className={`text-2xs uppercase font-medium tracking-wider ${
                          updateInfo?.hasUpdate ? 'text-success' : 'text-muted-foreground'
                        }`}
                      >
                        Latest Version
                      </span>
                      <p
                        className={`text-sm font-bold font-mono mt-0.5 flex items-center gap-1.5 ${
                          updateInfo?.hasUpdate ? 'text-success' : 'text-foreground'
                        }`}
                      >
                        <span>
                          {updateInfo?.latestVersion
                            ? updateInfo.latestVersion
                            : `v${APP_VERSION.replace(/^v/i, '')}`}
                        </span>
                        {updateInfo && (
                          <span
                            className={`material-symbols-outlined text-base ${updateInfo.hasUpdate ? 'text-success' : 'text-muted-foreground'}`}
                          >
                            check_circle
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                {/* New Version Details & In-App Updater */}
                {updateInfo?.hasUpdate && (
                  <div className="rounded-xl bg-accent-emerald-deep/15 border border-accent-emerald-deep/40 p-4 space-y-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-accent-emerald-soft flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-base text-success">verified_user</span>
                          <span>{updateInfo.releaseTitle || `Koda DB ${updateInfo.latestVersion}`}</span>
                        </h4>
                        <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground mt-1 font-mono">
                          {updateInfo.publishedAt && (
                            <span>Published {formatPublishedDate(updateInfo.publishedAt)}</span>
                          )}
                          {updateInfo.assetFileName && (
                            <>
                              <span>•</span>
                              <span>{updateInfo.assetFileName}</span>
                            </>
                          )}
                          {updateInfo.assetSize > 0 && (
                            <>
                              <span>•</span>
                              <span>{formatFileSize(updateInfo.assetSize)}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* In-App Download & Install Progress */}
                    {(isDownloading || isReadyToInstall || isInstalling) && (
                      <div className="p-3 rounded-lg bg-accent-blue-deep/25 border border-accent-blue-deep/40 space-y-2">
                        <div className="flex items-center justify-between text-label">
                          <span className="font-semibold text-accent-blue-soft flex items-center gap-1.5">
                            {isInstalling ? (
                              <>
                                <span className="material-symbols-outlined text-sm animate-spin text-primary">progress_activity</span>
                                <span>Launching installer &amp; restarting...</span>
                              </>
                            ) : isReadyToInstall ? (
                              <>
                                <span className="material-symbols-outlined text-sm text-success">check_circle</span>
                                <span>Download complete! Ready to install.</span>
                              </>
                            ) : (
                              <>
                                <span className="material-symbols-outlined text-sm animate-spin text-primary">progress_activity</span>
                                <span>Downloading update in app...</span>
                              </>
                            )}
                          </span>
                          <span className="font-mono text-foreground font-semibold">
                            {Math.round(downloadProgress.percent)}%
                          </span>
                        </div>
                        <div className="h-2 w-full bg-surface-alt rounded-full overflow-hidden p-0.5 border border-accent-blue-deep">
                          <div
                            className="h-full bg-linear-to-r from-accent-blue to-accent-emerald rounded-full transition-all duration-200"
                            style={{ width: `${Math.max(5, Math.min(100, downloadProgress.percent))}%` }}
                          />
                        </div>
                        {downloadProgress.downloaded > 0 && (
                          <div className="text-2xs text-muted-foreground font-mono">
                            {formatFileSize(downloadProgress.downloaded)} of{' '}
                            {formatFileSize(downloadProgress.total || updateInfo.assetSize)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Release Notes */}
                    {updateInfo.releaseNotes && (
                      <div className="space-y-1.5">
                        <span className="flex items-center gap-1.5 text-label text-foreground font-medium">
                          <span className="material-symbols-outlined text-sm text-muted-foreground">description</span>
                          <span>What&apos;s New in {updateInfo.latestVersion}</span>
                        </span>
                        <div className="max-h-40 overflow-y-auto rounded-lg bg-surface-alt border border-border p-3 text-label text-foreground whitespace-pre-wrap font-sans leading-relaxed select-text">
                          {updateInfo.releaseNotes}
                        </div>
                      </div>
                    )}

                    {/* Error Notice */}
                    {updateError && (
                      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-accent-rose-deep/25 border border-accent-rose-deep/40 text-destructive text-label">
                        <span className="material-symbols-outlined text-base text-destructive shrink-0 mt-0.5">error</span>
                        <div className="space-y-1">
                          <p>{updateError}</p>
                          <button
                            type="button"
                            onClick={downloadUpdate}
                            className="text-primary hover:text-primary-hover text-2xs underline underline-offset-2 cursor-pointer flex items-center gap-1"
                          >
                            <span className="material-symbols-outlined text-xs">open_in_new</span>
                            <span>Try downloading in browser instead</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={openUpdateModal}
                          className="px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer"
                        >
                          Open Update Dialog
                        </button>

                        {isReadyToInstall ? (
                          <button
                            type="button"
                            onClick={applyUpdate}
                            disabled={isInstalling}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
                          >
                            {isInstalling ? (
                              <>
                                <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>
                                <span>Applying...</span>
                              </>
                            ) : (
                              <>
                                <span className="material-symbols-outlined text-sm">refresh</span>
                                <span>Install &amp; Restart</span>
                              </>
                            )}
                          </button>
                        ) : isDownloading ? (
                          <button
                            type="button"
                            disabled
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary/60 text-white/80 text-xs font-semibold cursor-not-allowed"
                          >
                            <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>
                            <span>Downloading... ({Math.round(downloadProgress.percent)}%)</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={startInAppUpdate}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-sm">download</span>
                            <span>Update Now (In-App)</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {updateInfo && !updateInfo.hasUpdate && (
                  <div className="p-3 rounded-xl bg-surface border border-border text-foreground text-label flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-base text-success shrink-0">check_circle</span>
                      <span>You are running the latest version of Koda DB ({updateInfo.latestVersion || `v${APP_VERSION}`}).</span>
                    </div>
                  </div>
                )}

                {!updateInfo?.hasUpdate && updateError && (
                  <div className="p-3 rounded-xl bg-accent-rose-deep/20 border border-accent-rose-deep/30 text-destructive text-label flex items-start gap-2">
                    <span className="material-symbols-outlined text-base text-destructive shrink-0 mt-0.5">error</span>
                    <span>{updateError}</span>
                  </div>
                )}

                <div className="h-[1px] bg-elevated" />

                {/* Startup Update Check Preference */}
                <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-background border border-border">
                  <div>
                    <h4 className="text-xs font-semibold text-foreground">
                      Check for updates automatically on startup
                    </h4>
                    <p className="text-label text-muted-foreground mt-0.5 leading-relaxed">
                      When enabled, Koda DB automatically checks for a newer version when opened and displays an update prompt modal if one is found.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCheckUpdatesOnStartup(!checkUpdatesOnStartup)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer shrink-0 ${
                      checkUpdatesOnStartup
                        ? 'bg-accent-emerald-strong/20 border-success text-success'
                        : 'bg-surface border-border-strong text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {checkUpdatesOnStartup ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                {/* Periodic Update Check Preference */}
                <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-background border border-border">
                  <div>
                    <h4 className="text-xs font-semibold text-foreground">
                      Check for updates periodically (every 10 minutes)
                    </h4>
                    <p className="text-label text-muted-foreground mt-0.5 leading-relaxed">
                      When enabled, Koda DB checks for a newer version every 10 minutes while the app is open.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCheckUpdatesPeriodically(!checkUpdatesPeriodically)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer shrink-0 ${
                      checkUpdatesPeriodically
                        ? 'bg-accent-emerald-strong/20 border-success text-success'
                        : 'bg-surface border-border-strong text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {checkUpdatesPeriodically ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </div>
            )}

            {/* Users Tab (Profile, Plan, Email OTP, Password, Google/GitHub OAuth, Recovery Code) */}
            {activeSettingsTab === 'users' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">User Profile &amp; Account</h3>
                  <p className="text-label text-muted-foreground mt-0.5">
                    Manage your account profile name, email address, linked Google/GitHub login, and security credentials.
                  </p>
                </div>

                {!isSignedInAccount ? (
                  <div className="p-6 rounded-xl bg-surface border border-border-strong text-center space-y-3">
                    <div className="size-10 mx-auto rounded-xl bg-primary-hover/10 border border-primary/25 flex items-center justify-center text-primary">
                      <span className="material-symbols-outlined text-xl">person</span>
                    </div>
                    <p className="text-xs text-foreground max-w-md mx-auto leading-relaxed">
                      Sign in with Email, Google, or GitHub to manage your profile, connected login methods, and E2EE recovery code.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        closeSettings();
                        openAuthModal('login');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-sm">login</span>
                      <span>{t('settings.signInButton', 'Sign In')}</span>
                    </button>
                  </div>
                ) : (
                  <>
                    {/* 0. Subscription & Plan */}
                    <div className="p-4 rounded-xl bg-surface border border-border-strong flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <h4 className="text-xs font-semibold text-foreground uppercase tracking-wider">
                            Subscription Plan
                          </h4>
                          {isProActive ? (
                            <span className="px-2 py-0.5 bg-success/15 text-success border border-success/30 text-2xs font-bold rounded">
                              PRO
                            </span>
                          ) : isProExpired ? (
                            <span className="px-2 py-0.5 bg-destructive/15 text-destructive border border-destructive/30 text-2xs font-bold rounded">
                              PRO EXPIRED
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-background text-muted-foreground border border-border-strong text-2xs font-bold rounded">
                              FREE
                            </span>
                          )}
                        </div>
                        <p className="text-label text-muted-foreground">
                          {isProActive ? (
                            formattedSubscriptionEnd ? (
                              <>
                                Valid until <span className="font-semibold text-foreground">{formattedSubscriptionEnd}</span>
                                {daysRemaining !== null && (
                                  <span> ({daysRemaining === 1 ? '1 day left' : `${daysRemaining} days left`})</span>
                                )}
                              </>
                            ) : (
                              'Your Pro subscription is currently active.'
                            )
                          ) : isProExpired ? (
                            formattedSubscriptionEnd ? (
                              <>
                                Expired on <span className="font-semibold text-destructive">{formattedSubscriptionEnd}</span>. Renew to restore Pro access.
                              </>
                            ) : (
                              'Your Pro subscription has expired. Renew to restore Pro access.'
                            )
                          ) : (
                            'You are on the Free plan. Upgrade to unlock Pro features.'
                          )}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          closeSettings();
                          openPlanModal();
                        }}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                          isProExpired
                            ? 'bg-accent-rose-strong hover:bg-accent-rose text-white'
                            : 'bg-primary hover:bg-primary-hover text-white'
                        }`}
                      >
                        <span className="material-symbols-outlined text-sm">workspace_premium</span>
                        <span>
                          {isProActive ? 'Extend Pro' : isProExpired ? 'Renew Pro' : 'Upgrade to Pro'}
                        </span>
                      </button>
                    </div>

                    {/* 1. Display Name */}
                    <div className="p-4 rounded-xl bg-surface border border-border-strong space-y-3">
                      <div>
                        <h4 className="text-xs font-semibold text-foreground uppercase tracking-wider">
                          Display Name
                        </h4>
                        <p className="text-label text-muted-foreground mt-0.5">
                          Your public name visible across your Koda account.
                        </p>
                      </div>

                      {nameMessage && (
                        <div
                          className={`p-2.5 rounded-lg text-xs flex items-center gap-2 ${
                            nameMessage.type === 'success'
                              ? 'bg-success/10 text-success border border-accent-emerald/25'
                              : 'bg-destructive/10 text-destructive border border-accent-rose/25'
                          }`}
                        >
                          <span>{nameMessage.text}</span>
                        </div>
                      )}

                      <form onSubmit={handleSaveName} className="flex gap-2.5">
                        <input
                          type="text"
                          value={profileName}
                          onChange={(e) => setProfileName(e.target.value)}
                          placeholder="Enter your full name"
                          className="flex-1 px-3 py-1.5 rounded-lg bg-background border border-border-strong focus:border-primary text-xs text-foreground outline-hidden"
                        />
                        <button
                          type="submit"
                          disabled={isSavingName || !profileName.trim() || profileName.trim() === authUser?.name}
                          className="px-3.5 py-1.5 bg-primary hover:bg-primary-hover text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                        >
                          {isSavingName ? 'Saving...' : 'Save Name'}
                        </button>
                      </form>
                    </div>

                    {/* 2. Email Address with OTP Change Workflow */}
                    <div className="p-4 rounded-xl bg-surface border border-border-strong space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-semibold text-foreground uppercase tracking-wider">
                            Email Address
                          </h4>
                          <p className="text-label text-muted-foreground mt-0.5">
                            The primary email address associated with your Koda account.
                          </p>
                        </div>
                        {authUser?.email_verified ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-2xs font-medium bg-success/15 text-success border border-accent-emerald/25">
                            <span className="material-symbols-outlined text-xs">check_circle</span>
                            Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-2xs font-medium bg-warning/15 text-warning border border-accent-amber/25">
                            <span className="material-symbols-outlined text-xs">warning</span>
                            Unverified
                          </span>
                        )}
                      </div>

                      {emailMessage && (
                        <div
                          className={`p-2.5 rounded-lg text-xs ${
                            emailMessage.type === 'success'
                              ? 'bg-success/10 text-success border border-accent-emerald/25'
                              : 'bg-destructive/10 text-destructive border border-accent-rose/25'
                          }`}
                        >
                          {emailMessage.text}
                        </div>
                      )}

                      <div className="flex gap-2.5">
                        <input
                          type="email"
                          disabled
                          value={authUser?.email || ''}
                          className="flex-1 px-3 py-1.5 rounded-lg bg-background/70 border border-border-strong text-xs text-muted-foreground cursor-not-allowed"
                        />
                        {!isEditingEmail && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditingEmail(true);
                              setEmailMessage(null);
                            }}
                            className="px-3.5 py-1.5 bg-background hover:bg-hover text-foreground border border-border-strong rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0"
                          >
                            Change Email
                          </button>
                        )}
                      </div>

                      {isEditingEmail && !otpSent && (
                        <form onSubmit={handleRequestEmailOtp} className="pt-2.5 border-t border-border-strong space-y-2.5">
                          <div className="flex items-center justify-between">
                            <label className="text-label font-medium text-foreground">
                              Enter New Email Address
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setIsEditingEmail(false);
                                setNewEmail('');
                                setEmailMessage(null);
                              }}
                              className="text-label text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                          <div className="flex gap-2.5">
                            <input
                              type="email"
                              required
                              value={newEmail}
                              onChange={(e) => setNewEmail(e.target.value)}
                              placeholder="new.email@example.com"
                              className="flex-1 px-3 py-1.5 rounded-lg bg-background border border-border-strong focus:border-primary text-xs text-foreground outline-hidden"
                            />
                            <button
                              type="submit"
                              disabled={isSendingOtp || !newEmail.trim()}
                              className="px-3.5 py-1.5 bg-primary hover:bg-primary-hover text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                            >
                              {isSendingOtp ? 'Sending Code...' : 'Send Verification OTP'}
                            </button>
                          </div>
                        </form>
                      )}

                      {isEditingEmail && otpSent && (
                        <form onSubmit={handleVerifyEmailChange} className="pt-2.5 border-t border-border-strong space-y-2.5">
                          <div className="flex items-center justify-between">
                            <label className="text-label font-medium text-foreground">
                              Enter 6-Digit OTP Code sent to <strong className="text-primary-hover">{newEmail}</strong>
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setOtpSent(false);
                                setOtpCode('');
                                setEmailMessage(null);
                              }}
                              className="text-label text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              Change Email Address
                            </button>
                          </div>
                          <div className="flex gap-2.5">
                            <input
                              type="text"
                              required
                              maxLength={6}
                              value={otpCode}
                              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                              placeholder="123456"
                              className="w-36 text-center font-mono tracking-widest text-sm px-3 py-1.5 rounded-lg bg-background border border-border-strong focus:border-primary text-foreground outline-hidden"
                            />
                            <button
                              type="submit"
                              disabled={isVerifyingEmail || otpCode.length !== 6}
                              className="px-3.5 py-1.5 bg-accent-emerald-strong hover:bg-success text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                            >
                              {isVerifyingEmail ? 'Verifying...' : 'Verify & Update Email'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>

                    {/* 3. Change Password */}
                    <div className="p-4 rounded-xl bg-surface border border-border-strong space-y-3">
                      <div>
                        <h4 className="text-xs font-semibold text-foreground uppercase tracking-wider">
                          Change Password
                        </h4>
                        <p className="text-label text-muted-foreground mt-0.5">
                          Ensure your account uses a strong password of at least 8 characters.
                        </p>
                      </div>

                      {passwordMessage && (
                        <div
                          className={`p-2.5 rounded-lg text-xs ${
                            passwordMessage.type === 'success'
                              ? 'bg-success/10 text-success border border-accent-emerald/25'
                              : 'bg-destructive/10 text-destructive border border-accent-rose/25'
                          }`}
                        >
                          {passwordMessage.text}
                        </div>
                      )}

                      <form onSubmit={handleUpdatePassword} className="space-y-3">
                        <div>
                          <label className="text-label font-medium text-muted-foreground block mb-1">
                            Current Password
                          </label>
                          <div className="relative">
                            <input
                              type={showOldPass ? 'text' : 'password'}
                              required
                              value={oldPassword}
                              onChange={(e) => setOldPassword(e.target.value)}
                              placeholder="••••••••"
                              className="w-full px-3 py-1.5 pr-9 rounded-lg bg-background border border-border-strong focus:border-primary text-xs text-foreground outline-hidden"
                            />
                            <button
                              type="button"
                              onClick={() => setShowOldPass(!showOldPass)}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              {showOldPass ? <span className="material-symbols-outlined text-sm">visibility_off</span> : <span className="material-symbols-outlined text-sm">visibility</span>}
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="text-label font-medium text-muted-foreground block mb-1">
                              New Password
                            </label>
                            <div className="relative">
                              <input
                                type={showNewPass ? 'text' : 'password'}
                                required
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                placeholder="••••••••"
                                className="w-full px-3 py-1.5 pr-9 rounded-lg bg-background border border-border-strong focus:border-primary text-xs text-foreground outline-hidden"
                              />
                              <button
                                type="button"
                                onClick={() => setShowNewPass(!showNewPass)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                              >
                                {showNewPass ? <span className="material-symbols-outlined text-sm">visibility_off</span> : <span className="material-symbols-outlined text-sm">visibility</span>}
                              </button>
                            </div>
                          </div>

                          <div>
                            <label className="text-label font-medium text-muted-foreground block mb-1">
                              Confirm New Password
                            </label>
                            <div className="relative">
                              <input
                                type={showConfirmPass ? 'text' : 'password'}
                                required
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                placeholder="••••••••"
                                className="w-full px-3 py-1.5 pr-9 rounded-lg bg-background border border-border-strong focus:border-primary text-xs text-foreground outline-hidden"
                              />
                              <button
                                type="button"
                                onClick={() => setShowConfirmPass(!showConfirmPass)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                              >
                                {showConfirmPass ? <span className="material-symbols-outlined text-sm">visibility_off</span> : <span className="material-symbols-outlined text-sm">visibility</span>}
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={isUpdatingPassword || !oldPassword || !newPassword || !confirmPassword}
                            className="px-3.5 py-1.5 bg-primary hover:bg-primary-hover text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            {isUpdatingPassword ? 'Updating Password...' : 'Update Password'}
                          </button>
                        </div>
                      </form>
                    </div>

                    {/* 4. Connected Login Methods (Email/Password, Google, GitHub) & Recovery Code */}
                    <AccountSecurityPanel user={authUser} onUserUpdated={setAuthUser} />
                  </>
                )}
              </div>
            )}

            {/* Import & Export Tab */}
            {activeSettingsTab === 'backup' && (
              <div className="space-y-6">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                      Backup & Migration
                    </label>
                  </div>
                  <p className="text-label text-muted-foreground">
                    Export your preferences and database connection profiles to a JSON file, or restore from an existing backup.
                  </p>
                </div>

                {/* Section 1: Export */}
                <div className="rounded-xl border border-border-strong bg-surface p-4 space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-primary/15 border border-primary/30 text-primary">
                        <span className="material-symbols-outlined text-base">download</span>
                      </div>
                      <div>
                        <h3 className="text-xs font-semibold text-foreground">Export Configuration</h3>
                        <p className="text-label text-muted-foreground">
                          Package application settings and connection profiles into a portable JSON backup.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={exportSettings}
                        onChange={(e) => setExportSettings(e.target.checked)}
                        className="rounded border-border-strong bg-surface-alt text-accent-blue-strong focus:ring-accent-blue/40"
                      />
                      <span className="text-xs text-foreground">
                        Application Settings & Preferences (Theme, Grid view, SQL editor)
                      </span>
                    </label>

                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={exportConnections}
                        onChange={(e) => setExportConnections(e.target.checked)}
                        className="rounded border-border-strong bg-surface-alt text-accent-blue-strong focus:ring-accent-blue/40"
                      />
                      <span className="text-xs text-foreground flex items-center gap-2">
                        <span>Database Connections & Folders</span>
                        <span className="px-1.5 py-0.2 rounded text-2xs bg-hover text-muted-foreground border border-border-strong">
                          {connections.length} {connections.length === 1 ? 'connection' : 'connections'}, {folders.length} {folders.length === 1 ? 'folder' : 'folders'}
                        </span>
                      </span>
                    </label>

                    {exportConnections && (
                      <div className="ml-6 pt-1">
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={exportPasswords}
                            onChange={(e) => setExportPasswords(e.target.checked)}
                            className="rounded border-accent-amber/40 bg-surface-alt text-warning focus:ring-accent-amber/40 mt-0.5"
                          />
                          <div className="space-y-1">
                            <span className="text-xs text-warning font-medium flex items-center gap-1.5">
                              <span className="material-symbols-outlined text-xs">key</span>
                              Include passwords & SSH credentials
                            </span>
                            <p className="text-2xs text-accent-amber/80 leading-relaxed">
                              ⚠️ Warning: Credentials will be stored in plain text inside the JSON file. Only enable if backing up to a secure, private location.
                            </p>
                          </div>
                        </label>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={handleBrowseSaveConfig}
                      disabled={isExporting || (!exportSettings && !exportConnections)}
                      className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                    >
                      {isExporting ? (
                        <>
                          <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>
                          <span>Exporting...</span>
                        </>
                      ) : (
                        <>
                          <span className="material-symbols-outlined text-sm">download</span>
                          <span>Export to JSON File</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Section 2: Import */}
                <div className="rounded-xl border border-border-strong bg-surface p-4 space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-accent-emerald-strong/15 border border-success/30 text-success">
                        <span className="material-symbols-outlined text-base">upload</span>
                      </div>
                      <div>
                        <h3 className="text-xs font-semibold text-foreground">Import Configuration</h3>
                        <p className="text-label text-muted-foreground">
                          Restore settings and connection profiles from a previously exported `.json` file.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Hidden native input */}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json"
                    onChange={handleFileInputChange}
                    className="hidden"
                  />

                  {/* Drop / Browse Area */}
                  {!selectedFile ? (
                    <div
                      onClick={handleBrowseImportFile}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onDrop={async (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const file = e.dataTransfer.files?.[0];
                        if (file) {
                          try {
                            const text = await file.text();
                            await processSelectedFile(file.name, text);
                          } catch (err: any) {
                            alertError('Failed to read dropped file: ' + err.message);
                          }
                        }
                      }}
                      className="border-2 border-dashed border-border-strong hover:border-primary/70 hover:bg-primary-hover/5 rounded-xl p-5 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-2"
                    >
                      <div className="p-2.5 rounded-full bg-elevated text-muted-foreground">
                        {isValidating ? (
                          <span className="material-symbols-outlined text-xl animate-spin text-primary">progress_activity</span>
                        ) : (
                          <span className="material-symbols-outlined text-xl">data_object</span>
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-medium text-foreground">
                          {isValidating ? 'Validating config file...' : 'Click to select or drag & drop a Koda DB config (.json) file'}
                        </p>
                        <p className="text-2xs text-muted-foreground mt-0.5">
                          Supports full Koda DB backup or standalone preferences JSON
                        </p>
                      </div>
                      {validationError && (
                        <p className="text-label text-destructive flex items-center gap-1 mt-1">
                          <span className="material-symbols-outlined text-xs">warning</span>
                          {validationError}
                        </p>
                      )}
                    </div>
                  ) : (
                    /* File Selected & Validated Preview */
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between p-3 rounded-lg bg-elevated border border-border">
                        <div className="flex items-center gap-2.5 overflow-hidden">
                          <span className="material-symbols-outlined text-base text-success shrink-0">data_object</span>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-foreground truncate">
                              {selectedFile.name}
                            </p>
                            <p className="text-2xs text-success flex items-center gap-1">
                              <span className="material-symbols-outlined text-xs">check_circle</span>
                              Valid configuration file
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFile(null);
                            setSummary(null);
                            setImportResult(null);
                          }}
                          className="text-label text-muted-foreground hover:text-foreground px-2 py-1 rounded bg-hover hover:bg-hover transition-colors cursor-pointer"
                        >
                          Change File
                        </button>
                      </div>

                      {/* Summary Badges */}
                      {summary && (
                        <div className="grid grid-cols-3 gap-2">
                          <div className="p-2.5 rounded-lg bg-background border border-border text-center">
                            <span className="text-2xs uppercase tracking-wider text-muted-foreground font-mono">
                              Settings
                            </span>
                            <p className="text-sm font-semibold text-foreground mt-0.5">
                              {summary.settingsCount}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-background border border-border text-center">
                            <span className="text-2xs uppercase tracking-wider text-muted-foreground font-mono">
                              Connections
                            </span>
                            <p className="text-sm font-semibold text-foreground mt-0.5">
                              {summary.connectionsCount}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-background border border-border text-center">
                            <span className="text-2xs uppercase tracking-wider text-muted-foreground font-mono">
                              Folders
                            </span>
                            <p className="text-sm font-semibold text-foreground mt-0.5">
                              {summary.foldersCount}
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Connection Names Preview */}
                      {summary && summary.connectionNames && summary.connectionNames.length > 0 && (
                        <div>
                          <span className="text-2xs text-muted-foreground uppercase tracking-wider font-semibold block mb-1.5">
                            Connections in File:
                          </span>
                          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-1.5 rounded bg-background border border-border">
                            {summary.connectionNames.map((name, idx) => (
                              <span
                                key={idx}
                                className="px-2 py-0.5 rounded text-label bg-elevated text-foreground border border-border"
                              >
                                {name}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Import Choices */}
                      <div className="space-y-2 pt-1 border-t border-border">
                        <span className="text-2xs text-muted-foreground uppercase tracking-wider font-semibold block">
                          Select What to Import:
                        </span>
                        <div className="space-y-1.5">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importSettingsOption}
                              disabled={!summary || summary.settingsCount === 0}
                              onChange={(e) => setImportSettingsOption(e.target.checked)}
                              className="rounded border-border-strong bg-surface-alt text-accent-blue-strong focus:ring-accent-blue/40"
                            />
                            <span className={`text-xs ${summary && summary.settingsCount > 0 ? 'text-foreground' : 'text-muted-foreground'}`}>
                              Import Settings & Preferences ({summary?.settingsCount || 0} items)
                            </span>
                          </label>

                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importConnectionsOption}
                              disabled={!summary || (summary.connectionsCount === 0 && summary.foldersCount === 0)}
                              onChange={(e) => setImportConnectionsOption(e.target.checked)}
                              className="rounded border-border-strong bg-surface-alt text-accent-blue-strong focus:ring-accent-blue/40"
                            />
                            <span className={`text-xs ${summary && (summary.connectionsCount > 0 || summary.foldersCount > 0) ? 'text-foreground' : 'text-muted-foreground'}`}>
                              Import Connections & Folders ({summary?.connectionsCount || 0} connections, {summary?.foldersCount || 0} folders)
                            </span>
                          </label>
                        </div>
                      </div>

                      {/* Conflict Strategy */}
                      {importConnectionsOption && summary && summary.connectionsCount > 0 && (
                        <div className="space-y-2 pt-1 border-t border-border">
                          <span className="text-2xs text-muted-foreground uppercase tracking-wider font-semibold block">
                            If Connection with Same Name Exists:
                          </span>
                          <div className="grid grid-cols-3 gap-2">
                            <label
                              onClick={() => setConflictStrategy('overwrite')}
                              className={`p-2 rounded-lg border text-left cursor-pointer transition-all flex flex-col justify-between ${
                                conflictStrategy === 'overwrite'
                                  ? 'bg-primary/15 border-primary text-white'
                                  : 'bg-background border-border text-muted-foreground hover:text-foreground hover:border-border-strong'
                              }`}
                            >
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-semibold text-label">Overwrite</span>
                                {conflictStrategy === 'overwrite' && <span className="material-symbols-outlined text-xs text-primary">check</span>}
                              </div>
                              <span className="text-2xs text-muted-foreground leading-tight">
                                Replace existing connection config
                              </span>
                            </label>

                            <label
                              onClick={() => setConflictStrategy('skip')}
                              className={`p-2 rounded-lg border text-left cursor-pointer transition-all flex flex-col justify-between ${
                                conflictStrategy === 'skip'
                                  ? 'bg-primary/15 border-primary text-white'
                                  : 'bg-background border-border text-muted-foreground hover:text-foreground hover:border-border-strong'
                              }`}
                            >
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-semibold text-label">Skip</span>
                                {conflictStrategy === 'skip' && <span className="material-symbols-outlined text-xs text-primary">check</span>}
                              </div>
                              <span className="text-2xs text-muted-foreground leading-tight">
                                Keep existing, only add new ones
                              </span>
                            </label>

                            <label
                              onClick={() => setConflictStrategy('duplicate')}
                              className={`p-2 rounded-lg border text-left cursor-pointer transition-all flex flex-col justify-between ${
                                conflictStrategy === 'duplicate'
                                  ? 'bg-primary/15 border-primary text-white'
                                  : 'bg-background border-border text-muted-foreground hover:text-foreground hover:border-border-strong'
                              }`}
                            >
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-semibold text-label">Duplicate</span>
                                {conflictStrategy === 'duplicate' && <span className="material-symbols-outlined text-xs text-primary">check</span>}
                              </div>
                              <span className="text-2xs text-muted-foreground leading-tight">
                                Create new copy with (imported) suffix
                              </span>
                            </label>
                          </div>
                        </div>
                      )}

                      {/* Import Action */}
                      <div className="pt-2 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFile(null);
                            setSummary(null);
                            setImportResult(null);
                          }}
                          className="px-3 py-1.5 rounded-lg border border-border-strong text-muted-foreground hover:text-foreground hover:bg-elevated text-xs transition-colors cursor-pointer"
                        >
                          Cancel
                        </button>

                        <button
                          type="button"
                          onClick={handleExecuteImport}
                          disabled={isImporting || (!importSettingsOption && !importConnectionsOption)}
                          className="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-accent-emerald-strong hover:bg-success disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                        >
                          {isImporting ? (
                            <>
                              <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>
                              <span>Importing...</span>
                            </>
                          ) : (
                            <>
                              <span className="material-symbols-outlined text-sm">upload</span>
                              <span>Apply & Import Config</span>
                            </>
                          )}
                        </button>
                      </div>

                      {/* Import Result Notification */}
                      {importResult && (
                        <div className="p-3 rounded-lg bg-success/10 border border-success/30 text-success text-xs space-y-1">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <span className="material-symbols-outlined text-base text-success">check_circle</span>
                            <span>Import completed successfully!</span>
                          </div>
                          <p className="text-label text-foreground">
                            Loaded: {importResult.settings} settings, {importResult.connections} connections, and {importResult.folders} folders.
                          </p>
                          {importResult.errors.length > 0 && (
                            <div className="text-2xs text-warning mt-1">
                              Warnings: {importResult.errors.join('; ')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex h-12 items-center justify-between border-t border-border px-5 bg-background">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={resetToDefaults}
              className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground text-xs transition-colors cursor-pointer"
              title="Reset settings to factory defaults"
            >
              <span className="material-symbols-outlined text-xs">restart_alt</span>
              <span>{t('settings.resetDefaults', 'Reset Defaults')}</span>
            </button>

            {activeSettingsTab !== 'backup' && (
              <button
                type="button"
                onClick={() => setActiveSettingsTab('backup')}
                className="flex items-center gap-1.5 text-muted-foreground hover:text-primary text-xs transition-colors cursor-pointer"
                title="Open Import & Export tab"
              >
                <span className="material-symbols-outlined text-xs">swap_vert</span>
                <span>{t('settings.backup', 'Import / Export')}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={closeSettings}
            className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
          >
            {t('settings.done', 'Done')}
          </button>
        </div>
      </div>
    </div>
  );
};
