import React, { useState, useRef, useEffect } from 'react';
import {
  LuPlus as Plus,
  LuCopy as Copy,
  LuTrash2 as Trash2,
  LuCheck as Check,
  LuCode as Code,
  LuEye as Eye,
  LuX as X,
  LuBan as Ban,
  LuSearch as Search,
  LuFilter as Filter,
  LuKey as Key,
  LuHash as Hash,
  LuClock as Clock,
  LuFileText as FileText,
  LuArrowDownAZ as ArrowDownAZ,
  LuArrowDownZA as ArrowDownZA,
  LuShield as Shield,
  LuSlidersHorizontal as SlidersHorizontal,
} from 'react-icons/lu';
import { SortConfig, WhereSuggestionItem, isMac, modKey } from './gridTypes';

interface GridToolbarProps {
  gridBarBg: string;
  isReadOnly: boolean;
  isRedis: boolean;
  isQdrant?: boolean;
  isElasticsearch?: boolean;
  isMongo?: boolean;
  rawSql?: string;
  copiedRawSql: boolean;
  stagedCount: number;
  isTableTab: boolean;
  hasApplyWhere: boolean;
  showFinalToggle?: boolean;
  useFinal?: boolean;
  onToggleFinal?: () => void;
  whereContainerRef: React.RefObject<HTMLDivElement | null>;
  whereInputRef: React.RefObject<HTMLInputElement | null>;
  suggestionListRef: React.RefObject<HTMLDivElement | null>;
  whereInput: string;
  showWhereSuggestions: boolean;
  whereSuggestions: WhereSuggestionItem[];
  selectedSuggestionIndex: number;
  localSortConfigs: SortConfig[];
  frozenColumns: string[];
  maskSensitiveData?: boolean;
  onToggleMaskSensitiveData?: () => void;
  onOpenRedisAddKey: () => void;
  onOpenQdrantAddPoint?: () => void;
  onOpenESAddDocument?: () => void;
  onOpenMongoAddDocument?: () => void;
  onAddRow: () => void;
  onDeleteActiveRow: () => void;
  onCopyRawSql: () => void;
  onPreviewChanges: () => void;
  onCopyDml?: () => Promise<boolean | void> | void;
  onApplyChanges: () => void;
  onRequestCancelConfirm: () => void;
  onWhereInputChange: (value: string, cursorPos: number) => void;
  onWhereFocus: () => void;
  onWhereCursorChange: (cursorPos: number) => void;
  onWhereKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onClearWhere: () => void;
  onApplyWhereClick: () => void;
  onApplyWhereSuggestion: (item: WhereSuggestionItem) => void;
  onRemoveSortColumn: (colName: string) => void;
  onShowAllSorts: () => void;
  onClearAllSort: () => void;
  onToggleFreeze: (colName: string) => void;
  onShowAllFrozen: () => void;
  onClearAllFrozen: () => void;
}

export const GridToolbar: React.FC<GridToolbarProps> = ({
  gridBarBg,
  isReadOnly,
  isRedis,
  isQdrant = false,
  isElasticsearch = false,
  isMongo = false,
  rawSql,
  copiedRawSql,
  stagedCount,
  isTableTab,
  hasApplyWhere,
  showFinalToggle = false,
  useFinal = false,
  onToggleFinal,
  whereContainerRef,
  whereInputRef,
  suggestionListRef,
  whereInput,
  showWhereSuggestions,
  whereSuggestions,
  selectedSuggestionIndex,
  localSortConfigs,
  frozenColumns,
  maskSensitiveData = false,
  onToggleMaskSensitiveData,
  onOpenRedisAddKey,
  onOpenQdrantAddPoint,
  onOpenESAddDocument,
  onOpenMongoAddDocument,
  onAddRow,
  onDeleteActiveRow,
  onCopyRawSql,
  onPreviewChanges,
  onCopyDml,
  onApplyChanges,
  onRequestCancelConfirm,
  onWhereInputChange,
  onWhereFocus,
  onWhereCursorChange,
  onWhereKeyDown,
  onClearWhere,
  onApplyWhereClick,
  onApplyWhereSuggestion,
  onRemoveSortColumn,
  onShowAllSorts,
  onClearAllSort,
  onToggleFreeze,
  onShowAllFrozen,
  onClearAllFrozen,
}) => {
  const [copiedDml, setCopiedDml] = useState(false);
  const copyDmlTimerRef = useRef<number | null>(null);
  const [pillContextMenu, setPillContextMenu] = useState<{
    type: 'sort' | 'frozen';
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (copyDmlTimerRef.current !== null) {
        window.clearTimeout(copyDmlTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!pillContextMenu) return;
    const handleClose = () => setPillContextMenu(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPillContextMenu(null);
    };
    window.addEventListener('click', handleClose);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', handleClose);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pillContextMenu]);

  const handleCopyDmlClick = async () => {
    if (!onCopyDml) return;
    const result = await onCopyDml();
    if (result === false) return;
    setCopiedDml(true);
    if (copyDmlTimerRef.current !== null) {
      window.clearTimeout(copyDmlTimerRef.current);
    }
    copyDmlTimerRef.current = window.setTimeout(() => setCopiedDml(false), 2000);
  };

  return (
    <div className={`flex h-10 items-center justify-between border-b px-3 ${gridBarBg}`}>
      <div className="flex items-center gap-1.5 shrink-0">
        {isReadOnly && (
          <div
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-warning/15 border border-warning/40 text-warning font-bold font-mono text-2xs tracking-wider uppercase mr-1 select-none shadow-xs"
            title="This connection is configured as READ-ONLY. Modifying data or schema is disabled."
          >
            <Ban className="size-3.5 text-warning shrink-0" />
            <span>READ-ONLY</span>
          </div>
        )}

        {!isReadOnly && (
          <>
            {isRedis ? (
              <button
                type="button"
                onClick={onOpenRedisAddKey}
                className="flex h-7 items-center gap-1.5 px-2.5 rounded bg-accent-emerald-strong/20 hover:bg-accent-emerald-strong/30 text-success border border-success/30 text-xs font-semibold transition-colors cursor-pointer"
                title="Add New Redis Key"
              >
                <Plus className="size-3.5 text-success" />
                <span>Add Key</span>
              </button>
            ) : isQdrant && onOpenQdrantAddPoint ? (
              <button
                type="button"
                onClick={onOpenQdrantAddPoint}
                className="flex h-7 items-center gap-1.5 px-2.5 rounded bg-accent-emerald-strong/20 hover:bg-accent-emerald-strong/30 text-success border border-success/30 text-xs font-semibold transition-colors cursor-pointer"
                title="Add New Qdrant Point (Vector + JSON Payload)"
              >
                <Plus className="size-3.5 text-success" />
                <span>Add Point</span>
              </button>
            ) : isElasticsearch && onOpenESAddDocument ? (
              <button
                type="button"
                onClick={onOpenESAddDocument}
                className="flex h-7 items-center gap-1.5 px-2.5 rounded bg-accent-emerald-strong/20 hover:bg-accent-emerald-strong/30 text-success border border-success/30 text-xs font-semibold transition-colors cursor-pointer"
                title="Add New Elasticsearch Document (_source JSON)"
              >
                <Plus className="size-3.5 text-success" />
                <span>Add Document</span>
              </button>
            ) : isMongo && onOpenMongoAddDocument ? (
              <button
                type="button"
                onClick={onOpenMongoAddDocument}
                className="flex h-7 items-center gap-1.5 px-2.5 rounded bg-accent-emerald-strong/20 hover:bg-accent-emerald-strong/30 text-success border border-success/30 text-xs font-semibold transition-colors cursor-pointer"
                title="Insert New MongoDB Document(s)"
              >
                <Plus className="size-3.5 text-success" />
                <span>Add Document</span>
              </button>
            ) : (
              <button
                onClick={onAddRow}
                className="flex size-7 items-center justify-center rounded bg-elevated hover:bg-hover text-foreground transition-colors cursor-pointer"
                title={`Add New Row (${modKey}+I)`}
              >
                <Plus className="size-4 text-success" />
              </button>
            )}

            <button
              onClick={onDeleteActiveRow}
              className="flex size-7 items-center justify-center rounded bg-elevated hover:bg-hover text-foreground transition-colors cursor-pointer"
              title={`Delete Active Row (${isMac ? 'Cmd+Backspace' : 'Delete'})`}
            >
              <Trash2 className="size-3.5 text-destructive" />
            </button>
          </>
        )}

        {onToggleMaskSensitiveData && (
          <button
            type="button"
            onClick={onToggleMaskSensitiveData}
            className={`flex h-7 items-center gap-1 px-2 rounded text-label font-medium border transition-colors cursor-pointer select-none ${
              maskSensitiveData
                ? 'bg-warning/20 border-warning/40 text-warning'
                : 'bg-elevated hover:bg-hover border-border text-muted-foreground hover:text-foreground'
            }`}
            title="Mask Sensitive Data (PII / Screen-Share Safe)"
          >
            <Shield className={`size-3.5 ${maskSensitiveData ? 'text-warning' : 'text-muted-foreground'}`} />
            {maskSensitiveData && <span>Masked</span>}
          </button>
        )}

        {rawSql && (
          <button
            type="button"
            onClick={onCopyRawSql}
            className={`flex items-center gap-1.5 h-7 px-2.5 rounded font-sans text-xs transition-colors cursor-pointer select-none ${
              copiedRawSql
                ? 'bg-accent-emerald-strong/30 text-success border border-success/40'
                : 'bg-elevated hover:bg-hover text-foreground hover:text-white border border-border'
            }`}
            title={`Copy Raw Query to clipboard:\n${rawSql}`}
          >
            {copiedRawSql ? (
              <>
                <Check className="size-3.5 text-success" />
                <span className="text-label font-semibold text-success">
                  {isQdrant || isElasticsearch || isMongo ? 'Copied!' : 'Copied SQL!'}
                </span>
              </>
            ) : (
              <>
                <Code className="size-3.5 text-primary" />
                <span className="text-label font-medium">Copy Query</span>
              </>
            )}
          </button>
        )}

        {stagedCount > 0 && (
          <>
            <button
              onClick={onPreviewChanges}
              className="flex size-7 items-center justify-center rounded bg-primary/20 text-primary-hover hover:bg-primary/30 transition-colors cursor-pointer"
              title={
                isQdrant
                  ? 'Preview Qdrant REST Operations'
                  : isElasticsearch
                  ? 'Preview Elasticsearch REST Operations'
                  : isMongo
                  ? 'Preview MongoDB Operations'
                  : 'Preview SQL DML'
              }
            >
              <Eye className="size-4" />
            </button>

            {onCopyDml && (
              <button
                type="button"
                onClick={handleCopyDmlClick}
                className={`flex size-7 items-center justify-center rounded transition-colors cursor-pointer ${
                  copiedDml
                    ? 'bg-accent-emerald-strong/25 text-success'
                    : 'bg-primary/20 text-primary-hover hover:bg-primary/30'
                }`}
                title={
                  isQdrant
                    ? 'Copy Qdrant REST Operations'
                    : isElasticsearch
                    ? 'Copy Elasticsearch REST Operations'
                    : isMongo
                    ? 'Copy MongoDB Operations'
                    : 'Copy SQL DML'
                }
              >
                {copiedDml ? (
                  <Check className="size-3.5 text-success" />
                ) : (
                  <Copy className="size-3.5" />
                )}
              </button>
            )}

            <button
              onClick={onApplyChanges}
              className="relative flex size-7 items-center justify-center rounded bg-accent-emerald-strong hover:bg-success text-white transition-colors cursor-pointer shadow-sm"
              title={`Apply Changes (${stagedCount}) (${modKey}+S)`}
            >
              <Check className="size-4 stroke-[2.5]" />
              {stagedCount > 1 && (
                <span className="absolute -top-1 -right-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-accent-emerald text-3xs font-bold text-neutral-tint-deep px-0.5 pointer-events-none">
                  {stagedCount}
                </span>
              )}
            </button>

            <button
              onClick={onRequestCancelConfirm}
              className="flex size-7 items-center justify-center rounded bg-accent-rose-deep/40 border border-accent-rose-deep/60 hover:bg-accent-rose-deep/60 text-destructive hover:text-white transition-colors cursor-pointer"
              title="Revert Staged Changes (Esc)"
            >
              <X className="size-4 text-destructive" />
            </button>
          </>
        )}
      </div>

      {/* Toolbar Center & Right: SQL WHERE Filter (Full width) + Chips */}
      <div className="flex items-center gap-2.5 flex-1 min-w-0 ml-2.5">
        {(isTableTab || hasApplyWhere) && (
          <div ref={whereContainerRef} className="relative flex-1 min-w-[200px]">
            <div className="relative flex items-center">
              <div className="absolute left-2.5 flex items-center gap-1 pointer-events-none select-none">
                {isRedis ? (
                  <>
                    <Search className="size-3 text-warning" />
                    <span className="text-2xs font-mono font-bold text-warning uppercase tracking-wider">
                      MATCH
                    </span>
                  </>
                ) : isMongo ? (
                  <>
                    <Filter className="size-3 text-success" />
                    <span className="text-2xs font-mono font-bold text-success uppercase tracking-wider">
                      FILTER
                    </span>
                  </>
                ) : (
                  <>
                    <Filter className="size-3 text-primary" />
                    <span className="text-2xs font-mono font-bold text-primary uppercase tracking-wider">
                      WHERE
                    </span>
                  </>
                )}
              </div>
              <input
                ref={whereInputRef}
                type="text"
                data-where-input="true"
                placeholder={
                  isRedis
                    ? 'Redis pattern, e.g. user:* or *session* (Enter to scan)'
                    : isQdrant
                    ? `Qdrant filter, e.g. category = 'news' AND views >= 10 or {"must":[...]} (Enter)`
                    : isElasticsearch
                    ? `Elasticsearch filter, e.g. status = 'active' AND views >= 10 or {"term":...} (Enter)`
                    : isMongo
                    ? `MongoDB filter, e.g. {"status": "active"} or status = 'active' AND age >= 18 (Enter)`
                    : "condition, e.g. status = 'active' AND id > 10 (Enter to filter)"
                }
                value={whereInput}
                onChange={(e) =>
                  onWhereInputChange(e.target.value, e.target.selectionStart ?? e.target.value.length)
                }
                onFocus={onWhereFocus}
                onClick={(e) =>
                  onWhereCursorChange((e.target as HTMLInputElement).selectionStart ?? whereInput.length)
                }
                onKeyUp={(e) =>
                  onWhereCursorChange((e.target as HTMLInputElement).selectionStart ?? whereInput.length)
                }
                onKeyDown={onWhereKeyDown}
                className="h-7 w-full rounded bg-surface-alt pl-[68px] pr-14 text-label text-foreground font-mono border border-border focus:border-primary focus:bg-background focus:outline-hidden placeholder:text-neutral-tint shadow-inner"
              />

              <div className="absolute right-1.5 flex items-center gap-1">
                {whereInput && (
                  <button
                    type="button"
                    onClick={onClearWhere}
                    className="p-1 rounded text-muted-foreground hover:text-white hover:bg-elevated cursor-pointer"
                    title="Clear filter"
                  >
                    <X className="size-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onApplyWhereClick}
                  className="px-2 py-0.5 rounded bg-primary hover:bg-primary-hover text-white text-2xs font-medium font-sans cursor-pointer transition-colors shadow-xs"
                  title={isRedis ? 'Scan keys matching pattern (Enter)' : 'Apply WHERE condition (Enter)'}
                >
                  {isRedis ? 'Scan' : 'Filter'}
                </button>
              </div>
            </div>

            {showWhereSuggestions && whereSuggestions.length > 0 && (
              <div
                ref={suggestionListRef}
                className="absolute left-0 top-full mt-1 w-full max-h-56 overflow-y-auto rounded-md bg-background border border-border-strong shadow-2xl z-50 p-1 font-mono text-label"
              >
                <div className="px-2 py-1 text-3xs uppercase font-bold text-muted-foreground font-sans tracking-wider border-b border-border mb-1 flex items-center justify-between">
                  <span>Suggestions (Tab / Enter to select, Esc to close)</span>
                  <span className="text-muted-foreground/75">Ctrl+Space</span>
                </div>
                {whereSuggestions.map((item, sIdx) => {
                  const isSelected = sIdx === selectedSuggestionIndex;
                  return (
                    <div
                      key={item.id}
                      data-suggestion-index={sIdx}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onApplyWhereSuggestion(item);
                      }}
                      className={`flex items-center justify-between px-2 py-1 rounded cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-primary text-white font-medium'
                          : 'text-foreground hover:bg-elevated'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {item.type === 'column' ? (
                          item.isPK ? (
                            <Key className="size-3 text-warning shrink-0" />
                          ) : item.iconType === 'number' ? (
                            <Hash className="size-3 text-success shrink-0" />
                          ) : item.iconType === 'date' ? (
                            <Clock className="size-3 text-accent-cyan shrink-0" />
                          ) : (
                            <FileText className="size-3 text-primary shrink-0" />
                          )
                        ) : (
                          <span className="px-1 rounded bg-elevated text-3xs font-bold text-warning">
                            SQL
                          </span>
                        )}
                        <span className="truncate">{item.name}</span>
                      </div>
                      {item.dataType && (
                        <span
                          className={`text-2xs ml-2 shrink-0 ${
                            isSelected ? 'text-accent-blue-soft' : 'text-muted-foreground'
                          }`}
                        >
                          {item.dataType}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {(localSortConfigs.length > 0 || frozenColumns.length > 0 || (showFinalToggle && onToggleFinal)) && (
          <div className="flex items-center gap-2 shrink-0">
            {showFinalToggle && onToggleFinal && (
              <button
                type="button"
                onClick={onToggleFinal}
                className={`flex items-center gap-1 h-7 px-2 rounded text-label font-mono font-semibold border transition-colors cursor-pointer shrink-0 ${
                  useFinal
                    ? 'bg-warning/20 border-accent-amber/60 text-warning'
                    : 'bg-surface-alt border-border text-muted-foreground hover:text-foreground hover:border-border-strong'
                }`}
                title="Toggle ClickHouse FINAL modifier (deduplicate/collapse unmerged MergeTree parts at query time)"
              >
                <span>FINAL</span>
              </button>
            )}
            {localSortConfigs.length > 0 && (
              <div
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setPillContextMenu({ type: 'sort', x: e.clientX, y: e.clientY });
                }}
                className="flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-surface-alt border border-border-strong text-label font-mono select-none"
                title="Right-click to manage sorted columns"
              >
                <div className="flex items-center gap-1">
                  {localSortConfigs.slice(0, 2).map((sc, idx) => (
                    <span
                      key={sc.column}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-elevated border border-primary/30 text-2xs text-foreground"
                      title={`#${idx + 1} priority: ${sc.column} (${sc.direction.toUpperCase()})`}
                    >
                      <span className="flex items-center justify-center size-3 rounded-full bg-primary text-white text-3xs font-bold">
                        {idx + 1}
                      </span>
                      <span className="text-foreground font-medium">{sc.column}</span>
                      {sc.direction === 'asc' ? (
                        <ArrowDownAZ className="size-3.5 text-primary stroke-[2]" />
                      ) : (
                        <ArrowDownZA className="size-3.5 text-warning stroke-[2]" />
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveSortColumn(sc.column);
                        }}
                        className="text-muted-foreground hover:text-destructive cursor-pointer ml-0.5"
                        title={`Remove ${sc.column} from sort`}
                      >
                        <X className="size-2.5" />
                      </button>
                    </span>
                  ))}
                  {localSortConfigs.length > 2 && (
                    <button
                      type="button"
                      onClick={onShowAllSorts}
                      className="inline-flex items-center px-1.5 py-0.5 rounded bg-elevated hover:bg-hover border border-primary/40 text-2xs text-primary-hover font-mono font-bold cursor-pointer transition-colors"
                      title={`View all ${localSortConfigs.length} sorted columns (${localSortConfigs.length - 2} more)`}
                    >
                      ...
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClearAllSort}
                  className="p-0.5 rounded hover:bg-accent-rose-deep/40 text-accent-rose hover:text-destructive transition-colors cursor-pointer ml-0.5"
                  title="Clear all column sorting"
                >
                  <X className="size-3" />
                </button>
              </div>
            )}

            {frozenColumns.length > 0 && (
              <div
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setPillContextMenu({ type: 'frozen', x: e.clientX, y: e.clientY });
                }}
                className="flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-surface-alt border border-accent-cyan-deep/40 text-label font-mono select-none"
                title="Right-click to manage frozen columns"
              >
                <div className="flex items-center gap-1">
                  {frozenColumns.slice(0, 2).map((colName) => (
                    <span
                      key={colName}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-grid-info-bg border border-accent-cyan/30 text-2xs text-accent-cyan-soft"
                      title={`Frozen column: ${colName}`}
                    >
                      <span className="text-foreground font-medium">{colName}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFreeze(colName);
                        }}
                        className="text-muted-foreground hover:text-destructive cursor-pointer ml-0.5"
                        title={`Unfreeze ${colName}`}
                      >
                        <X className="size-2.5" />
                      </button>
                    </span>
                  ))}
                  {frozenColumns.length > 2 && (
                    <button
                      type="button"
                      onClick={onShowAllFrozen}
                      className="inline-flex items-center px-1.5 py-0.5 rounded bg-grid-info-bg hover:bg-grid-info-hover border border-accent-cyan/40 text-2xs text-accent-cyan-soft font-mono font-bold cursor-pointer transition-colors"
                      title={`View all ${frozenColumns.length} frozen columns (${frozenColumns.length - 2} more)`}
                    >
                      ...
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClearAllFrozen}
                  className="p-0.5 rounded hover:bg-accent-rose-deep/40 text-accent-rose hover:text-destructive transition-colors cursor-pointer ml-0.5"
                  title="Clear all column freezing"
                >
                  <X className="size-3" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {pillContextMenu && (
        <div
          style={{
            left: Math.min(pillContextMenu.x, window.innerWidth - 220),
            top: Math.min(pillContextMenu.y, window.innerHeight - 100),
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 min-w-[200px] rounded-lg border border-border-strong bg-surface p-1 text-xs shadow-2xl"
        >
          <button
            type="button"
            onClick={() => {
              const t = pillContextMenu.type;
              setPillContextMenu(null);
              if (t === 'sort') {
                onShowAllSorts();
              } else {
                onShowAllFrozen();
              }
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
          >
            <SlidersHorizontal className="size-3.5 text-primary group-hover:text-white shrink-0" />
            <span>
              {pillContextMenu.type === 'sort'
                ? `Manage Sort (${localSortConfigs.length})`
                : `Manage Frozen (${frozenColumns.length})`}
            </span>
          </button>
          <div className="my-1 border-t border-border" />
          <button
            type="button"
            onClick={() => {
              const t = pillContextMenu.type;
              setPillContextMenu(null);
              if (t === 'sort') {
                onClearAllSort();
              } else {
                onClearAllFrozen();
              }
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
          >
            <X className="size-3.5 text-destructive group-hover:text-white shrink-0" />
            <span>
              {pillContextMenu.type === 'sort' ? 'Clear All Sorting' : 'Unfreeze All Columns'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
