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
import {
  qMy,
  qMs,
  qOr,
  fkColumnLists,
  formatPgDefaultExpr,
  formatMssqlDefaultExpr,
  buildMssqlExtendedPropStmt,
  formatPgTypeName,
  parsePgColumnType,
  buildPgFullType,
  normalizePgType,
  parseMySqlColumnType,
  buildMySqlFullType,
  parseColumnType,
  generateTriggerDDL,
  formatClickHouseCodec,
  formatClickHouseColumnType,
  formatClickHouseColumnDef,
  parseClickHouseEngine,
  buildClickHouseEngineClause,
  buildMySqlPartitionClause,
  type AlterSqlResult,
} from './typeParsers';

export type { AlterSqlResult };

export function generateCreateTableSql({
  driver,
  database,
  targetSchema,
  tableName,
  columns,
  indexes,
  checkConstraints = [],
  foreignKeys = [],
  triggers = [],
  isUnlogged = false,
  sqliteStrict = false,
  sqliteWithoutRowid = false,
  engine = 'InnoDB',
  charset = 'utf8mb4',
  collation = 'utf8mb4_unicode_ci',
  tableComment = '',
  mysqlPartitionMethod = '',
  mysqlPartitionExpr = '',
  mysqlPartitionCount = '',
  mysqlPartitions = [],
  chEngine = 'MergeTree',
  chEngineParams = '',
  chOnCluster = '',
  chOrderBy = '',
  chPrimaryKey = '',
  chPartitionBy = '',
  chSampleBy = '',
  chTableTtl = '',
  chSettings = '',
  projections = [],
}: {
  driver: string;
  database?: string;
  targetSchema?: string;
  tableName: string;
  columns: ColumnDefinition[];
  indexes: IndexDefinition[];
  checkConstraints?: CheckConstraintDefinition[];
  foreignKeys?: ForeignKeyDefinition[];
  triggers?: TriggerDefinition[];
  isUnlogged?: boolean;
  sqliteStrict?: boolean;
  sqliteWithoutRowid?: boolean;
  engine?: string;
  charset?: string;
  collation?: string;
  tableComment?: string;
  mysqlPartitionMethod?: string;
  mysqlPartitionExpr?: string;
  mysqlPartitionCount?: string;
  mysqlPartitions?: PartitionDefinition[];
  chEngine?: string;
  chEngineParams?: string;
  chOnCluster?: string;
  chOrderBy?: string;
  chPrimaryKey?: string;
  chPartitionBy?: string;
  chSampleBy?: string;
  chTableTtl?: string;
  chSettings?: string;
  projections?: ProjectionDefinition[];
}): string {
  const cleanTable = tableName.trim();
  if (!cleanTable) {
    return '-- Enter table name to generate DDL statement';
  }

  const lines: string[] = [];
  const pkCols = columns.filter((c) => c.isPrimaryKey && c.name.trim());
  const validColNames = columns.map((c) => c.name.trim()).filter(Boolean);

  if (driver === 'mysql' || driver === 'mariadb') {
    const dbPrefix = database && database !== 'main' ? `${qMy(database)}.` : '';
    columns.forEach((col) => {
      const cName = col.name.trim();
      if (!cName) return;

      const kind = col.columnKind || 'NORMAL';
      const isGenerated = kind === 'VIRTUAL' || kind === 'STORED';
      let colDef = `  ${qMy(cName)} ${buildMySqlFullType(col)}`;
      if (isGenerated && col.defaultValue.trim()) {
        colDef += ` GENERATED ALWAYS AS (${col.defaultValue.trim()}) ${kind}`;
      }
      if (col.isNotNull || col.isPrimaryKey) {
        colDef += ' NOT NULL';
      } else {
        colDef += ' NULL';
      }
      if (col.isAutoIncrement && !isGenerated) {
        colDef += ' AUTO_INCREMENT';
      }
      if (!isGenerated && col.defaultValue.trim()) {
        const val = col.defaultValue.trim();
        if (val.toUpperCase() === 'CURRENT_TIMESTAMP' || val.toUpperCase() === 'NULL' || !isNaN(Number(val))) {
          colDef += ` DEFAULT ${val}`;
        } else if (val.startsWith("'") && val.endsWith("'")) {
          colDef += ` DEFAULT ${val}`;
        } else {
          colDef += ` DEFAULT '${val}'`;
        }
      }
      if (!isGenerated && col.onUpdate && col.onUpdate.trim()) {
        colDef += ` ON UPDATE ${col.onUpdate.trim()}`;
      }
      if (col.comment.trim()) {
        colDef += ` COMMENT '${col.comment.trim().replace(/'/g, "\\'")}'`;
      }
      lines.push(colDef);
    });

    if (pkCols.length > 0) {
      lines.push(`  PRIMARY KEY (${pkCols.map((c) => `${qMy(c.name.trim())}`).join(', ')})`);
    }

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter((c) => c.name.trim() && validColNames.includes(c.name.trim()));
      if (validCols.length === 0) return;

      const colParts = validCols
        .map((c) => {
          let part = `${qMy(c.name.trim())}`;
          if (c.length && c.length.trim()) part += `(${c.length.trim()})`;
          if (c.order === 'DESC') part += ' DESC';
          return part;
        })
        .join(', ');

      const autoPrefix = idx.type === 'UNIQUE' ? 'uk' : 'idx';
      const idxName = idx.name.trim() || `${autoPrefix}_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;

      let idxKeyword = 'KEY';
      if (idx.type === 'UNIQUE') idxKeyword = 'UNIQUE KEY';
      else if (idx.type === 'FULLTEXT') idxKeyword = 'FULLTEXT KEY';
      else if (idx.type === 'SPATIAL') idxKeyword = 'SPATIAL KEY';

      let idxDef = `  ${idxKeyword} ${qMy(idxName)} (${colParts})`;
      if (idx.method && (idx.method === 'BTREE' || idx.method === 'HASH')) {
        idxDef += ` USING ${idx.method}`;
      }
      if (idx.comment && idx.comment.trim()) {
        idxDef += ` COMMENT '${idx.comment.trim().replace(/'/g, "\\'")}'`;
      }
      lines.push(idxDef);
    });

    checkConstraints.forEach((chk) => {
      if (!chk.clause.trim()) return;
      const namePart = chk.name.trim() ? `CONSTRAINT ${qMy(chk.name.trim())} ` : '';
      lines.push(`  ${namePart}CHECK (${chk.clause.trim()})`);
    });

    foreignKeys.forEach((fk) => {
      if (!fk.columnName.trim() || !fk.refTable.trim() || !fk.refColumn.trim()) return;
      const fkName = fk.name.trim() || `fk_${cleanTable}_${fk.columnName.trim()}`;
      const refTbl =
        fk.refSchema.trim() && fk.refSchema.trim() !== database
          ? `${qMy(fk.refSchema.trim())}.${qMy(fk.refTable.trim())}`
          : `${qMy(fk.refTable.trim())}`;
      let fkDef = `  CONSTRAINT ${qMy(fkName)} FOREIGN KEY (${fkColumnLists(fk).cols.map(qMy).join(', ')}) REFERENCES ${refTbl} (${fkColumnLists(fk).refs.map(qMy).join(', ')})`;
      if (fk.onDelete) fkDef += ` ON DELETE ${fk.onDelete}`;
      if (fk.onUpdate) fkDef += ` ON UPDATE ${fk.onUpdate}`;
      lines.push(fkDef);
    });

    let ddl = `CREATE TABLE ${dbPrefix}${qMy(cleanTable)} (\n${lines.join(',\n')}\n) ENGINE=${engine} DEFAULT CHARSET=${charset} COLLATE=${collation}`;
    if (tableComment.trim()) {
      ddl += ` COMMENT='${tableComment.trim().replace(/'/g, "\\'")}'`;
    }
    const partitionClause = buildMySqlPartitionClause(
      mysqlPartitionMethod,
      mysqlPartitionExpr,
      mysqlPartitionCount,
      mysqlPartitions
    );
    if (partitionClause) {
      ddl += `\n${partitionClause}`;
    }
    const statements: string[] = [ddl + ';'];
    triggers.forEach((trg) => {
      if (!trg.name.trim() && !trg.statement.trim()) return;
      statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg }));
    });
    return statements.join('\n\n');
  } else if (driver === 'postgres') {
    const schemaPrefix = targetSchema ? `"${targetSchema}".` : '';
    columns.forEach((col) => {
      const cName = col.name.trim();
      if (!cName) return;

      const kind = col.columnKind || 'NORMAL';
      const isGenerated = kind === 'STORED';
      const upperType = col.dataType.toUpperCase();
      const isSerial = upperType === 'SERIAL' || upperType === 'BIGSERIAL' || upperType === 'SMALLSERIAL';
      const fullType = buildPgFullType(col.dataType, col.lengthOrValues, col.arraySuffix || '');

      let colDef = `  "${cName}" ${fullType}`;
      if (isGenerated && col.defaultValue.trim()) {
        colDef += ` GENERATED ALWAYS AS (${col.defaultValue.trim()}) STORED`;
      }
      if (col.isNotNull || col.isPrimaryKey) {
        colDef += ' NOT NULL';
      }
      if (col.isAutoIncrement && !isGenerated && !isSerial) {
        colDef += ' GENERATED BY DEFAULT AS IDENTITY';
      }
      if (!isGenerated && !col.isAutoIncrement && col.defaultValue.trim()) {
        colDef += ` DEFAULT ${formatPgDefaultExpr(col.defaultValue)}`;
      }
      lines.push(colDef);
    });

    if (pkCols.length > 0) {
      lines.push(`  PRIMARY KEY (${pkCols.map((c) => `"${c.name.trim()}"`).join(', ')})`);
    }

    checkConstraints.forEach((chk) => {
      if (!chk.clause.trim()) return;
      const namePart = chk.name.trim() ? `CONSTRAINT "${chk.name.trim()}" ` : '';
      lines.push(`  ${namePart}CHECK (${chk.clause.trim()})`);
    });

    foreignKeys.forEach((fk) => {
      if (!fk.columnName.trim() || !fk.refTable.trim() || !fk.refColumn.trim()) return;
      const fkName = fk.name.trim() || `fk_${cleanTable}_${fk.columnName.trim()}`;
      const refTbl = fk.refSchema.trim()
        ? `"${fk.refSchema.trim()}"."${fk.refTable.trim()}"`
        : `"${fk.refTable.trim()}"`;
      let fkDef = `  CONSTRAINT "${fkName}" FOREIGN KEY ("${fk.columnName.trim()}") REFERENCES ${refTbl} ("${fk.refColumn.trim()}")`;
      if (fk.onDelete) fkDef += ` ON DELETE ${fk.onDelete}`;
      if (fk.onUpdate) fkDef += ` ON UPDATE ${fk.onUpdate}`;
      lines.push(fkDef);
    });

    const statements: string[] = [];
    const unloggedKeyword = isUnlogged ? 'UNLOGGED ' : '';
    statements.push(`CREATE ${unloggedKeyword}TABLE ${schemaPrefix}"${cleanTable}" (\n${lines.join(',\n')}\n);`);

    if (tableComment.trim()) {
      statements.push(
        `COMMENT ON TABLE ${schemaPrefix}"${cleanTable}" IS '${tableComment.trim().replace(/'/g, "''")}';`
      );
    }

    columns.forEach((col) => {
      if (col.name.trim() && col.comment.trim()) {
        statements.push(
          `COMMENT ON COLUMN ${schemaPrefix}"${cleanTable}"."${col.name.trim()}" IS '${col.comment
            .trim()
            .replace(/'/g, "''")}';`
        );
      }
    });

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter((c) => c.name.trim() && validColNames.includes(c.name.trim()));
      if (validCols.length === 0) return;

      const methodUpper = (idx.method || '').toUpperCase();
      const isVecMethod = methodUpper === 'HNSW' || methodUpper === 'IVFFLAT';
      const colParts = validCols
        .map((c, colIdx) => {
          const colMeta = columns.find((nc) => nc.name.trim() === c.name.trim());
          const vecInfo = colMeta ? detectPgVectorColumnKind(colMeta.dataType, colMeta.lengthOrValues ? `${colMeta.dataType}(${colMeta.lengthOrValues})` : colMeta.dataType) : null;
          let part = `"${c.name.trim()}"`;
          if (isVecMethod && colIdx === 0 && idx.quantization && idx.quantization !== 'none') {
            const dims = vecInfo?.dims || (colMeta?.lengthOrValues ? parseInt(colMeta.lengthOrValues, 10) : 0);
            if (idx.quantization === 'halfvec' && dims > 0) {
              part = `(${part}::halfvec(${dims}))`;
            } else if (idx.quantization === 'binary' && dims > 0) {
              part = `(binary_quantize(${part})::bit(${dims}))`;
            }
          }
          if (isVecMethod && colIdx === 0 && idx.opclass?.trim()) {
            part += ` ${idx.opclass.trim()}`;
          } else if (!isVecMethod && c.order === 'DESC') {
            part += ' DESC';
          }
          return part;
        })
        .join(', ');

      const autoPrefix = idx.type === 'UNIQUE' ? 'uk' : 'idx';
      const idxName = idx.name.trim() || `${autoPrefix}_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
      const isUnique = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';
      const methodClause = methodUpper && ['BTREE', 'HASH', 'GIN', 'GIST', 'BRIN', 'SPGIST', 'HNSW', 'IVFFLAT'].includes(methodUpper) ? ` USING ${methodUpper}` : '';

      const withParts: string[] = [];
      if (methodUpper === 'HNSW') {
        if (idx.withM?.trim()) withParts.push(`m = ${idx.withM.trim()}`);
        if (idx.withEfConstruction?.trim()) withParts.push(`ef_construction = ${idx.withEfConstruction.trim()}`);
      } else if (methodUpper === 'IVFFLAT') {
        if (idx.withLists?.trim()) withParts.push(`lists = ${idx.withLists.trim()}`);
      }
      const withClause = withParts.length > 0 ? ` WITH (${withParts.join(', ')})` : '';
      const whereClause = idx.whereClause?.trim() ? ` WHERE ${idx.whereClause.trim()}` : '';

      statements.push(`CREATE ${isUnique}INDEX "${idxName}" ON ${schemaPrefix}"${cleanTable}"${methodClause} (${colParts})${withClause}${whereClause};`);
    });

    triggers.forEach((trg) => {
      if (!trg.name.trim() && !trg.statement.trim()) return;
      statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg }));
    });

    return statements.join('\n\n');
  } else if (driver === 'mssql' || driver === 'sqlserver') {
    const msSchema = (targetSchema || 'dbo').trim();
    const schemaPrefix = targetSchema ? `${qMs(targetSchema)}.` : '';
    columns.forEach((col) => {
      const cName = col.name.trim();
      if (!cName) return;

      let colDef = `  ${qMs(cName)} ${col.dataType.toUpperCase()}`;
      if (col.lengthOrValues.trim()) {
        colDef += `(${col.lengthOrValues.trim()})`;
      }
      if (col.isAutoIncrement) {
        colDef += ' IDENTITY(1,1)';
      }
      if (col.isNotNull || col.isPrimaryKey) {
        colDef += ' NOT NULL';
      } else {
        colDef += ' NULL';
      }
      if (col.defaultValue.trim()) {
        colDef += ` DEFAULT ${formatMssqlDefaultExpr(col.defaultValue)}`;
      }
      lines.push(colDef);
    });

    if (pkCols.length > 0) {
      lines.push(`  PRIMARY KEY (${pkCols.map((c) => qMs(c.name.trim())).join(', ')})`);
    }

    checkConstraints.forEach((chk) => {
      if (!chk.clause.trim()) return;
      const namePart = chk.name.trim() ? `CONSTRAINT ${qMs(chk.name.trim())} ` : '';
      lines.push(`  ${namePart}CHECK (${chk.clause.trim()})`);
    });

    foreignKeys.forEach((fk) => {
      if (!fk.columnName.trim() || !fk.refTable.trim() || !fk.refColumn.trim()) return;
      const fkName = fk.name.trim() || `fk_${cleanTable}_${fk.columnName.trim()}`;
      const refTbl = fk.refSchema.trim()
        ? `${qMs(fk.refSchema.trim())}.${qMs(fk.refTable.trim())}`
        : `${qMs(fk.refTable.trim())}`;
      const { cols, refs } = fkColumnLists(fk);
      let fkDef = `  CONSTRAINT ${qMs(fkName)} FOREIGN KEY (${cols.map(qMs).join(', ')}) REFERENCES ${refTbl} (${refs.map(qMs).join(', ')})`;
      if (fk.onDelete) fkDef += ` ON DELETE ${fk.onDelete}`;
      if (fk.onUpdate) fkDef += ` ON UPDATE ${fk.onUpdate}`;
      lines.push(fkDef);
    });

    const statements: string[] = [];
    statements.push(`CREATE TABLE ${schemaPrefix}${qMs(cleanTable)} (\n${lines.join(',\n')}\n);`);

    if (tableComment.trim()) {
      statements.push(buildMssqlExtendedPropStmt('add', msSchema, cleanTable, tableComment.trim()));
    }

    columns.forEach((col) => {
      if (col.name.trim() && col.comment.trim()) {
        statements.push(buildMssqlExtendedPropStmt('add', msSchema, cleanTable, col.comment.trim(), col.name.trim()));
      }
    });

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter((c) => c.name.trim() && validColNames.includes(c.name.trim()));
      if (validCols.length === 0) return;

      const colParts = validCols
        .map((c) => {
          let part = qMs(c.name.trim());
          if (c.order === 'DESC') part += ' DESC';
          return part;
        })
        .join(', ');

      const autoPrefix = idx.type === 'UNIQUE' ? 'uk' : 'idx';
      const idxName = idx.name.trim() || `${autoPrefix}_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
      const isUnique = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';

      statements.push(`CREATE ${isUnique}INDEX ${qMs(idxName)} ON ${schemaPrefix}${qMs(cleanTable)} (${colParts});`);
    });

    const triggerStatements: string[] = [];
    triggers.forEach((trg) => {
      if (!trg.name.trim() && !trg.statement.trim()) return;
      triggerStatements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg }));
    });

    if (triggerStatements.length > 0) {
      return [statements.join('\n\n'), ...triggerStatements].join('\nGO\n\n');
    }

    return statements.join('\n\n');
  } else if (driver === 'oracle') {
    const schemaPrefix = targetSchema ? `${qOr(targetSchema)}.` : '';
    columns.forEach((col) => {
      const cName = col.name.trim();
      if (!cName) return;

      let colDef = `  ${qOr(cName)} ${col.dataType.toUpperCase()}`;
      if (col.lengthOrValues.trim()) {
        colDef += `(${col.lengthOrValues.trim()})`;
      }
      if (col.isAutoIncrement) {
        colDef += ' GENERATED ALWAYS AS IDENTITY';
      }
      if (col.defaultValue.trim() && !col.isAutoIncrement) {
        const val = col.defaultValue.trim();
        if (val.toUpperCase() === 'CURRENT_TIMESTAMP' || val.toUpperCase() === 'NULL' || !isNaN(Number(val))) {
          colDef += ` DEFAULT ${val}`;
        } else if (val.startsWith("'") && val.endsWith("'")) {
          colDef += ` DEFAULT ${val}`;
        } else {
          colDef += ` DEFAULT '${val.replace(/'/g, "''")}'`;
        }
      }
      if (col.isNotNull || col.isPrimaryKey) {
        colDef += ' NOT NULL';
      }
      lines.push(colDef);
    });

    if (pkCols.length > 0) {
      lines.push(`  CONSTRAINT ${qOr(`PK_${cleanTable}`)} PRIMARY KEY (${pkCols.map((c) => qOr(c.name.trim())).join(', ')})`);
    }

    checkConstraints.forEach((chk) => {
      if (!chk.clause.trim()) return;
      const namePart = chk.name.trim() ? `CONSTRAINT ${qOr(chk.name.trim())} ` : '';
      lines.push(`  ${namePart}CHECK (${chk.clause.trim()})`);
    });

    foreignKeys.forEach((fk) => {
      if (!fk.columnName.trim() || !fk.refTable.trim() || !fk.refColumn.trim()) return;
      const fkName = fk.name.trim() || `FK_${cleanTable}_${fk.columnName.trim()}`;
      const refTbl = fk.refSchema.trim()
        ? `${qOr(fk.refSchema.trim())}.${qOr(fk.refTable.trim())}`
        : qOr(fk.refTable.trim());
      let fkDef = `  CONSTRAINT ${qOr(fkName)} FOREIGN KEY (${qOr(fk.columnName.trim())}) REFERENCES ${refTbl} (${qOr(fk.refColumn.trim())})`;
      if (fk.onDelete) fkDef += ` ON DELETE ${fk.onDelete}`;
      lines.push(fkDef);
    });

    const statements: string[] = [];
    statements.push(`CREATE TABLE ${schemaPrefix}${qOr(cleanTable)} (\n${lines.join(',\n')}\n);`);

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter((c) => c.name.trim() && validColNames.includes(c.name.trim()));
      if (validCols.length === 0) return;
      const colParts = validCols
        .map((c) => `${qOr(c.name.trim())}${c.order === 'DESC' ? ' DESC' : ''}`)
        .join(', ');
      const autoPrefix = idx.type === 'UNIQUE' ? 'uk' : 'idx';
      const idxName = idx.name.trim() || `${autoPrefix}_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
      const isUnique = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';
      statements.push(`CREATE ${isUnique}INDEX "${idxName}" ON ${schemaPrefix}"${cleanTable}" (${colParts});`);
    });

    return statements.join('\n\n');
  } else if (driver === 'mongodb') {
    return `db.createCollection("${cleanTable}");`;
  } else if (driver === 'clickhouse') {
    const dbPrefix = database && database !== 'main' ? `${qMy(database)}.` : '';
    const onClusterClause = chOnCluster.trim() ? ` ON CLUSTER ${qMy(chOnCluster.trim())}` : '';
    columns.forEach((col) => {
      if (!col.name.trim()) return;
      lines.push(`  ${formatClickHouseColumnDef(col)}`);
    });

    indexes.forEach((idx) => {
      const idxName = idx.name.trim();
      const expr = (idx.chExpression || idx.columns.map((c) => qMy(c.name.trim())).join(', ')).trim();
      const skipType = (idx.chSkippingType || 'minmax').trim();
      const granularity = parseInt((idx.chGranularity || '1').trim(), 10) || 1;
      if (!idxName || !expr) return;
      lines.push(`  INDEX ${qMy(idxName)} ${expr} TYPE ${skipType} GRANULARITY ${granularity}`);
    });

    projections.forEach((proj) => {
      const projName = proj.name.trim();
      const query = proj.query.trim();
      if (!projName || !query) return;
      lines.push(`  PROJECTION ${qMy(projName)} (\n    ${query}\n  )`);
    });

    const engineClause = buildClickHouseEngineClause(chEngine, chEngineParams);
    const isMergeTreeFamily = /MergeTree$/i.test(chEngine.trim() || 'MergeTree');
    const derivedOrderCols =
      pkCols.length > 1
        ? `(${pkCols.map((c) => `${qMy(c.name.trim())}`).join(', ')})`
        : pkCols.length === 1
        ? `${qMy(pkCols[0].name.trim())}`
        : 'tuple()';
    const orderByExpr = chOrderBy.trim() || derivedOrderCols;

    let ddl = `CREATE TABLE ${dbPrefix}${qMy(cleanTable)}${onClusterClause} (\n${lines.join(',\n')}\n) ENGINE = ${engineClause}`;
    if (isMergeTreeFamily) {
      if (chPartitionBy.trim()) {
        ddl += `\nPARTITION BY ${chPartitionBy.trim()}`;
      }
      if (chPrimaryKey.trim()) {
        ddl += `\nPRIMARY KEY ${chPrimaryKey.trim()}`;
      }
      ddl += `\nORDER BY ${orderByExpr}`;
      if (chSampleBy.trim()) {
        ddl += `\nSAMPLE BY ${chSampleBy.trim()}`;
      }
      if (chTableTtl.trim()) {
        ddl += `\nTTL ${chTableTtl.trim()}`;
      }
    }
    if (chSettings.trim()) {
      ddl += `\nSETTINGS ${chSettings.trim()}`;
    }
    if (tableComment.trim()) {
      ddl += `\nCOMMENT '${tableComment.trim().replace(/'/g, "\\'")}'`;
    }
    return ddl + ';';
  } else {
    // SQLite
    const statements: string[] = [
      buildSqliteCreateTableStatement({
        database,
        tableName: cleanTable,
        columns,
        checkConstraints,
        foreignKeys,
        strict: sqliteStrict,
        withoutRowid: sqliteWithoutRowid,
      }),
      ...buildSqliteIndexStatements({
        database,
        tableName: cleanTable,
        columns,
        indexes,
      }),
      ...buildSqliteTriggerStatements({
        database,
        tableName: cleanTable,
        triggers,
      }),
    ];

    return statements.join('\n\n');
  }
}

