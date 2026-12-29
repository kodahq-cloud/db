import React, { useState } from 'react';
import { Button, Dialog, DialogDescription, DialogTitle } from '../../../../../core/ui';
import { ShieldCheck, Copy, Check } from 'lucide-react';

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
  const [confirmed, setConfirmed] = useState(false);

  if (!isOpen) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(recoveryCode).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
