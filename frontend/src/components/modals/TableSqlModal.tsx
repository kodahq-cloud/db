import React, { useEffect, useState } from 'react';
import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../../core/ui';
import { LuX as X, LuFileCode as FileCode, LuCopy as Copy, LuCheck as Check, LuPlay as Play } from 'react-icons/lu';
import { ConnectionConfig, resolveConnectionEnv } from '../../types/domain';
import { alertSuccess } from '../../stores/useAlertStore';

export interface TableSqlModalProps {
  isOpen: boolean;
  connection: ConnectionConfig | null;
  database: string;
  tableName: string;
  sql: string;
  onClose: () => void;
  onOpenInConsole?: (sql: string) => void;
}

export const TableSqlModal: React.FC<TableSqlModalProps> = ({
  isOpen,
  connection,
  database,
  tableName,
  sql,
  onClose,
  onOpenInConsole,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCopied(false);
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
      ? 'bg-elevated border-accent-rose-deep/50'
      : env === 'dev'
      ? 'bg-elevated border-accent-emerald-deep/50'
      : 'bg-background border-border';

  const handleCopy = async () => {
    if (!sql) return;
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      alertSuccess('SQL query copied to clipboard');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const lineCount = sql ? sql.split('\n').length : 0;

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      closeOnEscape={false}
      overlayClassName="z-50 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
      className={`w-full max-w-3xl max-h-[85vh] rounded-2xl bg-surface shadow-2xl animate-in zoom-in-95 duration-150 text-xs text-foreground ${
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
            <FileCode className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <DialogTitle className="font-semibold text-sm text-foreground truncate">Table Query SQL</DialogTitle>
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
            <DialogDescription className="text-label text-muted-foreground font-mono truncate">
              {tableName} ({database || (connection?.driver === 'postgres' ? 'postgres' : 'main')})
            </DialogDescription>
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
          <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-border bg-surface-alt overflow-hidden">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-background text-label text-muted-foreground shrink-0">
              <div className="flex items-center gap-1.5 font-mono">
                <FileCode className="size-3.5 text-primary" />
                <span>{tableName ? `${tableName}_query.sql` : 'query.sql'}</span>
              </div>
              <span className="font-mono text-muted-foreground">{lineCount} lines</span>
            </div>
            <pre className="flex-1 min-h-0 p-4 font-mono text-xs text-accent-emerald-soft/95 overflow-auto select-text whitespace-pre-wrap break-words leading-relaxed">
              {sql}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="justify-between gap-2 border-border px-5 py-3 bg-background">
          <div>
            {onOpenInConsole && (
              <Button
                variant="outline"
                onClick={() => {
                  onOpenInConsole(sql);
                  onClose();
                }}
                disabled={!sql}
                className="border-border bg-surface hover:bg-elevated text-foreground hover:text-white"
              >
                <Play className="size-3.5 text-success" />
                <span>Open in Console</span>
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              onClick={handleCopy}
              disabled={!sql}
              className="bg-primary hover:bg-primary-hover text-white font-medium shadow-sm"
            >
              {copied ? (
                <>
                  <Check className="size-3.5" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5" />
                  <span>Copy SQL</span>
                </>
              )}
            </Button>

            <Button variant="outline" onClick={onClose} className="border-border hover:bg-elevated text-foreground">
              Close
            </Button>
          </div>
        </DialogFooter>
    </Dialog>
  );
};
