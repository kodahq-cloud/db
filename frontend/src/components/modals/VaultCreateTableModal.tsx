import React, { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuLock as Lock, LuLoaderCircle as Loader2 } from 'react-icons/lu';
import type { ConnectionConfig } from '../../types/domain';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess } from '../../stores/useAlertStore';
import { useConnectionStore } from '../../stores/useConnectionStore';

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
      const connStore = useConnectionStore.getState();
      const dbName = 'main';
      const schemaKey = `${connection.id}:${dbName}:${dbName}`;
      const existing = connStore.treeObjects[schemaKey] || [];
      if (!existing.some((o) => o.name === trimmed)) {
        const nextObjs = [
          ...existing,
          { name: trimmed, type: 'table', schema: dbName, database: dbName },
        ].sort((a, b) => a.name.localeCompare(b.name));
        connStore.setTreeObjects(schemaKey, nextObjs as any);
        if (connection.databaseName && connection.databaseName !== dbName) {
          const altKey = `${connection.id}:${connection.databaseName}:${connection.databaseName}`;
          if (connStore.treeObjects[altKey]) {
            connStore.setTreeObjects(altKey, nextObjs as any);
          }
        }
      }
      connStore.setNodeExpanded(connection.id, true);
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
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/60 backdrop-blur-xs" className="w-full max-w-md rounded-xl border border-border bg-surface shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-elevated">
          <div className="flex items-center gap-2">
            <Lock className="size-4 text-success" />
            <h2 className="text-sm font-semibold text-foreground">New Vault Table</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-hover hover:text-foreground transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div>
            <label className="block text-label font-medium text-foreground mb-1.5">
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
              className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder-neutral-tint focus:border-success focus:outline-hidden"
            />
            <p className="mt-1.5 text-2xs text-muted-foreground">
              Every table stores encrypted <span className="font-mono text-muted-foreground">key</span> / <span className="font-mono text-muted-foreground">value</span> pairs automatically (AES-256-GCM).
            </p>
            {error && <p className="mt-1.5 text-label text-destructive">{error}</p>}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-lg border border-border-strong bg-elevated px-3 py-1.5 text-xs text-foreground hover:bg-hover hover:text-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !name.trim()}
              className="flex items-center gap-1.5 rounded-lg bg-accent-emerald-strong px-3.5 py-1.5 text-xs font-medium text-white hover:bg-success disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isSubmitting && <Loader2 className="size-3.5 animate-spin" />}
              Create Table
            </button>
          </div>
        </form>
      </Dialog>
  );
};
