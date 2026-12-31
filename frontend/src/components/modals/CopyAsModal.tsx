import React, { useEffect, useState } from 'react';
import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../../core/ui';
import { LuCopy as Copy, LuX as X } from 'react-icons/lu';
import { CopyFormat } from '../../stores/useSettingsStore';
import { filterCopyFormatOptions } from '../grid/CopyFormatSelector';

interface CopyAsModalProps {
  isOpen: boolean;
  defaultFormat: CopyFormat;
  selectionSummary?: string;
  isQdrant?: boolean;
  isElasticsearch?: boolean;
  isMongo?: boolean;
  onClose: () => void;
  onCopy: (format: CopyFormat) => void;
}

export const CopyAsModal: React.FC<CopyAsModalProps> = ({
  isOpen,
  defaultFormat,
  selectionSummary,
  isQdrant = false,
  isElasticsearch = false,
  isMongo = false,
  onClose,
  onCopy,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<CopyFormat>(defaultFormat);

  const visibleOptions = filterCopyFormatOptions(isQdrant, isElasticsearch, isMongo);

  useEffect(() => {
    if (isOpen) {
      const valid = visibleOptions.some((o) => o.id === defaultFormat);
      setSelectedFormat(valid ? defaultFormat : visibleOptions[0]?.id || 'csv');
    }
  }, [isOpen, defaultFormat, isQdrant, isElasticsearch, isMongo]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onCopy(selectedFormat);
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const currentIndex = visibleOptions.findIndex((o) => o.id === selectedFormat);
        const idx = currentIndex === -1 ? 0 : currentIndex;
        const nextIndex =
          e.key === 'ArrowDown'
            ? (idx + 1) % visibleOptions.length
            : (idx - 1 + visibleOptions.length) % visibleOptions.length;
        setSelectedFormat(visibleOptions[nextIndex].id);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, selectedFormat, visibleOptions, onClose, onCopy]);

  if (!isOpen) return null;

  const selectedOption = visibleOptions.find((o) => o.id === selectedFormat) || visibleOptions[0];

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      closeOnEscape={false}
      overlayClassName="z-50 animate-in fade-in duration-150"
      className="w-full max-w-2xl rounded-xl border-border-strong bg-surface shadow-2xl text-foreground"
    >
      {/* Header */}
      <DialogHeader className="border-border px-4 py-3 bg-elevated">
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-lg bg-primary-hover/10 text-primary">
            <Copy className="size-4" />
          </div>
          <div>
            <DialogTitle className="text-xs font-semibold text-foreground flex items-center gap-2">
              <span>Copy As</span>
              {selectionSummary && (
                <span className="px-1.5 py-0.5 rounded bg-primary/20 text-primary text-2xs font-mono font-bold">
                  {selectionSummary}
                </span>
              )}
            </DialogTitle>
            <DialogDescription className="text-label text-muted-foreground">Select a format to copy the selected data</DialogDescription>
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} className="size-7 text-muted-foreground hover:bg-elevated hover:text-foreground">
          <X className="size-4" />
        </Button>
      </DialogHeader>

        {/* 3-Column Format Table */}
        <div className="p-3">
          <div className="rounded-lg border border-border overflow-hidden bg-background">
            {/* Table Header */}
            <div className="grid grid-cols-[40px_140px_1fr] items-center px-3 py-2 border-b border-border bg-surface text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              <div className="text-center"></div>
              <div>Format</div>
              <div>Description</div>
            </div>

            {/* Rows */}
            <div className="max-h-80 overflow-y-auto divide-y divide-border">
              {visibleOptions.map((opt) => {
                const isSelected = opt.id === selectedFormat;
                const isDefault = opt.id === defaultFormat;
                return (
                  <label
                    key={opt.id}
                    onClick={() => setSelectedFormat(opt.id)}
                    onDoubleClick={() => onCopy(opt.id)}
                    className={`grid grid-cols-[40px_140px_1fr] items-center px-3 py-2.5 text-xs transition-colors cursor-pointer select-none ${
                      isSelected
                        ? 'bg-primary/15 text-foreground'
                        : 'hover:bg-hover text-foreground'
                    }`}
                  >
                    {/* Col 1: Radio button */}
                    <div className="flex items-center justify-center">
                      <input
                        type="radio"
                        name="copy-as-format"
                        value={opt.id}
                        checked={isSelected}
                        onChange={() => setSelectedFormat(opt.id)}
                        className="size-3.5 accent-accent-blue cursor-pointer"
                      />
                    </div>

                    {/* Col 2: Format Name */}
                    <div className="flex items-center gap-1.5 pr-2 font-mono font-semibold text-xs">
                      <span className={isSelected ? 'text-accent-sky' : 'text-foreground'}>
                        {opt.label}
                      </span>
                      {isDefault && (
                        <span className="px-1 py-0.2 rounded bg-elevated border border-border text-3xs font-sans font-normal text-muted-foreground">
                          default
                        </span>
                      )}
                    </div>

                    {/* Col 3: Description (wider) */}
                    <div className="text-label leading-relaxed text-muted-foreground">
                      {opt.description}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="justify-between border-border px-4 py-3 bg-elevated">
          <span className="text-2xs text-muted-foreground">
            ↑↓ to navigate · Enter or double-click to copy · Esc to cancel
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose} className="border-border-strong bg-background hover:bg-hover text-foreground">
              Cancel
            </Button>
            <Button onClick={() => onCopy(selectedFormat)} className="bg-primary hover:bg-primary-hover text-white font-semibold shadow-xs">
              <Copy className="size-3.5" />
              <span>Copy as {selectedOption?.label}</span>
            </Button>
          </div>
        </DialogFooter>
    </Dialog>
  );
};
