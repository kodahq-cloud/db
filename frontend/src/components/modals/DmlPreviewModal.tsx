import React, { useState, useEffect, useRef } from 'react';
import { Button, Dialog, DialogFooter, DialogHeader, DialogTitle } from '../../../../../core/ui';
import { LuX as X, LuCopy as Copy, LuCheck as Check } from 'react-icons/lu';
import { ConnectionConfig, resolveConnectionEnv } from '../../types/domain';
import { getDriverCapabilities, isClickHouseDriver } from '../../utils/driverCapabilities';

interface DmlPreviewModalProps {
  statements: string[] | null;
  connection?: ConnectionConfig;
  onClose: () => void;
  onApply: () => void;
}

export const DmlPreviewModal: React.FC<DmlPreviewModalProps> = ({
  statements,
  connection,
  onClose,
  onApply,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [statements]);

  if (!statements) return null;

  const sqlText = statements.join('\n\n');

  const handleCopy = async () => {
    if (!sqlText) return;
    try {
      await navigator.clipboard.writeText(sqlText);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const env = resolveConnectionEnv(connection);
  const headerClass =
    env === 'prod'
      ? 'bg-accent-rose-deep/75 border-accent-rose-deep/70'
      : env === 'dev'
      ? 'bg-accent-emerald-deep/75 border-accent-emerald-deep/70'
      : 'bg-background border-border';

  const caps = getDriverCapabilities(connection?.driver);

  return (
    <Dialog
      open={Boolean(statements)}
      onClose={onClose}
      overlayClassName="z-50"
      className="w-[600px] max-w-[600px] rounded-lg bg-surface border-border text-xs text-foreground shadow-2xl"
    >
      <DialogHeader className={`border-b px-4 py-3 ${headerClass}`}>
        <DialogTitle className="font-semibold text-sm text-foreground">
          {caps.supportsSqlDmlCopy
            ? 'Pending DML Statements'
            : `Pending ${caps.queryLanguageLabel} Operations`}
        </DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} className="size-6 text-muted-foreground hover:text-white">
          <X className="size-4" />
        </Button>
      </DialogHeader>
      <div className="p-4">
        {isClickHouseDriver(connection?.driver) &&
          statements.some((s) => /^\s*ALTER\s+TABLE\s+[\s\S]*\b(?:UPDATE|DELETE)\b/i.test(s)) && (
            <div className="mb-3 rounded border border-warning/40 bg-warning/10 px-3 py-2 text-label text-warning">
              <strong>ClickHouse Mutation:</strong> UPDATE/DELETE executes an asynchronous{' '}
              <code className="font-mono">ALTER TABLE ... SETTINGS mutations_sync = 1</code> mutation.
              In ClickHouse, primary/sorting keys are not guaranteed to be unique — verify the{' '}
              <code className="font-mono">WHERE</code> clause before applying.
            </div>
          )}
        <pre className="p-3 bg-surface-alt rounded border border-border font-mono text-xs text-success max-h-60 overflow-auto">
          {sqlText}
        </pre>
        <DialogFooter className="p-0 mt-4 bg-transparent border-0 justify-between">
          <Button
            variant="outline"
            onClick={handleCopy}
            disabled={!sqlText}
            className="border-border hover:bg-elevated text-foreground"
          >
            {copied ? (
              <>
                <Check className="size-3.5 text-success" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="size-3.5" />
                <span>
                  {caps.supportsSqlDmlCopy ? 'Copy Query' : `Copy ${caps.queryLanguageLabel}`}
                </span>
              </>
            )}
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose} className="border-border hover:bg-elevated">
              Close
            </Button>
            <Button
              onClick={() => {
                onClose();
                onApply();
              }}
              className="bg-accent-emerald-strong hover:bg-success text-white font-medium shadow-sm"
            >
              Apply Changes
            </Button>
          </div>
        </DialogFooter>
      </div>
    </Dialog>
  );
};

