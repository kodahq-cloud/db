export const sqliteQuoteIdentifier = (s: string): string => `"${s.replace(/"/g, '""')}"`;

export const sqliteQuoteLiteral = (s: string): string => `'${s.replace(/'/g, "''")}'`;

export function sqliteDbPrefix(db?: string): string {
  return db && db !== 'main' ? `${sqliteQuoteIdentifier(db)}.` : '';
}

export function sqliteSequenceCheckSql(db?: string): string {
  return `SELECT 1 FROM ${sqliteDbPrefix(db)}sqlite_master WHERE type='table' AND name='sqlite_sequence';`;
}

export function sqliteTruncateSql(db: string, table: string, hasSequence: boolean): string {
  const prefix = sqliteDbPrefix(db);
  const parts = ['BEGIN;', `DELETE FROM ${prefix}${sqliteQuoteIdentifier(table)};`];
  if (hasSequence) {
    parts.push(`DELETE FROM ${prefix}sqlite_sequence WHERE name = ${sqliteQuoteLiteral(table)};`);
  }
  parts.push('COMMIT;');
  return parts.join(' ');
}

export interface SqliteColumnDef {
  name: string;
  originalName?: string;
  dataType: string;
  lengthOrValues: string;
  isPrimaryKey: boolean;
  isAutoIncrement: boolean;
  isNotNull: boolean;
  defaultValue: string;
}

export interface SqliteIndexDef {
  name: string;
  type: 'INDEX' | 'UNIQUE' | 'FULLTEXT' | 'SPATIAL';
  columns: { name: string; order: 'ASC' | 'DESC' }[];
}

export interface SqliteCheckDef {
  name: string;
  clause: string;
}

export interface SqliteForeignKeyDef {
  name: string;
  columnName: string;
  refTable: string;
  refColumn: string;
  onUpdate: string;
  onDelete: string;
  columns?: string[];
  refColumns?: string[];
}

export interface SqliteTriggerDef {
  name: string;
  timing: string;
  event: string;
  statement: string;
}

export function formatSqliteDefault(raw: string): string {
  const val = raw.trim();
  const upper = val.toUpperCase();
  if (
    upper === 'CURRENT_TIMESTAMP' ||
    upper === 'CURRENT_DATE' ||
    upper === 'CURRENT_TIME' ||
    upper === 'NULL' ||
    upper === 'TRUE' ||
    upper === 'FALSE' ||
    (val !== '' && !isNaN(Number(val)))
  ) {
    return val;
  }
  if (val.startsWith('(') && val.endsWith(')')) {
    return val;
  }
  if (/^[A-Za-z_][A-Za-z0-9_]*\s*\(.*\)$/.test(val)) {
    return `(${val})`;
  }
  if (val.startsWith("'") && val.endsWith("'") && val.length >= 2) {
    return val;
  }
  return sqliteQuoteLiteral(val);
}

function getSqliteFkColumns(fk: SqliteForeignKeyDef): { cols: string[]; refs: string[] } {
  const cols = fk.columns && fk.columns.length > 0 ? fk.columns : fk.columnName.trim() ? [fk.columnName.trim()] : [];
  const refs = fk.refColumns && fk.refColumns.length > 0 ? fk.refColumns : fk.refColumn.trim() ? [fk.refColumn.trim()] : [];
  return { cols, refs };
}

export function buildSqliteCreateTableStatement({
  database,
  tableName,
  constraintTableName,
  columns,
  checkConstraints = [],
  foreignKeys = [],
  strict = false,
  withoutRowid = false,
}: {
  database?: string;
  tableName: string;
  constraintTableName?: string;
  columns: SqliteColumnDef[];
  checkConstraints?: SqliteCheckDef[];
  foreignKeys?: SqliteForeignKeyDef[];
  strict?: boolean;
  withoutRowid?: boolean;
}): string {
  const qi = sqliteQuoteIdentifier;
  const prefix = sqliteDbPrefix(database);
  const cleanTable = tableName.trim();
  const fkTableLabel = (constraintTableName || cleanTable).trim();
  const validCols = columns.filter((c) => c.name.trim().length > 0);
  const pkCols = validCols.filter((c) => c.isPrimaryKey);
  const lines: string[] = [];

  validCols.forEach((col) => {
    const cName = col.name.trim();
    let colDef = `  ${qi(cName)} ${col.dataType.toUpperCase()}`;
    if (col.lengthOrValues.trim()) {
      colDef += `(${col.lengthOrValues.trim()})`;
    }
    if (col.isPrimaryKey && pkCols.length === 1) {
      colDef += ' PRIMARY KEY';
      if (col.isAutoIncrement) {
        colDef += ' AUTOINCREMENT';
      }
      // SQLite quirk: non-INTEGER PRIMARY KEY columns can store NULL unless NOT NULL is explicit
      if (col.dataType.trim().toUpperCase() !== 'INTEGER') {
        colDef += ' NOT NULL';
      }
    } else if (col.isNotNull) {
      colDef += ' NOT NULL';
    }
    if (col.defaultValue.trim()) {
      colDef += ` DEFAULT ${formatSqliteDefault(col.defaultValue)}`;
    }
    lines.push(colDef);
  });

  if (pkCols.length > 1) {
    lines.push(`  PRIMARY KEY (${pkCols.map((c) => qi(c.name.trim())).join(', ')})`);
  }

  checkConstraints.forEach((chk) => {
    if (!chk.clause.trim()) return;
    const namePart = chk.name.trim() ? `CONSTRAINT ${qi(chk.name.trim())} ` : '';
    lines.push(`  ${namePart}CHECK (${chk.clause.trim()})`);
  });

  foreignKeys.forEach((fk) => {
    const { cols, refs } = getSqliteFkColumns(fk);
    if (cols.length === 0 || !fk.refTable.trim() || refs.length === 0) return;
    const fkName = fk.name.trim() || `fk_${fkTableLabel}_${cols.join('_')}`;
    let fkDef = `  CONSTRAINT ${qi(fkName)} FOREIGN KEY (${cols.map(qi).join(', ')}) REFERENCES ${qi(fk.refTable.trim())} (${refs.map(qi).join(', ')})`;
    if (fk.onDelete) fkDef += ` ON DELETE ${fk.onDelete}`;
    if (fk.onUpdate) fkDef += ` ON UPDATE ${fk.onUpdate}`;
    lines.push(fkDef);
  });

  const tableOptions: string[] = [];
  if (strict) tableOptions.push('STRICT');
  if (withoutRowid) tableOptions.push('WITHOUT ROWID');
  const optionsSuffix = tableOptions.length > 0 ? ` ${tableOptions.join(', ')}` : '';

  return `CREATE TABLE ${prefix}${qi(cleanTable)} (\n${lines.join(',\n')}\n)${optionsSuffix};`;
}

export function buildSqliteIndexStatements({
  database,
  tableName,
  columns,
  indexes,
}: {
  database?: string;
  tableName: string;
  columns: SqliteColumnDef[];
  indexes: SqliteIndexDef[];
}): string[] {
  const qi = sqliteQuoteIdentifier;
  const prefix = sqliteDbPrefix(database);
  const cleanTable = tableName.trim();
  const validColNames = new Set(columns.map((c) => c.name.trim()).filter(Boolean));
  const statements: string[] = [];

  indexes.forEach((idx) => {
    if (idx.name.trim().toLowerCase().startsWith('sqlite_autoindex_')) return;
    const validCols = idx.columns.filter((c) => c.name.trim() && validColNames.has(c.name.trim()));
    if (validCols.length === 0) return;

    const colParts = validCols
      .map((c) => (c.order === 'DESC' ? `${qi(c.name.trim())} DESC` : qi(c.name.trim())))
      .join(', ');

    const autoPrefix = idx.type === 'UNIQUE' ? 'uk' : 'idx';
    const idxName = idx.name.trim() || `${autoPrefix}_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
    const isUnique = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';

    statements.push(`CREATE ${isUnique}INDEX ${prefix}${qi(idxName)} ON ${qi(cleanTable)} (${colParts});`);
  });

  return statements;
}

export function buildSqliteTriggerStatements({
  database,
  tableName,
  triggers,
}: {
  database?: string;
  tableName: string;
  triggers: SqliteTriggerDef[];
}): string[] {
  const qi = sqliteQuoteIdentifier;
  const prefix = sqliteDbPrefix(database);
  const cleanTable = tableName.trim();
  const statements: string[] = [];

  triggers.forEach((trg) => {
    if (!trg.name.trim() && !trg.statement.trim()) return;
    const trgName = trg.name.trim() || `trg_${cleanTable}_${trg.event.toLowerCase()}`;
    const timing = trg.timing.toUpperCase();
    const event = trg.event.toUpperCase();
    const body = trg.statement.trim();
    const actionBody = body
      ? /^BEGIN\b/i.test(body)
        ? body
        : `BEGIN\n  ${body};\nEND`
      : 'BEGIN\n  -- trigger body\nEND';
    statements.push(
      `CREATE TRIGGER ${prefix}${qi(trgName)} ${timing} ${event} ON ${qi(cleanTable)}\nFOR EACH ROW\n${actionBody};`
    );
  });

  return statements;
}

export function buildSqliteTableRebuildSql({
  database,
  initialTableName,
  newTableName,
  originalColumns,
  columns,
  indexes = [],
  checkConstraints = [],
  foreignKeys = [],
  triggers = [],
  rebuildReasons = [],
}: {
  database?: string;
  initialTableName: string;
  newTableName: string;
  originalColumns: { name: string }[];
  columns: SqliteColumnDef[];
  indexes?: SqliteIndexDef[];
  checkConstraints?: SqliteCheckDef[];
  foreignKeys?: SqliteForeignKeyDef[];
  triggers?: SqliteTriggerDef[];
  rebuildReasons?: string[];
}): string {
  const qi = sqliteQuoteIdentifier;
  const prefix = sqliteDbPrefix(database);
  const cleanTable = newTableName.trim() || initialTableName;
  const validNewCols = columns.filter((c) => c.name.trim().length > 0);

  let tempTableName = `_dhub_new_${cleanTable}`;
  while (
    tempTableName.toLowerCase() === initialTableName.toLowerCase() ||
    tempTableName.toLowerCase() === cleanTable.toLowerCase()
  ) {
    tempTableName = `_${tempTableName}`;
  }

  const lines: string[] = [];
  if (rebuildReasons.length > 0) {
    lines.push(`-- SQLite 12-step table rebuild for: ${rebuildReasons.join(', ')}`);
  }

  lines.push('PRAGMA foreign_keys=OFF;');
  lines.push('BEGIN TRANSACTION;');

  lines.push(
    buildSqliteCreateTableStatement({
      database,
      tableName: tempTableName,
      constraintTableName: cleanTable,
      columns: validNewCols,
      checkConstraints,
      foreignKeys,
    })
  );

  const targetCols: string[] = [];
  const sourceCols: string[] = [];
  for (const col of validNewCols) {
    const newName = col.name.trim();
    const origMatch =
      (col.originalName
        ? originalColumns.find((o) => o.name === col.originalName)
        : undefined) ||
      originalColumns.find((o) => o.name.toLowerCase() === newName.toLowerCase());
    if (origMatch) {
      targetCols.push(qi(newName));
      sourceCols.push(qi(origMatch.name));
    }
  }

  if (targetCols.length > 0) {
    lines.push(
      `INSERT INTO ${prefix}${qi(tempTableName)} (${targetCols.join(', ')}) SELECT ${sourceCols.join(', ')} FROM ${prefix}${qi(initialTableName)};`
    );
  }

  lines.push(`DROP TABLE ${prefix}${qi(initialTableName)};`);
  lines.push(`ALTER TABLE ${prefix}${qi(tempTableName)} RENAME TO ${qi(cleanTable)};`);

  lines.push(
    ...buildSqliteIndexStatements({
      database,
      tableName: cleanTable,
      columns: validNewCols,
      indexes,
    })
  );
  lines.push(
    ...buildSqliteTriggerStatements({
      database,
      tableName: cleanTable,
      triggers,
    })
  );

  lines.push(`PRAGMA ${prefix}foreign_key_check;`);
  lines.push('COMMIT;');
  lines.push('PRAGMA foreign_keys=ON;');

  return lines.join('\n');
}

export interface SqliteRebuildPlan {
  /** CREATE TABLE statement creating `_dhub_new_<initialTableName>` for the backend RebuildTable. */
  newCreateSql: string;
  /** new column name -> SQL expression (quoted old column) that fills it. */
  columnMap: Record<string, string>;
  /** Run after the rebuild: drop restored indexes/triggers, rename, recreate the desired ones. */
  postSql: string;
}

export function buildSqliteTableRebuildPlan({
  database,
  initialTableName,
  newTableName,
  originalColumns,
  columns,
  originalIndexNames = [],
  originalTriggerNames = [],
  indexes = [],
  checkConstraints = [],
  foreignKeys = [],
  triggers = [],
}: {
  database?: string;
  initialTableName: string;
  newTableName: string;
  originalColumns: { name: string }[];
  columns: SqliteColumnDef[];
  originalIndexNames?: string[];
  originalTriggerNames?: string[];
  indexes?: SqliteIndexDef[];
  checkConstraints?: SqliteCheckDef[];
  foreignKeys?: SqliteForeignKeyDef[];
  triggers?: SqliteTriggerDef[];
}): SqliteRebuildPlan {
  const qi = sqliteQuoteIdentifier;
  const prefix = sqliteDbPrefix(database);
  const cleanTable = newTableName.trim() || initialTableName;
  const validNewCols = columns.filter((c) => c.name.trim().length > 0);
  const newCreateSql = buildSqliteCreateTableStatement({
    database,
    tableName: `_dhub_new_${initialTableName}`,
    constraintTableName: cleanTable,
    columns: validNewCols,
    checkConstraints,
    foreignKeys,
  });
  const columnMap: Record<string, string> = {};
  for (const col of validNewCols) {
    const newName = col.name.trim();
    const origMatch =
      (col.originalName
        ? originalColumns.find((o) => o.name === col.originalName)
        : undefined) ||
      originalColumns.find((o) => o.name.toLowerCase() === newName.toLowerCase());
    if (origMatch) columnMap[newName] = qi(origMatch.name);
  }
  const post: string[] = [];
  originalIndexNames
    .filter((n) => n && !n.toLowerCase().startsWith('sqlite_'))
    .forEach((n) => post.push(`DROP INDEX IF EXISTS ${prefix}${qi(n)};`));
  originalTriggerNames
    .filter((n) => n)
    .forEach((n) => post.push(`DROP TRIGGER IF EXISTS ${prefix}${qi(n)};`));
  if (cleanTable !== initialTableName) {
    post.push(`ALTER TABLE ${prefix}${qi(initialTableName)} RENAME TO ${qi(cleanTable)};`);
  }
  post.push(
    ...buildSqliteIndexStatements({ database, tableName: cleanTable, columns: validNewCols, indexes }),
    ...buildSqliteTriggerStatements({ database, tableName: cleanTable, triggers })
  );
  return { newCreateSql, columnMap, postSql: post.join('\n') };
}
