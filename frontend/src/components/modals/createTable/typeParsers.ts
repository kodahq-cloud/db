import {
  ColumnMeta,
  CheckConstraintMeta,
  ForeignKeyMeta,
  TriggerMeta,
} from '../../../types/domain';
import { quoteSqlIdentifier } from '../../../utils/sqlIdentifier';
import {
  buildSqliteCreateTableStatement,
  buildSqliteIndexStatements,
  buildSqliteTableRebuildPlan,
  buildSqliteTableRebuildSql,
  buildSqliteTriggerStatements,
  formatSqliteDefault,
  sqliteQuoteIdentifier,
} from '../../../utils/sqliteSql';
import { detectPgVectorColumnKind, getOpclassFor, getMaxIndexDimsForKind } from '../../../utils/pgvector';
import {
  IndexMeta,
  PartitionMeta,
  ProjectionMeta,
} from '../../../../bindings/github.com/kodahq-cloud/db/internal/driver/models';
import type {
  ColumnDefinition,
  IndexColumnConfig,
  IndexDefinition,
  PartitionDefinition,
  ProjectionDefinition,
  CheckConstraintDefinition,
  ForeignKeyDefinition,
  TriggerDefinition,
} from '../CreateTableModal';

export const qMy = (name: string) => quoteSqlIdentifier('mysql', name);
export const qMs = (name: string) => quoteSqlIdentifier('mssql', name);
export const qOr = (name: string) => quoteSqlIdentifier('oracle', name);

export function fkColumnLists(fk: ForeignKeyDefinition): { cols: string[]; refs: string[] } {
  const first = fk.columnName.trim();
  const firstRef = fk.refColumn.trim();
  if (fk.columns && fk.columns.length > 1 && fk.columns[0] === first && fk.refColumns?.[0] === firstRef) {
    return { cols: fk.columns, refs: fk.refColumns };
  }
  return { cols: [first], refs: [firstRef] };
}

export function formatPgDefaultExpr(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (
    upper === 'CURRENT_TIMESTAMP' ||
    upper === 'CURRENT_DATE' ||
    upper === 'CURRENT_TIME' ||
    upper === 'LOCALTIMESTAMP' ||
    upper === 'LOCALTIME' ||
    upper === 'NULL' ||
    upper === 'TRUE' ||
    upper === 'FALSE' ||
    !isNaN(Number(trimmed)) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    trimmed.includes('(') ||
    trimmed.includes('::') ||
    upper.startsWith('ARRAY[')
  ) {
    return trimmed;
  }
  return `'${trimmed.replace(/'/g, "''")}'`;
}

export function formatMssqlDefaultExpr(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  const tsqlFuncs = new Set([
    'GETDATE()',
    'GETUTCDATE()',
    'SYSDATETIME()',
    'SYSUTCDATETIME()',
    'SYSDATETIMEOFFSET()',
    'NEWID()',
    'NEWSEQUENTIALID()',
    'CURRENT_TIMESTAMP',
  ]);
  if (
    tsqlFuncs.has(upper) ||
    upper === 'NULL' ||
    !isNaN(Number(trimmed)) ||
    trimmed.startsWith('(') ||
    /^[A-Za-z_][\w.]*\s*\(.*\)$/.test(trimmed) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith("N'") && trimmed.endsWith("'"))
  ) {
    return trimmed;
  }
  return `N'${trimmed.replace(/'/g, "''")}'`;
}

export function buildMssqlExtendedPropStmt(
  action: 'add' | 'update' | 'drop',
  schema: string,
  table: string,
  value: string,
  column?: string
): string {
  const esc = (s: string) => s.replace(/'/g, "''");
  const proc =
    action === 'add'
      ? 'sys.sp_addextendedproperty'
      : action === 'update'
      ? 'sys.sp_updateextendedproperty'
      : 'sys.sp_dropextendedproperty';
  const parts: string[] = [`@name=N'MS_Description'`];
  if (action !== 'drop') {
    parts.push(`@value=N'${esc(value)}'`);
  }
  parts.push(
    `@level0type=N'SCHEMA'`,
    `@level0name=N'${esc(schema || 'dbo')}'`,
    `@level1type=N'TABLE'`,
    `@level1name=N'${esc(table)}'`
  );
  if (column) {
    parts.push(`@level2type=N'COLUMN'`, `@level2name=N'${esc(column)}'`);
  }
  return `EXEC ${proc} ${parts.join(', ')};`;
}

const PG_BUILTIN_TYPE_KEYWORDS = new Set<string>([
  'INTEGER', 'INT', 'INT2', 'INT4', 'INT8',
  'BIGINT', 'SMALLINT', 'NUMERIC', 'DECIMAL',
  'REAL', 'FLOAT4', 'FLOAT8', 'DOUBLE PRECISION',
  'SERIAL', 'BIGSERIAL', 'SMALLSERIAL', 'MONEY', 'OID',
  'VARCHAR', 'CHARACTER VARYING', 'TEXT', 'CHAR', 'CHARACTER', 'CITEXT',
  'TIMESTAMPTZ', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE', 'TIMESTAMP WITHOUT TIME ZONE',
  'DATE', 'TIME', 'TIMETZ', 'TIME WITH TIME ZONE', 'TIME WITHOUT TIME ZONE', 'INTERVAL',
  'BOOLEAN', 'BOOL',
  'JSONB', 'JSON', 'UUID', 'BYTEA',
  'BIT', 'VARBIT', 'BIT VARYING',
  'INET', 'CIDR', 'MACADDR', 'POINT', 'LINE', 'BOX', 'POLYGON',
  'INT4RANGE', 'INT8RANGE', 'NUMRANGE', 'TSRANGE', 'TSTZRANGE', 'DATERANGE',
  'TSVECTOR', 'TSQUERY', 'XML',
  'VECTOR', 'HALFVEC', 'SPARSEVEC',
]);

export function formatPgTypeName(base: string): string {
  const trimmed = base.trim();
  if (!trimmed) return '';
  // Preserve quoted/custom/domain/enum type names (e.g. "OrderStatus", public."OrderStatus")
  if (trimmed.includes('"')) return trimmed;
  const upper = trimmed.toUpperCase().replace(/\s+/g, ' ');
  return PG_BUILTIN_TYPE_KEYWORDS.has(upper) ? upper : trimmed;
}

export function parsePgColumnType(typeStr: string): { baseType: string; lengthOrValues: string; arraySuffix: string } {
  if (!typeStr) return { baseType: 'VARCHAR', lengthOrValues: '255', arraySuffix: '' };
  let s = typeStr.trim();
  let arraySuffix = '';
  const arrMatch = s.match(/((?:\[\])+)$/);
  if (arrMatch) {
    arraySuffix = arrMatch[1];
    s = s.slice(0, -arraySuffix.length).trim();
  }
  const parenMatch = s.match(/^(.+?)\s*\(([^)]*)\)\s*(.*)$/);
  if (parenMatch) {
    const base = parenMatch[1].trim() + (parenMatch[3].trim() ? ' ' + parenMatch[3].trim() : '');
    return { baseType: formatPgTypeName(base), lengthOrValues: parenMatch[2].trim(), arraySuffix };
  }
  return { baseType: formatPgTypeName(s), lengthOrValues: '', arraySuffix };
}

export function buildPgFullType(base: string, len: string, arr = ''): string {
  const b = formatPgTypeName(base);
  const l = len.trim();
  const m = b.match(/^(TIMESTAMP|TIME)\s+(WITH|WITHOUT)\s+TIME\s+ZONE$/);
  if (m && l) return `${m[1]}(${l}) ${m[2]} TIME ZONE${arr}`;
  if (/^INTERVAL\b/i.test(b) && l) return `${b}(${l})${arr}`;
  return l ? `${b}(${l})${arr}` : `${b}${arr}`;
}

export function normalizePgType(typeStr: string): string {
  const raw = (typeStr || '').trim().replace(/\s+/g, ' ');
  // Preserve case for quoted custom/domain/enum identifiers (e.g. "OrderStatus" vs "orderstatus")
  if (raw.includes('"')) {
    return raw;
  }
  let s = raw.toLowerCase();
  let arr = '';
  const arrMatch = s.match(/((?:\[\])+)$/);
  if (arrMatch) {
    arr = arrMatch[1];
    s = s.slice(0, -arr.length).trim();
  }
  const aliases: Record<string, string> = {
    timestamptz: 'timestamp with time zone',
    timestamp: 'timestamp without time zone',
    timetz: 'time with time zone',
    time: 'time without time zone',
    varchar: 'character varying',
    int: 'integer',
    int4: 'integer',
    int8: 'bigint',
    int2: 'smallint',
    float8: 'double precision',
    float4: 'real',
    bool: 'boolean',
  };
  s = aliases[s] || s;
  s = s
    .replace(/^timestamptz\s*\(/, 'timestamp(')
    .replace(/^varchar\s*\(/, 'character varying(')
    .replace(/^timestamp\s*\(([^)]+)\)\s*without time zone$/, 'timestamp($1)')
    .replace(/^time\s*\(([^)]+)\)\s*without time zone$/, 'time($1)');
  return `${s}${arr}`;
}

export function parseMySqlColumnType(typeStr: string): {
  baseType: string;
  lengthOrValues: string;
  isUnsigned: boolean;
  isZerofill: boolean;
} {
  if (!typeStr) return { baseType: 'VARCHAR', lengthOrValues: '255', isUnsigned: false, isZerofill: false };
  const clean = typeStr.trim();
  const parenIdx = clean.indexOf('(');
  if (parenIdx !== -1) {
    const closeParenIdx = clean.lastIndexOf(')');
    const base = clean.substring(0, parenIdx).trim().toUpperCase();
    const lenOrVals = closeParenIdx > parenIdx ? clean.substring(parenIdx + 1, closeParenIdx).trim() : '';
    const trailing = closeParenIdx > parenIdx ? clean.substring(closeParenIdx + 1).trim() : '';
    const isUnsigned = /\bUNSIGNED\b/i.test(trailing) || /\bUNSIGNED\b/i.test(base);
    const isZerofill = /\bZEROFILL\b/i.test(trailing) || /\bZEROFILL\b/i.test(base);
    const cleanBase = base.replace(/\b(UNSIGNED|ZEROFILL)\b/gi, '').replace(/\s+/g, ' ').trim();
    return { baseType: cleanBase, lengthOrValues: lenOrVals, isUnsigned, isZerofill };
  }
  const isUnsigned = /\bUNSIGNED\b/i.test(clean);
  const isZerofill = /\bZEROFILL\b/i.test(clean);
  const stripped = clean.replace(/\b(UNSIGNED|ZEROFILL)\b/gi, '').replace(/\s+/g, ' ').trim();
  const parts = stripped.split(/\s+/);
  return { baseType: (parts[0] || 'VARCHAR').toUpperCase(), lengthOrValues: '', isUnsigned, isZerofill };
}

export function buildMySqlFullType(col: {
  dataType: string;
  lengthOrValues: string;
  isUnsigned?: boolean;
  isZerofill?: boolean;
}): string {
  const parsed = parseMySqlColumnType(col.dataType);
  const len = col.lengthOrValues.trim() || parsed.lengthOrValues;
  const unsigned = Boolean(col.isUnsigned) || parsed.isUnsigned;
  const zerofill = Boolean(col.isZerofill) || parsed.isZerofill;
  let t = parsed.baseType;
  if (len) t += `(${len})`;
  if (unsigned) t += ' UNSIGNED';
  if (zerofill) t += ' ZEROFILL';
  return t;
}

export function parseColumnType(typeStr: string): { baseType: string; lengthOrValues: string } {
  if (!typeStr) return { baseType: 'VARCHAR', lengthOrValues: '255' };
  const clean = typeStr.trim();
  const parenIdx = clean.indexOf('(');
  if (parenIdx !== -1) {
    const closeParenIdx = clean.lastIndexOf(')');
    const base = clean.substring(0, parenIdx).trim().toUpperCase();
    const lenOrVals = closeParenIdx > parenIdx ? clean.substring(parenIdx + 1, closeParenIdx).trim() : '';
    return { baseType: base, lengthOrValues: lenOrVals };
  }
  const parts = clean.split(/\s+/);
  return { baseType: parts[0].toUpperCase(), lengthOrValues: '' };
}

export function generateTriggerDDL({
  driver,
  database,
  targetSchema,
  tableName,
  trigger,
}: {
  driver: string;
  database?: string;
  targetSchema?: string;
  tableName: string;
  trigger: TriggerDefinition;
}): string {
  const trgName = trigger.name.trim() || `trg_${tableName}_${trigger.event.toLowerCase().replace(/\s+/g, '_')}`;
  const isMssql = driver === 'mssql' || driver === 'sqlserver';
  const rawTiming = (trigger.timing || (isMssql ? 'AFTER' : 'BEFORE')).toUpperCase();
  const timing = isMssql && rawTiming === 'BEFORE' ? 'AFTER' : rawTiming;
  const event = (trigger.event || 'INSERT').toUpperCase();
  const body = trigger.statement.trim();

  if (driver === 'mysql' || driver === 'mariadb') {
    const dbPrefix = database && database !== 'main' ? `${qMy(database)}.` : '';
    const actionBody = body || 'BEGIN\n  -- trigger body\nEND';
    return `CREATE TRIGGER ${dbPrefix}${qMy(trgName)} ${timing} ${event} ON ${dbPrefix}${qMy(tableName)}\nFOR EACH ROW\n${actionBody};`;
  } else if (driver === 'postgres') {
    const schemaPrefix = targetSchema ? `"${targetSchema}".` : '';
    const actionBody = body
      ? /^EXECUTE\s+/i.test(body)
        ? body
        : `EXECUTE FUNCTION ${body}`
      : 'EXECUTE FUNCTION trigger_function()';
    return `CREATE TRIGGER "${trgName}" ${timing} ${event} ON ${schemaPrefix}"${tableName}"\nFOR EACH ROW\n${actionBody};`;
  } else if (driver === 'mssql' || driver === 'sqlserver') {
    const schemaPrefix = targetSchema ? `${qMs(targetSchema)}.` : '';
    const actionBody = body || 'BEGIN\n  SET NOCOUNT ON;\nEND';
    return `CREATE TRIGGER ${schemaPrefix}${qMs(trgName)} ON ${schemaPrefix}${qMs(tableName)}\n${timing} ${event}\nAS\n${actionBody};`;
  } else {
    // SQLite
    const qi = sqliteQuoteIdentifier;
    const actionBody = body
      ? /^BEGIN\b/i.test(body)
        ? body
        : `BEGIN\n  ${body};\nEND`
      : 'BEGIN\n  -- trigger body\nEND';
    return `CREATE TRIGGER ${qi(trgName)} ${timing} ${event} ON ${qi(tableName)}\nFOR EACH ROW\n${actionBody};`;
  }
}

export interface AlterSqlResult {
  sql: string;
  requiresRebuild: boolean;
  rebuildReasons: string[];
  validationErrors: string[];
}

export function formatClickHouseCodec(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return /^CODEC\s*\(/i.test(trimmed) ? trimmed : `CODEC(${trimmed})`;
}

export function formatClickHouseColumnType(col: ColumnDefinition): string {
  let colType = col.dataType.trim();
  if (col.lengthOrValues.trim()) {
    colType += `(${col.lengthOrValues.trim()})`;
  }
  const nonNullableComposite = /^(Array|Map|Tuple|Nested|JSON|Object|Dynamic|Variant|AggregateFunction|SimpleAggregateFunction)\b/i.test(colType);
  if (!col.isNotNull && !col.isPrimaryKey && !nonNullableComposite && !/^Nullable\(/i.test(colType) && !/^LowCardinality\(Nullable\(/i.test(colType)) {
    if (/^LowCardinality\(/i.test(colType)) {
      colType = `LowCardinality(Nullable(${colType.slice('LowCardinality('.length, -1)}))`;
    } else {
      colType = `Nullable(${colType})`;
    }
  }
  return colType;
}

export function formatClickHouseColumnDef(col: ColumnDefinition): string {
  const cName = col.name.trim();
  const colType = formatClickHouseColumnType(col);
  let colDef = `${qMy(cName)} ${colType}`;
  if (col.defaultValue.trim()) {
    const kind = col.defaultKind || 'DEFAULT';
    colDef += ` ${kind} ${col.defaultValue.trim()}`;
  } else if (col.defaultKind === 'EPHEMERAL') {
    colDef += ' EPHEMERAL';
  }
  const codecClause = formatClickHouseCodec(col.codec);
  if (codecClause) {
    colDef += ` ${codecClause}`;
  }
  if (col.columnTtl && col.columnTtl.trim()) {
    colDef += ` TTL ${col.columnTtl.trim()}`;
  }
  if (col.comment.trim()) {
    colDef += ` COMMENT '${col.comment.trim().replace(/'/g, "\\'")}'`;
  }
  return colDef;
}

export function parseClickHouseEngine(rawEngine?: string): { engine: string; params: string } {
  const raw = (rawEngine || '').trim();
  if (!raw) return { engine: 'MergeTree', params: '' };
  const match = raw.match(/^([A-Za-z0-9_]+)\s*\((.*)\)$/);
  if (match) {
    return { engine: match[1], params: match[2].trim() };
  }
  return { engine: raw, params: '' };
}

export function buildClickHouseEngineClause(chEngine?: string, chEngineParams?: string): string {
  const eng = (chEngine || 'MergeTree').trim() || 'MergeTree';
  const params = (chEngineParams || '').trim();
  if (eng === 'Memory' || eng === 'TinyLog' || eng === 'StripeLog') {
    return eng;
  }
  return params ? `${eng}(${params})` : `${eng}()`;
}

export function buildMySqlPartitionClause(
  method: string,
  expr: string,
  count: string,
  partitions: PartitionDefinition[]
): string {
  const m = method.trim().toUpperCase();
  if (!m) return '';
  const e = expr.trim();
  if (!e && m !== 'KEY' && m !== 'LINEAR KEY') return '';

  const header = `PARTITION BY ${m}(${e})`;
  if (m === 'HASH' || m === 'LINEAR HASH' || m === 'KEY' || m === 'LINEAR KEY') {
    const c = parseInt(count.trim(), 10);
    return !isNaN(c) && c > 0 ? `${header} PARTITIONS ${c}` : header;
  }

  const isList = m === 'LIST' || m === 'LIST COLUMNS';
  const defs = partitions
    .filter((p) => p.name.trim() && p.description.trim())
    .map((p) => {
      const desc = p.description.trim();
      if (isList) {
        return `  PARTITION ${qMy(p.name.trim())} VALUES IN (${desc})`;
      }
      const valExpr = desc.toUpperCase() === 'MAXVALUE' ? 'MAXVALUE' : `(${desc})`;
      return `  PARTITION ${qMy(p.name.trim())} VALUES LESS THAN ${valExpr}`;
    });

  if (defs.length === 0) return header;
  return `${header} (\n${defs.join(',\n')}\n)`;
}

