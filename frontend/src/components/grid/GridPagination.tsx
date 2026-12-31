import React from 'react';
import {
  LuChevronLeft as ChevronLeft,
  LuChevronRight as ChevronRight,
  LuChevronsLeft as ChevronsLeft,
  LuChevronsRight as ChevronsRight,
  LuChevronDown as ChevronDown,
  LuRefreshCw as RefreshCw,
  LuCheck as Check,
} from 'react-icons/lu';
import { APP_DEFAULTS } from '../../config/defaults';

interface GridPaginationProps {
  currentPage: number;
  totalPages: number;
  startRow: number;
  endRow: number;
  effectiveTotal: number;
  isExactTotalKnown: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  isLoadingPrevious: boolean;
  isCountingTotal: boolean;
  hasCountRows: boolean;
  localPageSize: number;
  globalDefaultPageSize: number;
  isPageSizeOpen: boolean;
  pageSizeMenuRef: React.RefObject<HTMLDivElement | null>;
  onTogglePageSizeMenu: () => void;
  onClosePageSizeMenu: () => void;
  onNavigatePage: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  onCountRows: () => void;
  onLastPage: () => void;
}

export const GridPagination: React.FC<GridPaginationProps> = ({
  currentPage,
  totalPages,
  startRow,
  endRow,
  effectiveTotal,
  isExactTotalKnown,
  hasMore,
  isLoadingMore,
  isLoadingPrevious,
  isCountingTotal,
  hasCountRows,
  localPageSize,
  globalDefaultPageSize,
  isPageSizeOpen,
  pageSizeMenuRef,
  onTogglePageSizeMenu,
  onClosePageSizeMenu,
  onNavigatePage,
  onPageSizeChange,
  onCountRows,
  onLastPage,
}) => {
  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 rounded-lg border border-border-strong bg-elevated/95 backdrop-blur-md px-2 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.55)] text-xs text-foreground select-none">
      <button
        type="button"
        onClick={() => onNavigatePage(1)}
        disabled={currentPage <= 1 || isLoadingMore}
        className="p-1 rounded text-muted-foreground hover:text-white hover:bg-hover disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
        title="First Page"
      >
        <ChevronsLeft className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onNavigatePage(currentPage - 1)}
        disabled={currentPage <= 1 || isLoadingMore}
        className="p-1 rounded text-muted-foreground hover:text-white hover:bg-hover disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
        title="Previous Page"
      >
        <ChevronLeft className="size-3.5" />
      </button>

      <div className="flex items-center gap-1.5 px-1.5 text-label font-mono tabular-nums">
        <div className="relative" ref={pageSizeMenuRef}>
          <button
            type="button"
            onClick={onTogglePageSizeMenu}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-hover text-foreground font-medium transition-colors cursor-pointer"
            title="Select rows per page"
          >
            <span>
              {startRow}-{endRow}
            </span>
            <ChevronDown
              className={`size-3 text-muted-foreground transition-transform duration-150 ${
                isPageSizeOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isPageSizeOpen && (
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 min-w-[120px] rounded-md border border-border-strong bg-surface shadow-2xl p-1 z-50 animate-in fade-in zoom-in-95 duration-100">
              <div className="px-2 py-1 text-2xs font-sans font-semibold uppercase tracking-wider text-muted-foreground border-b border-border mb-1">
                Rows per page
              </div>
              {Array.from(new Set([...APP_DEFAULTS.pageSizeOptions, globalDefaultPageSize, localPageSize]))
                .sort((a, b) => a - b)
                .map((size) => {
                  const isSelected = size === localPageSize;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => {
                        onPageSizeChange(size);
                        onClosePageSizeMenu();
                      }}
                      className={`flex w-full items-center justify-between px-2.5 py-1.5 rounded cursor-pointer text-xs font-mono transition-colors ${
                        isSelected
                          ? 'bg-primary text-white font-bold'
                          : 'text-foreground hover:bg-hover hover:text-white'
                      }`}
                    >
                      <span>{size}</span>
                      {isSelected && <Check className="size-3.5 text-white shrink-0 ml-2" />}
                    </button>
                  );
                })}
            </div>
          )}
        </div>

        <span className="font-sans text-muted-foreground">of</span>
        {isExactTotalKnown ? (
          <span className="text-foreground font-medium">{effectiveTotal}</span>
        ) : (
          <button
            type="button"
            onClick={onCountRows}
            disabled={isCountingTotal || !hasCountRows}
            className={`font-medium transition-colors ${
              hasCountRows
                ? 'text-foreground hover:text-primary underline decoration-dotted decoration-neutral-tint hover:decoration-accent-blue underline-offset-2 cursor-pointer'
                : 'text-foreground cursor-default'
            }`}
            title={hasCountRows ? 'Click to count total rows' : undefined}
          >
            {isCountingTotal ? (
              <span className="inline-flex items-center gap-1 text-primary">
                <RefreshCw className="size-3 animate-spin" />
                <span>{effectiveTotal}+</span>
              </span>
            ) : (
              `${effectiveTotal}+`
            )}
          </button>
        )}
        {(isLoadingMore || isLoadingPrevious) && (
          <RefreshCw className="size-3 animate-spin text-primary ml-0.5" />
        )}
      </div>

      <button
        type="button"
        onClick={() => onNavigatePage(currentPage + 1)}
        disabled={(isExactTotalKnown ? currentPage >= totalPages : !hasMore) || isLoadingMore}
        className="p-1 rounded text-muted-foreground hover:text-white hover:bg-hover disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
        title="Next Page"
      >
        <ChevronRight className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={onLastPage}
        disabled={
          (isExactTotalKnown ? currentPage >= totalPages : !hasMore || !hasCountRows) ||
          isLoadingMore ||
          isCountingTotal
        }
        className="p-1 rounded text-muted-foreground hover:text-white hover:bg-hover disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
        title={isExactTotalKnown ? `Last Page (${totalPages})` : 'Last Page (counts total rows first)'}
      >
        <ChevronsRight className="size-3.5" />
      </button>
    </div>
  );
};
