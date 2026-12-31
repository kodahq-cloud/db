import React, { useState, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuTrash2 as Trash2, LuTriangleAlert as AlertTriangle } from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertSuccess, alertError } from '../../stores/useAlertStore';

interface RedisFlushModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  mode?: 'FLUSHDB' | 'FLUSHALL';
  onSuccess?: () => void;
}

export const RedisFlushModal: React.FC<RedisFlushModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  mode = 'FLUSHDB',
  onSuccess,
}) => {
  const [confirmText, setConfirmText] = useState('');
  const [flushAsync, setFlushAsync] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setConfirmText('');
      setFlushAsync(true);
    }
  }, [isOpen, database, mode]);

  if (!isOpen) return null;

  const expectedConfirm = mode === 'FLUSHALL' ? 'FLUSHALL' : database;
  const isMatch = confirmText.trim().toLowerCase() === expectedConfirm.toLowerCase();

  const handleFlush = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isMatch) return;

    setIsSubmitting(true);
    try {
      const baseCmd = mode === 'FLUSHALL' ? 'FLUSHALL' : 'FLUSHDB';
      const sql = flushAsync ? `${baseCmd} ASYNC` : baseCmd;
      const res = await QueryService.ExecuteQuery({
        executionId: 'flush-' + Date.now(),
        connectionId,
        database,
        sql,
        limit: 10,
        offset: 0,
      } as any);

      if (res?.error) {
        alertError(`Failed to flush database: ${res.error}`);
        return;
      }

      alertSuccess(
        mode === 'FLUSHALL'
          ? 'Successfully flushed all databases on this Redis server!'
          : `Successfully flushed all keys in database "${database}"!`
      );
      onClose();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || 'Error executing flush command in Redis');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} overlayClassName="z-50 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150" className="w-full max-w-md rounded-xl border border-destructive/40 bg-surface shadow-2xl text-foreground">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5 bg-accent-rose-deep/20">
          <div className="flex items-center gap-2.5">
            <div className="flex size-7 items-center justify-center rounded-lg bg-destructive/20 text-destructive">
              <AlertTriangle className="size-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-destructive">
                {mode === 'FLUSHALL' ? 'Flush Entire Redis Server' : `Flush Database "${database}"`}
              </h3>
              <p className="text-label text-muted-foreground">Irreversible data removal</p>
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
        <form onSubmit={handleFlush} className="p-5 space-y-4">
          <div className="rounded-lg border border-accent-rose-deep/40 bg-destructive/15 p-3 text-xs text-accent-rose-soft/90 space-y-2">
            <p className="font-semibold text-destructive">Warning: Dangerous Action!</p>
            <p>
              {mode === 'FLUSHALL'
                ? 'This will immediately purge all keys across ALL databases on this Redis instance. Any active sessions, caches, or persistent data will be lost.'
                : `This will immediately purge all keys currently stored in "${database}". Other databases will not be affected.`}
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="text-label font-medium text-foreground">
              Type <code className="px-1.5 py-0.5 rounded bg-surface-alt text-warning font-mono text-xs">{expectedConfirm}</code> to confirm:
            </label>
            <input
              type="text"
              autoFocus
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={`Type "${expectedConfirm}" here`}
              className="w-full bg-surface-alt border border-border-strong focus:border-accent-rose px-3 py-1.5 text-xs text-white outline-hidden rounded-lg font-mono"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={flushAsync}
              onChange={(e) => setFlushAsync(e.target.checked)}
              className="rounded border-border-strong bg-surface-alt text-accent-rose focus:ring-0"
            />
            <span>Flush asynchronously (ASYNC — non-blocking, recommended)</span>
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
              disabled={!isMatch || isSubmitting}
              className="px-4 py-1.5 rounded-lg bg-accent-rose-strong hover:bg-accent-rose disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-colors shadow-xs flex items-center gap-1.5"
            >
              <Trash2 className="size-3.5" />
              <span>{isSubmitting ? 'Flushing...' : mode === 'FLUSHALL' ? 'Flush All Databases' : 'Flush Database'}</span>
            </button>
          </div>
        </form>
      </Dialog>
  );
};

