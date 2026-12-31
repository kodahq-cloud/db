import React, { useState, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuPencil as Pencil, LuArrowRight as ArrowRight } from 'react-icons/lu';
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
    <Dialog open={isOpen} onClose={onClose} overlayClassName="z-50 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150" className="w-full max-w-md rounded-xl border border-border-strong bg-surface shadow-2xl text-foreground">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5 bg-elevated">
          <div className="flex items-center gap-2.5">
            <div className="flex size-7 items-center justify-center rounded-lg bg-primary-hover/15 text-primary">
              <Pencil className="size-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">Rename Redis Key</h3>
              <p className="text-label text-muted-foreground font-mono">Database: {database}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-label font-semibold text-muted-foreground uppercase tracking-wider">Current Key Name</label>
            <div className="bg-surface-alt border border-border-strong px-3 py-1.5 rounded-lg text-xs font-mono text-muted-foreground truncate">
              {oldKeyName}
            </div>
          </div>

          <div className="flex justify-center text-muted-foreground">
            <ArrowRight className="size-4 rotate-90 md:rotate-0" />
          </div>

          <div className="space-y-1.5">
            <label className="text-label font-semibold text-foreground uppercase tracking-wider">
              New Key Name <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              autoFocus
              required
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              className="w-full bg-surface-alt border border-border-strong focus:border-primary px-3 py-1.5 text-xs text-white outline-hidden rounded-lg font-mono"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(e) => setOverwrite(e.target.checked)}
              className="rounded border-border-strong bg-surface-alt text-accent-blue focus:ring-0"
            />
            <span>Overwrite if target key already exists (uses RENAME instead of RENAMENX)</span>
          </label>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-1.5 rounded-lg border border-border-strong bg-background hover:bg-hover text-foreground text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !newKeyName.trim() || newKeyName.trim() === oldKeyName}
              className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shadow-xs"
            >
              {isSubmitting ? 'Renaming...' : 'Rename Key'}
            </button>
          </div>
        </form>
      </Dialog>
  );
};

