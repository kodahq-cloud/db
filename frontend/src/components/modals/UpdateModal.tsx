import React from 'react';
import { useUpdateStore } from '../../stores/useUpdateStore';

export const UpdateModal: React.FC = () => {
  const {
    isUpdateModalOpen,
    updateInfo,
    error,
    isDownloading,
    isReadyToInstall,
    isInstalling,
    downloadProgress,
    closeUpdateModal,
    dismissUpdate,
    startInAppUpdate,
    applyUpdate,
    downloadUpdate,
    cancelUpdate,
  } = useUpdateStore();

  if (!isUpdateModalOpen || !updateInfo || !updateInfo.hasUpdate) {
    return null;
  }

  const formatFileSize = (bytes: number): string => {
    if (!bytes || bytes <= 0) return '';
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  };

  const getPlatformLabel = (os: string): string => {
    switch (os) {
      case 'windows':
        return 'Windows Installer (User Scope • No Admin/Root Required)';
      case 'darwin':
        return 'macOS Application Package';
      case 'linux':
        return 'Linux Package (.deb / .rpm / AppImage)';
      default:
        return 'Desktop Installer';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-xs select-none p-4 animate-in fade-in duration-150"
      onClick={isDownloading || isInstalling ? undefined : closeUpdateModal}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-[var(--koda-surface)] border border-[var(--koda-border-strong)] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--koda-border)] px-6 py-4 bg-[var(--koda-bg)]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-[var(--koda-accent)]/15 border border-[var(--koda-accent)]/30 text-[var(--koda-accent)] flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--koda-text)]">Update Available</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  {updateInfo.latestVersion}
                </span>
              </div>
              <p className="text-[11px] text-[var(--koda-text-muted)]">
                A newer version of Koda DB was found. Would you like to update now?
              </p>
            </div>
          </div>
          {!isDownloading && !isInstalling && (
            <button
              onClick={closeUpdateModal}
              className="p-1.5 rounded-lg text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-hover)] transition-colors cursor-pointer flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          )}
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-4 text-xs">
          {/* Version comparison card */}
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-[var(--koda-bg)] border border-[var(--koda-border)]">
            <div>
              <span className="text-[10px] text-[var(--koda-text-muted)] uppercase font-medium tracking-wider">
                Current Version
              </span>
              <p className="text-sm font-semibold text-[var(--koda-text)] font-mono mt-0.5">
                v{updateInfo.currentVersion.replace(/^v/i, '')}
              </p>
            </div>
            <div>
              <span className="text-[10px] text-emerald-400 uppercase font-medium tracking-wider">
                Latest Release
              </span>
              <p className="text-sm font-bold text-emerald-400 font-mono mt-0.5 flex items-center gap-1.5">
                {updateInfo.latestVersion}
                <span className="material-symbols-outlined text-[16px]">check_circle</span>
              </p>
            </div>
          </div>

          {/* Download & Install Progress Bar Card */}
          {(isDownloading || isReadyToInstall || isInstalling) && (
            <div className="p-4 rounded-xl bg-blue-950/20 border border-blue-800/40 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-blue-200 flex items-center gap-1.5">
                  {isInstalling ? (
                    <>
                      <span className="material-symbols-outlined text-[15px] animate-spin text-[var(--koda-accent)]">progress_activity</span>
                      Launching installer & restarting...
                    </>
                  ) : isReadyToInstall ? (
                    <>
                      <span className="material-symbols-outlined text-[15px] text-emerald-400">check_circle</span>
                      Download Complete! Ready to apply.
                    </>
                  ) : downloadProgress.status === 'verifying' ? (
                    <>
                      <span className="material-symbols-outlined text-[15px] animate-spin text-[var(--koda-accent)]">progress_activity</span>
                      Verifying package checksum...
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-[15px] animate-spin text-[var(--koda-accent)]">progress_activity</span>
                      Downloading update directly in app...
                    </>
                  )}
                </span>
                <span className="font-mono text-[var(--koda-text)] font-semibold">
                  {Math.round(downloadProgress.percent)}%
                </span>
              </div>

              {/* Progress bar */}
              <div className="h-2 w-full bg-[var(--koda-surface-alt)] rounded-full overflow-hidden p-0.5 border border-blue-950">
                <div
                  className="h-full bg-linear-to-r from-blue-500 to-emerald-400 rounded-full transition-all duration-200"
                  style={{ width: `${Math.max(5, Math.min(100, downloadProgress.percent))}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[10px] text-[var(--koda-text-muted)]">
                <span>
                  {downloadProgress.downloaded > 0
                    ? `${formatFileSize(downloadProgress.downloaded)} of ${formatFileSize(downloadProgress.total || updateInfo.assetSize)}`
                    : updateInfo.assetFileName || 'Downloading file...'}
                </span>
                <span>
                  {isReadyToInstall ? 'Verified' : 'Direct in-app download'}
                </span>
              </div>
            </div>
          )}

          {/* Error Message if any */}
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/20 border border-rose-800/40 text-rose-300 text-[11px]">
              <span className="material-symbols-outlined text-[16px] text-rose-400 shrink-0 mt-0.5">error</span>
              <div className="space-y-1">
                <span className="font-semibold text-rose-200">Update Error</span>
                <p className="text-[var(--koda-text-muted)] text-[10px]">{error}</p>
                <button
                  type="button"
                  onClick={downloadUpdate}
                  className="mt-1 text-[var(--koda-accent)] hover:text-[var(--koda-accent-hover)] text-[10px] underline underline-offset-2 cursor-pointer flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[12px]">open_in_new</span>
                  Try downloading in browser instead
                </button>
              </div>
            </div>
          )}

          {/* Platform note */}
          {!isDownloading && !isReadyToInstall && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[var(--koda-bg)] border border-[var(--koda-border)] text-[var(--koda-text)]">
              <span className="material-symbols-outlined text-[16px] text-[var(--koda-accent)] shrink-0 mt-0.5">verified_user</span>
              <div className="text-[11px] leading-relaxed">
                <span className="font-semibold text-[var(--koda-text)]">
                  {getPlatformLabel(updateInfo.platformOS)}
                </span>
                <p className="text-[var(--koda-text-muted)] text-[10px] mt-0.5">
                  Update will be downloaded directly inside Koda DB and applied seamlessly without requiring browser intervention. If you choose <span className="text-[var(--koda-text)] font-medium">Update Later</span>, you can still view release details and install anytime in <span className="text-[var(--koda-accent)] font-medium">Settings → Version</span>.
                </p>
              </div>
            </div>
          )}

          {/* Release Notes */}
          {updateInfo.releaseNotes ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--koda-text-muted)] font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[14px] text-[var(--koda-text-muted)]">description</span>
                  What's New in {updateInfo.latestVersion}
                </span>
                {updateInfo.assetSize > 0 && (
                  <span className="text-[10px] text-[var(--koda-text-muted)] font-mono">
                    Size: {formatFileSize(updateInfo.assetSize)}
                  </span>
                )}
              </div>
              <div className="max-h-40 overflow-y-auto rounded-xl bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] p-3 text-[11px] text-[var(--koda-text)] whitespace-pre-wrap font-sans leading-relaxed select-text scrollbar-thin">
                {updateInfo.releaseNotes}
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex h-14 items-center justify-end border-t border-[var(--koda-border)] px-6 bg-[var(--koda-bg)]">
          <div className="flex items-center gap-2.5">
            {isDownloading && (
              <button
                type="button"
                onClick={cancelUpdate}
                className="px-3.5 py-1.5 rounded-lg border border-[var(--koda-border-strong)] text-[var(--koda-text)] hover:bg-[var(--koda-elevated)] text-xs font-medium transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}

            {!isDownloading && !isInstalling && (
              <button
                type="button"
                onClick={dismissUpdate}
                className="px-3.5 py-1.5 rounded-lg border border-[var(--koda-border-strong)] text-[var(--koda-text)] hover:bg-[var(--koda-elevated)] text-xs font-medium transition-colors cursor-pointer"
              >
                Update Later
              </button>
            )}

            {isReadyToInstall ? (
              <button
                type="button"
                onClick={applyUpdate}
                disabled={isInstalling}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold shadow-md shadow-emerald-600/20 transition-all cursor-pointer"
              >
                {isInstalling ? (
                  <>
                    <span className="material-symbols-outlined text-[15px] animate-spin">progress_activity</span>
                    <span>Applying...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[15px]">refresh</span>
                    <span>Install & Restart</span>
                  </>
                )}
              </button>
            ) : isDownloading ? (
              <button
                type="button"
                disabled
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[var(--koda-accent)]/60 text-white/80 text-xs font-semibold cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[15px] animate-spin">progress_activity</span>
                <span>Downloading... ({Math.round(downloadProgress.percent)}%)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={startInAppUpdate}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold shadow-md shadow-blue-600/20 transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">download</span>
                <span>Update Now (In-App)</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};


