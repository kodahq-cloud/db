import React, { useEffect, useState, useCallback } from 'react';
import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../../core/ui';
import { Dialogs } from '@wailsio/runtime';
import { LuX as X, LuEye as Eye, LuCopy as Copy, LuCheck as Check, LuDownload as Download, LuRefreshCw as RefreshCw, LuCircleAlert as AlertCircle, LuFileCode as FileCode } from 'react-icons/lu';
import { SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { ConnectionConfig, resolveConnectionEnv } from '../../types/domain';
import { alertError, alertSuccess } from '../../stores/useAlertStore';
import { getDriverCapabilities, getDefaultDatabase, getDefaultSchema } from '../../utils/driverCapabilities';

function stripTableOptionsFromDdl(rawDdl: string): string {
  // Remove MySQL/MariaDB trailing table options like ENGINE=InnoDB AUTO_INCREMENT=123 DEFAULT CHARSET=utf8mb4 COLLATE=...
  return rawDdl
    .replace(
      /\)\s*(?:ENGINE\s*=\s*\S+|AUTO_INCREMENT\s*=\s*\d+|DEFAULT\s+CHARSET\s*=\s*\S+|CHARSET\s*=\s*\S+|COLLATE\s*=\s*\S+|ROW_FORMAT\s*=\s*\S+|STATS_PERSISTENT\s*=\s*\S+|COMMENT\s*=\s*'[^']*')+\s*;?/gi,
      ');'
    )
    .replace(/\s+(?:CHARACTER\s+SET|CHARSET)\s+\S+/gi, '')
    .replace(/\s+COLLATE\s+\S+/gi, '')
    .trim();
}

function formatCleanTableDdl(tableName: string, struct: any, driver?: string): string {
  const rawDdl = (struct?.ddl || '').trim();
  const normDriver = (driver || '').toLowerCase();
  if (normDriver === 'qdrant' || normDriver === 'elasticsearch' || normDriver === 'mongodb' || normDriver === 'mongo' || rawDdl.startsWith('{')) {
    return rawDdl;
  }
  if ((normDriver === 'clickhouse' || normDriver === 'postgres') && rawDdl) {
    return rawDdl;
  }

  const cols: any[] = struct?.columns || [];
  if (cols.length === 0) {
    return rawDdl ? stripTableOptionsFromDdl(rawDdl) : '';
  }

  if (/^\s*create\s+(?:or\s+replace\s+)?view\b/i.test(rawDdl)) {
    return rawDdl.endsWith(';') ? rawDdl : `${rawDdl};`;
  }

  const pks: string[] =
    struct?.primaryKeys && struct.primaryKeys.length > 0
      ? struct.primaryKeys
      : cols.filter((c) => c.isPrimaryKey).map((c) => c.name);
  const singlePk = pks.length === 1 ? pks[0] : null;

  const cleanType = (c: any) =>
    String(c.rawType || c.dataType || 'text')
      .replace(/\s+(?:CHARACTER\s+SET|CHARSET)\s+\S+/gi, '')
      .replace(/\s+COLLATE\s+\S+/gi, '')
      .trim()
      .toLowerCase();

  const maxNameLen = Math.max(...cols.map((c) => String(c.name || '').length), 1);
  const typesList = cols.map((c) => {
    const t = cleanType(c);
    return c.isAutoIncrement && !t.includes('auto_increment') ? `${t} auto_increment` : t;
  });
  const maxTypeLen = Math.max(...typesList.map((t) => t.length), 1);

  const lines: string[] = [];

  cols.forEach((c, idx) => {
    const name = String(c.name || '');
    const paddedName = name.padEnd(maxNameLen, ' ');
    const typeWithAuto = typesList[idx];
    const isSinglePk = singlePk !== null && name === singlePk;

    if (isSinglePk) {
      const def =
        c.defaultValue && !c.isAutoIncrement && !String(c.defaultValue).toLowerCase().includes('nextval')
          ? ` default ${c.defaultValue}`
          : '';
      const notNull = !c.isNullable && !c.isAutoIncrement ? ' not null' : '';
      lines.push(`    ${paddedName} ${typeWithAuto}${def}${notNull}\n        primary key`);
    } else {
      const paddedType = typeWithAuto.padEnd(maxTypeLen, ' ');
      const def =
        c.defaultValue !== undefined && c.defaultValue !== null && String(c.defaultValue).trim() !== ''
          ? `default ${c.defaultValue} `
          : '';
      const nullability = c.isNullable ? 'null' : 'not null';
      lines.push(`    ${paddedName} ${paddedType} ${def}${nullability}`);
    }
  });

  if (pks.length > 1) {
    lines.push(`    primary key (${pks.join(', ')})`);
  }

  const fks: any[] = struct?.foreignKeys || [];
  fks.forEach((fk) => {
    if (!fk?.columnName || !fk?.refTable || !fk?.refColumn) return;
    const cName = fk.constraintName ? `constraint ${fk.constraintName} ` : '';
    const onDel = fk.onDelete && fk.onDelete !== 'NO ACTION' ? ` on delete ${String(fk.onDelete).toLowerCase()}` : '';
    const onUpd = fk.onUpdate && fk.onUpdate !== 'NO ACTION' ? ` on update ${String(fk.onUpdate).toLowerCase()}` : '';
    lines.push(`    ${cName}foreign key (${fk.columnName}) references ${fk.refTable} (${fk.refColumn})${onDel}${onUpd}`);
  });

  return `-- auto-generated definition\ncreate table ${tableName}\n(\n${lines.join(',\n')}\n);`;
}

export interface ViewDdlModalProps {
  isOpen: boolean;
  scope: 'table' | 'database' | 'schema';
  connection: ConnectionConfig | null;
  database: string;
  schema?: string;
  tableName?: string;
  onClose: () => void;
}

export const ViewDdlModal: React.FC<ViewDdlModalProps> = ({
  isOpen,
  scope,
  connection,
  database,
  schema = '',
  tableName = '',
  onClose,
}) => {
  const [ddl, setDdl] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const loadDdl = useCallback(async () => {
    if (!isOpen || !connection?.id) return;
    setIsLoading(true);
    setError(null);
    setDdl('');
    setCopied(false);

    try {
      const targetDb =
        database ||
        connection.databaseName ||
        getDefaultDatabase(connection.driver);
      const targetSchema =
        schema ||
        getDefaultSchema(connection.driver, targetDb);

      if (scope === 'table') {
        if (!tableName) {
          setError('Table name is required.');
          return;
        }
        const struct = await SchemaService.GetTableStructure(
          connection.id,
          targetDb,
          targetSchema,
          tableName
        );
        const resultDdl = formatCleanTableDdl(tableName, struct, connection.driver);
        if (!resultDdl) {
          setError(`No DDL available for "${tableName}".`);
        } else {
          const caps = getDriverCapabilities(connection.driver);
          const isJsonConfig =
            caps.category === 'vector' ||
            caps.category === 'search' ||
            resultDdl.trim().startsWith('{');
          setDdl(isJsonConfig || resultDdl.trim().endsWith(';') ? resultDdl : `${resultDdl};`);
        }
      } else {
        const schemaArg = scope === 'schema' ? targetSchema : '';
        const resultDdl = await SchemaService.GetDatabaseDDL(
          connection.id,
          targetDb,
          schemaArg
        );
        const rawDriver = connection.driver?.toLowerCase();
        const preserveRaw = rawDriver === 'clickhouse' || rawDriver === 'postgres';
        setDdl(resultDdl ? (preserveRaw ? resultDdl : stripTableOptionsFromDdl(resultDdl)) : '');
      }
    } catch (err: any) {
      setError(err?.message || String(err) || 'Failed to load DDL');
    } finally {
      setIsLoading(false);
    }
  }, [isOpen, scope, connection, database, schema, tableName]);

  useEffect(() => {
    if (isOpen) {
      loadDdl();
    }
  }, [isOpen, loadDdl]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const env = resolveConnectionEnv(connection);
  const headerClass =
    env === 'prod'
      ? 'bg-accent-rose-deep/75 border-accent-rose-deep/70'
      : env === 'dev'
      ? 'bg-accent-emerald-deep/75 border-accent-emerald-deep/70'
      : 'bg-background border-border';

  const viewCaps = getDriverCapabilities(connection?.driver);
  const isQdrant = viewCaps.category === 'vector';
  const isElasticsearch = viewCaps.category === 'search';
  const isMongo = viewCaps.category === 'document';
  const isJsonSchema = (isQdrant || isElasticsearch) && scope === 'table';
  const title =
    isQdrant && scope === 'table'
      ? `Collection Config (JSON) — ${tableName}`
      : isElasticsearch && scope === 'table'
      ? `Index Mapping (JSON) — ${tableName}`
      : isMongo && scope === 'table'
      ? `Collection Script (MQL) — ${tableName}`
      : isMongo
      ? `Database Script (MQL) — ${database}`
      : scope === 'table'
      ? `Table DDL — ${tableName}`
      : scope === 'schema'
      ? `Schema DDL — ${schema || database}`
      : `Database DDL — ${database}`;

  const subtitle =
    scope === 'table'
      ? isQdrant || isElasticsearch
        ? `${connection?.name || ''}`
        : `${connection?.name || ''} • ${database}${schema && (viewCaps.hasSeparateSchemas || schema !== database) ? `.${schema}` : ''}`
      : `${connection?.name || ''} • Structure only (no data)`;

  const defaultFileName = (() => {
    const base =
      scope === 'table'
        ? tableName || 'table'
        : scope === 'schema'
        ? `${database}_${schema || 'schema'}`
        : database || 'database';
    const safe = base.replace(/[^a-zA-Z0-9_-]+/g, '_');
    return isQdrant && scope === 'table'
      ? `${safe}_config.json`
      : isElasticsearch && scope === 'table'
      ? `${safe}_mapping.json`
      : isMongo
      ? `${safe}_schema.js`
      : `${safe}_ddl.sql`;
  })();

  const handleCopy = async () => {
    if (!ddl) return;
    try {
      await navigator.clipboard.writeText(ddl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      alertSuccess(isJsonSchema ? 'JSON schema copied to clipboard' : 'DDL copied to clipboard');
    } catch (err: any) {
      alertError('Failed to copy: ' + (err?.message || String(err)));
    }
  };

  const handleDownload = async () => {
    if (!ddl || isSaving) return;
    setIsSaving(true);
    try {
      const chosen = await Dialogs.SaveFile({
        Title: isJsonSchema ? 'Save JSON Schema' : 'Save DDL Script',
        Filename: defaultFileName,
        CanCreateDirectories: true,
        Filters: isJsonSchema
          ? [
              { DisplayName: 'JSON Files (*.json)', Pattern: '*.json' },
              { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
            ]
          : [
              { DisplayName: 'SQL Files (*.sql)', Pattern: '*.sql' },
              { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
            ],
      });
      if (chosen && typeof chosen === 'string' && chosen.trim()) {
        await SchemaService.SaveDDLFile(chosen.trim(), ddl);
        alertSuccess(`DDL saved to ${chosen.trim()}`);
      }
    } catch {
      // Fallback to browser download if native dialog is unavailable
      try {
        const blob = new Blob([ddl], { type: 'application/sql;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = defaultFileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        alertSuccess(`Downloaded ${defaultFileName}`);
      } catch (fallbackErr: any) {
        alertError('Failed to download DDL: ' + (fallbackErr?.message || String(fallbackErr)));
      }
    } finally {
      setIsSaving(false);
    }
  };

  const lineCount = ddl ? ddl.split('\n').length : 0;

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      closeOnEscape={false}
      overlayClassName="z-50 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
      className={`w-full max-w-4xl max-h-[88vh] rounded-2xl bg-surface shadow-2xl animate-in zoom-in-95 duration-150 text-xs text-foreground ${
        env === 'prod'
          ? 'border-accent-rose-strong/60'
          : env === 'dev'
          ? 'border-accent-emerald-strong/60'
          : 'border-border-strong'
      }`}
    >
      {/* Header */}
      <DialogHeader className={`border-b px-5 py-3.5 ${headerClass}`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-hover/15 border border-primary/30 text-primary">
            <Eye className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <DialogTitle className="font-semibold text-sm text-foreground truncate">{title}</DialogTitle>
              {env !== 'local' && (
                <span
                  className={`px-1.5 py-0.2 rounded text-2xs font-bold uppercase font-mono border ${
                    env === 'prod'
                      ? 'bg-destructive/20 text-destructive border-destructive/40'
                      : 'bg-success/20 text-success border-success/40'
                  }`}
                >
                  {env}
                </span>
              )}
            </div>
            <DialogDescription className="text-label text-muted-foreground font-mono truncate">{subtitle}</DialogDescription>
          </div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          className="size-7 text-muted-foreground hover:text-white hover:bg-white/10 shrink-0"
          title="Close (Esc)"
        >
          <X className="size-4" />
        </Button>
      </DialogHeader>

        {/* Body */}
        <div className="flex-1 min-h-0 p-4 flex flex-col gap-3 overflow-hidden">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground">
              <RefreshCw className="size-6 animate-spin text-primary" />
              <span className="text-xs">
                {scope === 'table'
                  ? `Loading DDL for "${tableName}"...`
                  : `Generating DDL for "${scope === 'schema' ? schema : database}" (structure only)...`}
              </span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
              <div className="flex items-center gap-2 text-destructive">
                <AlertCircle className="size-5" />
                <span className="font-medium text-sm">Failed to Load DDL</span>
              </div>
              <p className="text-xs text-muted-foreground max-w-md font-mono">{error}</p>
              <button
                type="button"
                onClick={loadDdl}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border-strong text-foreground text-xs cursor-pointer transition-colors"
              >
                <RefreshCw className="size-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-border bg-surface-alt overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-background text-label text-muted-foreground shrink-0">
                <div className="flex items-center gap-1.5 font-mono">
                  <FileCode className="size-3.5 text-primary" />
                  <span>{defaultFileName}</span>
                </div>
                <span className="font-mono text-muted-foreground">{lineCount} lines</span>
              </div>
              <pre className="flex-1 min-h-0 p-4 font-mono text-xs text-accent-emerald-soft/95 overflow-auto select-text whitespace-pre leading-relaxed">
                {ddl}
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="justify-between gap-2 border-border px-5 py-3 bg-background">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={loadDdl}
              disabled={isLoading}
              className="border-border bg-surface hover:bg-elevated text-foreground hover:text-white"
              title="Refresh DDL"
            >
              <RefreshCw className={`size-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={handleCopy}
              disabled={isLoading || !ddl}
              className="border-border bg-elevated hover:bg-hover text-foreground hover:text-white font-medium"
            >
              {copied ? (
                <>
                  <Check className="size-3.5 text-success" />
                  <span className="text-success">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5" />
                  <span>Copy DDL</span>
                </>
              )}
            </Button>

            <Button
              onClick={handleDownload}
              disabled={isLoading || !ddl || isSaving}
              className="bg-primary hover:bg-primary-hover text-white font-medium shadow-sm"
            >
              <Download className="size-3.5" />
              <span>{isSaving ? 'Saving...' : 'Download .sql'}</span>
            </Button>

            <Button variant="outline" onClick={onClose} className="border-border hover:bg-elevated text-foreground">
              Close
            </Button>
          </div>
        </DialogFooter>
    </Dialog>
  );
};
