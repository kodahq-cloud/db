import React from 'react';
import { LuDatabase as Database, LuLayers as Layers, LuArrowRightLeft as ArrowRightLeft, LuX as X, LuLoaderCircle as Loader2 } from 'react-icons/lu';
import { ConnectionConfig, resolveConnectionEnv } from '../../types/domain';

export interface CreateDbModalState {
  isOpen: boolean;
  connection: ConnectionConfig | null;
  dbName: string;
  charset: string;
  collation: string;
  isSubmitting?: boolean;
}

export interface CreateSchemaModalState {
  isOpen: boolean;
  connection: ConnectionConfig | null;
  database: string;
  schemaName: string;
  authorization: string;
}

export interface MoveTableModalState {
  isOpen: boolean;
  connection: ConnectionConfig | null;
  database: string;
  sourceSchema: string;
  tableName: string;
  targetSchema: string;
  objectType: string;
  availableSchemas: string[];
}

export const CreateDatabaseModal: React.FC<{
  state: CreateDbModalState;
  setState: React.Dispatch<React.SetStateAction<CreateDbModalState>>;
  onSubmit: (e: React.FormEvent) => void;
}> = ({ state: createDbModal, setState: setCreateDbModal, onSubmit: handleConfirmCreateDatabase }) => {
  if (!createDbModal.isOpen) return null;
  const dbModalEnv = resolveConnectionEnv(createDbModal.connection);

  const isSubmitting = Boolean(createDbModal.isSubmitting);

  const handleClose = () => {
    if (isSubmitting) return;
    setCreateDbModal((prev) => ({ ...prev, isOpen: false }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={handleClose}
    >
      <div
        className={`w-full max-w-md rounded-2xl border bg-background shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col overflow-hidden text-foreground ${
          dbModalEnv === 'dev'
            ? 'border-accent-emerald-strong/60'
            : dbModalEnv === 'prod'
            ? 'border-accent-rose-strong/60'
            : 'border-border-strong'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`flex items-start justify-between gap-3 px-6 py-4 border-b ${
            dbModalEnv === 'dev'
              ? 'bg-accent-emerald-deep/60 border-accent-emerald-deep/60'
              : dbModalEnv === 'prod'
              ? 'bg-accent-rose-deep/60 border-accent-rose-deep/60'
              : 'bg-surface border-border'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl border ${
                dbModalEnv === 'dev'
                  ? 'bg-success/20 border-success/40 text-success'
                  : dbModalEnv === 'prod'
                  ? 'bg-destructive/20 border-destructive/40 text-destructive'
                  : 'bg-primary-hover/15 border-primary/30 text-primary'
              }`}
            >
              <Database className="size-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-foreground">Create New Database</h3>
                {dbModalEnv !== 'local' && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-2xs font-bold uppercase font-mono border ${
                      dbModalEnv === 'dev'
                        ? 'bg-success/20 text-success border-success/40'
                        : 'bg-destructive/20 text-destructive border-destructive/40'
                    }`}
                  >
                    {dbModalEnv === 'dev' ? 'DEV' : 'PROD'}
                  </span>
                )}
              </div>
              <p className="text-label text-muted-foreground font-mono">
                Connection: {createDbModal.connection?.name} ({createDbModal.connection?.driver?.toUpperCase()})
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleClose}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleConfirmCreateDatabase} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
              Database Name <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              autoFocus
              required
              disabled={isSubmitting}
              placeholder="e.g. sales_db"
              value={createDbModal.dbName}
              onChange={(e) => setCreateDbModal((prev) => ({ ...prev, dbName: e.target.value }))}
              className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs font-mono text-foreground placeholder-neutral-tint focus:border-primary focus:outline-hidden disabled:opacity-60 transition-colors"
            />
          </div>

          {(createDbModal.connection?.driver === 'mysql' || createDbModal.connection?.driver === 'mariadb') && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-label font-medium text-muted-foreground mb-1">Character Set</label>
                <input
                  type="text"
                  disabled={isSubmitting}
                  value={createDbModal.charset}
                  onChange={(e) => setCreateDbModal((prev) => ({ ...prev, charset: e.target.value }))}
                  className="w-full rounded bg-surface-alt border border-border-strong px-2.5 py-1.5 text-xs font-mono text-foreground focus:border-primary focus:outline-hidden disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-label font-medium text-muted-foreground mb-1">Collation</label>
                <input
                  type="text"
                  disabled={isSubmitting}
                  value={createDbModal.collation}
                  onChange={(e) => setCreateDbModal((prev) => ({ ...prev, collation: e.target.value }))}
                  className="w-full rounded bg-surface-alt border border-border-strong px-2.5 py-1.5 text-xs font-mono text-foreground focus:border-primary focus:outline-hidden disabled:opacity-60"
                />
              </div>
            </div>
          )}

          {createDbModal.connection?.driver === 'postgres' && (
            <div>
              <label className="block text-label font-medium text-muted-foreground mb-1">Encoding</label>
              <input
                type="text"
                disabled={isSubmitting}
                value={createDbModal.charset}
                onChange={(e) => setCreateDbModal((prev) => ({ ...prev, charset: e.target.value }))}
                className="w-full rounded bg-surface-alt border border-border-strong px-2.5 py-1.5 text-xs font-mono text-foreground focus:border-primary focus:outline-hidden disabled:opacity-60"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleClose}
              className="px-3.5 py-1.5 rounded-lg bg-elevated hover:bg-hover disabled:opacity-50 disabled:cursor-not-allowed border border-border text-foreground text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!createDbModal.dbName.trim() || isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer transition-colors shadow-sm"
            >
              {isSubmitting && <Loader2 className="size-3.5 animate-spin" />}
              {isSubmitting ? 'Creating...' : 'Create Database'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const CreateSchemaModal: React.FC<{
  state: CreateSchemaModalState;
  setState: React.Dispatch<React.SetStateAction<CreateSchemaModalState>>;
  onSubmit: (e: React.FormEvent) => void;
}> = ({ state: createSchemaModal, setState: setCreateSchemaModal, onSubmit: handleConfirmCreateSchema }) => {
  if (!createSchemaModal.isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={() => setCreateSchemaModal((prev) => ({ ...prev, isOpen: false }))}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-border-strong bg-background p-6 shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col gap-4 text-foreground"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-accent-cyan/30 bg-accent-cyan/10 text-accent-cyan">
              <Layers className="size-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-foreground">Create New Schema</h3>
              <p className="text-label text-muted-foreground">
                Database: <span className="font-mono text-accent-cyan-soft font-medium">{createSchemaModal.database}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCreateSchemaModal((prev) => ({ ...prev, isOpen: false }))}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-hover transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleConfirmCreateSchema} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
              Schema Name <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              autoFocus
              required
              placeholder="e.g. analytics, staging, v1"
              value={createSchemaModal.schemaName}
              onChange={(e) => setCreateSchemaModal((prev) => ({ ...prev, schemaName: e.target.value }))}
              className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground placeholder-neutral-tint focus:border-accent-cyan focus:outline-hidden font-mono transition-colors"
            />
            <p className="mt-1 text-label text-muted-foreground">
              Must start with a letter or underscore and contain only alphanumeric characters and underscores.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
              Authorization / Owner <span className="text-muted-foreground text-2xs font-normal lowercase">(optional)</span>
            </label>
            <input
              type="text"
              placeholder="e.g. postgres or custom role name"
              value={createSchemaModal.authorization}
              onChange={(e) => setCreateSchemaModal((prev) => ({ ...prev, authorization: e.target.value }))}
              className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground placeholder-neutral-tint focus:border-accent-cyan focus:outline-hidden font-mono transition-colors"
            />
            <p className="mt-1 text-label text-muted-foreground">
              Leave empty to create the schema under current logged-in user.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setCreateSchemaModal((prev) => ({ ...prev, isOpen: false }))}
              className="px-3.5 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border text-foreground text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!createSchemaModal.schemaName.trim()}
              className="px-4 py-1.5 rounded-lg bg-accent-cyan hover:bg-accent-cyan disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shadow-sm"
            >
              Create Schema
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const MoveTableModal: React.FC<{
  state: MoveTableModalState;
  setState: React.Dispatch<React.SetStateAction<MoveTableModalState>>;
  onSubmit: (e: React.FormEvent) => void;
}> = ({ state: moveTableModal, setState: setMoveTableModal, onSubmit: handleConfirmMoveTable }) => {
  if (!moveTableModal.isOpen) return null;
  const isMysqlLike =
    moveTableModal.connection?.driver === 'mysql' || moveTableModal.connection?.driver === 'mariadb';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={() => setMoveTableModal((prev) => ({ ...prev, isOpen: false }))}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-border-strong bg-background p-6 shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col gap-4 text-foreground"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-accent-cyan/30 bg-accent-cyan/10 text-accent-cyan">
              <ArrowRightLeft className="size-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-foreground">
                Move {moveTableModal.objectType === 'view' ? 'View' : moveTableModal.objectType === 'materialized_view' ? 'Materialized View' : 'Table'} to Another{' '}
                {isMysqlLike ? 'Database' : 'Schema'}
              </h3>
              <p className="text-label text-muted-foreground">
                Database: <span className="font-mono text-foreground">{moveTableModal.database}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMoveTableModal((prev) => ({ ...prev, isOpen: false }))}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-hover transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleConfirmMoveTable} className="space-y-4">
          <div className="rounded-lg bg-surface-alt border border-border p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Object Name:</span>
              <span className="font-mono text-foreground font-semibold">{moveTableModal.tableName}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Current {isMysqlLike ? 'Database' : 'Schema'}:</span>
              <span className="font-mono text-accent-cyan-soft bg-accent-cyan-deep/50 border border-accent-cyan-deep/50 px-2 py-0.5 rounded text-label">
                {moveTableModal.sourceSchema}
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
              Target {isMysqlLike ? 'Database' : 'Schema'} <span className="text-destructive">*</span>
            </label>
            <div className="space-y-2">
              <select
                value={moveTableModal.targetSchema}
                onChange={(e) => setMoveTableModal((prev) => ({ ...prev, targetSchema: e.target.value }))}
                className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground focus:border-accent-cyan focus:outline-hidden font-mono transition-colors"
              >
                <option value="" disabled>
                  -- Select a target {isMysqlLike ? 'database' : 'schema'} --
                </option>
                {moveTableModal.availableSchemas.map((s) => (
                  <option key={s} value={s} disabled={s === moveTableModal.sourceSchema}>
                    {s} {s === moveTableModal.sourceSchema ? '(Current)' : ''}
                  </option>
                ))}
              </select>

              <div className="text-label text-muted-foreground">
                Or enter another {isMysqlLike ? 'database' : 'schema'} name:
              </div>
              <input
                type="text"
                placeholder={isMysqlLike ? 'Enter database name' : 'Enter schema name'}
                value={moveTableModal.targetSchema}
                onChange={(e) => setMoveTableModal((prev) => ({ ...prev, targetSchema: e.target.value }))}
                className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground placeholder-neutral-tint focus:border-accent-cyan focus:outline-hidden font-mono transition-colors"
              />
            </div>
            <p className="mt-1.5 text-label text-muted-foreground font-mono">
              {isMysqlLike
                ? `RENAME TABLE \`${moveTableModal.sourceSchema}\`.\`${moveTableModal.tableName}\` TO \`${moveTableModal.targetSchema || '...'}\`.\`${moveTableModal.tableName}\`;`
                : `ALTER ${moveTableModal.objectType === 'view' ? 'VIEW' : moveTableModal.objectType === 'materialized_view' ? 'MATERIALIZED VIEW' : 'TABLE'} "${moveTableModal.sourceSchema}"."${moveTableModal.tableName}" SET SCHEMA "${moveTableModal.targetSchema || '...'}"`}
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setMoveTableModal((prev) => ({ ...prev, isOpen: false }))}
              className="px-3.5 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border text-foreground text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                !moveTableModal.targetSchema.trim() ||
                moveTableModal.targetSchema.trim() === moveTableModal.sourceSchema
              }
              className="px-4 py-1.5 rounded-lg bg-accent-cyan hover:bg-accent-cyan disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shadow-sm"
            >
              Move {moveTableModal.objectType === 'view' ? 'View' : moveTableModal.objectType === 'materialized_view' ? 'Materialized View' : 'Table'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
