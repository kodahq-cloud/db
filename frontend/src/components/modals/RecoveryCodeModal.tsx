import React, { useState } from 'react';
import { Dialogs } from '@wailsio/runtime';
import { Button, Dialog, DialogDescription, DialogTitle } from '../../../../../core/ui';
import { LuShieldCheck as ShieldCheck, LuCopy as Copy, LuCheck as Check, LuDownload as Download, LuCircleCheck as CheckCircle2, LuLoaderCircle as Loader2 } from 'react-icons/lu';
import { SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';

interface RecoveryCodeModalProps {
  isOpen: boolean;
  email: string;
  recoveryCode: string;
  onContinue: () => void;
}

export const RecoveryCodeModal: React.FC<RecoveryCodeModalProps> = ({
  isOpen,
  email,
  recoveryCode,
  onContinue,
}) => {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savePath, setSavePath] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  if (!isOpen) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(recoveryCode).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = async () => {
    setSaveError(null);
    setSaving(true);
    const content = `Koda DB Recovery Code\nAccount: ${email}\nRecovery Code: ${recoveryCode}\n\nKeep this code in a safe place. It is required to unlock your encrypted workspaces on a new device.\n`;
    try {
      const chosen = await Dialogs.SaveFile({
        Title: 'Save Recovery Code',
        Filename: 'koda_recovery_code.txt',
        CanCreateDirectories: true,
        Filters: [
          { DisplayName: 'Text Files (*.txt)', Pattern: '*.txt' },
          { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
        ],
      });
      if (chosen && typeof chosen === 'string' && chosen.trim()) {
        await SchemaService.SaveDDLFile(chosen.trim(), content);
        setSavePath(chosen.trim());
        setDownloaded(true);
        setConfirmed(true);
      }
    } catch {
      try {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'koda_recovery_code.txt';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        setDownloaded(true);
        setConfirmed(true);
      } catch (err: any) {
        setSaveError(err?.message || 'Failed to save recovery code file');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onContinue}
      closeOnBackdrop={false}
      closeOnEscape={false}
      overlayClassName="z-60 bg-black/80 backdrop-blur-xs"
      className="w-full max-w-md rounded-2xl border-border bg-surface p-6 shadow-2xl text-foreground"
    >
      <div className="flex items-center gap-3 mb-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-success/15 border border-success/30 text-success">
          <ShieldCheck className="size-5" />
        </div>
        <div>
          <DialogTitle className="text-sm font-semibold text-white">Save Your E2E Recovery Code</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">{email}</DialogDescription>
        </div>
      </div>

      <p className="text-xs text-muted-foreground mb-4">
        This recovery code unlocks your end-to-end encrypted data if you sign in on a new device.
        Store it in a safe place—we cannot recover it for you.
      </p>

      <div className="flex items-center justify-between gap-2 rounded-xl border border-success/30 bg-surface-alt px-4 py-3 mb-4">
        <code className="font-mono text-sm font-bold tracking-wider text-success select-all">
          {recoveryCode}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          className="border-border bg-elevated text-foreground hover:bg-surface-subtle"
        >
          {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>

      <div className="flex flex-col gap-2 mb-4">
        <Button
          variant="outline"
          onClick={() => void handleDownload()}
          disabled={saving}
          className={`w-full h-9 ${
            downloaded
              ? 'border-success/35 bg-success/10 text-success hover:bg-success/15'
              : 'border-border bg-elevated text-foreground hover:bg-surface-subtle'
          }`}
        >
          {saving ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : downloaded ? (
            <CheckCircle2 className="size-3.5" />
          ) : (
            <Download className="size-3.5" />
          )}
          <span>
            {saving
              ? 'Saving koda_recovery_code.txt...'
              : downloaded
              ? 'koda_recovery_code.txt Saved'
              : 'Download koda_recovery_code.txt'}
          </span>
        </Button>

        {savePath && (
          <p className="text-label text-success/90 font-mono truncate px-1" title={savePath}>
            Saved to: {savePath}
          </p>
        )}
        {saveError && (
          <p className="text-label text-destructive px-1">{saveError}</p>
        )}
      </div>

      <label className="flex items-center gap-2 text-xs text-foreground mb-4 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          className="rounded border-border bg-surface-alt text-success focus:ring-success"
        />
        <span>I have saved this recovery code safely.</span>
      </label>

      <Button
        disabled={!confirmed}
        onClick={onContinue}
        className="w-full h-10 bg-success hover:bg-accent-emerald-strong text-ink-inverse font-semibold"
      >
        Continue to Koda DB
      </Button>
    </Dialog>
  );
};
