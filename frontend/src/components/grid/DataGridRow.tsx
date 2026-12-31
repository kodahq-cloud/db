import React from 'react';
import { LuExternalLink as ExternalLink } from 'react-icons/lu';
import { ColumnMeta, ForeignKeyMeta } from '../../types/domain';
import { StagedRowChange } from '../../stores/useGridEditStore';
import { GridCellEditor } from './GridCellEditor';
import { ROW_NUM_COL_WIDTH, VisualRow } from './gridTypes';
import { isSensitiveColumn, maskCellValue } from './piiMasker';
import { parseVectorPreview } from './gridFormatters';
import {
  isBlobColumnType,
  isHexBlobValue,
  hexByteLength,
  formatBlobSize,
} from '../modals/BlobViewerModal';

export interface DataGridRowProps {
  vr: VisualRow;
  columns: ColumnMeta[];
  visibleColIndices?: number[];
  leftColSpacerWidth?: number;
  rightColSpacerWidth?: number;
  colWidths: Record<string, number>;
  colInputTypes: Array<'date' | 'datetime-local' | 'time' | 'text'>;
  colEditableUpdate: boolean[];
  colEditableInsert: boolean[];
  frozenColumnSet: Set<string>;
  lastFrozenColName: string | null;
  frozenOffsets: Record<string, number>;
  isScrolledX: boolean;
  staged?: StagedRowChange;
  isRowInSelection: boolean;
  isFullRowSelected: boolean;
  /** Compact serialized selection signature for this row (e.g. "0:2,4:4") for React.memo diffing */
  rowSelectionSig: string;
  selectedColSet: Set<number>;
  editingColIndex: number | null;
  editVal: string;
  isFirstEditRenderRef: React.MutableRefObject<boolean>;
  isRedis: boolean;
  gridCellBorder: string;
  gridRowClass: string;
  onRowHeaderMouseDown: (e: React.MouseEvent, vIdx: number) => void;
  onRowHeaderMouseEnter: (vIdx: number) => void;
  onRowHeaderContextMenu: (e: React.MouseEvent, vIdx: number) => void;
  onCellMouseDown: (e: React.MouseEvent, vIdx: number, cIdx: number) => void;
  onCellMouseEnter: (vIdx: number, cIdx: number) => void;
  onCellContextMenu: (e: React.MouseEvent, vIdx: number, cIdx: number) => void;
  onStartEdit: (rowIndex: number, colIndex: number, currentVal: any) => void;
  onOpenTtlModal: (rowIndex: number, currentDisplayVal: any, isInsert: boolean) => void;
  onOpenBlobModal: (
    rowIndex: number,
    colIndex: number,
    currentDisplayVal: any,
    isInsert: boolean,
    isEditable: boolean
  ) => void;
  onEditValChange: (val: string) => void;
  onFinishEdit: () => void;
  onCancelEdit: () => void;
  onTabNextFromEditor: (vIdx: number, cIdx: number) => void;
  fkMapByCol?: Record<string, ForeignKeyMeta>;
  onForeignKeyJump?: (fk: ForeignKeyMeta, val: any) => void;
  maskSensitiveData?: boolean;
}

const DataGridRowInner: React.FC<DataGridRowProps> = ({
  vr,
  columns,
  visibleColIndices,
  leftColSpacerWidth = 0,
  rightColSpacerWidth = 0,
  colWidths,
  colInputTypes,
  colEditableUpdate,
  colEditableInsert,
  frozenColumnSet,
  lastFrozenColName,
  frozenOffsets,
  isScrolledX,
  staged,
  isRowInSelection,
  isFullRowSelected,
  selectedColSet,
  editingColIndex,
  editVal,
  isFirstEditRenderRef,
  isRedis,
  gridCellBorder,
  gridRowClass,
  onRowHeaderMouseDown,
  onRowHeaderMouseEnter,
  onRowHeaderContextMenu,
  onCellMouseDown,
  onCellMouseEnter,
  onCellContextMenu,
  onStartEdit,
  onOpenTtlModal,
  onOpenBlobModal,
  onEditValChange,
  onFinishEdit,
  onCancelEdit,
  onTabNextFromEditor,
  fkMapByCol,
  onForeignKeyJump,
  maskSensitiveData = false,
}) => {
  const vIdx = vr.vIdx;
  const colIndicesToRender = visibleColIndices ?? columns.map((_, idx) => idx);
  const firstScrollablePos =
    leftColSpacerWidth > 0
      ? colIndicesToRender.findIndex((cIdx) => !frozenColumnSet.has(columns[cIdx]?.name))
      : -1;

  if (!vr.isInsert) {
    const row = vr.rowData!;
    const globalRowIndex = vr.globalRowIndex!;
    const isDeleted = staged?.type === 'delete';

    let rowClass = gridRowClass;
    if (isDeleted) rowClass += ' bg-accent-rose-deep/20 text-muted-foreground line-through';

    return (
      <tr style={{ height: '28px' }} className={`${rowClass} group/row`}>
        <td
          onMouseDown={(e) => onRowHeaderMouseDown(e, vIdx)}
          onMouseEnter={() => onRowHeaderMouseEnter(vIdx)}
          onContextMenu={(e) => onRowHeaderContextMenu(e, vIdx)}
          className={`sticky left-0 z-10 px-2 py-1 text-center text-label tabular-nums border-r border-b border-b-border ${gridCellBorder} select-none cursor-pointer transition-colors ${
            isFullRowSelected
              ? 'bg-selection-cell text-white font-semibold'
              : isRowInSelection
              ? 'bg-selection-active text-primary-hover font-medium'
              : isDeleted
              ? 'bg-diff-del-bg text-accent-rose/70 line-through'
              : 'bg-background text-muted-foreground group-hover/row:bg-hover group-hover/row:text-foreground'
          } ${
            frozenColumnSet.size === 0 && isScrolledX
              ? 'border-r-2 border-r-zinc-600/60 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.45)]'
              : ''
          }`}
          style={{
            width: `${ROW_NUM_COL_WIDTH}px`,
            minWidth: `${ROW_NUM_COL_WIDTH}px`,
            maxWidth: `${ROW_NUM_COL_WIDTH}px`,
          }}
          title={`Row ${globalRowIndex + 1} (Click to select entire row)`}
        >
          {globalRowIndex + 1}
        </td>
        {colIndicesToRender.map((cIdx, pos) => {
          const col = columns[cIdx];
          if (!col) return null;
          const isSelected = selectedColSet.has(cIdx);
          const isEditing = editingColIndex === cIdx;
          const hasColChange = staged?.type === 'update' && staged.changes[col.name] !== undefined;
          const displayVal = hasColChange ? staged.changes[col.name] : row[cIdx];
          const colInputType = colInputTypes[cIdx];
          const isFrozen = frozenColumnSet.has(col.name);
          const isLastFrozen = col.name === lastFrozenColName;
          const stickyLeft = isFrozen ? frozenOffsets[col.name] : undefined;
          const w = colWidths[col.name] || 120;
          const isEditable = colEditableUpdate[cIdx];

          return (
            <React.Fragment key={col.name}>
              {pos === firstScrollablePos && (
                <td
                  aria-hidden="true"
                  style={{ width: `${leftColSpacerWidth}px`, minWidth: `${leftColSpacerWidth}px`, padding: 0, border: 0 }}
                />
              )}
              <td
              data-vidx={vIdx}
              data-cidx={cIdx}
              onMouseDown={(e) => onCellMouseDown(e, vIdx, cIdx)}
              onMouseEnter={() => onCellMouseEnter(vIdx, cIdx)}
              onContextMenu={(e) => onCellContextMenu(e, vIdx, cIdx)}
              onDoubleClick={() => {
                if (isHexBlobValue(displayVal, col.dataType, col.rawType) || isBlobColumnType(col.dataType, col.rawType)) {
                  onOpenBlobModal(globalRowIndex, cIdx, displayVal, false, isEditable);
                  return;
                }
                if (isEditable) {
                  if (isRedis && col.name.toLowerCase() === 'ttl') {
                    onOpenTtlModal(globalRowIndex, displayVal, false);
                    return;
                  }
                  onStartEdit(globalRowIndex, cIdx, displayVal);
                }
              }}
              className={`group/cell relative px-3 py-1 border-r border-b border-b-border ${gridCellBorder} truncate select-none transition-colors ${
                isFrozen
                  ? `sticky z-10 ${
                      isSelected
                        ? 'bg-selection-cell text-white font-medium'
                        : hasColChange
                        ? 'bg-selection-row-alt text-accent-blue-soft font-medium'
                        : isDeleted
                        ? 'bg-diff-del-bg text-muted-foreground line-through'
                        : !isEditable
                        ? 'bg-surface-alt text-muted-foreground/80 group-hover/row:bg-surface'
                        : 'bg-background group-hover/row:bg-hover'
                    }`
                  : isSelected
                  ? 'bg-selection-cell text-white font-medium'
                  : hasColChange
                  ? 'bg-accent-blue-deep/30 text-accent-blue-soft font-medium'
                  : !isEditable
                  ? 'bg-surface-alt/50 text-muted-foreground/80 group-hover/row:bg-surface'
                  : ''
              } ${!isEditable ? 'cursor-default' : 'cursor-text'} ${
                isLastFrozen && isScrolledX
                  ? 'border-r-2 border-r-cyan-500/50 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.5)]'
                  : ''
              }`}
              style={{
                width: `${w}px`,
                minWidth: `${w}px`,
                maxWidth: `${w}px`,
                ...(isFrozen && stickyLeft !== undefined ? { left: stickyLeft } : {}),
              }}
              title={
                isHexBlobValue(displayVal, col.dataType, col.rawType) || isBlobColumnType(col.dataType, col.rawType)
                  ? isEditable
                    ? 'Double-click to inspect / edit BLOB'
                    : 'Double-click to inspect / export BLOB'
                  : isEditable
                  ? isRedis && col.name.toLowerCase() === 'ttl'
                    ? 'Double-click to update TTL (Time-To-Live)'
                    : 'Click to select, type or double-click to edit'
                  : 'Read-only: this column cannot be edited'
              }
            >
              {isEditing ? (
                <GridCellEditor
                  colInputType={colInputType}
                  column={col}
                  editVal={editVal}
                  variant="update"
                  isFirstEditRenderRef={isFirstEditRenderRef}
                  onChange={onEditValChange}
                  onFinishEdit={onFinishEdit}
                  onCancelEdit={onCancelEdit}
                  onTabNext={() => onTabNextFromEditor(vIdx, cIdx)}
                />
              ) : displayVal === null || displayVal === undefined ? (
                <span className={isSelected ? 'text-accent-blue-soft/80 italic text-xs' : 'text-muted-foreground italic text-xs'}>
                  NULL
                </span>
              ) : maskSensitiveData && isSensitiveColumn(col.name) ? (
                <span className={isSelected ? 'text-warning font-mono' : 'text-accent-amber-soft/80 font-mono'}>
                  {maskCellValue(col.name, displayVal)}
                </span>
              ) : colInputType !== 'text' ? (
                String(displayVal).replace('T', ' ').replace(/Z$/, '')
              ) : isHexBlobValue(displayVal, col.dataType, col.rawType) ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-label">
                  <span
                    className={`px-1 py-0.2 rounded text-2xs font-semibold ${
                      isSelected
                        ? 'bg-accent-cyan/40 text-accent-cyan-soft'
                        : 'bg-accent-cyan/15 text-accent-cyan-soft border border-accent-cyan/30'
                    }`}
                  >
                    BLOB
                  </span>
                  <span className={isSelected ? 'text-accent-blue-soft' : 'text-foreground'}>
                    {formatBlobSize(hexByteLength(String(displayVal)))}
                  </span>
                </span>
              ) : (() => {
                const vec = parseVectorPreview(displayVal, col.dataType, col.rawType);
                if (vec) {
                  const badgeLabel =
                    vec.kind === 'sparse'
                      ? 'sparse'
                      : vec.kind === 'multi'
                      ? `${vec.dims}d multi`
                      : `${vec.dims}d`;
                  const badgeClass =
                    vec.kind === 'sparse'
                      ? isSelected
                        ? 'bg-accent-emerald/40 text-accent-emerald-soft'
                        : 'bg-success/15 text-success border border-success/30'
                      : isSelected
                      ? 'bg-primary-hover/40 text-accent-blue-soft'
                      : 'bg-accent-violet/15 text-accent-violet-soft border border-accent-violet/30';
                  return (
                    <span className="inline-flex items-center gap-1.5 font-mono text-label">
                      <span className={`px-1 py-0.2 rounded text-2xs font-semibold ${badgeClass}`}>
                        {badgeLabel}
                      </span>
                      <span className={isSelected ? 'text-accent-blue-soft' : 'text-foreground'}>
                        {vec.preview}
                      </span>
                    </span>
                  );
                }
                return String(displayVal);
              })()}
              {!isEditing &&
                fkMapByCol?.[col.name] &&
                onForeignKeyJump &&
                displayVal !== null &&
                displayVal !== undefined && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onForeignKeyJump(fkMapByCol[col.name], displayVal);
                    }}
                    className="opacity-0 group-hover/cell:opacity-100 absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded bg-elevated/90 hover:bg-primary text-primary hover:text-white border border-border-strong transition-all cursor-pointer"
                    title={`Jump to ${fkMapByCol[col.name].refTable}.${fkMapByCol[col.name].refColumn} = ${String(displayVal)}`}
                  >
                    <ExternalLink className="size-3" />
                  </button>
                )}
              </td>
            </React.Fragment>
          );
        })}
        {rightColSpacerWidth > 0 && (
          <td
            aria-hidden="true"
            style={{ width: `${rightColSpacerWidth}px`, minWidth: `${rightColSpacerWidth}px`, padding: 0, border: 0 }}
          />
        )}
        <td className="p-0 border-none pointer-events-none" />
      </tr>
    );
  }

  const change = vr.insertChange!;
  const rowClass =
    'border-b border-accent-emerald-deep/40 bg-accent-emerald-deep/25 hover:bg-accent-emerald-deep/35 border-l-4 border-l-emerald-500 transition-colors group/insert';

  return (
    <tr style={{ height: '28px' }} className={rowClass}>
      <td
        onMouseDown={(e) => onRowHeaderMouseDown(e, vIdx)}
        onMouseEnter={() => onRowHeaderMouseEnter(vIdx)}
        onContextMenu={(e) => onRowHeaderContextMenu(e, vIdx)}
        className={`sticky left-0 z-10 px-2 py-1 text-center text-label font-bold border-r border-b border-b-emerald-800/40 border-border select-none cursor-pointer transition-colors ${
          isFullRowSelected
            ? 'bg-selection-cell text-white'
            : isRowInSelection
            ? 'bg-selection-active text-primary-hover'
            : 'bg-diff-add-bg group-hover/insert:bg-elevated text-success'
        } ${
          frozenColumnSet.size === 0 && isScrolledX
            ? 'border-r-2 border-r-zinc-600/60 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.45)]'
            : ''
        }`}
        style={{
          width: `${ROW_NUM_COL_WIDTH}px`,
          minWidth: `${ROW_NUM_COL_WIDTH}px`,
          maxWidth: `${ROW_NUM_COL_WIDTH}px`,
        }}
        title="New row (Click to select entire row)"
      >
        +
      </td>
      {colIndicesToRender.map((cIdx, pos) => {
        const col = columns[cIdx];
        if (!col) return null;
        const isSelected = selectedColSet.has(cIdx);
        const isEditing = editingColIndex === cIdx;
        const colVal = change.changes[col.name];
        const isSet = colVal !== undefined;
        const displayVal = isSet ? colVal : col.defaultValue || null;
        const colInputType = colInputTypes[cIdx];
        const isFrozen = frozenColumnSet.has(col.name);
        const isLastFrozen = col.name === lastFrozenColName;
        const stickyLeft = isFrozen ? frozenOffsets[col.name] : undefined;
        const w = colWidths[col.name] || 120;
        const isInsEditable = colEditableInsert[cIdx];

        return (
          <React.Fragment key={col.name}>
            {pos === firstScrollablePos && (
              <td
                aria-hidden="true"
                style={{ width: `${leftColSpacerWidth}px`, minWidth: `${leftColSpacerWidth}px`, padding: 0, border: 0 }}
              />
            )}
            <td
            data-vidx={vIdx}
            data-cidx={cIdx}
            onMouseDown={(e) => onCellMouseDown(e, vIdx, cIdx)}
            onMouseEnter={() => onCellMouseEnter(vIdx, cIdx)}
            onContextMenu={(e) => onCellContextMenu(e, vIdx, cIdx)}
            onDoubleClick={() => {
              if (!isEditing && (isHexBlobValue(displayVal, col.dataType, col.rawType) || isBlobColumnType(col.dataType, col.rawType))) {
                onOpenBlobModal(change.rowIndex, cIdx, displayVal ?? null, true, isInsEditable);
                return;
              }
              if (!isEditing && isInsEditable) {
                if (isRedis && col.name.toLowerCase() === 'ttl') {
                  onOpenTtlModal(change.rowIndex, displayVal ?? '', true);
                  return;
                }
                onStartEdit(change.rowIndex, cIdx, displayVal ?? '');
              }
            }}
            className={`px-3 py-1 border-r border-b border-b-emerald-800/40 border-border truncate select-none transition-colors ${
              isFrozen
                ? `sticky z-10 ${
                    isSelected
                      ? 'bg-selection-cell text-white font-medium'
                      : isSet
                      ? 'bg-diff-add-strong text-accent-emerald-soft font-medium'
                      : !isInsEditable
                      ? 'bg-surface-alt text-muted-foreground'
                      : 'bg-diff-add-bg group-hover/insert:bg-elevated text-muted-foreground'
                  }`
                : isSelected
                ? 'bg-selection-cell text-white font-medium'
                : isSet
                ? 'bg-accent-emerald-deep/40 text-accent-emerald-soft font-medium'
                : !isInsEditable
                ? 'bg-surface-alt/60 text-muted-foreground'
                : 'text-muted-foreground'
            } ${!isInsEditable ? 'cursor-default' : 'cursor-text'} ${
              isLastFrozen && isScrolledX
                ? 'border-r-2 border-r-cyan-500/50 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.5)]'
                : ''
            }`}
            style={{
              width: `${w}px`,
              minWidth: `${w}px`,
              maxWidth: `${w}px`,
              ...(isFrozen && stickyLeft !== undefined ? { left: stickyLeft } : {}),
            }}
            title={
              isInsEditable
                ? 'Click to select, type or double-click to edit'
                : 'Read-only: generated or calculated metadata'
            }
          >
            {isEditing ? (
              <GridCellEditor
                colInputType={colInputType}
                column={col}
                editVal={editVal}
                variant="insert"
                isFirstEditRenderRef={isFirstEditRenderRef}
                onChange={onEditValChange}
                onFinishEdit={onFinishEdit}
                onCancelEdit={onCancelEdit}
                onTabNext={() => onTabNextFromEditor(vIdx, cIdx)}
              />
            ) : displayVal === null || displayVal === undefined || displayVal === '' ? (
              <span className={isSelected ? 'text-accent-blue-soft/80 italic' : 'text-muted-foreground/75 italic'}>
                {col.isAutoIncrement ? '(Auto)' : 'NULL'}
              </span>
            ) : colInputType !== 'text' ? (
              String(displayVal).replace('T', ' ').replace(/Z$/, '')
            ) : isHexBlobValue(displayVal, col.dataType, col.rawType) ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-label">
                <span
                  className={`px-1 py-0.2 rounded text-2xs font-semibold ${
                    isSelected
                      ? 'bg-accent-cyan/40 text-accent-cyan-soft'
                      : 'bg-accent-cyan/15 text-accent-cyan-soft border border-accent-cyan/30'
                  }`}
                >
                  BLOB
                </span>
                <span className={isSelected ? 'text-accent-blue-soft' : 'text-foreground'}>
                  {formatBlobSize(hexByteLength(String(displayVal)))}
                </span>
              </span>
            ) : (
              String(displayVal)
            )}
            </td>
          </React.Fragment>
        );
      })}
      {rightColSpacerWidth > 0 && (
        <td
          aria-hidden="true"
          style={{ width: `${rightColSpacerWidth}px`, minWidth: `${rightColSpacerWidth}px`, padding: 0, border: 0 }}
        />
      )}
      <td className="p-0 border-none pointer-events-none" />
    </tr>
  );
};

export const DataGridRow = React.memo(DataGridRowInner, (prev, next) => {
  if (
    prev.vr !== next.vr ||
    prev.staged !== next.staged ||
    prev.isRowInSelection !== next.isRowInSelection ||
    prev.isFullRowSelected !== next.isFullRowSelected ||
    prev.rowSelectionSig !== next.rowSelectionSig ||
    prev.editingColIndex !== next.editingColIndex ||
    (next.editingColIndex !== null && prev.editVal !== next.editVal) ||
    prev.isScrolledX !== next.isScrolledX ||
    prev.colWidths !== next.colWidths ||
    prev.frozenOffsets !== next.frozenOffsets ||
    prev.lastFrozenColName !== next.lastFrozenColName ||
    prev.columns !== next.columns ||
    prev.visibleColIndices !== next.visibleColIndices ||
    prev.leftColSpacerWidth !== next.leftColSpacerWidth ||
    prev.rightColSpacerWidth !== next.rightColSpacerWidth ||
    prev.gridRowClass !== next.gridRowClass ||
    prev.fkMapByCol !== next.fkMapByCol
  ) {
    return false;
  }
  return true;
});
