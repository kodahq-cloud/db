import React, { useState, useEffect } from 'react';
import { X, Pencil, ArrowRight } from 'lucide-react';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertSuccess, alertError } from '../../stores/useAlertStore';
import { quoteRedisArg } from '../../utils/redisQuote';

interface RedisRenameKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  oldKeyName: string;
  onSuccess?: () => void;
}

export const RedisRenameKeyModal: React.FC<RedisRenameKeyModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  oldKeyName,
  onSuccess,
}) => {
  const [newKeyName, setNewKeyName] = useState(oldKeyName);
  const [overwrite, setOverwrite] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setNewKeyName(oldKeyName);
      setOverwrite(false);
    }
  }, [isOpen, oldKeyName]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalNew = newKeyName.trim();
    if (!finalNew) {
      alertError('New key name cannot be empty');
      return;
    }
    if (finalNew === oldKeyName) {
      onClose();
      return;
    }

    setIsSubmitting(true);
    try {
      const cmd = overwrite ? 'RENAME' : 'RENAMENX';
      const sql = `${cmd} ${quoteRedisArg(oldKeyName)} ${quoteRedisArg(finalNew)}`;
      const res = await QueryService.ExecuteQuery({
        executionId: 'rename-key-' + Date.now(),
        connectionId,
        database,
        sql,
        limit: 10,
        offset: 0,
      } as any);

      if (res?.error) {
        alertError(`Failed to rename key: ${res.error}`);
        return;
      }

      if (!overwrite && String(res?.rows?.[0]?.[0]) === '0') {
        alertError(
          `Target key "${finalNew}" already exists. Enable "Overwrite if target key already exists" to replace it.`
        );
        return;
      }

      alertSuccess(`Key renamed from "${oldKeyName}" to "${finalNew}"!`);
      onClose();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || 'Error renaming key in Redis');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
    >
      <div className="w-full max-w-md rounded-xl border border-[var(--koda-border-strong)] bg-[var(--koda-surface)] shadow-2xl flex flex-col overflow-hidden text-[var(--koda-text)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--koda-border)] px-5 py-3.5 bg-[#1e2029]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--koda-accent-hover)]/15 text-[var(--koda-accent)]">
              <Pencil className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[var(--koda-text)]">Rename Redis Key</h3>
              <p className="text-[11px] text-[var(--koda-text-muted)] font-mono">Database: {database}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--koda-text-muted)] hover:bg-[var(--koda-elevated)] hover:text-[var(--koda-text)] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-[var(--koda-text-muted)] uppercase tracking-wider">Current Key Name</label>
            <div className="bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-1.5 rounded-lg text-xs font-mono text-[var(--koda-text-muted)] truncate">
              {oldKeyName}
            </div>
          </div>

          <div className="flex justify-center text-zinc-500">
            <ArrowRight className="h-4 w-4 rotate-90 md:rotate-0" />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-[var(--koda-text)] uppercase tracking-wider">
              New Key Name <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              autoFocus
              required
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              className="w-full bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] focus:border-[var(--koda-accent)] px-3 py-1.5 text-xs text-white outline-none rounded-lg font-mono"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-[var(--koda-text)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(e) => setOverwrite(e.target.checked)}
              className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-blue-500 focus:ring-0"
            />
            <span>Overwrite if target key already exists (uses RENAME instead of RENAMENX)</span>
          </label>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--koda-border)]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-[var(--koda-bg)] hover:bg-[#20222a] text-[var(--koda-text)] text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !newKeyName.trim() || newKeyName.trim() === oldKeyName}
              className="px-4 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shadow-xs"
            >
              {isSubmitting ? 'Renaming...' : 'Rename Key'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

