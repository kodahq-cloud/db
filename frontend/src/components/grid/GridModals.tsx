import React from 'react';
import {
  LuKey as Key,
  LuHash as Hash,
  LuCircleAlert as AlertCircle,
  LuArrowUpDown as ArrowUpDown,
  LuArrowDownAZ as ArrowDownAZ,
  LuArrowDownZA as ArrowDownZA,
  LuChevronUp as ChevronUp,
  LuChevronDown as ChevronDown,
  LuX as X,
  LuSnowflake as Snowflake,
  LuClock as Clock,
} from 'react-icons/lu';
import { ColumnHoverInfo, SortConfig, TtlModalState } from './gridTypes';

/* 1. Column Hover Metadata Popover Card */
export const ColumnHoverPopover: React.FC<{
  hoveredCol: ColumnHoverInfo;
  isRedis: boolean;
  isColumnEditable: (colName: string) => boolean;
}> = ({ hoveredCol, isRedis, isColumnEditable }) => (
  <div
    className="fixed z-50 pointer-events-none rounded-lg border border-border-strong bg-surface/95 backdrop-blur-md shadow-2xl p-3 text-xs font-sans min-w-[220px] max-w-[320px] animate-in fade-in zoom-in-95 duration-100"
    style={{ top: hoveredCol.y, left: hoveredCol.x }}
  >
    <div className="flex items-center justify-between gap-2 border-b border-border pb-2 mb-2">
      <div className="flex items-center gap-1.5 min-w-0">
        {hoveredCol.isPK ? (
          <Key className="size-3.5 text-warning fill-accent-amber/30 shrink-0" />
        ) : (
          <Hash className="size-3.5 text-muted-foreground shrink-0" />
        )}
        <span className="font-bold text-foreground truncate text-ui">{hoveredCol.col.name}</span>
      </div>
      {hoveredCol.isPK && (
        <span className="px-1.5 py-0.5 rounded text-2xs font-semibold bg-warning/15 border border-warning/30 text-warning font-mono shrink-0">
          PRIMARY KEY
        </span>
      )}
      {isRedis && !isColumnEditable(hoveredCol.col.name) && (
        <span className="px-1.5 py-0.5 rounded text-2xs font-semibold bg-elevated border border-border/60 text-muted-foreground font-mono shrink-0">
          READ ONLY
        </span>
      )}
      {isRedis && isColumnEditable(hoveredCol.col.name) && (
        <span className="px-1.5 py-0.5 rounded text-2xs font-semibold bg-success/15 border border-success/30 text-success font-mono shrink-0">
          EDITABLE
        </span>
      )}
    </div>

    <div className="space-y-1.5 text-label">
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground">Data Type:</span>
        <span className="font-mono font-medium text-primary uppercase bg-accent-blue-deep/40 px-1.5 py-0.5 rounded border border-accent-blue-deep/40">
          {hoveredCol.col.dataType || 'UNKNOWN'}
        </span>
      </div>

      {hoveredCol.details.size && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Length / Size:</span>
          <span className="font-mono text-foreground">{hoveredCol.details.size}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground">Nullable:</span>
        <span
          className={`font-mono text-2xs ${
            hoveredCol.col.isNullable ? 'text-muted-foreground' : 'text-accent-amber/90 font-semibold'
          }`}
        >
          {hoveredCol.col.isNullable ? 'YES (NULL)' : 'NO (NOT NULL)'}
        </span>
      </div>

      {isRedis && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Editable:</span>
          <span
            className={`font-mono text-2xs font-semibold px-1.5 py-0.5 rounded ${
              isColumnEditable(hoveredCol.col.name)
                ? 'bg-accent-emerald-deep/40 text-success border border-accent-emerald-deep/40'
                : 'bg-elevated/60 text-muted-foreground border border-neutral-tint/50'
            }`}
          >
            {isColumnEditable(hoveredCol.col.name)
              ? hoveredCol.col.name.toLowerCase() === 'ttl'
                ? 'YES (DOUBLE-CLICK TO UPDATE TTL)'
                : 'YES'
              : 'NO (DISABLED)'}
          </span>
        </div>
      )}

      {hoveredCol.col.isAutoIncrement && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Extra:</span>
          <span className="font-mono text-success text-2xs">
            {String(hoveredCol.col.defaultValue || '').toLowerCase().includes('nextval') ? 'serial / sequence' : 'identity / auto'}
          </span>
        </div>
      )}

      {hoveredCol.col.defaultValue !== undefined && hoveredCol.col.defaultValue !== '' && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Default:</span>
          <span className="font-mono text-muted-foreground truncate max-w-[150px]">{hoveredCol.col.defaultValue}</span>
        </div>
      )}

      {hoveredCol.col.comment && (
        <div className="mt-2 pt-2 border-t border-border">
          <div className="text-2xs font-semibold text-muted-foreground uppercase tracking-wider mb-0.5">
            Description
          </div>
          <div className="text-foreground text-label leading-relaxed italic">{hoveredCol.col.comment}</div>
        </div>
      )}
    </div>
  </div>
);

/* 2. Cancel Changes Confirmation Modal */
export const CancelChangesModal: React.FC<{
  stagedCount: number;
  onKeep: () => void;
  onDiscard: () => void;
}> = ({ stagedCount, onKeep, onDiscard }) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
    onClick={onKeep}
  >
    <div
      className="w-full max-w-md rounded-xl border border-border-strong bg-background p-5 shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col gap-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start gap-3.5">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-destructive/10 border border-accent-rose/25 text-destructive">
          <AlertCircle className="size-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Discard Staged Changes?</h3>
          <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
            There are <span className="font-semibold text-destructive font-mono">{stagedCount}</span> unsaved change(s). All pending row additions, edits, or deletions will be reverted to database values.
          </p>
          <p className="text-xs text-muted-foreground mt-1">Are you sure you want to discard these changes?</p>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
        <button
          type="button"
          onClick={onKeep}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border text-foreground hover:text-white text-xs font-medium transition-colors cursor-pointer"
        >
          <span>Keep Changes</span>
          <kbd className="text-2xs text-muted-foreground font-mono bg-background px-1 rounded border border-border">
            Esc
          </kbd>
        </button>
        <button
          type="button"
          autoFocus
          onClick={onDiscard}
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-accent-rose-strong hover:bg-accent-rose text-white text-xs font-semibold transition-colors cursor-pointer shadow-sm"
        >
          <span>Discard Changes</span>
          <kbd className="text-2xs text-destructive font-mono bg-accent-rose-strong/60 px-1 rounded">↵ Enter</kbd>
        </button>
      </div>
    </div>
  </div>
);

/* 3. All Sorted Columns Modal */
export const AllSortsModal: React.FC<{
  localSortConfigs: SortConfig[];
  onClose: () => void;
  onUpdateSorts: (next: SortConfig[]) => void;
  onClearAllSort: () => void;
}> = ({ localSortConfigs, onClose, onUpdateSorts, onClearAllSort }) => (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
  >
    <div className="w-full max-w-md rounded-xl border border-border-strong bg-surface shadow-2xl flex flex-col overflow-hidden text-foreground">
      <div className="flex items-center justify-between border-b border-border px-4 py-3 bg-elevated">
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-lg bg-primary-hover/10 text-primary">
            <ArrowUpDown className="size-4" />
          </div>
          <div>
            <h3 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <span>Order By Columns</span>
              <span className="px-1.5 py-0.2 rounded-full bg-primary/20 text-primary text-2xs font-mono font-bold">
                {localSortConfigs.length}
              </span>
            </h3>
            <p className="text-label text-muted-foreground">Adjust sorting priority and direction</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors cursor-pointer"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="max-h-72 overflow-y-auto p-3 space-y-2">
        {localSortConfigs.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">No active sorting</div>
        ) : (
          localSortConfigs.map((sc, idx) => (
            <div
              key={sc.column}
              className="flex items-center justify-between p-2 rounded-lg bg-background border border-border text-xs"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 border border-primary/40 text-primary font-mono text-2xs font-bold shrink-0">
                  #{idx + 1}
                </span>
                <span className="font-mono text-foreground font-medium truncate" title={sc.column}>
                  {sc.column}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0 ml-2">
                <button
                  type="button"
                  onClick={() => {
                    const nextDir: 'asc' | 'desc' = sc.direction === 'asc' ? 'desc' : 'asc';
                    onUpdateSorts(
                      localSortConfigs.map((s, i) => (i === idx ? { ...s, direction: nextDir } : s))
                    );
                  }}
                  className={`flex items-center justify-center size-6 rounded font-mono text-2xs font-bold transition-colors cursor-pointer border ${
                    sc.direction === 'asc'
                      ? 'bg-primary/20 text-primary-hover border-primary/40 hover:bg-primary/30'
                      : 'bg-accent-amber/20 text-warning border-warning/40 hover:bg-accent-amber/30'
                  }`}
                  title={`Click to toggle (${
                    sc.direction === 'asc' ? 'A → Z (ASC) to Z → A (DESC)' : 'Z → A (DESC) to A → Z (ASC)'
                  })`}
                >
                  {sc.direction === 'asc' ? (
                    <ArrowDownAZ className="size-4 stroke-[2]" />
                  ) : (
                    <ArrowDownZA className="size-4 stroke-[2]" />
                  )}
                </button>

                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => {
                    if (idx === 0) return;
                    const next = [...localSortConfigs];
                    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                    onUpdateSorts(next);
                  }}
                  className="p-1 rounded text-muted-foreground hover:text-white hover:bg-elevated disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                  title="Increase priority"
                >
                  <ChevronUp className="size-3.5" />
                </button>

                <button
                  type="button"
                  disabled={idx === localSortConfigs.length - 1}
                  onClick={() => {
                    if (idx === localSortConfigs.length - 1) return;
                    const next = [...localSortConfigs];
                    [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                    onUpdateSorts(next);
                  }}
                  className="p-1 rounded text-muted-foreground hover:text-white hover:bg-elevated disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                  title="Decrease priority"
                >
                  <ChevronDown className="size-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = localSortConfigs.filter((_, i) => i !== idx);
                    onUpdateSorts(next);
                    if (next.length === 0) onClose();
                  }}
                  className="p-1 rounded text-accent-rose hover:text-destructive hover:bg-accent-rose-deep/40 cursor-pointer ml-0.5"
                  title={`Remove ${sc.column} from sort`}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border px-4 py-2.5 bg-background">
        <button
          type="button"
          onClick={() => {
            onClearAllSort();
            onClose();
          }}
          className="px-2.5 py-1 rounded border border-accent-rose-deep/60 bg-destructive/15 text-destructive hover:bg-accent-rose-deep/50 hover:text-destructive text-xs font-medium cursor-pointer transition-colors"
        >
          Clear All Sorts
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1 rounded bg-elevated hover:bg-hover text-foreground text-xs font-medium cursor-pointer transition-colors"
        >
          Done
        </button>
      </div>
    </div>
  </div>
);

/* 4. All Frozen Columns Modal */
export const AllFrozenModal: React.FC<{
  frozenColumns: string[];
  onClose: () => void;
  onUpdateFrozen: (next: string[]) => void;
}> = ({ frozenColumns, onClose, onUpdateFrozen }) => (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
  >
    <div className="w-full max-w-md rounded-xl border border-border-strong bg-surface shadow-2xl flex flex-col overflow-hidden text-foreground">
      <div className="flex items-center justify-between border-b border-border px-4 py-3 bg-elevated">
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-lg bg-accent-cyan/10 text-accent-cyan">
            <Snowflake className="size-4" />
          </div>
          <div>
            <h3 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <span>Frozen Columns</span>
              <span className="px-1.5 py-0.2 rounded-full bg-accent-cyan/20 text-accent-cyan text-2xs font-mono font-bold">
                {frozenColumns.length}
              </span>
            </h3>
            <p className="text-label text-muted-foreground">Manage columns pinned to the left table edge</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors cursor-pointer"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="max-h-72 overflow-y-auto p-3 space-y-2">
        {frozenColumns.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">No frozen columns</div>
        ) : (
          frozenColumns.map((colName, idx) => (
            <div
              key={colName}
              className="flex items-center justify-between p-2 rounded-lg bg-background border border-border text-xs"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="flex items-center justify-center size-5 rounded-full bg-accent-cyan/20 border border-accent-cyan/40 text-accent-cyan font-mono text-2xs font-bold shrink-0">
                  #{idx + 1}
                </span>
                <span className="font-mono text-foreground font-medium truncate" title={colName}>
                  {colName}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0 ml-2">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => {
                    if (idx === 0) return;
                    const next = [...frozenColumns];
                    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                    onUpdateFrozen(next);
                  }}
                  className="p-1 rounded text-muted-foreground hover:text-white hover:bg-elevated disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                  title="Move left in freeze order"
                >
                  <ChevronUp className="size-3.5" />
                </button>

                <button
                  type="button"
                  disabled={idx === frozenColumns.length - 1}
                  onClick={() => {
                    if (idx === frozenColumns.length - 1) return;
                    const next = [...frozenColumns];
                    [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                    onUpdateFrozen(next);
                  }}
                  className="p-1 rounded text-muted-foreground hover:text-white hover:bg-elevated disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                  title="Move right in freeze order"
                >
                  <ChevronDown className="size-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = frozenColumns.filter((c) => c !== colName);
                    onUpdateFrozen(next);
                    if (next.length === 0) onClose();
                  }}
                  className="p-1 rounded text-accent-rose hover:text-destructive hover:bg-accent-rose-deep/40 cursor-pointer ml-0.5"
                  title={`Unfreeze ${colName}`}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border px-4 py-2.5 bg-background">
        <button
          type="button"
          onClick={() => {
            onUpdateFrozen([]);
            onClose();
          }}
          className="px-2.5 py-1 rounded border border-accent-rose-deep/60 bg-destructive/15 text-destructive hover:bg-accent-rose-deep/50 hover:text-destructive text-xs font-medium cursor-pointer transition-colors"
        >
          Unfreeze All
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1 rounded bg-elevated hover:bg-hover text-foreground text-xs font-medium cursor-pointer transition-colors"
        >
          Done
        </button>
      </div>
    </div>
  </div>
);

/* 5. Redis TTL Modal */
const TTL_PRESETS = [
  { label: '10s', amount: '10', unit: 's' as const },
  { label: '1m', amount: '1', unit: 'm' as const },
  { label: '10m', amount: '10', unit: 'm' as const },
  { label: '1h', amount: '1', unit: 'h' as const },
  { label: '1d', amount: '1', unit: 'd' as const },
  { label: '7d', amount: '7', unit: 'd' as const },
  { label: '30d', amount: '30', unit: 'd' as const },
];

export const RedisTtlModal: React.FC<{
  ttlModal: TtlModalState;
  ttlMode: 'persist' | 'custom';
  ttlAmount: string;
  ttlUnit: 's' | 'm' | 'h' | 'd';
  onClose: () => void;
  onChangeMode: (mode: 'persist' | 'custom') => void;
  onChangeAmount: (amount: string) => void;
  onChangeUnit: (unit: 's' | 'm' | 'h' | 'd') => void;
  onSave: (applyImmediately: boolean) => void;
}> = ({
  ttlModal,
  ttlMode,
  ttlAmount,
  ttlUnit,
  onClose,
  onChangeMode,
  onChangeAmount,
  onChangeUnit,
  onSave,
}) => (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
  >
    <div className="w-full max-w-md rounded-xl border border-border-strong bg-surface shadow-2xl flex flex-col overflow-hidden text-foreground">
      <div className="flex items-center justify-between border-b border-border px-4 py-3 bg-elevated">
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-lg bg-warning/15 text-warning">
            <Clock className="size-4" />
          </div>
          <div>
            <h3 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <span>Update Redis TTL (Time-To-Live)</span>
            </h3>
            <p className="text-label text-muted-foreground">Set key expiration time or make it persist</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="p-4 space-y-4">
        <div className="bg-surface-alt border border-border rounded-lg p-3 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground text-label uppercase tracking-wider font-semibold">Target Key</span>
            <span className="text-2xs text-muted-foreground font-mono">
              Current: <span className="text-foreground font-medium">{ttlModal.currentTtl}</span>
            </span>
          </div>
          <div className="font-mono text-xs font-semibold text-warning truncate">
            {ttlModal.keyName || '(Active Key)'}
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-label font-semibold text-muted-foreground uppercase tracking-wider">Expiration Mode</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onChangeMode('persist')}
              className={`flex flex-col items-start p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                ttlMode === 'persist'
                  ? 'border-success bg-accent-emerald-deep/20 text-white shadow-xs'
                  : 'border-border bg-background hover:bg-hover text-muted-foreground'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className={`size-2 rounded-full ${
                    ttlMode === 'persist' ? 'bg-accent-emerald ring-2 ring-accent-emerald/30' : 'bg-neutral-tint'
                  }`}
                />
                <span className="text-xs font-semibold text-foreground">Persist</span>
              </div>
              <span className="text-2xs text-muted-foreground mt-1">No TTL, never expires</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeMode('custom')}
              className={`flex flex-col items-start p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                ttlMode === 'custom'
                  ? 'border-accent-amber bg-accent-amber-deep/20 text-white shadow-xs'
                  : 'border-border bg-background hover:bg-hover text-muted-foreground'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className={`size-2 rounded-full ${
                    ttlMode === 'custom' ? 'bg-warning ring-2 ring-accent-amber/30' : 'bg-neutral-tint'
                  }`}
                />
                <span className="text-xs font-semibold text-foreground">Set Expiration</span>
              </div>
              <span className="text-2xs text-muted-foreground mt-1">Expire after duration</span>
            </button>
          </div>
        </div>

        {ttlMode === 'custom' && (
          <div className="space-y-2 animate-in fade-in duration-100">
            <label className="text-label font-semibold text-muted-foreground uppercase tracking-wider">Duration</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="1"
                autoFocus
                value={ttlAmount}
                onChange={(e) => onChangeAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSave(false);
                }}
                placeholder="e.g. 3600"
                className="flex-1 bg-surface-alt border border-border-strong focus:border-accent-amber px-3 py-1.5 text-xs text-white outline-hidden rounded-lg font-mono"
              />
              <select
                value={ttlUnit}
                onChange={(e) => onChangeUnit(e.target.value as 's' | 'm' | 'h' | 'd')}
                className="bg-surface-alt border border-border-strong focus:border-accent-amber px-2 py-1.5 text-xs text-white outline-hidden rounded-lg font-medium cursor-pointer"
              >
                <option value="s">Seconds (s)</option>
                <option value="m">Minutes (m)</option>
                <option value="h">Hours (h)</option>
                <option value="d">Days (d)</option>
              </select>
            </div>

            <div className="pt-1">
              <span className="text-2xs text-muted-foreground mb-1.5 block">Quick Presets:</span>
              <div className="flex flex-wrap gap-1.5">
                {TTL_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      onChangeMode('custom');
                      onChangeAmount(preset.amount);
                      onChangeUnit(preset.unit);
                    }}
                    className={`px-2 py-1 rounded text-label font-mono border transition-colors cursor-pointer ${
                      ttlAmount === preset.amount && ttlUnit === preset.unit
                        ? 'bg-warning/20 border-accent-amber/50 text-warning font-semibold'
                        : 'bg-surface-alt border-border text-muted-foreground hover:text-foreground hover:bg-hover'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="bg-surface-alt border border-border rounded-lg px-3 py-2 flex items-center justify-between text-label font-mono text-muted-foreground">
          <span className="text-muted-foreground text-2xs uppercase font-sans font-semibold">Command:</span>
          <span className="text-warning font-bold truncate">
            {ttlMode === 'persist'
              ? `PERSIST "${ttlModal.keyName || 'key'}"`
              : `EXPIRE "${ttlModal.keyName || 'key'}" ${
                  ttlUnit === 'd'
                    ? Number(ttlAmount || 1) * 86400
                    : ttlUnit === 'h'
                    ? Number(ttlAmount || 1) * 3600
                    : ttlUnit === 'm'
                    ? Number(ttlAmount || 1) * 60
                    : Number(ttlAmount || 1)
                }s`}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border px-4 py-3 bg-elevated">
        <span className="text-2xs text-muted-foreground">Staged until applied</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-border-strong bg-background hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(false)}
            className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-medium transition-colors cursor-pointer shadow-xs"
          >
            Stage Changes
          </button>
          <button
            type="button"
            onClick={() => onSave(true)}
            className="px-3 py-1.5 rounded-lg bg-warning hover:bg-warning text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs"
          >
            Apply Now
          </button>
        </div>
      </div>
    </div>
  </div>
);
