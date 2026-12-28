import React, { useEffect, useState } from 'react';
import { Copy, X } from 'lucide-react';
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
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
    >
      <div className="w-full max-w-2xl rounded-xl border border-[var(--koda-border-strong)] bg-[var(--koda-surface)] shadow-2xl flex flex-col overflow-hidden text-[var(--koda-text)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--koda-border)] px-4 py-3 bg-[#1e2029]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--koda-accent-hover)]/10 text-[var(--koda-accent)]">
              <Copy className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-xs font-semibold text-[var(--koda-text)] flex items-center gap-2">
                <span>Copy As</span>
                {selectionSummary && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--koda-accent)]/20 text-[var(--koda-accent)] text-[10px] font-mono font-bold">
                    {selectionSummary}
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-[var(--koda-text-muted)]">Select a format to copy the selected data</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--koda-text-muted)] hover:bg-[var(--koda-elevated)] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3-Column Format Table */}
        <div className="p-3">
          <div className="rounded-lg border border-[var(--koda-border)] overflow-hidden bg-[var(--koda-bg)]">
            {/* Table Header */}
            <div className="grid grid-cols-[40px_140px_1fr] items-center px-3 py-2 border-b border-[var(--koda-border)] bg-[#1a1c23] text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              <div className="text-center"></div>
              <div>Format</div>
              <div>Description</div>
            </div>

            {/* Rows */}
            <div className="max-h-80 overflow-y-auto divide-y divide-[#22242e]">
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
                        ? 'bg-[var(--koda-accent)]/15 text-[var(--koda-text)]'
                        : 'hover:bg-[#1e2028] text-[var(--koda-text)]'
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
                        className="h-3.5 w-3.5 accent-blue-500 cursor-pointer"
                      />
                    </div>

                    {/* Col 2: Format Name */}
                    <div className="flex items-center gap-1.5 pr-2 font-mono font-semibold text-xs">
                      <span className={isSelected ? 'text-sky-400' : 'text-[var(--koda-text)]'}>
                        {opt.label}
                      </span>
                      {isDefault && (
                        <span className="px-1 py-0.2 rounded bg-zinc-800 border border-zinc-700 text-[9px] font-sans font-normal text-[var(--koda-text-muted)]">
                          default
                        </span>
                      )}
                    </div>

                    {/* Col 3: Description (wider) */}
                    <div className="text-[11px] leading-relaxed text-[var(--koda-text-muted)]">
                      {opt.description}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--koda-border)] px-4 py-3 bg-[#1e2029]">
          <span className="text-[10px] text-zinc-500">
            ↑↓ to navigate · Enter or double-click to copy · Esc to cancel
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-[var(--koda-bg)] hover:bg-[#20222a] text-[var(--koda-text)] text-xs font-medium transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onCopy(selectedFormat)}
              className="px-3.5 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs flex items-center gap-1.5"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Copy as {selectedOption?.label}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
