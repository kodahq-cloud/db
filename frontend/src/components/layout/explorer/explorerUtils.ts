import { quoteSqlIdentifier } from '../../../utils/sqlIdentifier';
import {
  ConnectionConfig,
  ConnectionFolder,
  ObjectSummary,
  TableGroup,
} from '../../../types/domain';

export interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  type: 'connection' | 'folder' | 'database' | 'schema' | 'table' | 'table-group' | 'empty';
  connection?: ConnectionConfig;
  folder?: ConnectionFolder;
  database?: string;
  schema?: string;
  table?: ObjectSummary;
  tableGroup?: TableGroup;
}

export const FOLDER_COLORS = [
  { label: 'Blue', value: '#3b82f6' },
  { label: 'Emerald', value: '#10b981' },
  { label: 'Amber', value: '#f59e0b' },
  { label: 'Purple', value: '#a855f7' },
  { label: 'Rose', value: '#f43f5e' },
  { label: 'Cyan', value: '#06b6d4' },
  { label: 'Zinc', value: '#71717a' },
];

export const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPod|iPhone|iPad/.test(navigator.userAgent || navigator.platform);

export function withConnTimeout<T>(
  promise: Promise<T>,
  ms = 12000,
  msg = 'Connection timed out'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(msg)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export const qMy = (name: string) => quoteSqlIdentifier('mysql', name);
export const qMs = (name: string) => quoteSqlIdentifier('mssql', name);

// Reads the routine kind from the structured field, falling back to the legacy "[PROCEDURE] text"
// comment that older drivers send. Returns '' when the kind is unknown.
export const getRoutineKind = (
  routineType?: string,
  comment?: string
): 'FUNCTION' | 'PROCEDURE' | '' => {
  const t = (routineType || '').toUpperCase();
  if (t === 'FUNCTION' || t === 'PROCEDURE') return t;
  const c = (comment || '').toUpperCase();
  if (c.startsWith('[FUNCTION]')) return 'FUNCTION';
  if (c.startsWith('[PROCEDURE]')) return 'PROCEDURE';
  return '';
};
