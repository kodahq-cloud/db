import React from 'react';
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../../core/ui';
import { LuTriangleAlert as AlertTriangle, LuShieldAlert as ShieldAlert, LuX as X } from 'react-icons/lu';

export interface DangerousQueryModalProps {
  isOpen: boolean;
  sql: string;
  driver?: string;
  isProduction?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const DangerousQueryModal: React.FC<DangerousQueryModalProps> = ({
  isOpen,
  sql,
  driver,
  isProduction = false,
  onClose,
  onConfirm,
}) => {
  if (!isOpen) return null;

  const drv = (driver || '').toLowerCase();
  const isRestDriver = drv === 'qdrant' || drv === 'elasticsearch' || drv === 'es';
  const isRestCommand = (isRestDriver || !drv) && /^(?:DELETE|POST|PUT|PATCH)\s+\/(?!\*)/i.test(sql.trim());
  const isMongoDestructive =
    drv === 'mongodb' ||
    drv === 'mongo' ||
    (!drv &&
      /\bdb\s*\.\s*(?:dropDatabase\s*\(|(?:[a-zA-Z0-9_$-]+|getCollection\([^)]+\))\s*\.\s*(?:drop\s*\(|deleteMany\s*\(\s*\{\s*\}\s*\)|updateMany\s*\(\s*\{\s*\}\s*,))/i.test(
        sql.trim()
      ));

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      overlayClassName="z-50 bg-black/70 backdrop-blur-xs"
      className="w-full max-w-lg rounded-xl border-accent-rose-strong/40 bg-surface shadow-2xl text-foreground animate-in fade-in zoom-in-95 duration-150"
    >
      {/* Header */}
      <DialogHeader className="border-accent-rose-deep/40 px-5 py-4 bg-destructive/15">
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-lg bg-accent-rose-strong/20 text-destructive">
            <AlertTriangle className="size-5" />
          </div>
          <div>
            <DialogTitle className="text-sm font-semibold text-destructive">
              Dangerous Query Warning
            </DialogTitle>
            <DialogDescription className="text-label text-accent-rose-soft/70">
              {isRestCommand
                ? 'Destructive REST API operation detected'
                : isMongoDestructive
                ? 'Destructive MongoDB operation detected'
                : 'Statement without WHERE clause detected'}
            </DialogDescription>
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} className="size-7 text-muted-foreground hover:bg-elevated hover:text-foreground">
          <X className="size-4" />
        </Button>
      </DialogHeader>

        {/* Content */}
        <div className="p-5 space-y-4 text-xs">
          {isProduction && (
            <div className="flex items-center gap-2 rounded-lg bg-accent-rose-deep/60 border border-accent-rose-strong/50 p-2.5 text-destructive font-semibold text-xs">
              <ShieldAlert className="size-4 text-destructive shrink-0" />
              <span>CAUTION: You are connected to a PRODUCTION database!</span>
            </div>
          )}

          {isRestCommand ? (
            <p className="text-foreground leading-relaxed">
              The REST command you are about to execute will permanently <strong className="text-destructive">delete an entire index/collection</strong> or <strong className="text-destructive">wipe all documents/points</strong> without a filter. This operation executes immediately and cannot be undone.
            </p>
          ) : isMongoDestructive ? (
            <p className="text-foreground leading-relaxed">
              The MongoDB operation you are about to execute will permanently <strong className="text-destructive">drop a database/collection</strong> or <strong className="text-destructive">modify/delete all documents</strong> with an empty filter <code className="bg-elevated text-warning px-1 py-0.5 rounded">{'{}'}</code>. This operation executes immediately and cannot be undone.
            </p>
          ) : (
            <p className="text-foreground leading-relaxed">
              The SQL statement you are about to execute is an <strong className="text-destructive">UPDATE</strong> or <strong className="text-destructive">DELETE</strong> without a <code className="bg-elevated text-warning px-1 py-0.5 rounded">WHERE</code> clause.
              This operation will affect <strong>ALL rows</strong> in the target table and{' '}
              {driver?.toLowerCase() === 'clickhouse'
                ? 'cannot be rolled back in ClickHouse.'
                : 'cannot be undone unless in an active transaction.'}
            </p>
          )}

          <div>
            <label className="block text-label font-medium text-muted-foreground mb-1">
              Statement to be executed:
            </label>
            <pre className="rounded-lg border border-border bg-background p-3 text-label font-mono text-foreground overflow-x-auto max-h-36 whitespace-pre-wrap">
              {sql}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="gap-2.5 border-border bg-elevated px-5 py-3">
          <Button
            autoFocus
            variant="ghost"
            onClick={onClose}
            className="text-foreground hover:bg-hover"
          >
            Cancel Execution
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              onClose();
              onConfirm();
            }}
            className="bg-accent-rose-strong text-white hover:bg-accent-rose shadow-sm"
          >
            <span>Execute Anyway</span>
          </Button>
        </DialogFooter>
    </Dialog>
  );
};

