import React, { useState, useEffect, useRef, useMemo } from 'react';
import { LuCheck as Check, LuChevronDown as ChevronDown } from 'react-icons/lu';
import type { TypeGroup } from './typeGroups';

export interface CustomSelectOption {
  value: string;
  label: string;
}

export interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  className?: string;
}

export const CustomSelect: React.FC<CustomSelectProps> = ({ value, onChange, options, className = '' }) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const selectedOption = options.find((o) => o.value === value) || { value, label: value };

  return (
    <div className={`relative ${className}`} ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full h-7 rounded bg-elevated hover:bg-elevated border border-border-strong hover:border-border-strong px-2.5 text-xs font-mono text-foreground flex items-center justify-between gap-1.5 transition-colors cursor-pointer select-none"
      >
        <span className="truncate">{selectedOption.label}</span>
        <ChevronDown
          className={`size-3 text-muted-foreground shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-primary' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="absolute top-full left-0 mt-1 min-w-full rounded border border-border-strong bg-elevated shadow-2xl p-1 z-50 animate-in fade-in duration-100">
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <div
                key={opt.value}
                onClick={() => {
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded text-xs font-mono transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-primary text-white font-semibold'
                    : 'text-foreground hover:bg-hover hover:text-white'
                }`}
              >
                <span>{opt.label}</span>
                {isSelected && <Check className="size-3 text-white shrink-0" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export interface CustomTypeSelectProps {
  value: string;
  onChange: (newType: string) => void;
  typeGroups: TypeGroup[];
}

export const CustomTypeSelect: React.FC<CustomTypeSelectProps> = ({ value, onChange, typeGroups }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const filteredGroups = useMemo(() => {
    if (!filterText.trim()) return typeGroups;
    const query = filterText.trim().toUpperCase();
    return typeGroups
      .map((g) => ({
        group: g.group,
        types: g.types.filter((t) => t.toUpperCase().includes(query)),
      }))
      .filter((g) => g.types.length > 0);
  }, [typeGroups, filterText]);

  return (
    <div className="relative w-full" ref={containerRef}>
      <button
        type="button"
        onClick={() => {
          setIsOpen(!isOpen);
          setFilterText('');
        }}
        className="w-full h-7 rounded bg-elevated hover:bg-elevated border border-border-strong hover:border-border-strong px-2.5 text-xs font-mono text-syntax-keyword flex items-center justify-between gap-1 transition-colors cursor-pointer select-none font-semibold"
        title="Select Data Type"
      >
        <span className="truncate">{value ? (value.includes('"') ? value : value.toLowerCase()) : 'select type'}</span>
        <ChevronDown
          className={`size-3 text-muted-foreground shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-primary' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="absolute left-0 top-full mt-1 w-64 max-h-72 overflow-y-auto rounded border border-border-strong bg-elevated shadow-2xl p-1 z-50 animate-in fade-in duration-100">
          <div className="p-1 pb-1.5 border-b border-border-strong sticky top-0 bg-elevated z-10">
            <input
              type="text"
              autoFocus
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Search type..."
              className="w-full h-6 px-2 text-label font-mono rounded bg-surface border border-border-strong text-foreground placeholder-muted-foreground focus:border-ring focus:outline-hidden"
              onClick={(e) => e.stopPropagation()}
            />
          </div>

          <div className="py-1">
            {filteredGroups.length === 0 ? (
              <div className="px-3 py-2 text-xs text-muted-foreground italic text-center">
                No matching type
              </div>
            ) : (
              filteredGroups.map((grp) => (
                <div key={grp.group} className="mb-1.5 last:mb-0">
                  <div className="px-2 py-0.5 text-2xs font-bold uppercase tracking-wider text-muted-foreground bg-surface rounded mb-0.5 select-none">
                    {grp.group}
                  </div>
                  <div className="space-y-0.5">
                    {grp.types.map((t) => {
                      const isSelected = t.toUpperCase() === value.toUpperCase();
                      return (
                        <div
                          key={t}
                          onClick={() => {
                            onChange(t);
                            setIsOpen(false);
                          }}
                          className={`flex items-center justify-between px-2 py-1 rounded text-xs font-mono cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-primary text-white font-bold'
                              : 'text-syntax-keyword hover:bg-hover hover:text-white'
                          }`}
                        >
                          <span>{t.includes('"') ? t : t.toLowerCase()}</span>
                          {isSelected && <Check className="size-3 text-white shrink-0" />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

