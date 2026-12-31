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

export function generateAlterSql({
  driver,
  database,
  targetSchema,
  initialTableName,
  newTableName,
  originalColumns,
  columns,
  originalIndexes,
  indexes,
  originalCheckConstraints = [],
  checkConstraints = [],
  originalForeignKeys = [],
  foreignKeys = [],
  originalTriggers = [],
  triggers = [],
  originalPrimaryKeys,
  originalTableComment,
  tableComment,
  originalMysqlPartitions = [],
  mysqlPartitions = [],
  originalMysqlPartitionMethod = '',
  mysqlPartitionMethod = '',
  mysqlPartitionExpr = '',
  mysqlPartitionCount = '',
  pendingTruncatePartitions = [],
  chOnCluster = '',
  originalChTableTtl = '',
  chTableTtl = '',
  originalProjections = [],
  projections = [],
}: {
  driver: string;
  database: string;
  targetSchema: string;
  initialTableName: string;
  newTableName: string;
  originalColumns: ColumnMeta[];
  columns: ColumnDefinition[];
  originalIndexes: IndexMeta[];
  indexes: IndexDefinition[];
  originalCheckConstraints?: CheckConstraintMeta[];
  checkConstraints?: CheckConstraintDefinition[];
  originalForeignKeys?: ForeignKeyMeta[];
  foreignKeys?: ForeignKeyDefinition[];
  originalTriggers?: TriggerMeta[];
  triggers?: TriggerDefinition[];
  originalPrimaryKeys: string[];
  originalTableComment: string;
  tableComment: string;
  originalMysqlPartitions?: PartitionMeta[];
  mysqlPartitions?: PartitionDefinition[];
  originalMysqlPartitionMethod?: string;
  mysqlPartitionMethod?: string;
  mysqlPartitionExpr?: string;
  mysqlPartitionCount?: string;
  pendingTruncatePartitions?: string[];
  chOnCluster?: string;
  originalChTableTtl?: string;
  chTableTtl?: string;
  originalProjections?: ProjectionMeta[];
  projections?: ProjectionDefinition[];
}): AlterSqlResult {
  const statements: string[] = [];
  const mssqlTriggerStatements: string[] = [];
  const rebuildReasons: string[] = [];
  const validationErrors: string[] = [];
  const cleanTable = newTableName.trim() || initialTableName;
  const isMySQL = driver === 'mysql' || driver === 'mariadb';
  const isPostgres = driver === 'postgres';
  const isMssql = driver === 'mssql';

  const dbPrefix = isMySQL && database && database !== 'main' ? `${qMy(database)}.` : '';
  const schemaPrefix = isPostgres && targetSchema ? `"${targetSchema}".` : '';
  const tableTarget = isMySQL
    ? `${dbPrefix}${qMy(initialTableName)}`
    : isPostgres
    ? `${schemaPrefix}"${initialTableName}"`
    : `"${initialTableName}"`;

  const validNewCols = columns.filter((c) => c.name.trim().length > 0);

  if (isMySQL) {
    // A. Dropped columns
    originalColumns.forEach((orig) => {
      const stillExists = validNewCols.some(
        (c) => c.originalName === orig.name || c.name.trim().toLowerCase() === orig.name.toLowerCase()
      );
      if (!stillExists) {
        statements.push(`ALTER TABLE ${tableTarget} DROP COLUMN ${qMy(orig.name)};`);
      }
    });

    // Track simulated column order in MySQL table
    let currentOrder = originalColumns
      .map((o) => o.name)
      .filter((origName) =>
        validNewCols.some(
          (c) => c.originalName === origName || c.name.trim().toLowerCase() === origName.toLowerCase()
        )
      );

    // B. Added & Changed columns
    validNewCols.forEach((col, idx) => {
      const colName = col.name.trim();
      const kind = col.columnKind || 'NORMAL';
      const isGenerated = kind === 'VIRTUAL' || kind === 'STORED';
      let colDef = `${qMy(colName)} ${buildMySqlFullType(col)}`;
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

      const origMatch = originalColumns.find(
        (o) => o.name === col.originalName || o.name.toLowerCase() === colName.toLowerCase()
      );

      const positionClause = idx === 0 ? ' FIRST' : ` AFTER ${qMy(validNewCols[idx - 1].name.trim())}`;

      if (!origMatch) {
        statements.push(`ALTER TABLE ${tableTarget} ADD COLUMN ${colDef}${positionClause};`);
        currentOrder.splice(idx, 0, colName);
      } else {
        const origParsed = parseMySqlColumnType(origMatch.dataType);
        const colParsed = parseMySqlColumnType(col.dataType);
        const colLen = col.lengthOrValues.trim() || colParsed.lengthOrValues;
        const colUnsigned = Boolean(col.isUnsigned) || colParsed.isUnsigned;
        const colZerofill = Boolean(col.isZerofill) || colParsed.isZerofill;
        const nameChanged = origMatch.name !== colName;
        const typeChanged =
          origParsed.baseType !== colParsed.baseType ||
          origParsed.lengthOrValues !== colLen ||
          origParsed.isUnsigned !== colUnsigned ||
          origParsed.isZerofill !== colZerofill;
        const nullChanged = origMatch.isNullable === col.isNotNull;
        const autoIncrChanged = Boolean(origMatch.isAutoIncrement) !== Boolean(col.isAutoIncrement);
        // A generated column keeps its expression in defaultValue; compare it through the kind/expression check.
        const defaultChanged = !isGenerated && (origMatch.defaultValue || '') !== col.defaultValue.trim();
        const commentChanged = (origMatch.comment || '') !== col.comment.trim();
        const origKind = origMatch.columnKind === 'VIRTUAL' || origMatch.columnKind === 'STORED' ? origMatch.columnKind : 'NORMAL';
        const origExpr = origKind === 'NORMAL' ? '' : origMatch.generationExpression || '';
        const extraChanged =
          origKind !== kind ||
          (isGenerated && origExpr !== col.defaultValue.trim()) ||
          (origMatch.onUpdate || '').trim() !== (col.onUpdate || '').trim();

        const currentPos = currentOrder.findIndex(
          (name) => name === origMatch.name || name.toLowerCase() === origMatch.name.toLowerCase()
        );
        const positionChanged = currentPos !== idx;

        if (nameChanged || typeChanged || nullChanged || autoIncrChanged || defaultChanged || commentChanged || positionChanged || extraChanged) {
          const posToAppend = positionChanged ? positionClause : '';
          statements.push(`ALTER TABLE ${tableTarget} CHANGE COLUMN ${qMy(origMatch.name)} ${colDef}${posToAppend};`);
          if (currentPos !== -1) {
            currentOrder.splice(currentPos, 1);
          }
          currentOrder.splice(idx, 0, colName);
        } else {
          if (currentPos !== -1 && currentOrder[currentPos] !== colName) {
            currentOrder[currentPos] = colName;
          }
        }
      }
    });

    // C. Primary Keys
    const newPKs = validNewCols.filter((c) => c.isPrimaryKey).map((c) => c.name.trim());
    const origPKs = [...originalPrimaryKeys];
    const pksChanged =
      newPKs.length !== origPKs.length ||
      !newPKs.every((name) => origPKs.includes(name)) ||
      !origPKs.every((name) => newPKs.includes(name));

    if (pksChanged) {
      if (origPKs.length > 0) {
        statements.push(`ALTER TABLE ${tableTarget} DROP PRIMARY KEY;`);
      }
      if (newPKs.length > 0) {
        statements.push(`ALTER TABLE ${tableTarget} ADD PRIMARY KEY (${newPKs.map((k) => `${qMy(k)}`).join(', ')});`);
      }
    }

    // D. Indexes
    const origNonPKIdxs = originalIndexes.filter((idx) => !idx.isPrimary && idx.name !== 'PRIMARY');
    origNonPKIdxs.forEach((origIdx) => {
      const stillExists = indexes.some(
        (idx) => idx.originalName === origIdx.name || idx.name.trim() === origIdx.name
      );
      if (!stillExists) {
        statements.push(`ALTER TABLE ${tableTarget} DROP INDEX ${qMy(origIdx.name)};`);
      }
    });

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter((c) => c.name.trim() && validNewCols.some((nc) => nc.name.trim() === c.name.trim()));
      if (validCols.length === 0) return;

      const autoPrefix = idx.type === 'UNIQUE' ? 'uk' : 'idx';
      const idxName = idx.name.trim() || `${autoPrefix}_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;

      const colParts = validCols
        .map((c) => {
          let part = `${qMy(c.name.trim())}`;
          if (c.length && c.length.trim()) part += `(${c.length.trim()})`;
          if (c.order === 'DESC') part += ' DESC';
          return part;
        })
        .join(', ');

      let idxKeyword = 'KEY';
      if (idx.type === 'UNIQUE') idxKeyword = 'UNIQUE KEY';
      else if (idx.type === 'FULLTEXT') idxKeyword = 'FULLTEXT KEY';
      else if (idx.type === 'SPATIAL') idxKeyword = 'SPATIAL KEY';

      let idxDef = `ADD ${idxKeyword} ${qMy(idxName)} (${colParts})`;
      if (idx.method && (idx.method === 'BTREE' || idx.method === 'HASH')) {
        idxDef += ` USING ${idx.method}`;
      }
      if (idx.comment && idx.comment.trim()) {
        idxDef += ` COMMENT '${idx.comment.trim().replace(/'/g, "\\'")}'`;
      }

      const origIdxMatch = origNonPKIdxs.find(
        (o) => o.name === idx.originalName || o.name === idx.name.trim()
      );

      if (!origIdxMatch) {
        statements.push(`ALTER TABLE ${tableTarget} ${idxDef};`);
      } else {
        const colsMatch =
          Boolean(origIdxMatch.columns) &&
          origIdxMatch.columns!.length === validCols.length &&
          origIdxMatch.columns!.every((c, i) => {
            const origLen = origIdxMatch.subParts?.[i] && origIdxMatch.subParts[i] > 0 ? String(origIdxMatch.subParts[i]) : '';
            const origOrder = origIdxMatch.descending?.[i] ? 'DESC' : 'ASC';
            return (
              c === validCols[i].name.trim() &&
              origLen === (validCols[i].length || '').trim() &&
              origOrder === validCols[i].order
            );
          });
        const nameMatch = origIdxMatch.name === idxName;
        const origType: IndexDefinition['type'] = origIdxMatch.isUnique
          ? 'UNIQUE'
          : origIdxMatch.type?.toUpperCase() === 'FULLTEXT'
          ? 'FULLTEXT'
          : origIdxMatch.type?.toUpperCase() === 'SPATIAL'
          ? 'SPATIAL'
          : 'INDEX';
        const typeMatch = origType === idx.type;

        if (!colsMatch || !nameMatch || !typeMatch) {
          statements.push(`ALTER TABLE ${tableTarget} DROP INDEX ${qMy(origIdxMatch.name)};`);
          statements.push(`ALTER TABLE ${tableTarget} ${idxDef};`);
        }
      }
    });

    // E. Check Constraints (MariaDB 10.2.1+ & MySQL 8.0.16+)
    const dropChkKeyword = driver === 'mariadb' ? 'DROP CONSTRAINT' : 'DROP CHECK';
    originalCheckConstraints.forEach((origChk) => {
      const stillExists = checkConstraints.some((c) => c.originalName === origChk.name || c.name.trim() === origChk.name);
      if (!stillExists && origChk.name) {
        statements.push(`ALTER TABLE ${tableTarget} ${dropChkKeyword} ${qMy(origChk.name)};`);
      }
    });

    checkConstraints.forEach((chk) => {
      if (!chk.clause.trim()) return;
      const origMatch = originalCheckConstraints.find((o) => o.name === chk.originalName || o.name === chk.name.trim());
      const namePart = chk.name.trim() ? `CONSTRAINT ${qMy(chk.name.trim())} ` : '';
      if (!origMatch) {
        statements.push(`ALTER TABLE ${tableTarget} ADD ${namePart}CHECK (${chk.clause.trim()});`);
      } else if (origMatch.clause.trim() !== chk.clause.trim() || origMatch.name !== chk.name.trim()) {
        if (origMatch.name) {
          statements.push(`ALTER TABLE ${tableTarget} ${dropChkKeyword} ${qMy(origMatch.name)};`);
        }
        statements.push(`ALTER TABLE ${tableTarget} ADD ${namePart}CHECK (${chk.clause.trim()});`);
      }
    });

    // F. Foreign Keys
    originalForeignKeys.forEach((origFk) => {
      const stillExists = foreignKeys.some(
        (fk) => fk.originalName === origFk.constraintName || fk.name.trim() === origFk.constraintName
      );
      if (!stillExists && origFk.constraintName) {
        statements.push(`ALTER TABLE ${tableTarget} DROP FOREIGN KEY ${qMy(origFk.constraintName)};`);
      }
    });

    foreignKeys.forEach((fk) => {
      if (!fk.columnName.trim() || !fk.refTable.trim() || !fk.refColumn.trim()) return;
      const fkName = fk.name.trim() || `fk_${cleanTable}_${fk.columnName.trim()}`;
      const refTbl =
        fk.refSchema.trim() && fk.refSchema.trim() !== database
          ? `${qMy(fk.refSchema.trim())}.${qMy(fk.refTable.trim())}`
          : `${qMy(fk.refTable.trim())}`;
      const fkClause = `ADD CONSTRAINT ${qMy(fkName)} FOREIGN KEY (${fkColumnLists(fk).cols.map(qMy).join(', ')}) REFERENCES ${refTbl} (${fkColumnLists(fk).refs.map(qMy).join(', ')})${
        fk.onDelete ? ` ON DELETE ${fk.onDelete}` : ''
      }${fk.onUpdate ? ` ON UPDATE ${fk.onUpdate}` : ''}`;

      const origMatch = originalForeignKeys.find(
        (o) => o.constraintName === fk.originalName || o.constraintName === fk.name.trim()
      );
      if (!origMatch) {
        statements.push(`ALTER TABLE ${tableTarget} ${fkClause};`);
      } else {
        const changed =
          origMatch.constraintName !== fkName ||
          (origMatch.columns?.length ? origMatch.columns.join(',') : origMatch.columnName) !== fkColumnLists(fk).cols.join(',') ||
          origMatch.refTable !== fk.refTable.trim() ||
          (origMatch.refColumns?.length ? origMatch.refColumns.join(',') : origMatch.refColumn) !== fkColumnLists(fk).refs.join(',') ||
          (origMatch.onUpdate || 'NO ACTION').toUpperCase() !== (fk.onUpdate || 'NO ACTION').toUpperCase() ||
          (origMatch.onDelete || 'NO ACTION').toUpperCase() !== (fk.onDelete || 'NO ACTION').toUpperCase();
        if (changed) {
          statements.push(`ALTER TABLE ${tableTarget} DROP FOREIGN KEY ${qMy(origMatch.constraintName)};`);
          statements.push(`ALTER TABLE ${tableTarget} ${fkClause};`);
        }
      }
    });

    // G. Triggers
    originalTriggers.forEach((origTrg) => {
      const stillExists = triggers.some(
        (t) => t.originalName === origTrg.name || t.name.trim() === origTrg.name
      );
      if (!stillExists && origTrg.name) {
        statements.push(`DROP TRIGGER IF EXISTS ${dbPrefix}${qMy(origTrg.name)};`);
      }
    });

    triggers.forEach((trg) => {
      if (!trg.name.trim() && !trg.statement.trim()) return;
      const trgName = trg.name.trim() || `trg_${cleanTable}_${trg.event.toLowerCase()}`;
      const origMatch = originalTriggers.find(
        (o) => o.name === trg.originalName || o.name === trg.name.trim()
      );
      if (!origMatch) {
        statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg }));
      } else {
        const changed =
          origMatch.name !== trgName ||
          origMatch.timing.toUpperCase() !== trg.timing.toUpperCase() ||
          origMatch.event.toUpperCase() !== trg.event.toUpperCase() ||
          origMatch.statement.trim() !== trg.statement.trim();
        if (changed) {
          statements.push(`DROP TRIGGER IF EXISTS ${dbPrefix}${qMy(origMatch.name)};`);
          statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg }));
        }
      }
    });

    if (tableComment.trim() !== (originalTableComment || '').trim()) {
      statements.push(`ALTER TABLE ${tableTarget} COMMENT = '${tableComment.trim().replace(/'/g, "\\'")}';`);
    }

    // H. MySQL / MariaDB Partitions
    pendingTruncatePartitions.forEach((pName) => {
      if (pName.trim()) {
        statements.push(`ALTER TABLE ${tableTarget} TRUNCATE PARTITION ${qMy(pName.trim())};`);
      }
    });

    if (originalMysqlPartitions.length === 0 && mysqlPartitionMethod.trim()) {
      const partClause = buildMySqlPartitionClause(
        mysqlPartitionMethod,
        mysqlPartitionExpr,
        mysqlPartitionCount,
        mysqlPartitions
      );
      if (partClause) {
        statements.push(`ALTER TABLE ${tableTarget}\n  ${partClause};`);
      }
    } else if (originalMysqlPartitions.length > 0) {
      originalMysqlPartitions.forEach((origP) => {
        const stillExists = mysqlPartitions.some(
          (p) => p.originalName === origP.name || p.name.trim() === origP.name
        );
        if (!stillExists && origP.name) {
          statements.push(`ALTER TABLE ${tableTarget} DROP PARTITION ${qMy(origP.name)};`);
        }
      });

      const isList = mysqlPartitionMethod.toUpperCase().startsWith('LIST');
      const isRange = mysqlPartitionMethod.toUpperCase().startsWith('RANGE');
      if (isRange || isList) {
        mysqlPartitions.forEach((p) => {
          const pName = p.name.trim();
          const desc = p.description.trim();
          if (!pName || !desc) return;
          const origMatch = originalMysqlPartitions.find(
            (o) => o.name === p.originalName || o.name === pName
          );
          if (!origMatch) {
            const valClause = isList
              ? `VALUES IN (${desc})`
              : `VALUES LESS THAN ${desc.toUpperCase() === 'MAXVALUE' ? 'MAXVALUE' : `(${desc})`}`;
            statements.push(`ALTER TABLE ${tableTarget} ADD PARTITION (PARTITION ${qMy(pName)} ${valClause});`);
          }
        });
      }
    }

    if (cleanTable !== initialTableName) {
      statements.push(`ALTER TABLE ${tableTarget} RENAME TO ${qMy(cleanTable)};`);
    }
  } else if (isPostgres) {
    originalColumns.forEach((orig) => {
      const stillExists = validNewCols.some((c) =>
        c.originalName ? c.originalName === orig.name : c.name.trim() === orig.name
      );
      if (!stillExists) {
        statements.push(`ALTER TABLE ${tableTarget} DROP COLUMN "${orig.name}";`);
      }
    });

    validNewCols.forEach((col) => {
      const colName = col.name.trim();
      const origMatch = originalColumns.find((o) =>
        col.originalName ? o.name === col.originalName : o.name === colName
      );
      const kind = col.columnKind || 'NORMAL';
      const isGenerated = kind === 'STORED';
      const upperType = col.dataType.toUpperCase();
      const isSerial = upperType === 'SERIAL' || upperType === 'BIGSERIAL' || upperType === 'SMALLSERIAL';
      const newFullType = buildPgFullType(col.dataType, col.lengthOrValues, col.arraySuffix || '');
      let colDef = `"${colName}" ${newFullType}`;

      if (!origMatch) {
        if (isGenerated && col.defaultValue.trim()) {
          colDef += ` GENERATED ALWAYS AS (${col.defaultValue.trim()}) STORED`;
        }
        if (col.isNotNull || col.isPrimaryKey) colDef += ' NOT NULL';
        if (col.isAutoIncrement && !isGenerated && !isSerial) {
          colDef += ' GENERATED BY DEFAULT AS IDENTITY';
        }
        if (!isGenerated && !col.isAutoIncrement && col.defaultValue.trim()) {
          colDef += ` DEFAULT ${formatPgDefaultExpr(col.defaultValue)}`;
        }
        statements.push(`ALTER TABLE ${tableTarget} ADD COLUMN ${colDef};`);
      } else {
        const targetColName = origMatch.name !== colName ? colName : origMatch.name;
        if (origMatch.name !== colName) {
          statements.push(`ALTER TABLE ${tableTarget} RENAME COLUMN "${origMatch.name}" TO "${colName}";`);
        }
        if (normalizePgType(origMatch.dataType) !== normalizePgType(newFullType)) {
          statements.push(`ALTER TABLE ${tableTarget} ALTER COLUMN "${targetColName}" TYPE ${newFullType} USING "${targetColName}"::${newFullType};`);
        }
        if (origMatch.isNullable === col.isNotNull) {
          statements.push(
            `ALTER TABLE ${tableTarget} ALTER COLUMN "${targetColName}" ${col.isNotNull ? 'SET NOT NULL' : 'DROP NOT NULL'};`
          );
        }
        const origDef = (origMatch.defaultValue || '').trim();
        const isSerialDefault = Boolean(origMatch.isAutoIncrement && col.isAutoIncrement && /^nextval\s*\(/i.test(origDef));
        const newDef = !isGenerated && !col.isAutoIncrement ? col.defaultValue.trim() : '';
        if (!isSerialDefault && origMatch.defaultKind !== 'IDENTITY_ALWAYS' && origMatch.defaultKind !== 'IDENTITY_BY_DEFAULT' && origMatch.defaultKind !== 'GENERATED_STORED') {
          if (origDef !== newDef) {
            if (!newDef) {
              statements.push(`ALTER TABLE ${tableTarget} ALTER COLUMN "${targetColName}" DROP DEFAULT;`);
            } else {
              statements.push(`ALTER TABLE ${tableTarget} ALTER COLUMN "${targetColName}" SET DEFAULT ${formatPgDefaultExpr(newDef)};`);
            }
          }
        }
      }
    });

    // PostgreSQL Primary Key diff
    const newPkCols = validNewCols.filter((c) => c.isPrimaryKey).map((c) => c.name.trim());
    const pkChanged =
      originalPrimaryKeys.length !== newPkCols.length ||
      originalPrimaryKeys.some((pk, i) => pk !== newPkCols[i]);
    if (pkChanged) {
      if (originalPrimaryKeys.length > 0) {
        const pkIdx = originalIndexes.find((ix) => ix.isPrimary);
        const pkConstraintName = pkIdx?.name || `${initialTableName}_pkey`;
        statements.push(`ALTER TABLE ${tableTarget} DROP CONSTRAINT IF EXISTS "${pkConstraintName}";`);
      }
      if (newPkCols.length > 0) {
        statements.push(`ALTER TABLE ${tableTarget} ADD PRIMARY KEY (${newPkCols.map((c) => `"${c}"`).join(', ')});`);
      }
    }

    // PostgreSQL Indexes diff
    originalIndexes.forEach((origIdx) => {
      if (origIdx.isPrimary) return;
      const stillExists = indexes.some(
        (ix) => ix.originalName === origIdx.name || ix.name.trim() === origIdx.name
      );
      if (!stillExists && origIdx.name) {
        statements.push(`DROP INDEX IF EXISTS ${schemaPrefix}"${origIdx.name}";`);
      }
    });

    const pgValidMethods = ['BTREE', 'HASH', 'GIN', 'GIST', 'BRIN', 'SPGIST', 'HNSW', 'IVFFLAT'];
    const buildPgIndexColsExpr = (idx: IndexDefinition, validCols: IndexColumnConfig[]) => {
      const methodUpper = (idx.method || '').toUpperCase();
      const isVecMethod = methodUpper === 'HNSW' || methodUpper === 'IVFFLAT';
      return validCols
        .map((c, colIdx) => {
          const colMeta = validNewCols.find((nc) => nc.name.trim() === c.name.trim());
          const vecInfo = colMeta ? detectPgVectorColumnKind(colMeta.dataType, colMeta.lengthOrValues ? `${colMeta.dataType}(${colMeta.lengthOrValues})` : colMeta.dataType) : null;
          let expr = `"${c.name.trim()}"`;
          if (isVecMethod && colIdx === 0 && idx.quantization && idx.quantization !== 'none') {
            const dims = vecInfo?.dims || (colMeta?.lengthOrValues ? parseInt(colMeta.lengthOrValues, 10) : 0);
            if (idx.quantization === 'halfvec' && dims > 0) {
              expr = `(${expr}::halfvec(${dims}))`;
            } else if (idx.quantization === 'binary' && dims > 0) {
              expr = `(binary_quantize(${expr})::bit(${dims}))`;
            }
          }
          if (isVecMethod && colIdx === 0 && idx.opclass?.trim()) {
            expr += ` ${idx.opclass.trim()}`;
          } else if (!isVecMethod && c.order === 'DESC') {
            expr += ' DESC';
          }
          return expr;
        })
        .join(', ');
    };
    const buildPgIndexWithClause = (idx: IndexDefinition) => {
      const methodUpper = (idx.method || '').toUpperCase();
      const parts: string[] = [];
      if (methodUpper === 'HNSW') {
        if (idx.withM?.trim()) parts.push(`m = ${idx.withM.trim()}`);
        if (idx.withEfConstruction?.trim()) parts.push(`ef_construction = ${idx.withEfConstruction.trim()}`);
      } else if (methodUpper === 'IVFFLAT') {
        if (idx.withLists?.trim()) parts.push(`lists = ${idx.withLists.trim()}`);
      }
      return parts.length > 0 ? ` WITH (${parts.join(', ')})` : '';
    };

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter((c) => c.name.trim() && validNewCols.some((nc) => nc.name.trim() === c.name.trim()));
      if (validCols.length === 0) return;
      const idxName = idx.name.trim() || `idx_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
      const origMatch = originalIndexes.find(
        (o) => !o.isPrimary && (o.name === idx.originalName || o.name === idxName)
      );
      const uniqueKw = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';
      const methodUpper = (idx.method || '').toUpperCase();
      const methodKw = methodUpper && pgValidMethods.includes(methodUpper) ? ` USING ${methodUpper}` : '';
      const cols = buildPgIndexColsExpr(idx, validCols);
      const withClause = buildPgIndexWithClause(idx);
      const whereClause = idx.whereClause?.trim() ? ` WHERE ${idx.whereClause.trim()}` : '';
      const concKw = idx.concurrently ? 'CONCURRENTLY ' : '';
      if (!origMatch) {
        statements.push(`CREATE ${uniqueKw}INDEX ${concKw}IF NOT EXISTS "${idxName}" ON ${tableTarget}${methodKw} (${cols})${withClause}${whereClause};`);
      } else {
        const origColsSig = (origMatch.columns || []).join(',');
        const newColsSig = validCols.map((c) => c.name.trim()).join(',');
        const methodChanged = methodUpper && origMatch.method && origMatch.method.toUpperCase() !== methodUpper;
        const hasPgVecOpts = Boolean(idx.opclass?.trim() || idx.withM?.trim() || idx.withEfConstruction?.trim() || idx.withLists?.trim() || (idx.quantization && idx.quantization !== 'none') || idx.whereClause?.trim());
        if (origMatch.name !== idxName || origColsSig !== newColsSig || origMatch.isUnique !== (idx.type === 'UNIQUE') || methodChanged || hasPgVecOpts) {
          statements.push(`DROP INDEX ${concKw}IF EXISTS ${schemaPrefix}"${origMatch.name}";`);
          statements.push(`CREATE ${uniqueKw}INDEX ${concKw}"${idxName}" ON ${tableTarget}${methodKw} (${cols})${withClause}${whereClause};`);
        }
      }
    });

    // PostgreSQL Check Constraints
    originalCheckConstraints.forEach((origChk) => {
      const stillExists = checkConstraints.some((c) => c.originalName === origChk.name || c.name === origChk.name);
      if (!stillExists) {
        statements.push(`ALTER TABLE ${tableTarget} DROP CONSTRAINT IF EXISTS "${origChk.name}";`);
      }
    });

    checkConstraints.forEach((chk) => {
      if (!chk.clause.trim()) return;
      const origMatch = originalCheckConstraints.find((o) => o.name === chk.originalName || o.name === chk.name);
      if (!origMatch) {
        const namePart = chk.name.trim() ? `CONSTRAINT "${chk.name.trim()}" ` : '';
        statements.push(`ALTER TABLE ${tableTarget} ADD ${namePart}CHECK (${chk.clause.trim()});`);
      }
    });

    // PostgreSQL Foreign Keys
    originalForeignKeys.forEach((origFk) => {
      const stillExists = foreignKeys.some(
        (fk) => fk.originalName === origFk.constraintName || fk.name.trim() === origFk.constraintName
      );
      if (!stillExists && origFk.constraintName) {
        statements.push(`ALTER TABLE ${tableTarget} DROP CONSTRAINT IF EXISTS "${origFk.constraintName}";`);
      }
    });

    foreignKeys.forEach((fk) => {
      if (!fk.columnName.trim() || !fk.refTable.trim() || !fk.refColumn.trim()) return;
      const fkName = fk.name.trim() || `fk_${cleanTable}_${fk.columnName.trim()}`;
      const refTbl = fk.refSchema.trim()
        ? `"${fk.refSchema.trim()}"."${fk.refTable.trim()}"`
        : `"${fk.refTable.trim()}"`;
      const fkClause = `ADD CONSTRAINT "${fkName}" FOREIGN KEY ("${fk.columnName.trim()}") REFERENCES ${refTbl} ("${fk.refColumn.trim()}")${
        fk.onDelete ? ` ON DELETE ${fk.onDelete}` : ''
      }${fk.onUpdate ? ` ON UPDATE ${fk.onUpdate}` : ''}`;

      const origMatch = originalForeignKeys.find(
        (o) => o.constraintName === fk.originalName || o.constraintName === fk.name.trim()
      );
      if (!origMatch) {
        statements.push(`ALTER TABLE ${tableTarget} ${fkClause};`);
      } else {
        const changed =
          origMatch.constraintName !== fkName ||
          origMatch.columnName !== fk.columnName.trim() ||
          origMatch.refTable !== fk.refTable.trim() ||
          origMatch.refColumn !== fk.refColumn.trim() ||
          (origMatch.onUpdate || 'NO ACTION').toUpperCase() !== (fk.onUpdate || 'NO ACTION').toUpperCase() ||
          (origMatch.onDelete || 'NO ACTION').toUpperCase() !== (fk.onDelete || 'NO ACTION').toUpperCase();
        if (changed) {
          statements.push(`ALTER TABLE ${tableTarget} DROP CONSTRAINT IF EXISTS "${origMatch.constraintName}";`);
          statements.push(`ALTER TABLE ${tableTarget} ${fkClause};`);
        }
      }
    });

    // PostgreSQL Triggers
    originalTriggers.forEach((origTrg) => {
      const stillExists = triggers.some(
        (t) => t.originalName === origTrg.name || t.name.trim() === origTrg.name
      );
      if (!stillExists && origTrg.name) {
        statements.push(`DROP TRIGGER IF EXISTS "${origTrg.name}" ON ${tableTarget};`);
      }
    });

    triggers.forEach((trg) => {
      if (!trg.name.trim() && !trg.statement.trim()) return;
      const trgName = trg.name.trim() || `trg_${cleanTable}_${trg.event.toLowerCase()}`;
      const origMatch = originalTriggers.find(
        (o) => o.name === trg.originalName || o.name === trg.name.trim()
      );
      if (!origMatch) {
        statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg }));
      } else {
        const changed =
          origMatch.name !== trgName ||
          origMatch.timing.toUpperCase() !== trg.timing.toUpperCase() ||
          origMatch.event.toUpperCase() !== trg.event.toUpperCase() ||
          origMatch.statement.trim() !== trg.statement.trim();
        if (changed) {
          statements.push(`DROP TRIGGER IF EXISTS "${origMatch.name}" ON ${tableTarget};`);
          statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg }));
        }
      }
    });

    // PostgreSQL Comments
    if (tableComment.trim() !== originalTableComment.trim()) {
      statements.push(`COMMENT ON TABLE ${tableTarget} IS '${tableComment.trim().replace(/'/g, "''")}';`);
    }

    validNewCols.forEach((col) => {
      const orig = originalColumns.find((o) => o.name === col.originalName || o.name === col.name);
      if (col.comment.trim() && (!orig || orig.comment !== col.comment)) {
        statements.push(`COMMENT ON COLUMN ${tableTarget}."${col.name.trim()}" IS '${col.comment.trim().replace(/'/g, "''")}';`);
      }
    });

    if (cleanTable !== initialTableName) {
      statements.push(`ALTER TABLE ${tableTarget} RENAME TO "${cleanTable}";`);
    }
  } else if (driver === 'mssql' || driver === 'sqlserver') {
    const msSchema = (targetSchema || 'dbo').trim();
    const schemaPrefix = targetSchema ? `${qMs(targetSchema)}.` : '';
    const mssqlTarget = `${schemaPrefix}${qMs(initialTableName)}`;
    let dfVarCounter = 0;
    const pushDropMssqlDefault = (colName: string) => {
      dfVarCounter += 1;
      const dfVar = `@df_${dfVarCounter}`;
      const escTarget = mssqlTarget.replace(/'/g, "''");
      const escCol = colName.replace(/'/g, "''");
      statements.push(
        `DECLARE ${dfVar} sysname = (SELECT name FROM sys.default_constraints WHERE parent_object_id = OBJECT_ID(N'${escTarget}') AND parent_column_id = COLUMNPROPERTY(OBJECT_ID(N'${escTarget}'), N'${escCol}', 'ColumnId'));`
      );
      statements.push(
        `IF ${dfVar} IS NOT NULL EXEC(N'ALTER TABLE ${escTarget} DROP CONSTRAINT ' + QUOTENAME(${dfVar}));`
      );
    };

    // 1. Dropped columns (drop any default constraint first)
    originalColumns.forEach((orig) => {
      const stillExists = validNewCols.some(
        (c) => c.originalName === orig.name || c.name.trim().toLowerCase() === orig.name.toLowerCase()
      );
      if (!stillExists) {
        pushDropMssqlDefault(orig.name);
        statements.push(`ALTER TABLE ${mssqlTarget} DROP COLUMN ${qMs(orig.name)};`);
      }
    });

    // 2. Added / modified columns
    validNewCols.forEach((col) => {
      const colName = col.name.trim();
      const origMatch = originalColumns.find(
        (o) => o.name === col.originalName || o.name.toLowerCase() === colName.toLowerCase()
      );
      let colType = col.dataType.toUpperCase();
      if (col.lengthOrValues.trim()) colType += `(${col.lengthOrValues.trim()})`;
      const nullClause = col.isNotNull || col.isPrimaryKey ? 'NOT NULL' : 'NULL';

      if (!origMatch) {
        let defClause = `${qMs(colName)} ${colType} ${nullClause}`;
        if (col.isAutoIncrement) defClause += ' IDENTITY(1,1)';
        if (col.defaultValue.trim()) {
          defClause += ` DEFAULT ${formatMssqlDefaultExpr(col.defaultValue)}`;
        }
        statements.push(`ALTER TABLE ${mssqlTarget} ADD ${defClause};`);
        if (col.comment.trim()) {
          statements.push(
            buildMssqlExtendedPropStmt('add', msSchema, initialTableName, col.comment.trim(), colName)
          );
        }
      } else {
        if (origMatch.name !== colName) {
          const objPath = targetSchema
            ? `${qMs(targetSchema)}.${qMs(initialTableName)}.${qMs(origMatch.name)}`
            : `${qMs(initialTableName)}.${qMs(origMatch.name)}`;
          statements.push(
            `EXEC sp_rename '${objPath.replace(/'/g, "''")}', '${colName.replace(/'/g, "''")}', 'COLUMN';`
          );
        }
        const origParsed = parseColumnType(origMatch.dataType);
        const typeChanged =
          origParsed.baseType !== col.dataType.toUpperCase() ||
          origParsed.lengthOrValues !== col.lengthOrValues.trim();
        const nullChanged = origMatch.isNullable === col.isNotNull;
        if (typeChanged || nullChanged) {
          statements.push(`ALTER TABLE ${mssqlTarget} ALTER COLUMN ${qMs(colName)} ${colType} ${nullClause};`);
        }

        const origDef = (origMatch.defaultValue ?? '').trim();
        const newDef = col.defaultValue.trim();
        if (origDef !== newDef) {
          pushDropMssqlDefault(colName);
          if (newDef) {
            const dfName = `DF_${cleanTable}_${colName}`;
            statements.push(
              `ALTER TABLE ${mssqlTarget} ADD CONSTRAINT ${qMs(dfName)} DEFAULT ${formatMssqlDefaultExpr(newDef)} FOR ${qMs(colName)};`
            );
          }
        }

        const origColComment = (origMatch.comment || '').trim();
        const newColComment = col.comment.trim();
        if (origColComment !== newColComment) {
          if (!origColComment && newColComment) {
            statements.push(
              buildMssqlExtendedPropStmt('add', msSchema, initialTableName, newColComment, colName)
            );
          } else if (origColComment && newColComment) {
            statements.push(
              buildMssqlExtendedPropStmt('update', msSchema, initialTableName, newColComment, colName)
            );
          } else if (origColComment && !newColComment) {
            statements.push(
              buildMssqlExtendedPropStmt('drop', msSchema, initialTableName, '', colName)
            );
          }
        }
      }
    });

    // 3. Primary Key diff
    const newPkCols = validNewCols.filter((c) => c.isPrimaryKey).map((c) => c.name.trim());
    const pkChanged =
      originalPrimaryKeys.length !== newPkCols.length ||
      originalPrimaryKeys.some((pk, i) => pk !== newPkCols[i]);
    if (pkChanged) {
      if (originalPrimaryKeys.length > 0) {
        const pkIdx = originalIndexes.find((ix) => ix.isPrimary);
        if (pkIdx?.name) {
          statements.push(`ALTER TABLE ${mssqlTarget} DROP CONSTRAINT ${qMs(pkIdx.name)};`);
        } else {
          dfVarCounter += 1;
          const pkVar = `@pk_${dfVarCounter}`;
          const escTarget = mssqlTarget.replace(/'/g, "''");
          statements.push(
            `DECLARE ${pkVar} sysname = (SELECT name FROM sys.key_constraints WHERE parent_object_id = OBJECT_ID(N'${escTarget}') AND type = 'PK');`
          );
          statements.push(
            `IF ${pkVar} IS NOT NULL EXEC(N'ALTER TABLE ${escTarget} DROP CONSTRAINT ' + QUOTENAME(${pkVar}));`
          );
        }
      }
      if (newPkCols.length > 0) {
        statements.push(
          `ALTER TABLE ${mssqlTarget} ADD CONSTRAINT ${qMs(`PK_${cleanTable}`)} PRIMARY KEY (${newPkCols.map(qMs).join(', ')});`
        );
      }
    }

    // 4. Indexes diff
    originalIndexes.forEach((origIdx) => {
      if (origIdx.isPrimary) return;
      const stillExists = indexes.some(
        (i) => i.originalName === origIdx.name || i.name.trim() === origIdx.name
      );
      if (!stillExists && origIdx.name) {
        statements.push(`DROP INDEX ${qMs(origIdx.name)} ON ${mssqlTarget};`);
      }
    });

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter(
        (c) => c.name.trim() && validNewCols.some((nc) => nc.name.trim() === c.name.trim())
      );
      if (validCols.length === 0) return;
      const idxName = idx.name.trim() || `idx_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
      const origIdxMatch = originalIndexes.find(
        (o) => !o.isPrimary && (o.name === idx.originalName || o.name === idxName)
      );
      const uniqueKw = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';
      const cols = validCols.map((c) => `${qMs(c.name.trim())} ${c.order}`).join(', ');
      if (!origIdxMatch) {
        statements.push(`CREATE ${uniqueKw}INDEX ${qMs(idxName)} ON ${mssqlTarget} (${cols});`);
      } else {
        const origColsSig = (origIdxMatch.columns || []).join(',');
        const newColsSig = validCols.map((c) => c.name.trim()).join(',');
        if (
          origIdxMatch.name !== idxName ||
          origColsSig !== newColsSig ||
          origIdxMatch.isUnique !== (idx.type === 'UNIQUE')
        ) {
          statements.push(`DROP INDEX ${qMs(origIdxMatch.name)} ON ${mssqlTarget};`);
          statements.push(`CREATE ${uniqueKw}INDEX ${qMs(idxName)} ON ${mssqlTarget} (${cols});`);
        }
      }
    });

    // 5. Check Constraints diff
    originalCheckConstraints.forEach((origChk) => {
      const stillExists = checkConstraints.some(
        (c) => c.originalName === origChk.name || c.name.trim() === origChk.name
      );
      if (!stillExists && origChk.name) {
        statements.push(`ALTER TABLE ${mssqlTarget} DROP CONSTRAINT ${qMs(origChk.name)};`);
      }
    });

    checkConstraints.forEach((chk) => {
      if (!chk.clause.trim()) return;
      const origMatch = originalCheckConstraints.find(
        (o) => o.name === chk.originalName || o.name === chk.name.trim()
      );
      const namePart = chk.name.trim() ? `CONSTRAINT ${qMs(chk.name.trim())} ` : '';
      if (!origMatch) {
        statements.push(`ALTER TABLE ${mssqlTarget} ADD ${namePart}CHECK (${chk.clause.trim()});`);
      } else if (origMatch.clause.trim() !== chk.clause.trim() || origMatch.name !== chk.name.trim()) {
        if (origMatch.name) {
          statements.push(`ALTER TABLE ${mssqlTarget} DROP CONSTRAINT ${qMs(origMatch.name)};`);
        }
        statements.push(`ALTER TABLE ${mssqlTarget} ADD ${namePart}CHECK (${chk.clause.trim()});`);
      }
    });

    // 6. Foreign Keys diff
    originalForeignKeys.forEach((origFk) => {
      const stillExists = foreignKeys.some(
        (fk) => fk.originalName === origFk.constraintName || fk.name.trim() === origFk.constraintName
      );
      if (!stillExists && origFk.constraintName) {
        statements.push(`ALTER TABLE ${mssqlTarget} DROP CONSTRAINT ${qMs(origFk.constraintName)};`);
      }
    });

    foreignKeys.forEach((fk) => {
      if (!fk.columnName.trim() || !fk.refTable.trim() || !fk.refColumn.trim()) return;
      const fkName = fk.name.trim() || `fk_${cleanTable}_${fk.columnName.trim()}`;
      const refTbl = fk.refSchema.trim()
        ? `${qMs(fk.refSchema.trim())}.${qMs(fk.refTable.trim())}`
        : `${qMs(fk.refTable.trim())}`;
      const { cols, refs } = fkColumnLists(fk);
      const fkClause = `ADD CONSTRAINT ${qMs(fkName)} FOREIGN KEY (${cols.map(qMs).join(', ')}) REFERENCES ${refTbl} (${refs.map(qMs).join(', ')})${
        fk.onDelete ? ` ON DELETE ${fk.onDelete}` : ''
      }${fk.onUpdate ? ` ON UPDATE ${fk.onUpdate}` : ''}`;

      const origMatch = originalForeignKeys.find(
        (o) => o.constraintName === fk.originalName || o.constraintName === fk.name.trim()
      );
      if (!origMatch) {
        statements.push(`ALTER TABLE ${mssqlTarget} ${fkClause};`);
      } else {
        const changed =
          origMatch.constraintName !== fkName ||
          (origMatch.columns?.length ? origMatch.columns.join(',') : origMatch.columnName) !== cols.join(',') ||
          origMatch.refTable !== fk.refTable.trim() ||
          (origMatch.refColumns?.length ? origMatch.refColumns.join(',') : origMatch.refColumn) !== refs.join(',') ||
          (origMatch.onUpdate || 'NO ACTION').toUpperCase() !== (fk.onUpdate || 'NO ACTION').toUpperCase() ||
          (origMatch.onDelete || 'NO ACTION').toUpperCase() !== (fk.onDelete || 'NO ACTION').toUpperCase();
        if (changed) {
          statements.push(`ALTER TABLE ${mssqlTarget} DROP CONSTRAINT ${qMs(origMatch.constraintName)};`);
          statements.push(`ALTER TABLE ${mssqlTarget} ${fkClause};`);
        }
      }
    });

    // 7. Table comment diff
    const origTblComment = (originalTableComment || '').trim();
    const newTblComment = tableComment.trim();
    if (origTblComment !== newTblComment) {
      if (!origTblComment && newTblComment) {
        statements.push(buildMssqlExtendedPropStmt('add', msSchema, initialTableName, newTblComment));
      } else if (origTblComment && newTblComment) {
        statements.push(buildMssqlExtendedPropStmt('update', msSchema, initialTableName, newTblComment));
      } else if (origTblComment && !newTblComment) {
        statements.push(buildMssqlExtendedPropStmt('drop', msSchema, initialTableName, ''));
      }
    }

    // 8. Table rename
    if (cleanTable !== initialTableName) {
      const oldPath = targetSchema ? `${qMs(targetSchema)}.${qMs(initialTableName)}` : qMs(initialTableName);
      statements.push(`EXEC sp_rename '${oldPath.replace(/'/g, "''")}', '${cleanTable.replace(/'/g, "''")}';`);
    }

    // 9. Triggers diff (DROP TRIGGER can run inside tx; CREATE TRIGGER must be first in its own batch separated by GO)
    originalTriggers.forEach((origTrg) => {
      const stillExists = triggers.some(
        (t) => t.originalName === origTrg.name || t.name.trim() === origTrg.name
      );
      if (!stillExists && origTrg.name) {
        statements.push(`DROP TRIGGER IF EXISTS ${schemaPrefix}${qMs(origTrg.name)};`);
      }
    });

    triggers.forEach((trg) => {
      if (!trg.name.trim() && !trg.statement.trim()) return;
      const trgName = trg.name.trim() || `trg_${cleanTable}_${trg.event.toLowerCase().replace(/\s+/g, '_')}`;
      const origMatch = originalTriggers.find(
        (o) => o.name === trg.originalName || o.name === trg.name.trim()
      );
      if (!origMatch) {
        mssqlTriggerStatements.push(
          generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg })
        );
      } else {
        const changed =
          origMatch.name !== trgName ||
          origMatch.timing.toUpperCase() !== trg.timing.toUpperCase() ||
          origMatch.event.toUpperCase() !== trg.event.toUpperCase() ||
          origMatch.statement.trim() !== trg.statement.trim();
        if (changed) {
          statements.push(`DROP TRIGGER IF EXISTS ${schemaPrefix}${qMs(origMatch.name)};`);
          mssqlTriggerStatements.push(
            generateTriggerDDL({ driver, database, targetSchema, tableName: cleanTable, trigger: trg })
          );
        }
      }
    });
  } else if (driver === 'oracle') {
    const schemaPrefix = targetSchema ? `${qOr(targetSchema)}.` : '';
    const oracleTarget = `${schemaPrefix}${qOr(initialTableName)}`;

    originalColumns.forEach((orig) => {
      const stillExists = validNewCols.some((c) =>
        c.originalName ? c.originalName === orig.name : c.name.trim() === orig.name
      );
      if (!stillExists) {
        statements.push(`ALTER TABLE ${oracleTarget} DROP COLUMN ${qOr(orig.name)};`);
      }
    });

    validNewCols.forEach((col) => {
      const colName = col.name.trim();
      const origMatch = originalColumns.find((o) =>
        col.originalName ? o.name === col.originalName : o.name === colName
      );
      let colType = col.dataType.toUpperCase();
      if (col.lengthOrValues.trim()) colType += `(${col.lengthOrValues.trim()})`;
      const nullClause = col.isNotNull || col.isPrimaryKey ? ' NOT NULL' : ' NULL';

      if (!origMatch) {
        let defClause = `${qOr(colName)} ${colType}`;
        if (col.defaultValue.trim()) defClause += ` DEFAULT ${col.defaultValue.trim()}`;
        if (col.isNotNull || col.isPrimaryKey) defClause += ' NOT NULL';
        statements.push(`ALTER TABLE ${oracleTarget} ADD (${defClause});`);
      } else {
        if (origMatch.name !== colName) {
          statements.push(`ALTER TABLE ${oracleTarget} RENAME COLUMN ${qOr(origMatch.name)} TO ${qOr(colName)};`);
        }
        const origParsed = parseColumnType(origMatch.dataType);
        const typeChanged =
          origParsed.baseType !== col.dataType.toUpperCase() ||
          origParsed.lengthOrValues !== col.lengthOrValues.trim();
        const nullChanged = origMatch.isNullable === col.isNotNull;
        if (typeChanged || nullChanged) {
          statements.push(`ALTER TABLE ${oracleTarget} MODIFY (${qOr(colName)} ${colType}${nullChanged ? nullClause : ''});`);
        }
      }
    });

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter((c) => c.name.trim() && validNewCols.some((nc) => nc.name.trim() === c.name.trim()));
      if (validCols.length === 0) return;
      const origIdxMatch = originalIndexes.find((o) => o.name === idx.originalName || o.name === idx.name.trim());
      if (!origIdxMatch) {
        const idxName = idx.name.trim() || `idx_${cleanTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
        const uniqueKw = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';
        const cols = validCols.map((c) => `${qOr(c.name.trim())} ${c.order}`).join(', ');
        statements.push(`CREATE ${uniqueKw}INDEX ${qOr(idxName)} ON ${oracleTarget} (${cols});`);
      }
    });

    if (cleanTable !== initialTableName) {
      statements.push(`ALTER TABLE ${oracleTarget} RENAME TO ${qOr(cleanTable)};`);
    }
  } else if (driver === 'clickhouse') {
    const chPrefix = database && database !== 'main' ? `${qMy(database)}.` : '';
    const chTarget = `${chPrefix}${qMy(initialTableName)}`;
    const onClusterClause = chOnCluster.trim() ? ` ON CLUSTER ${qMy(chOnCluster.trim())}` : '';

    originalColumns.forEach((orig) => {
      const stillExists = validNewCols.some(
        (c) => c.originalName === orig.name || c.name.trim().toLowerCase() === orig.name.toLowerCase()
      );
      if (!stillExists) {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} DROP COLUMN ${qMy(orig.name)};`);
      }
    });

    validNewCols.forEach((col) => {
      const colName = col.name.trim();
      const origMatch = originalColumns.find(
        (o) => o.name === col.originalName || o.name.toLowerCase() === colName.toLowerCase()
      );

      if (!origMatch) {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} ADD COLUMN ${formatClickHouseColumnDef(col)};`);
      } else {
        if (origMatch.name !== colName) {
          statements.push(`ALTER TABLE ${chTarget}${onClusterClause} RENAME COLUMN ${qMy(origMatch.name)} TO ${qMy(colName)};`);
        }
        const origParsed = parseColumnType(origMatch.dataType);
        const typeChanged =
          origParsed.baseType !== col.dataType.toUpperCase() ||
          origParsed.lengthOrValues !== col.lengthOrValues.trim();
        const defaultChanged =
          (origMatch.defaultValue || '').trim() !== col.defaultValue.trim() ||
          (origMatch.defaultKind || 'DEFAULT') !== (col.defaultKind || 'DEFAULT');
        const origMeta = origMatch as ColumnMeta & { codec?: string; ttl?: string };
        const codecChanged = formatClickHouseCodec(origMeta.codec) !== formatClickHouseCodec(col.codec);
        const ttlChanged = (origMeta.ttl || '').trim() !== (col.columnTtl || '').trim();
        const commentChanged = (origMatch.comment || '').trim() !== col.comment.trim();
        if (typeChanged || defaultChanged || codecChanged || ttlChanged || commentChanged) {
          statements.push(`ALTER TABLE ${chTarget}${onClusterClause} MODIFY COLUMN ${formatClickHouseColumnDef(col)};`);
        }
      }
    });

    // Data Skipping Indexes
    originalIndexes.forEach((origIdx) => {
      const stillExists = indexes.some(
        (i) => i.originalName === origIdx.name || i.name.trim() === origIdx.name
      );
      if (!stillExists && origIdx.name) {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} DROP INDEX ${qMy(origIdx.name)};`);
      }
    });

    indexes.forEach((idx) => {
      const idxName = idx.name.trim();
      const expr = (idx.chExpression || idx.columns.map((c) => qMy(c.name.trim())).join(', ')).trim();
      const skipType = (idx.chSkippingType || 'minmax').trim();
      const granularity = parseInt((idx.chGranularity || '1').trim(), 10) || 1;
      if (!idxName || !expr) return;

      const origMatch = originalIndexes.find(
        (o) => o.name === idx.originalName || o.name === idxName
      );
      if (!origMatch) {
        statements.push(
          `ALTER TABLE ${chTarget}${onClusterClause} ADD INDEX ${qMy(idxName)} ${expr} TYPE ${skipType} GRANULARITY ${granularity};`
        );
      } else {
        const origExpr = (origMatch.expression || (origMatch.columns || []).join(', ')).trim();
        const origType = (origMatch.type || 'minmax').trim();
        const origGran = origMatch.granularity || 1;
        if (origMatch.name !== idxName || origExpr !== expr || origType !== skipType || origGran !== granularity) {
          statements.push(`ALTER TABLE ${chTarget}${onClusterClause} DROP INDEX ${qMy(origMatch.name)};`);
          statements.push(
            `ALTER TABLE ${chTarget}${onClusterClause} ADD INDEX ${qMy(idxName)} ${expr} TYPE ${skipType} GRANULARITY ${granularity};`
          );
        }
      }
    });

    // Projections
    originalProjections.forEach((origProj) => {
      const stillExists = projections.some(
        (p) => p.originalName === origProj.name || p.name.trim() === origProj.name
      );
      if (!stillExists && origProj.name) {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} DROP PROJECTION ${qMy(origProj.name)};`);
      }
    });

    projections.forEach((proj) => {
      const projName = proj.name.trim();
      const query = proj.query.trim();
      if (!projName || !query) return;

      const origMatch = originalProjections.find(
        (o) => o.name === proj.originalName || o.name === projName
      );
      if (!origMatch) {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} ADD PROJECTION ${qMy(projName)} (${query});`);
      } else if (origMatch.name !== projName || origMatch.query.trim() !== query) {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} DROP PROJECTION ${qMy(origMatch.name)};`);
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} ADD PROJECTION ${qMy(projName)} (${query});`);
      }
    });

    if (chTableTtl.trim() !== (originalChTableTtl || '').trim()) {
      if (chTableTtl.trim()) {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} MODIFY TTL ${chTableTtl.trim()};`);
      } else {
        statements.push(`ALTER TABLE ${chTarget}${onClusterClause} REMOVE TTL;`);
      }
    }

    if (cleanTable !== initialTableName) {
      statements.push(`RENAME TABLE ${chTarget} TO ${chPrefix}${qMy(cleanTable)}${onClusterClause};`);
    }
  } else {
    const qi = sqliteQuoteIdentifier;
    const activeTable = cleanTable;

    // 1. Table rename first so subsequent DDL targets the new table name
    if (cleanTable !== initialTableName) {
      statements.push(`ALTER TABLE ${qi(initialTableName)} RENAME TO ${qi(cleanTable)};`);
    }

    // 2. Dropped columns (SQLite >= 3.35)
    originalColumns.forEach((orig) => {
      const stillExists = validNewCols.some(
        (c) => c.originalName === orig.name || c.name.trim().toLowerCase() === orig.name.toLowerCase()
      );
      if (!stillExists) {
        statements.push(`ALTER TABLE ${qi(activeTable)} DROP COLUMN ${qi(orig.name)};`);
      }
    });

    // 3. Added & modified columns
    validNewCols.forEach((col) => {
      const colName = col.name.trim();
      const origMatch =
        (col.originalName
          ? originalColumns.find((o) => o.name === col.originalName)
          : undefined) ||
        originalColumns.find((o) => o.name.toLowerCase() === colName.toLowerCase());
      if (!origMatch) {
        if (col.isPrimaryKey) {
          rebuildReasons.push(`column "${colName}" primary key`);
          return;
        }
        const rawDefault = col.defaultValue.trim();
        if (col.isNotNull && (!rawDefault || rawDefault.toUpperCase() === 'NULL')) {
          validationErrors.push(
            `Column "${colName}": SQLite requires a default value for a NOT NULL column added with ALTER TABLE`
          );
          return;
        }
        let colDef = `${qi(colName)} ${col.dataType.toUpperCase()}`;
        if (col.lengthOrValues.trim()) {
          colDef += `(${col.lengthOrValues.trim()})`;
        }
        if (col.isNotNull) {
          colDef += ' NOT NULL';
        }
        if (rawDefault) {
          colDef += ` DEFAULT ${formatSqliteDefault(rawDefault)}`;
        }
        statements.push(`ALTER TABLE ${qi(activeTable)} ADD COLUMN ${colDef};`);
      } else {
        if (origMatch.name !== colName) {
          statements.push(`ALTER TABLE ${qi(activeTable)} RENAME COLUMN ${qi(origMatch.name)} TO ${qi(colName)};`);
        }
        const origParsed = parseColumnType(origMatch.dataType);
        const typeChanged =
          origParsed.baseType !== col.dataType.toUpperCase() ||
          origParsed.lengthOrValues !== col.lengthOrValues.trim();
        const nullChanged = !origMatch.isNullable !== col.isNotNull;
        const defaultChanged = (origMatch.defaultValue || '').trim() !== col.defaultValue.trim();
        const origIsPk = Boolean(origMatch.isPrimaryKey || originalPrimaryKeys.includes(origMatch.name));
        const pkAttrChanged =
          origIsPk !== col.isPrimaryKey || Boolean(origMatch.isAutoIncrement) !== Boolean(col.isAutoIncrement);

        if (typeChanged) rebuildReasons.push(`column "${colName}" type`);
        if (nullChanged) rebuildReasons.push(`column "${colName}" NOT NULL`);
        if (defaultChanged) rebuildReasons.push(`column "${colName}" default`);
        if (pkAttrChanged) rebuildReasons.push(`column "${colName}" primary key`);
      }
    });

    const newPkCols = validNewCols.filter((c) => c.isPrimaryKey).map((c) => c.name.trim());
    const tablePkChanged =
      originalPrimaryKeys.length !== newPkCols.length ||
      originalPrimaryKeys.some((pk, i) => pk !== newPkCols[i]);
    if (tablePkChanged && !rebuildReasons.some((r) => r.includes('primary key'))) {
      rebuildReasons.push('PRIMARY KEY');
    }

    // 4. SQLite Indexes: drop removed or modified, then create without IF NOT EXISTS
    originalIndexes.forEach((origIdx) => {
      if (origIdx.isPrimary) return;
      const stillExists = indexes.some(
        (ix) => ix.originalName === origIdx.name || ix.name.trim() === origIdx.name
      );
      if (!stillExists && origIdx.name) {
        statements.push(`DROP INDEX IF EXISTS ${qi(origIdx.name)};`);
      }
    });

    indexes.forEach((idx) => {
      const validCols = idx.columns.filter(
        (c) => c.name.trim() && validNewCols.some((nc) => nc.name.trim() === c.name.trim())
      );
      if (validCols.length === 0) return;
      const autoPrefix = idx.type === 'UNIQUE' ? 'uk' : 'idx';
      const idxName = idx.name.trim() || `${autoPrefix}_${activeTable}_${validCols.map((c) => c.name.trim()).join('_')}`;
      const uniqueKw = idx.type === 'UNIQUE' ? 'UNIQUE ' : '';
      const cols = validCols
        .map((c) => (c.order === 'DESC' ? `${qi(c.name.trim())} DESC` : qi(c.name.trim())))
        .join(', ');
      const origMatch = originalIndexes.find(
        (o) => !o.isPrimary && (o.name === idx.originalName || o.name === idxName)
      );
      if (!origMatch) {
        statements.push(`CREATE ${uniqueKw}INDEX ${qi(idxName)} ON ${qi(activeTable)} (${cols});`);
      } else {
        const origColsSig = (origMatch.columns || [])
          .map((c, i) => `${c}:${origMatch.descending?.[i] ? 'DESC' : 'ASC'}`)
          .join(',');
        const newColsSig = validCols
          .map((c) => `${c.name.trim()}:${c.order === 'DESC' ? 'DESC' : 'ASC'}`)
          .join(',');
        if (
          origMatch.name !== idxName ||
          origColsSig !== newColsSig ||
          Boolean(origMatch.isUnique) !== (idx.type === 'UNIQUE')
        ) {
          statements.push(`DROP INDEX IF EXISTS ${qi(origMatch.name)};`);
          statements.push(`CREATE ${uniqueKw}INDEX ${qi(idxName)} ON ${qi(activeTable)} (${cols});`);
        }
      }
    });

    // 5. SQLite Triggers
    originalTriggers.forEach((origTrg) => {
      const stillExists = triggers.some(
        (t) => t.originalName === origTrg.name || t.name.trim() === origTrg.name
      );
      if (!stillExists && origTrg.name) {
        statements.push(`DROP TRIGGER IF EXISTS ${qi(origTrg.name)};`);
      }
    });

    triggers.forEach((trg) => {
      if (!trg.name.trim() && !trg.statement.trim()) return;
      const trgName = trg.name.trim() || `trg_${activeTable}_${trg.event.toLowerCase()}`;
      const origMatch = originalTriggers.find(
        (o) => o.name === trg.originalName || o.name === trg.name.trim()
      );
      if (!origMatch) {
        statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: activeTable, trigger: trg }));
      } else {
        const changed =
          origMatch.name !== trgName ||
          origMatch.timing.toUpperCase() !== trg.timing.toUpperCase() ||
          origMatch.event.toUpperCase() !== trg.event.toUpperCase() ||
          origMatch.statement.trim() !== trg.statement.trim();
        if (changed) {
          statements.push(`DROP TRIGGER IF EXISTS ${qi(origMatch.name)};`);
          statements.push(generateTriggerDDL({ driver, database, targetSchema, tableName: activeTable, trigger: trg }));
        }
      }
    });

    // 6. CHECK constraints & Foreign Keys (require table rebuild in SQLite)
    const checksChanged =
      checkConstraints.length !== originalCheckConstraints.length ||
      checkConstraints.some((chk) => {
        const orig = originalCheckConstraints.find(
          (o) => o.name === chk.originalName || o.name === chk.name.trim()
        );
        return !orig || orig.clause.trim() !== chk.clause.trim() || orig.name !== chk.name.trim();
      });
    if (checksChanged) {
      rebuildReasons.push('CHECK constraints');
    }

    const fksChanged =
      foreignKeys.length !== originalForeignKeys.length ||
      foreignKeys.some((fk) => {
        const orig = originalForeignKeys.find(
          (o) => o.constraintName === fk.originalName || o.constraintName === fk.name.trim()
        );
        if (!orig) return true;
        const origCols = orig.columns?.length ? orig.columns.join(',') : orig.columnName;
        const origRefs = orig.refColumns?.length ? orig.refColumns.join(',') : orig.refColumn;
        return (
          orig.constraintName !== (fk.name.trim() || orig.constraintName) ||
          origCols !== fkColumnLists(fk).cols.join(',') ||
          orig.refTable !== fk.refTable.trim() ||
          origRefs !== fkColumnLists(fk).refs.join(',') ||
          (orig.onUpdate || 'NO ACTION').toUpperCase() !== (fk.onUpdate || 'NO ACTION').toUpperCase() ||
          (orig.onDelete || 'NO ACTION').toUpperCase() !== (fk.onDelete || 'NO ACTION').toUpperCase()
        );
      });
    if (fksChanged) {
      rebuildReasons.push('FOREIGN KEY constraints');
    }
  }

  const requiresRebuild = rebuildReasons.length > 0;
  const warningLines: string[] = [];
  validationErrors.forEach((err) => {
    warningLines.push(`-- ERROR: ${err}`);
  });

  let sql = '';
  if (driver === 'sqlite' && requiresRebuild) {
    const rebuildSql = buildSqliteTableRebuildSql({
      database,
      initialTableName,
      newTableName: cleanTable,
      originalColumns,
      columns: validNewCols,
      indexes,
      checkConstraints,
      foreignKeys,
      triggers,
      rebuildReasons,
    });
    sql = [...warningLines, rebuildSql].join('\n');
  } else if (statements.length === 0 && mssqlTriggerStatements.length === 0 && warningLines.length === 0) {
    sql = `-- No changes detected for table "${initialTableName}"`;
  } else if (isMssql) {
    const parts: string[] = [];
    if (statements.length > 0) {
      parts.push(`SET XACT_ABORT ON;\nBEGIN TRANSACTION;\n${statements.join('\n')}\nCOMMIT TRANSACTION;`);
    }
    if (mssqlTriggerStatements.length > 0) {
      parts.push(...mssqlTriggerStatements);
    }
    sql = [...warningLines, parts.join('\nGO\n')].join('\n');
  } else if (isPostgres && statements.length > 1 && !statements.some((s) => /\bCONCURRENTLY\b/i.test(s))) {
    sql = `BEGIN;\n${statements.join('\n')}\nCOMMIT;`;
  } else {
    sql = [...warningLines, ...statements].join('\n');
  }

  return { sql, requiresRebuild, rebuildReasons, validationErrors };
}

