import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ConnectionConfig } from '../../types/domain';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

interface VaultRow {
  key: string;
  value: string;
}

interface VaultTableViewProps {
  connection: ConnectionConfig;
  tableName: string;
  database: string;
}

const PAGE_SIZES = [25, 50, 100, 500];

function quoteVaultArg(raw: string): string {
  const escaped = raw
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

function quoteIdent(raw: string): string {
  return `"${raw.replace(/"/g, '""')}"`;
}

export const VaultTableView: React.FC<VaultTableViewProps> = ({
  connection,
  tableName,
  database,
}) => {
  const [rows, setRows] = useState<VaultRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [checkedKeys, setCheckedKeys] = useState<Record<string, boolean>>({});
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [revealAll, setRevealAll] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Pagination state
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Add form state
  const [isAdding, setIsAdding] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Inline edit state (key or value)
  const [editingCell, setEditingCell] = useState<{ key: string; field: 'key' | 'value' } | null>(null);
  const [editDraft, setEditDraft] = useState('');

  // Drag-and-drop state (pointer-based for reliable cross-platform WebView support)
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const dragKeyRef = React.useRef<string | null>(null);
  const dragOverKeyRef = React.useRef<string | null>(null);
  const loadSeqRef = React.useRef(0);

  const loadRows = useCallback(async () => {
    if (!tableName) return;
    const seq = ++loadSeqRef.current;
    setIsLoading(true);
    setError('');
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: `vault-select-${Date.now()}-${seq}`,
        connectionId: connection.id,
        database: database || 'main',
        schema: 'main',
        sql: `SELECT * FROM ${quoteIdent(tableName)}`,
        limit: 0,
        offset: 0,
        skipHistory: true,
      });
      if (seq !== loadSeqRef.current) return;
      if (res?.error) {
        setError(res.error);
        return;
      }
      const nextRows: VaultRow[] = (res?.rows || []).map((r: any[] | null) => ({
        key: String(r?.[0] ?? ''),
        value: r?.[1] == null ? '' : String(r[1]),
      }));
      setRows(nextRows);
      setCheckedKeys((prev) => {
        const valid: Record<string, boolean> = {};
        const keySet = new Set(nextRows.map((r) => r.key));
        for (const k of Object.keys(prev)) {
          if (prev[k] && keySet.has(k)) valid[k] = true;
        }
        return valid;
      });
    } catch (err: any) {
      if (seq !== loadSeqRef.current) return;
      setError(err?.message || String(err));
    } finally {
      if (seq === loadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [connection.id, database, tableName]);

  useEffect(() => {
    setRows([]);
    setRevealedKeys({});
    setCheckedKeys({});
    setRevealAll(false);
    setIsAdding(false);
    setEditingCell(null);
    setPage(1);
    loadRows();
  }, [loadRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.key.toLowerCase().includes(q));
  }, [rows, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * pageSize;
  const pagedRows = useMemo(
    () => filteredRows.slice(startIdx, startIdx + pageSize),
    [filteredRows, startIdx, pageSize]
  );

  const selectedList = useMemo(
    () => Object.keys(checkedKeys).filter((k) => checkedKeys[k]),
    [checkedKeys]
  );
  const allPageSelected =
    pagedRows.length > 0 && pagedRows.every((r) => Boolean(checkedKeys[r.key]));

  const canReorder = !connection.isReadOnly && !search.trim();

  const toggleReveal = (key: string) => {
    setRevealedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isRevealed = (key: string) => revealAll || Boolean(revealedKeys[key]);

  const toggleCheck = (key: string) => {
    setCheckedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleSelectAllPage = () => {
    setCheckedKeys((prev) => {
      const next = { ...prev };
      if (allPageSelected) {
        for (const r of pagedRows) delete next[r.key];
      } else {
        for (const r of pagedRows) next[r.key] = true;
      }
      return next;
    });
  };

  const handleCopyValue = async (row: VaultRow) => {
    try {
      await navigator.clipboard.writeText(row.value);
      setCopiedKey(row.key);
      setTimeout(() => setCopiedKey((prev) => (prev === row.key ? null : prev)), 1500);
      alertSuccess(`Copied value for "${row.key}"`, 'Copied');
    } catch {
      alertError('Failed to copy value');
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const k = newKey.trim();
    if (!k) return;
    setIsSaving(true);
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: `vault-set-${Date.now()}`,
        connectionId: connection.id,
        database: database || 'main',
        schema: 'main',
        sql: `SET ${quoteVaultArg(tableName)} ${quoteVaultArg(k)} ${quoteVaultArg(newValue)}`,
        limit: 0,
        offset: 0,
        skipHistory: true,
      });
      if (res?.error) {
        alertError(res.error);
        return;
      }
      setNewKey('');
      setNewValue('');
      setIsAdding(false);
      await loadRows();
      // Jump to last page so the newly added row at the bottom is visible
      const nextTotalPages = Math.max(1, Math.ceil((rows.length + 1) / pageSize));
      setPage(nextTotalPages);
    } catch (err: any) {
      alertError(err?.message || String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleCommitEdit = async () => {
    if (!editingCell) return;
    const { key, field } = editingCell;
    setIsSaving(true);
    try {
      let sql = '';
      if (field === 'key') {
        const nextKey = editDraft.trim();
        if (!nextKey) {
          alertError('Key cannot be empty');
          return;
        }
        if (nextKey === key) {
          setEditingCell(null);
          return;
        }
        sql = `RENAME ${quoteVaultArg(tableName)} ${quoteVaultArg(key)} ${quoteVaultArg(nextKey)}`;
      } else {
        sql = `SET ${quoteVaultArg(tableName)} ${quoteVaultArg(key)} ${quoteVaultArg(editDraft)}`;
      }
      const res = await QueryService.ExecuteQuery({
        executionId: `vault-edit-${Date.now()}`,
        connectionId: connection.id,
        database: database || 'main',
        schema: 'main',
        sql,
        limit: 0,
        offset: 0,
        skipHistory: true,
      });
      if (res?.error) {
        alertError(res.error);
        return;
      }
      if (field === 'key' && revealedKeys[key]) {
        const nextKey = editDraft.trim();
        setRevealedKeys((prev) => {
          const copy = { ...prev };
          delete copy[key];
          copy[nextKey] = true;
          return copy;
        });
      }
      setEditingCell(null);
      await loadRows();
    } catch (err: any) {
      alertError(err?.message || String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteKeys = async (keys: string[]) => {
    if (keys.length === 0 || connection.isReadOnly) return;
    const isMulti = keys.length > 1;
    const preview = isMulti
      ? keys.slice(0, 10).join(', ') + (keys.length > 10 ? `, +${keys.length - 10} more` : '')
      : undefined;
    const confirmed = await confirmDialog({
      title: isMulti ? `Delete ${keys.length} Vault Keys?` : `Delete Vault Key?`,
      message: isMulti
        ? `Are you sure you want to permanently delete ${keys.length} selected keys from "${tableName}"?`
        : `Are you sure you want to permanently delete "${keys[0]}" from "${tableName}"?`,
      details: preview,
      confirmLabel: isMulti ? `Delete ${keys.length} Keys` : 'Delete Key',
      cancelLabel: 'Cancel',
      isDanger: true,
    });
    if (!confirmed) return;

    try {
      const quoted = keys.map(quoteVaultArg).join(' ');
      const res = await QueryService.ExecuteQuery({
        executionId: `vault-del-${Date.now()}`,
        connectionId: connection.id,
        database: database || 'main',
        schema: 'main',
        sql: `DEL ${quoteVaultArg(tableName)} ${quoted}`,
        limit: 0,
        offset: 0,
        skipHistory: true,
      });
      if (res?.error) {
        alertError(res.error);
        return;
      }
      setCheckedKeys((prev) => {
        const next = { ...prev };
        for (const k of keys) delete next[k];
        return next;
      });
      if (editingCell && keys.includes(editingCell.key)) setEditingCell(null);
      await loadRows();
    } catch (err: any) {
      alertError(err?.message || String(err));
    }
  };

  const commitReorder = useCallback(
    async (sourceKey: string, targetKey: string) => {
      if (!canReorder || !sourceKey || !targetKey || sourceKey === targetKey) return;
      const fromIdx = rows.findIndex((r) => r.key === sourceKey);
      const toIdx = rows.findIndex((r) => r.key === targetKey);
      if (fromIdx < 0 || toIdx < 0) return;
      const nextRows = [...rows];
      const [moved] = nextRows.splice(fromIdx, 1);
      nextRows.splice(toIdx, 0, moved);
      setRows(nextRows);

      try {
        const res = await QueryService.ExecuteQuery({
          executionId: `vault-reorder-${Date.now()}`,
          connectionId: connection.id,
          database: database || 'main',
          schema: 'main',
          sql: `REORDER ${quoteVaultArg(tableName)} ${nextRows.map((r) => quoteVaultArg(r.key)).join(' ')}`,
          limit: 0,
          offset: 0,
          skipHistory: true,
        });
        if (res?.error) {
          alertError(res.error);
          await loadRows();
        }
      } catch (err: any) {
        alertError(err?.message || String(err));
        await loadRows();
      }
    },
    [canReorder, rows, connection.id, database, tableName, loadRows]
  );

  const handleGripPointerDown = (e: React.PointerEvent, key: string) => {
    if (!canReorder || editingCell) return;
    e.preventDefault();
    e.stopPropagation();
    dragKeyRef.current = key;
    dragOverKeyRef.current = null;
    setDragKey(key);
    setDragOverKey(null);

    const onMove = (ev: PointerEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const tr = el?.closest('tr[data-vault-key]') as HTMLElement | null;
      const over = tr?.getAttribute('data-vault-key') || null;
      if (over !== dragOverKeyRef.current) {
        dragOverKeyRef.current = over;
        setDragOverKey(over);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const src = dragKeyRef.current;
      const dst = dragOverKeyRef.current;
      dragKeyRef.current = null;
      dragOverKeyRef.current = null;
      setDragKey(null);
      setDragOverKey(null);
      if (src && dst && src !== dst) {
        void commitReorder(src, dst);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="flex h-full flex-col bg-[var(--koda-surface-alt)] text-[var(--koda-text)]">
      {/* Minimal Vault Toolbar: only + and Delete (+ Filter, Eye, Refresh) */}
      <div className="flex items-center justify-between gap-3 border-b border-[#252732] bg-[#171820] px-3 py-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Lock className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span className="font-semibold text-xs text-white truncate">{tableName}</span>
          <span className="text-[10px] font-mono text-zinc-500 shrink-0">
            {rows.length} {rows.length === 1 ? 'key' : 'keys'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="h-3 w-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Filter key..."
              className="h-6 w-36 rounded border border-[#2a2d3a] bg-[var(--koda-surface-alt)] pl-6 pr-2 text-[11px] text-[var(--koda-text)] placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {!connection.isReadOnly && (
            <>
              <button
                type="button"
                onClick={() => {
                  setIsAdding((prev) => !prev);
                  setNewKey('');
                  setNewValue('');
                }}
                title="Add Key-Value"
                className="flex h-6 w-6 items-center justify-center rounded border border-emerald-500/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200 transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={selectedList.length === 0}
                onClick={() => handleDeleteKeys(selectedList)}
                title={
                  selectedList.length > 0
                    ? `Delete ${selectedList.length} selected key(s)`
                    : 'Select checkboxes to delete'
                }
                className="flex h-6 items-center gap-1 px-2 rounded border border-rose-500/30 bg-rose-500/10 text-[11px] text-rose-300 hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {selectedList.length > 0 && <span className="font-mono">{selectedList.length}</span>}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setRevealAll((prev) => !prev)}
            title={revealAll ? 'Mask all values' : 'Reveal all values'}
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--koda-text-muted)] hover:bg-[var(--koda-elevated)] hover:text-white transition-colors cursor-pointer"
          >
            {revealAll ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={loadRows}
            disabled={isLoading}
            title="Refresh"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--koda-text-muted)] hover:bg-[var(--koda-elevated)] hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Inline Add Bar */}
      {isAdding && (
        <form
          onSubmit={handleAddSubmit}
          className="flex items-center gap-2 border-b border-emerald-500/25 bg-emerald-500/5 px-3 py-2 shrink-0"
        >
          <input
            type="text"
            autoFocus
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder="Key"
            className="h-7 w-56 rounded border border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] px-2.5 text-xs font-mono text-[var(--koda-text)] placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
          <input
            type="password"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            placeholder="Value (stored encrypted)"
            className="h-7 flex-1 rounded border border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] px-2.5 text-xs font-mono text-[var(--koda-text)] placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isSaving || !newKey.trim()}
            className="flex h-7 items-center gap-1 rounded bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
          >
            {isSaving && <Loader2 className="h-3 w-3 animate-spin" />}
            Save
          </button>
          <button
            type="button"
            onClick={() => setIsAdding(false)}
            className="flex h-7 w-7 items-center justify-center rounded border border-[#323544] bg-[#22242e] text-[var(--koda-text-muted)] hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-auto">
        {error ? (
          <div className="m-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        ) : isLoading && rows.length === 0 ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-[var(--koda-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
            <span>Loading keys...</span>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-zinc-500">
            <Lock className="h-6 w-6 text-zinc-600" />
            <span>{search ? 'No matching keys.' : 'No keys yet. Click + to add an encrypted key-value pair.'}</span>
          </div>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[#1a1b24] text-[11px] uppercase tracking-wide text-[var(--koda-text-muted)]">
              <tr className="border-b border-[#252732]">
                {!connection.isReadOnly && (
                  <>
                    <th className="w-8 px-2 py-2" />
                    <th className="w-9 px-2 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        onChange={toggleSelectAllPage}
                        style={{ colorScheme: 'dark' }}
                        className="h-3.5 w-3.5 rounded border border-zinc-600 bg-[var(--koda-surface-alt)] accent-emerald-500 cursor-pointer"
                      />
                    </th>
                  </>
                )}
                <th className="w-1/3 px-3 py-2 text-left font-medium">Key</th>
                <th className="px-3 py-2 text-left font-medium">Value (Masked)</th>
                <th className="w-28 px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedRows.map((row) => {
                const checked = Boolean(checkedKeys[row.key]);
                const shown = isRevealed(row.key);
                const isEditingKey = editingCell?.key === row.key && editingCell.field === 'key';
                const isEditingValue = editingCell?.key === row.key && editingCell.field === 'value';
                const isDragOver = dragOverKey === row.key && dragKey !== row.key;
                return (
                  <tr
                    key={row.key}
                    data-vault-key={row.key}
                    className={`border-b border-[#20222c] transition-colors ${
                      dragKey === row.key ? 'opacity-50' : ''
                    } ${
                      isDragOver ? 'border-t-2 border-t-emerald-400 bg-emerald-500/5' : ''
                    } ${checked ? 'bg-emerald-500/10' : 'hover:bg-[#1b1d26]'}`}
                  >
                    {!connection.isReadOnly && (
                      <>
                        <td
                          className="px-2 py-2 text-zinc-600 select-none"
                          onPointerDown={(e) => handleGripPointerDown(e, row.key)}
                        >
                          <GripVertical
                            className={`h-3.5 w-3.5 ${
                              canReorder ? 'cursor-grab active:cursor-grabbing hover:text-[var(--koda-text)]' : 'opacity-25 cursor-not-allowed'
                            }`}
                          />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCheck(row.key)}
                            style={{ colorScheme: 'dark' }}
                            className="h-3.5 w-3.5 rounded border border-zinc-600 bg-[var(--koda-surface-alt)] accent-emerald-500 cursor-pointer"
                          />
                        </td>
                      </>
                    )}
                    <td
                      className="px-3 py-2 font-mono text-[var(--koda-text)] select-text"
                      title={connection.isReadOnly ? undefined : 'Double-click to rename key'}
                      onDoubleClick={() => {
                        if (!connection.isReadOnly) {
                          setEditingCell({ key: row.key, field: 'key' });
                          setEditDraft(row.key);
                        }
                      }}
                    >
                      {isEditingKey ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommitEdit();
                              if (e.key === 'Escape') setEditingCell(null);
                            }}
                            className="h-6 flex-1 rounded border border-emerald-500 bg-[var(--koda-surface-alt)] px-2 text-xs font-mono text-[var(--koda-text)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleCommitEdit}
                            className="flex h-6 w-6 items-center justify-center rounded bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCell(null)}
                            className="flex h-6 w-6 items-center justify-center rounded bg-[#272936] text-[var(--koda-text)] hover:text-white cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        row.key
                      )}
                    </td>
                    <td
                      className="px-3 py-2 font-mono text-[var(--koda-text)]"
                      title={connection.isReadOnly ? undefined : 'Double-click to edit value'}
                      onDoubleClick={() => {
                        if (!connection.isReadOnly) {
                          setEditingCell({ key: row.key, field: 'value' });
                          setEditDraft(row.value);
                        }
                      }}
                    >
                      {isEditingValue ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommitEdit();
                              if (e.key === 'Escape') setEditingCell(null);
                            }}
                            className="h-6 flex-1 rounded border border-emerald-500 bg-[var(--koda-surface-alt)] px-2 text-xs font-mono text-[var(--koda-text)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleCommitEdit}
                            className="flex h-6 w-6 items-center justify-center rounded bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCell(null)}
                            className="flex h-6 w-6 items-center justify-center rounded bg-[#272936] text-[var(--koda-text)] hover:text-white cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : shown ? (
                        <span className="break-all select-text text-emerald-200">{row.value}</span>
                      ) : (
                        <span className="tracking-widest text-zinc-500 select-none">••••••••••••</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleReveal(row.key);
                          }}
                          title={shown ? 'Mask value' : 'Reveal value'}
                          className="flex h-6 w-6 items-center justify-center rounded text-[var(--koda-text-muted)] hover:bg-[#2a2c38] hover:text-white transition-colors cursor-pointer"
                        >
                          {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopyValue(row);
                          }}
                          title="Copy value"
                          className="flex h-6 w-6 items-center justify-center rounded text-[var(--koda-text-muted)] hover:bg-[#2a2c38] hover:text-white transition-colors cursor-pointer"
                        >
                          {copiedKey === row.key ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {!connection.isReadOnly && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteKeys([row.key]);
                            }}
                            title={`Delete "${row.key}"`}
                            className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-rose-500/20 hover:text-rose-300 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Footer */}
      {filteredRows.length > 0 && (
        <div className="flex items-center justify-between border-t border-[#252732] bg-[#171820] px-3 py-1.5 text-[11px] text-[var(--koda-text-muted)] shrink-0">
          <div className="flex items-center gap-2">
            <span>Rows per page</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="rounded border border-[#2a2d3a] bg-[var(--koda-surface-alt)] px-1.5 py-0.5 text-[11px] text-[var(--koda-text)] focus:border-emerald-500 focus:outline-none cursor-pointer"
            >
              {PAGE_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
            <span className="font-mono text-zinc-500">
              {startIdx + 1}–{Math.min(startIdx + pageSize, filteredRows.length)} of {filteredRows.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-mono text-zinc-500">
              Page {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="flex h-6 w-6 items-center justify-center rounded border border-[#2a2d3a] bg-[var(--koda-surface-alt)] text-[var(--koda-text)] hover:bg-[#22242e] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="flex h-6 w-6 items-center justify-center rounded border border-[#2a2d3a] bg-[var(--koda-surface-alt)] text-[var(--koda-text)] hover:bg-[#22242e] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
