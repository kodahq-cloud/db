import React, { useState } from 'react';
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
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl border border-[var(--koda-border)] bg-[var(--koda-surface)] p-6 shadow-2xl text-[var(--koda-text)]">
        <div className="flex items-center gap-3 mb-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Save Your E2E Recovery Code</h2>
            <p className="text-xs text-[var(--koda-text-muted)]">{email}</p>
          </div>
        </div>

        <p className="text-xs text-[var(--koda-text-muted)] mb-4">
          This recovery code unlocks your end-to-end encrypted data if you sign in on a new device.
          Store it in a safe place—we cannot recover it for you.
        </p>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-[var(--koda-surface-alt)] px-4 py-3 mb-4">
          <code className="font-mono text-sm font-bold tracking-wider text-emerald-400 select-all">
            {recoveryCode}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 rounded-lg border border-[var(--koda-border)] bg-[#1A2234] px-2.5 py-1 text-xs text-[var(--koda-text)] hover:bg-[#222c42] cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--koda-text)] mb-4 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="rounded border-[var(--koda-border)] bg-[var(--koda-surface-alt)] text-emerald-500 focus:ring-emerald-500"
          />
          <span>I have saved this recovery code safely.</span>
        </label>

        <button
          type="button"
          disabled={!confirmed}
          onClick={onContinue}
          className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2.5 text-xs font-semibold text-[#0A0F1D] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Continue to Koda DB
        </button>
      </div>
    </div>
  );
};
