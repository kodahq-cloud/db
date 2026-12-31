import React, { useEffect, useState } from 'react';
import { Button, Dialog, DialogFooter, DialogTitle } from '../../../../../core/ui';
import { useAlertStore } from '../../stores/useAlertStore';
import {
  LuCircleCheck as CheckCircle2,
  LuCircleX as XCircle,
  LuTriangleAlert as AlertTriangle,
  LuInfo as Info,
  LuCircleHelp as HelpCircle,
  LuX as X,
  LuCopy as Copy,
  LuCheck as Check,
  LuServer as Server,
  LuDatabase as Database,
  LuTable2 as Table2,
  LuMapPin as MapPin,
} from 'react-icons/lu';

export const AlertModal: React.FC = () => {
  const {
    isOpen,
    type,
    title,
    message,
    details,
    connectionContext,
    confirmLabel,
    cancelLabel,
    isDanger,
    confirmVariant,
    onConfirm,
    onCancel,
    closeAlert,
  } = useAlertStore();

  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [isOpen, details]);

  // Keyboard navigation: Enter confirms, Escape closes
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (onCancel) onCancel();
        closeAlert();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (onConfirm) onConfirm();
        closeAlert();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, onConfirm, onCancel, closeAlert]);

  if (!isOpen) return null;

  const handleCopy = () => {
    const textToCopy = details || message;
    navigator.clipboard.writeText(textToCopy).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  };

  const renderIcon = () => {
    switch (type) {
      case 'success':
        return (
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-success/15 border border-success/30 text-success shadow-[0_0_20px_rgba(16,185,129,0.15)]">
            <CheckCircle2 className="size-6 stroke-[2.2]" />
          </div>
        );
      case 'error':
        return (
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-destructive/15 border border-destructive/30 text-destructive shadow-[0_0_20px_rgba(244,63,94,0.15)]">
            <XCircle className="size-6 stroke-[2.2]" />
          </div>
        );
      case 'warning':
        return (
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-warning/15 border border-warning/30 text-warning shadow-[0_0_20px_rgba(245,158,11,0.15)]">
            <AlertTriangle className="size-6 stroke-[2.2]" />
          </div>
        );
      case 'confirm':
        return (
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary-hover/15 border border-primary/30 text-primary shadow-[0_0_20px_rgba(59,130,246,0.15)]">
            <HelpCircle className="size-6 stroke-[2.2]" />
          </div>
        );
      case 'info':
      default:
        return (
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary-hover/15 border border-primary/30 text-primary shadow-[0_0_20px_rgba(59,130,246,0.15)]">
            <Info className="size-6 stroke-[2.2]" />
          </div>
        );
    }
  };

  const getConfirmBtnStyle = () => {
    if (confirmVariant === 'emerald' || type === 'success') {
      return 'bg-accent-emerald-strong hover:bg-success text-white shadow-accent-emerald-deep/40 shadow-sm';
    }
    if (confirmVariant === 'rose' || (type === 'confirm' && isDanger)) {
      return 'bg-accent-rose-strong hover:bg-accent-rose text-white shadow-accent-rose-deep/40 shadow-sm';
    }
    if (confirmVariant === 'blue') {
      return 'bg-primary hover:bg-primary-hover text-white shadow-accent-blue-deep/40 shadow-sm';
    }
    if (type === 'error') {
      return 'bg-elevated hover:bg-hover border border-border-strong text-foreground';
    }
    if (type === 'warning') {
      return 'bg-warning hover:bg-warning text-white shadow-accent-amber-deep/40 shadow-sm';
    }
    return 'bg-primary hover:bg-primary-hover text-white shadow-accent-blue-deep/40 shadow-sm';
  };

  const env = connectionContext?.envType;
  const modalBorderClass =
    env === 'prod'
      ? 'border-accent-rose/50'
      : env === 'dev'
      ? 'border-accent-emerald/45'
      : 'border-border-strong';

  const renderConnectionContext = () => {
    if (!connectionContext) return null;

    const isProd = connectionContext.envType === 'prod';
    const isDev = connectionContext.envType === 'dev';
    const envLabel = isProd ? 'PROD' : isDev ? 'DEV' : 'NORMAL';
    const dotColor =
      connectionContext.colorTag ||
      (isProd ? '#ef4444' : isDev ? '#10b981' : '#71717a');

    const cardClass = isProd
      ? 'border-destructive/40 bg-destructive/15'
      : isDev
      ? 'border-accent-emerald/35 bg-accent-emerald-deep/25'
      : 'border-border-strong bg-surface';

    const badgeClass = isProd
      ? 'bg-destructive/20 text-destructive border-destructive/40'
      : isDev
      ? 'bg-success/20 text-success border-success/40'
      : 'bg-neutral-tint/15 text-foreground border-border-strong/40';

    const dbDisplay =
      connectionContext.database &&
      connectionContext.schema &&
      connectionContext.schema !== connectionContext.database &&
      connectionContext.schema !== connectionContext.targetName
        ? `${connectionContext.database} (${connectionContext.schema})`
        : connectionContext.database || connectionContext.schema || '';

    return (
      <div className={`rounded-xl border p-3 space-y-2 text-xs ${cardClass}`}>
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="size-2.5 rounded-full shrink-0 ring-2 ring-white/10"
              style={{ backgroundColor: dotColor }}
            />
            <Server className="size-3.5 text-muted-foreground shrink-0" />
            <span className="font-semibold text-foreground truncate">
              {connectionContext.connectionName}
            </span>
            {connectionContext.driver && (
              <span className="text-2xs font-mono uppercase text-muted-foreground shrink-0">
                ({connectionContext.driver})
              </span>
            )}
          </div>
          <span
            className={`px-1.5 py-0.5 rounded text-2xs font-bold uppercase font-mono border shrink-0 ${badgeClass}`}
          >
            {envLabel}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-1.5 text-label">
          {connectionContext.location && (
            <div className="flex items-center gap-2 min-w-0">
              <MapPin className="size-3.5 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground shrink-0 w-16">Location</span>
              <span className="font-mono text-foreground truncate" title={connectionContext.location}>
                {connectionContext.location}
              </span>
            </div>
          )}

          {dbDisplay && (
            <div className="flex items-center gap-2 min-w-0">
              <Database className="size-3.5 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground shrink-0 w-16">Database</span>
              <span className="font-mono text-foreground truncate" title={dbDisplay}>
                {dbDisplay}
              </span>
            </div>
          )}

          {connectionContext.targetName && (
            <div className="flex items-center gap-2 min-w-0">
              <Table2 className="size-3.5 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground shrink-0 w-16">
                {connectionContext.targetLabel || 'Table'}
              </span>
              <span
                className="font-mono font-semibold text-foreground truncate"
                title={connectionContext.targetName}
              >
                {connectionContext.targetName}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <Dialog
      open={isOpen}
      onClose={() => {
        if (onCancel) onCancel();
        closeAlert();
      }}
      closeOnEscape={false}
      overlayClassName="z-100 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
      className={`w-full max-w-md rounded-2xl ${modalBorderClass} bg-background p-6 shadow-2xl animate-in zoom-in-95 duration-150 gap-4 text-foreground max-h-none`}
    >
      {/* Header: Icon + Title + Close button */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3.5">
          {renderIcon()}
          <div>
            <DialogTitle className="text-base font-semibold text-foreground tracking-tight">
              {title}
            </DialogTitle>
            <span className="text-label font-mono uppercase tracking-wider text-muted-foreground">
              {type === 'confirm' ? 'ACTION REQUIRED' : `${type.toUpperCase()} NOTIFICATION`}
            </span>
          </div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => {
            if (onCancel) onCancel();
            closeAlert();
          }}
          className="size-7 text-muted-foreground hover:text-foreground hover:bg-hover"
          title="Close (Esc)"
        >
          <X className="size-4" />
        </Button>
      </div>

        {/* Connection & Target Context */}
        {renderConnectionContext()}

        {/* Message Body */}
        <div className="text-xs text-foreground leading-relaxed pl-0.5">
          {message}
        </div>

        {/* Optional Error/Detail Box */}
        {details && (
          <div className="relative rounded-xl border border-accent-rose-deep/40 bg-surface-alt p-3 text-xs font-mono text-accent-rose-soft/90 max-h-48 overflow-y-auto space-y-1.5 shadow-inner">
            <div className="flex items-center justify-between text-2xs text-muted-foreground uppercase tracking-wider font-sans border-b border-accent-rose-deep/60 pb-1.5">
              <span>Error Details</span>
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1 text-muted-foreground hover:text-white transition-colors cursor-pointer"
                title="Copy error details"
              >
                {copied ? (
                  <>
                    <Check className="size-3 text-success" />
                    <span className="text-success">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="whitespace-pre-wrap break-all text-label leading-relaxed select-text font-mono">
              {details}
            </pre>
          </div>
        )}

        {/* Footer Actions */}
        <DialogFooter className="p-0 pt-2 bg-transparent border-border gap-2.5">
          {type === 'confirm' && (
            <Button
              variant="outline"
              onClick={() => {
                if (onCancel) onCancel();
                closeAlert();
              }}
              className="bg-elevated hover:bg-hover border-border text-foreground hover:text-white"
            >
              <span>{cancelLabel}</span>
              <kbd className="text-2xs text-muted-foreground font-mono bg-background px-1 rounded border border-border">Esc</kbd>
            </Button>
          )}

          <Button
            autoFocus
            onClick={() => {
              if (onConfirm) onConfirm();
              closeAlert();
            }}
            className={`font-semibold ${getConfirmBtnStyle()}`}
          >
            <span>{confirmLabel}</span>
            <kbd className="text-2xs opacity-75 font-mono px-1 rounded bg-black/20">↵ Enter</kbd>
          </Button>
        </DialogFooter>
    </Dialog>
  );
};

