import React from 'react';
import { LuCheck as Check, LuFolder as Folder, LuFolderOpen as FolderOpen, LuLink2 as Link2, LuX as X } from 'react-icons/lu';
import { ConnectionConfig } from '../../../types/domain';
import { FOLDER_COLORS } from './explorerUtils';

export interface FolderModalState {
  isOpen: boolean;
  mode: 'create' | 'rename';
  folderId: string | null;
  name: string;
  color: string;
  moveConnectionIdAfterCreate?: string | null;
}

export interface TableGroupModalState {
  isOpen: boolean;
  mode: 'create' | 'rename';
  connId: string;
  database: string;
  groupId: string | null;
  name: string;
  color: string;
  assignTableNameAfterCreate?: string | null;
}

export interface SqliteAttachModalState {
  isOpen: boolean;
  connection: ConnectionConfig | null;
  filePath: string;
  alias: string;
  readOnly: boolean;
  isSubmitting: boolean;
}

export const FolderModal: React.FC<{
  state: FolderModalState;
  setState: React.Dispatch<React.SetStateAction<FolderModalState>>;
  onSubmit: (e: React.FormEvent) => void;
}> = ({ state, setState, onSubmit }) => {
  if (!state.isOpen) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-border-strong bg-background p-6 shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col gap-4 text-foreground"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: `${state.color}20`,
                borderColor: `${state.color}50`,
                color: state.color,
              }}
            >
              <Folder className="size-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-foreground">
                {state.mode === 'create' ? 'New Folder / Group' : 'Edit Folder'}
              </h3>
              <p className="text-label text-muted-foreground">
                Organize and group your database connections
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-hover transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
              Folder Name <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              autoFocus
              required
              placeholder="e.g. Production, Staging, Analytics"
              value={state.name}
              onChange={(e) =>
                setState((prev) => ({ ...prev, name: e.target.value }))
              }
              className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground placeholder-neutral-tint focus:border-primary focus:outline-hidden transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-2">
              Folder Color
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              {FOLDER_COLORS.map((c) => {
                const isSelected = state.color === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() =>
                      setState((prev) => ({ ...prev, color: c.value }))
                    }
                    title={c.label}
                    className={`size-7 rounded-full flex items-center justify-center transition-all cursor-pointer border-2 ${
                      isSelected
                        ? 'scale-110 border-white shadow-md'
                        : 'border-transparent opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.value }}
                  >
                    {isSelected && <Check className="size-3.5 text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
              className="px-3.5 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border text-foreground text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!state.name.trim()}
              className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shadow-sm"
            >
              {state.mode === 'create' ? 'Create Folder' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const TableGroupModal: React.FC<{
  state: TableGroupModalState;
  setState: React.Dispatch<React.SetStateAction<TableGroupModalState>>;
  onSubmit: (e: React.FormEvent) => void;
}> = ({ state, setState, onSubmit }) => {
  if (!state.isOpen) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-border-strong bg-background p-6 shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col gap-4 text-foreground"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: `${state.color}20`,
                borderColor: `${state.color}50`,
                color: state.color,
              }}
            >
              <Folder className="size-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-foreground">
                {state.mode === 'create'
                  ? 'New Table Group'
                  : 'Rename Table Group'}
              </h3>
              <p className="text-label text-muted-foreground">
                Group tables &amp; views in{' '}
                <span className="text-foreground font-mono">
                  {state.database}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-hover transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
              Group Name <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              autoFocus
              required
              placeholder="e.g. Auth, Billing, Master Data, Logs"
              value={state.name}
              onChange={(e) =>
                setState((prev) => ({ ...prev, name: e.target.value }))
              }
              className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground placeholder-neutral-tint focus:border-primary focus:outline-hidden transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-2">
              Group Color
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              {FOLDER_COLORS.map((c) => {
                const isSelected = state.color === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() =>
                      setState((prev) => ({ ...prev, color: c.value }))
                    }
                    title={c.label}
                    className={`size-7 rounded-full flex items-center justify-center transition-all cursor-pointer border-2 ${
                      isSelected
                        ? 'scale-110 border-white shadow-md'
                        : 'border-transparent opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.value }}
                  >
                    {isSelected && <Check className="size-3.5 text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
              className="px-3.5 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border text-foreground text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!state.name.trim()}
              className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shadow-sm"
            >
              {state.mode === 'create' ? 'Create Group' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const SqliteAttachModal: React.FC<{
  state: SqliteAttachModalState;
  setState: React.Dispatch<React.SetStateAction<SqliteAttachModalState>>;
  onBrowse: () => void;
  onSubmit: (e: React.FormEvent) => void;
}> = ({ state, setState, onBrowse, onSubmit }) => {
  if (!state.isOpen || !state.connection) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs">
      <div className="w-[460px] rounded-lg bg-surface border border-border shadow-2xl text-xs text-foreground overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-elevated">
          <div className="flex items-center gap-2">
            <Link2 className="size-4 text-accent-cyan" />
            <span className="font-semibold text-foreground">
              Attach SQLite Database — {state.connection.name}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
            className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="p-4 space-y-3">
          <div>
            <label className="block text-label text-muted-foreground mb-1">
              SQLite Database File Path
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="/path/to/other.db"
                value={state.filePath}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, filePath: e.target.value }))
                }
                className="flex-1 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                autoFocus
              />
              <button
                type="button"
                onClick={onBrowse}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground hover:text-white transition-colors cursor-pointer shrink-0 font-medium"
              >
                <FolderOpen className="size-3.5 text-primary" />
                <span>Browse...</span>
              </button>
            </div>
          </div>
          <div>
            <label className="block text-label text-muted-foreground mb-1">
              Database Alias (Schema Name)
            </label>
            <input
              type="text"
              placeholder="aux"
              value={state.alias}
              onChange={(e) =>
                setState((prev) => ({ ...prev, alias: e.target.value }))
              }
              className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
            />
            <p className="mt-1 text-2xs text-muted-foreground">
              Letters, digits, and underscores only (must start with a letter or
              underscore; cannot be <code className="text-muted-foreground">main</code> or{' '}
              <code className="text-muted-foreground">temp</code>).
            </p>
          </div>
          <label className="flex items-center gap-2 text-label text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={state.readOnly}
              onChange={(e) =>
                setState((prev) => ({ ...prev, readOnly: e.target.checked }))
              }
              className="rounded border-border-strong bg-surface-alt text-accent-blue focus:ring-0"
            />
            <span>
              Attach as Read-Only (<code className="text-muted-foreground">?mode=ro</code>)
            </span>
          </label>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, isOpen: false }))}
              className="px-3 py-1.5 rounded bg-elevated hover:bg-hover text-foreground cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={state.isSubmitting}
              className="px-3 py-1.5 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 text-white font-medium cursor-pointer"
            >
              {state.isSubmitting ? 'Attaching...' : 'Attach Database'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
