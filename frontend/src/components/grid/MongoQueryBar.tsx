import React, { useState } from 'react';
import { LuPlay as Play, LuSparkles as Sparkles, LuSlidersHorizontal as SlidersHorizontal, LuX as X } from 'react-icons/lu';

interface MongoQueryBarProps {
  collectionName: string;
  filter: string;
  onFilterChange: (next: string) => void;
  onApplyFilter: (filterStr: string, sortStr?: string, projectStr?: string) => void;
  onOpenExplain?: (mql: string) => void;
}

export const MongoQueryBar: React.FC<MongoQueryBarProps> = ({
  collectionName,
  filter,
  onFilterChange,
  onApplyFilter,
  onOpenExplain,
}) => {
  const [showOptions, setShowOptions] = useState(false);
  const [sortStr, setSortStr] = useState('');
  const [projectStr, setProjectStr] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  const validateDoc = (raw: string, label: string): boolean => {
    const t = raw.trim();
    if (!t) return true;
    if (!t.startsWith('{') || !t.endsWith('}')) {
      setJsonError(`${label} must be a JSON object { ... }`);
      return false;
    }
    return true;
  };

  const handleFind = () => {
    setJsonError(null);
    if (!validateDoc(filter, 'Filter')) return;
    if (showOptions) {
      if (!validateDoc(sortStr, 'Sort')) return;
      if (!validateDoc(projectStr, 'Project')) return;
    }
    onApplyFilter(filter, sortStr, projectStr);
  };

  const handleExplain = () => {
    if (!onOpenExplain) return;
    const f = filter.trim() || '{}';
    const p = projectStr.trim() ? `, ${projectStr.trim()}` : '';
    const s = sortStr.trim() ? `.sort(${sortStr.trim()})` : '';
    onOpenExplain(`db.getCollection(${JSON.stringify(collectionName)}).find(${f}${p})${s}.explain("executionStats");`);
  };

  return (
    <div className="border-b border-border bg-surface px-3 py-1.5 space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="text-2xs font-mono font-semibold px-1.5 py-0.5 rounded bg-success/15 text-success border border-success/30 shrink-0">
          FILTER
        </span>
        <input
          type="text"
          value={filter}
          onChange={(e) => {
            onFilterChange(e.target.value);
            if (jsonError) setJsonError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleFind();
            }
          }}
          placeholder='{ "status": "active", "age": { "$gte": 18 } }'
          className="flex-1 bg-surface-alt border border-border focus:border-accent-emerald/60 rounded px-2.5 py-1 text-xs font-mono text-foreground placeholder-neutral-tint outline-hidden"
        />
        {filter.trim() && (
          <button
            type="button"
            onClick={() => {
              onFilterChange('');
              onApplyFilter('', sortStr, projectStr);
            }}
            className="p-1 rounded hover:bg-elevated text-muted-foreground hover:text-foreground cursor-pointer"
            title="Clear Filter"
          >
            <X className="size-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowOptions((p) => !p)}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-label border transition-colors cursor-pointer ${
            showOptions
              ? 'bg-success/15 border-success/40 text-success'
              : 'bg-elevated border-border text-muted-foreground hover:text-foreground'
          }`}
          title="Toggle Project & Sort options"
        >
          <SlidersHorizontal className="size-3" />
          Options
        </button>
        {onOpenExplain && (
          <button
            type="button"
            onClick={handleExplain}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-label bg-elevated hover:bg-hover border border-border text-warning cursor-pointer"
            title="Run .explain('executionStats') in Query Console"
          >
            <Sparkles className="size-3" />
            Explain
          </button>
        )}
        <button
          type="button"
          onClick={handleFind}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-label font-medium bg-accent-emerald-strong hover:bg-success text-white cursor-pointer"
        >
          <Play className="size-3" />
          Find
        </button>
      </div>

      {showOptions && (
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <div className="flex items-center gap-1.5">
            <span className="text-2xs font-mono text-muted-foreground w-14 shrink-0">PROJECT</span>
            <input
              type="text"
              value={projectStr}
              onChange={(e) => setProjectStr(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleFind()}
              placeholder='{ "name": 1, "email": 1 }'
              className="flex-1 bg-surface-alt border border-border focus:border-accent-emerald/60 rounded px-2 py-1 text-xs font-mono text-foreground placeholder-neutral-tint outline-hidden"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-2xs font-mono text-muted-foreground w-10 shrink-0">SORT</span>
            <input
              type="text"
              value={sortStr}
              onChange={(e) => setSortStr(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleFind()}
              placeholder='{ "createdAt": -1 }'
              className="flex-1 bg-surface-alt border border-border focus:border-accent-emerald/60 rounded px-2 py-1 text-xs font-mono text-foreground placeholder-neutral-tint outline-hidden"
            />
          </div>
        </div>
      )}

      {jsonError && <div className="text-label text-destructive font-mono">{jsonError}</div>}
    </div>
  );
};
