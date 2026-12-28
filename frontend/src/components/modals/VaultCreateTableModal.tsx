import React, { useEffect, useRef, useState } from 'react';
import { X, Lock, Loader2 } from 'lucide-react';
import type { ConnectionConfig } from '../../types/domain';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess } from '../../stores/useAlertStore';

interface VaultCreateTableModalProps {
  isOpen: boolean;
  onClose: () => void;
  connection: ConnectionConfig | null;
  database: string;
  onTableCreated?: (tableName: string) => void;
}

export const VaultCreateTableModal: React.FC<VaultCreateTableModalProps> = ({
  isOpen,
  onClose,
  connection,
  database,
  onTableCreated,
}) => {
  const [name, setName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setName('');
      setError('');
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [isOpen]);

  if (!isOpen || !connection) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Table name is required');
      return;
    }
    setError('');
    setIsSubmitting(true);
    try {
      const escaped = trimmed.replace(/"/g, '""');
      const res = await QueryService.ExecuteQuery({
        executionId: `vault-create-${Date.now()}`,
        connectionId: connection.id,
        database: database || 'main',
        schema: 'main',
        sql: `CREATE TABLE "${escaped}"`,
        limit: 0,
        offset: 0,
        skipHistory: true,
      });
      if (res?.error) {
        setError(res.error);
        alertError(res.error);
        return;
      }
      alertSuccess(`Vault table "${trimmed}" created`);
      onTableCreated?.(trimmed);
      onClose();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setError(msg);
      alertError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-xl border border-[#2b2d38] bg-[var(--koda-surface)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#252732] bg-[#1c1d25]">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-[var(--koda-text)]">New Vault Table</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--koda-text-muted)] hover:bg-[#2a2c38] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div>
            <label className="block text-[11px] font-medium text-[var(--koda-text)] mb-1.5">
              Table Name
            </label>
            <input
              ref={inputRef}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError('');
              }}
              placeholder="e.g. api_keys, env_prod, secrets"
              className="w-full rounded-lg border border-[var(--koda-border-strong)] bg-[#121319] px-3 py-2 text-xs text-[var(--koda-text)] placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
            <p className="mt-1.5 text-[10px] text-zinc-500">
              Every table stores encrypted <span className="font-mono text-[var(--koda-text-muted)]">key</span> / <span className="font-mono text-[var(--koda-text-muted)]">value</span> pairs automatically (AES-256-GCM).
            </p>
            {error && <p className="mt-1.5 text-[11px] text-red-400">{error}</p>}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#252732]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-lg border border-[#323544] bg-[#22242e] px-3 py-1.5 text-xs text-[var(--koda-text)] hover:bg-[#2c2f3c] hover:text-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !name.trim()}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create Table
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
