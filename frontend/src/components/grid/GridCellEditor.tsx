import React from 'react';
import { ColumnMeta } from '../../types/domain';

interface GridCellEditorProps {
  colInputType: 'date' | 'datetime-local' | 'time' | 'text';
  column?: ColumnMeta;
  editVal: string;
  variant: 'update' | 'insert';
  isFirstEditRenderRef: React.MutableRefObject<boolean>;
  onChange: (val: string) => void;
  onFinishEdit: () => void;
  onCancelEdit: () => void;
  onTabNext: () => void;
}

function unwrapColumnType(type?: string): string {
  let t = (type || '').toLowerCase().trim();
  while (t.startsWith('nullable(') && t.endsWith(')')) {
    t = t.slice('nullable('.length, -1).trim();
  }
  while (t.startsWith('lowcardinality(') && t.endsWith(')')) {
    t = t.slice('lowcardinality('.length, -1).trim();
  }
  return t;
}

export function isBooleanColumn(column?: ColumnMeta): boolean {
  if (!column) return false;
  const raw = unwrapColumnType(column.rawType);
  const dt = unwrapColumnType(column.dataType);
  const boolNames = new Set(['bool', 'boolean', 'pg_catalog.bool', 'tinyint(1)']);
  return boolNames.has(raw) || boolNames.has(dt);
}

export function isBitOneColumn(column?: ColumnMeta): boolean {
  if (!column) return false;
  const raw = unwrapColumnType(column.rawType);
  const dt = unwrapColumnType(column.dataType);
  return raw === 'bit(1)' || dt === 'bit(1)';
}

export function isDropdownColumn(column?: ColumnMeta): boolean {
  if (!column) return false;
  const enumValues = column.enumValues?.filter(Boolean) || [];
  const dataTypeLower = (column.dataType || '').toLowerCase().trim();
  const isSetType = dataTypeLower.startsWith('set(');
  return (!isSetType && enumValues.length > 0) || isBooleanColumn(column) || isBitOneColumn(column);
}

export function normalizeBooleanValue(val: unknown, isNullable?: boolean): string {
  if (val === null || val === undefined || val === '') {
    return isNullable ? '' : 'true';
  }
  const s = String(val).toLowerCase().trim();
  if (s === 't' || s === 'true' || s === '1') return 'true';
  if (s === 'f' || s === 'false' || s === '0') return 'false';
  return isNullable ? '' : 'true';
}

export const GridCellEditor: React.FC<GridCellEditorProps> = ({
  colInputType,
  column,
  editVal,
  variant,
  isFirstEditRenderRef,
  onChange,
  onFinishEdit,
  onCancelEdit,
  onTabNext,
}) => {
  const variantClasses =
    variant === 'insert'
      ? 'bg-[var(--koda-surface-alt)] border-emerald-500 font-mono text-xs shadow-inner'
      : 'bg-[var(--koda-surface-alt)] border-[var(--koda-accent)]';

  const enumValues = column?.enumValues?.filter(Boolean) || [];
  const dataTypeLower = (column?.dataType || '').toLowerCase().trim();
  const isSetType = dataTypeLower.startsWith('set(');
  const isBoolean = isBooleanColumn(column);
  const isBitOne = isBitOneColumn(column);

  if ((!isSetType && enumValues.length > 0) || isBoolean || isBitOne) {
    const options =
      !isSetType && enumValues.length > 0
        ? enumValues
        : isBitOne
        ? ['1', '0']
        : ['true', 'false'];
    const rawNormalized = isBoolean
      ? normalizeBooleanValue(editVal, column?.isNullable)
      : editVal;
    const normalizedVal =
      options.includes(rawNormalized) || (column?.isNullable && rawNormalized === '')
        ? rawNormalized
        : options[0];
    return (
      <select
        autoFocus
        value={normalizedVal}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onBlur={onFinishEdit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onFinishEdit();
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancelEdit();
          }
          if (e.key === 'Tab') {
            e.preventDefault();
            onTabNext();
          }
        }}
        className={`w-full border px-1 py-0.5 text-white outline-none rounded cursor-pointer ${variantClasses}`}
      >
        {column?.isNullable && <option value="">NULL</option>}
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      type={colInputType === 'text' ? 'text' : colInputType}
      step={colInputType === 'datetime-local' || colInputType === 'time' ? '1' : undefined}
      autoFocus
      ref={(el) => {
        if (el && isFirstEditRenderRef.current) {
          isFirstEditRenderRef.current = false;
          if (colInputType !== 'text') {
            try {
              el?.showPicker?.();
            } catch {}
          } else {
            try {
              const len = el.value.length;
              el.setSelectionRange(len, len);
            } catch {}
          }
        }
      }}
      value={editVal}
      onMouseDown={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onFinishEdit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onFinishEdit();
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onCancelEdit();
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          onTabNext();
        }
      }}
      className={`[color-scheme:dark] w-full border px-1 py-0.5 text-white outline-none rounded ${variantClasses} ${
        colInputType !== 'text' ? 'cursor-pointer' : ''
      }`}
    />
  );
};
