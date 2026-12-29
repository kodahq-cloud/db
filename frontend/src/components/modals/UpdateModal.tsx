import React from 'react';
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../../core/ui';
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
    <Dialog
      open={isUpdateModalOpen && !!updateInfo && !!updateInfo.hasUpdate}
      onClose={isDownloading || isInstalling ? () => {} : closeUpdateModal}
      closeOnBackdrop={!isDownloading && !isInstalling}
      closeOnEscape={!isDownloading && !isInstalling}
      overlayClassName="z-60 bg-black/70 backdrop-blur-xs select-none animate-in fade-in duration-150"
      className="w-full max-w-lg rounded-2xl bg-surface border-border-strong shadow-2xl max-h-[85vh]"
    >
      {/* Header */}
      <DialogHeader className="border-border px-6 py-4 bg-background">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-primary/15 border border-primary/30 text-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-xl">auto_awesome</span>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <DialogTitle className="text-sm font-semibold text-foreground">Update Available</DialogTitle>
              <span className="px-2 py-0.5 rounded-full text-2xs font-semibold bg-success/15 text-success border border-success/30">
                {updateInfo.latestVersion}
              </span>
            </div>
            <DialogDescription className="text-label text-muted-foreground">
              A newer version of Koda DB was found. Would you like to update now?
            </DialogDescription>
          </div>
        </div>
        {!isDownloading && !isInstalling && (
          <Button
            variant="ghost"
            size="icon"
            onClick={closeUpdateModal}
            className="text-muted-foreground hover:text-white hover:bg-hover"
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </Button>
        )}
      </DialogHeader>

      {/* Content Body */}
      <DialogBody className="p-6 space-y-4 text-xs">
          {/* Version comparison card */}
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-background border border-border">
            <div>
              <span className="text-2xs text-muted-foreground uppercase font-medium tracking-wider">
                Current Version
              </span>
              <p className="text-sm font-semibold text-foreground font-mono mt-0.5">
                v{updateInfo.currentVersion.replace(/^v/i, '')}
              </p>
            </div>
            <div>
              <span className="text-2xs text-success uppercase font-medium tracking-wider">
                Latest Release
              </span>
              <p className="text-sm font-bold text-success font-mono mt-0.5 flex items-center gap-1.5">
                {updateInfo.latestVersion}
                <span className="material-symbols-outlined text-base">check_circle</span>
              </p>
            </div>
          </div>

          {/* Download & Install Progress Bar Card */}
          {(isDownloading || isReadyToInstall || isInstalling) && (
            <div className="p-4 rounded-xl bg-accent-blue-deep/20 border border-accent-blue-deep/40 space-y-2.5">
              <div className="flex items-center justify-between text-label">
                <span className="font-semibold text-accent-blue-soft flex items-center gap-1.5">
                  {isInstalling ? (
                    <>
                      <span className="material-symbols-outlined text-icon-sm animate-spin text-primary">progress_activity</span>
                      Launching installer & restarting...
                    </>
                  ) : isReadyToInstall ? (
                    <>
                      <span className="material-symbols-outlined text-icon-sm text-success">check_circle</span>
                      Download Complete! Ready to apply.
                    </>
                  ) : downloadProgress.status === 'verifying' ? (
                    <>
                      <span className="material-symbols-outlined text-icon-sm animate-spin text-primary">progress_activity</span>
                      Verifying package checksum...
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-icon-sm animate-spin text-primary">progress_activity</span>
                      Downloading update directly in app...
                    </>
                  )}
                </span>
                <span className="font-mono text-foreground font-semibold">
                  {Math.round(downloadProgress.percent)}%
                </span>
              </div>

              {/* Progress bar */}
              <div className="h-2 w-full bg-surface-alt rounded-full overflow-hidden p-0.5 border border-accent-blue-deep">
                <div
                  className="h-full bg-linear-to-r from-accent-blue to-accent-emerald rounded-full transition-all duration-200"
                  style={{ width: `${Math.max(5, Math.min(100, downloadProgress.percent))}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-2xs text-muted-foreground">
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
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-accent-rose-deep/20 border border-accent-rose-deep/40 text-destructive text-label">
              <span className="material-symbols-outlined text-base text-destructive shrink-0 mt-0.5">error</span>
              <div className="space-y-1">
                <span className="font-semibold text-destructive">Update Error</span>
                <p className="text-muted-foreground text-2xs">{error}</p>
                <button
                  type="button"
                  onClick={downloadUpdate}
                  className="mt-1 text-primary hover:text-primary-hover text-2xs underline underline-offset-2 cursor-pointer flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-xs">open_in_new</span>
                  Try downloading in browser instead
                </button>
              </div>
            </div>
          )}

          {/* Platform note */}
          {!isDownloading && !isReadyToInstall && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-background border border-border text-foreground">
              <span className="material-symbols-outlined text-base text-primary shrink-0 mt-0.5">verified_user</span>
              <div className="text-label leading-relaxed">
                <span className="font-semibold text-foreground">
                  {getPlatformLabel(updateInfo.platformOS)}
                </span>
                <p className="text-muted-foreground text-2xs mt-0.5">
                  Update will be downloaded directly inside Koda DB and applied seamlessly without requiring browser intervention. If you choose <span className="text-foreground font-medium">Update Later</span>, you can still view release details and install anytime in <span className="text-primary font-medium">Settings → Version</span>.
                </p>
              </div>
            </div>
          )}

          {/* Release Notes */}
          {updateInfo.releaseNotes ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-label text-muted-foreground font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-sm text-muted-foreground">description</span>
                  What's New in {updateInfo.latestVersion}
                </span>
                {updateInfo.assetSize > 0 && (
                  <span className="text-2xs text-muted-foreground font-mono">
                    Size: {formatFileSize(updateInfo.assetSize)}
                  </span>
                )}
              </div>
              <div className="max-h-40 overflow-y-auto rounded-xl bg-surface-alt border border-border p-3 text-label text-foreground whitespace-pre-wrap font-sans leading-relaxed select-text scrollbar-thin">
                {updateInfo.releaseNotes}
              </div>
            </div>
          ) : null}
      </DialogBody>

      {/* Footer */}
      <DialogFooter className="h-14 border-border px-6 bg-background gap-2.5">
        {isDownloading && (
          <Button
            variant="outline"
            onClick={cancelUpdate}
            className="border-border-strong text-foreground hover:bg-elevated"
          >
            Cancel
          </Button>
        )}

        {!isDownloading && !isInstalling && (
          <Button
            variant="outline"
            onClick={dismissUpdate}
            className="border-border-strong text-foreground hover:bg-elevated"
          >
            Update Later
          </Button>
        )}

        {isReadyToInstall ? (
          <Button
            onClick={applyUpdate}
            disabled={isInstalling}
            className="bg-accent-emerald-strong hover:bg-success text-white font-semibold shadow-md shadow-success/20"
          >
            {isInstalling ? (
              <>
                <span className="material-symbols-outlined text-icon-sm animate-spin">progress_activity</span>
                <span>Applying...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-icon-sm">refresh</span>
                <span>Install & Restart</span>
              </>
            )}
          </Button>
        ) : isDownloading ? (
          <Button
            disabled
            className="bg-primary/60 text-white/80 font-semibold"
          >
            <span className="material-symbols-outlined text-icon-sm animate-spin">progress_activity</span>
            <span>Downloading... ({Math.round(downloadProgress.percent)}%)</span>
          </Button>
        ) : (
          <Button
            onClick={startInAppUpdate}
            className="bg-primary hover:bg-primary-hover text-white font-semibold shadow-md shadow-primary/20"
          >
            <span className="material-symbols-outlined text-icon-sm">download</span>
            <span>Update Now (In-App)</span>
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
};


