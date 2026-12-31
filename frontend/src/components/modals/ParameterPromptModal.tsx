import React, { useState, useEffect } from 'react';
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '../../../../../core/ui';
import { LuCircleHelp as HelpCircle, LuPlay as Play, LuX as X } from 'react-icons/lu';

export interface ParameterPromptModalProps {
  isOpen: boolean;
  parameters: string[]; // e.g. [":user_id", ":status"] or ["$1", "$2"] or ["?1", "?2"]
  sql: string;
  onClose: () => void;
  onSubmit: (substitutedSql: string) => void;
}

export const ParameterPromptModal: React.FC<ParameterPromptModalProps> = ({
  isOpen,
  parameters,
  sql,
  onClose,
  onSubmit,
}) => {
  const [paramValues, setParamValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (isOpen) {
      const initial: Record<string, string> = {};
      parameters.forEach((p) => {
        initial[p] = '';
      });
      setParamValues(initial);
    }
  }, [isOpen, parameters]);

  if (!isOpen) return null;

  const handleRun = () => {
    let resultSql = sql;

    // Substitute parameters
    parameters.forEach((p) => {
      const rawVal = paramValues[p] ?? '';
      let formattedVal = 'NULL';
      if (rawVal.trim() !== '') {
        // If numeric, keep as is; if boolean, keep; else quote and escape
        if (/^-?\d+(\.\d+)?$/.test(rawVal.trim())) {
          formattedVal = rawVal.trim();
        } else if (/^(true|false)$/i.test(rawVal.trim())) {
          formattedVal = rawVal.trim().toUpperCase();
        } else {
          formattedVal = `'${rawVal.replace(/'/g, "''")}'`;
        }
      }

      // Escape special regex characters in param name
      const escapedParam = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // If starts with ':', match word boundary at end
      if (p.startsWith(':')) {
        const regex = new RegExp(`${escapedParam}\\b`, 'g');
        resultSql = resultSql.replace(regex, formattedVal);
      } else {
        const regex = new RegExp(escapedParam, 'g');
        resultSql = resultSql.replace(regex, formattedVal);
      }
    });

    onSubmit(resultSql);
    onClose();
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      overlayClassName="z-50"
      className="w-full max-w-md rounded-xl border-border bg-surface shadow-2xl text-foreground"
    >
      {/* Header */}
      <DialogHeader className="border-border px-5 py-3.5 bg-elevated">
        <div className="flex items-center gap-2">
          <div className="flex size-7 items-center justify-center rounded-lg bg-warning/10 text-warning">
            <HelpCircle className="size-4" />
          </div>
          <div>
            <DialogTitle className="text-sm font-semibold text-foreground">Query Parameters</DialogTitle>
            <DialogDescription className="text-label text-muted-foreground">Specify parameter values before executing</DialogDescription>
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} className="size-7 text-muted-foreground hover:bg-elevated hover:text-foreground">
          <X className="size-4" />
        </Button>
      </DialogHeader>

      {/* Content */}
      <DialogBody className="p-5 space-y-3.5 text-xs max-h-[60vh]">
        {parameters.map((p, idx) => (
          <div key={p}>
            <Label className="block font-mono mb-1 font-semibold text-warning">
              {p}
            </Label>
            <Input
              autoFocus={idx === 0}
              type="text"
              placeholder={`Value for ${p} (leave blank for NULL)`}
              value={paramValues[p] ?? ''}
              onChange={(e) =>
                setParamValues((prev) => ({ ...prev, [p]: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleRun();
                }
              }}
              className="h-9 border-border bg-elevated text-foreground focus:border-primary font-mono"
            />
          </div>
        ))}
      </DialogBody>

      {/* Footer */}
      <DialogFooter className="gap-2.5 border-border bg-elevated px-5 py-3">
        <Button variant="ghost" onClick={onClose} className="text-muted-foreground hover:bg-elevated hover:text-foreground">
          Cancel
        </Button>
        <Button
          onClick={handleRun}
          className="bg-accent-emerald-strong text-white hover:bg-success shadow-sm"
        >
          <Play className="size-3.5 fill-current" />
          <span>Execute Query</span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
};

