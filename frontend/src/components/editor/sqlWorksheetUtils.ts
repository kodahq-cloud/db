import type { ColumnMeta, ForeignKeyMeta } from '../../types/domain';

export interface TableColumnMeta {
  name: string;
  type: 'table' | 'view';
  columns: ColumnMeta[];
  foreignKeys?: ForeignKeyMeta[];
}

export interface SqlKeywordDef {
  label: string;
  detail: string;
  documentation?: string;
  snippet?: string;
}

export const SQL_KEYWORDS: SqlKeywordDef[] = [
  { label: 'SELECT', detail: 'SQL Keyword', snippet: 'SELECT ' },
  { label: 'SELECT * FROM', detail: 'SQL Snippet', snippet: 'SELECT * FROM ${1:table} WHERE ${2:1=1};' },
  { label: 'FROM', detail: 'SQL Clause', snippet: 'FROM ' },
  { label: 'WHERE', detail: 'SQL Clause', snippet: 'WHERE ' },
  { label: 'JOIN', detail: 'SQL Join', snippet: 'JOIN ${1:table} ON ${2:condition}' },
  { label: 'INNER JOIN', detail: 'SQL Join', snippet: 'INNER JOIN ${1:table} ON ${2:condition}' },
  { label: 'LEFT JOIN', detail: 'SQL Join', snippet: 'LEFT JOIN ${1:table} ON ${2:condition}' },
  { label: 'RIGHT JOIN', detail: 'SQL Join', snippet: 'RIGHT JOIN ${1:table} ON ${2:condition}' },
  { label: 'FULL JOIN', detail: 'SQL Join', snippet: 'FULL JOIN ${1:table} ON ${2:condition}' },
  { label: 'CROSS JOIN', detail: 'SQL Join', snippet: 'CROSS JOIN ${1:table}' },
  { label: 'ON', detail: 'SQL Clause', snippet: 'ON ' },
  { label: 'USING', detail: 'SQL Clause', snippet: 'USING (${1:column})' },
  { label: 'GROUP BY', detail: 'SQL Clause', snippet: 'GROUP BY ' },
  { label: 'ORDER BY', detail: 'SQL Clause', snippet: 'ORDER BY ${1:column} ${2|ASC,DESC|}' },
  { label: 'HAVING', detail: 'SQL Clause', snippet: 'HAVING ' },
  { label: 'LIMIT', detail: 'SQL Clause', snippet: 'LIMIT ${1:100}' },
  { label: 'OFFSET', detail: 'SQL Clause', snippet: 'OFFSET ${1:0}' },
  { label: 'INSERT INTO', detail: 'SQL Statement', snippet: 'INSERT INTO ${1:table} (${2:columns})\nVALUES (${3:values});' },
  { label: 'VALUES', detail: 'SQL Clause', snippet: 'VALUES (${1:values})' },
  { label: 'UPDATE', detail: 'SQL Statement', snippet: 'UPDATE ${1:table}\nSET ${2:col} = ${3:val}\nWHERE ${4:condition};' },
  { label: 'SET', detail: 'SQL Clause', snippet: 'SET ' },
  { label: 'DELETE FROM', detail: 'SQL Statement', snippet: 'DELETE FROM ${1:table} WHERE ${2:condition};' },
  { label: 'TRUNCATE TABLE', detail: 'SQL Statement', snippet: 'TRUNCATE TABLE ${1:table};' },
  { label: 'CREATE TABLE', detail: 'DDL Statement', snippet: 'CREATE TABLE ${1:table_name} (\n  ${2:id} INT PRIMARY KEY AUTO_INCREMENT,\n  ${3:name} VARCHAR(255) NOT NULL\n);' },
  { label: 'ALTER TABLE', detail: 'DDL Statement', snippet: 'ALTER TABLE ${1:table} ' },
  { label: 'DROP TABLE', detail: 'DDL Statement', snippet: 'DROP TABLE IF EXISTS ${1:table};' },
  { label: 'CREATE VIEW', detail: 'DDL Statement', snippet: 'CREATE VIEW ${1:view_name} AS\nSELECT ${2:*}\nFROM ${3:table};' },
  { label: 'DISTINCT', detail: 'SQL Keyword', snippet: 'DISTINCT ' },
  { label: 'UNION', detail: 'SQL Set Operator', snippet: 'UNION\n' },
  { label: 'UNION ALL', detail: 'SQL Set Operator', snippet: 'UNION ALL\n' },
  { label: 'INTERSECT', detail: 'SQL Set Operator', snippet: 'INTERSECT\n' },
  { label: 'EXCEPT', detail: 'SQL Set Operator', snippet: 'EXCEPT\n' },
  { label: 'AND', detail: 'SQL Operator', snippet: 'AND ' },
  { label: 'OR', detail: 'SQL Operator', snippet: 'OR ' },
  { label: 'NOT', detail: 'SQL Operator', snippet: 'NOT ' },
  { label: 'IN', detail: 'SQL Operator', snippet: 'IN (${1:list})' },
  { label: 'NOT IN', detail: 'SQL Operator', snippet: 'NOT IN (${1:list})' },
  { label: 'EXISTS', detail: 'SQL Operator', snippet: 'EXISTS (${1:subquery})' },
  { label: 'NOT EXISTS', detail: 'SQL Operator', snippet: 'NOT EXISTS (${1:subquery})' },
  { label: 'BETWEEN', detail: 'SQL Operator', snippet: 'BETWEEN ${1:min} AND ${2:max}' },
  { label: 'LIKE', detail: 'SQL Operator', snippet: "LIKE '%${1:pattern}%'" },
  { label: 'NOT LIKE', detail: 'SQL Operator', snippet: "NOT LIKE '%${1:pattern}%'" },
  { label: 'ILIKE', detail: 'SQL Operator (Case-Insensitive)', snippet: "ILIKE '%${1:pattern}%'" },
  { label: 'IS NULL', detail: 'SQL Condition', snippet: 'IS NULL' },
  { label: 'IS NOT NULL', detail: 'SQL Condition', snippet: 'IS NOT NULL' },
  { label: 'ASC', detail: 'Sort Order', snippet: 'ASC' },
  { label: 'DESC', detail: 'Sort Order', snippet: 'DESC' },
  { label: 'AS', detail: 'SQL Alias', snippet: 'AS ' },
  { label: 'CASE WHEN', detail: 'Conditional Expression', snippet: 'CASE\n  WHEN ${1:condition} THEN ${2:result}\n  ELSE ${3:default}\nEND' },
  { label: 'PRIMARY KEY', detail: 'Constraint', snippet: 'PRIMARY KEY' },
  { label: 'FOREIGN KEY', detail: 'Constraint', snippet: 'FOREIGN KEY (${1:col}) REFERENCES ${2:ref_tbl}(${3:ref_col})' },
];

export const SQL_FUNCTIONS: SqlKeywordDef[] = [
  // Aggregates
  { label: 'COUNT', detail: 'Aggregate Function', snippet: 'COUNT(${1:*})' },
  { label: 'SUM', detail: 'Aggregate Function', snippet: 'SUM(${1:column})' },
  { label: 'AVG', detail: 'Aggregate Function', snippet: 'AVG(${1:column})' },
  { label: 'MIN', detail: 'Aggregate Function', snippet: 'MIN(${1:column})' },
  { label: 'MAX', detail: 'Aggregate Function', snippet: 'MAX(${1:column})' },
  { label: 'GROUP_CONCAT', detail: 'Aggregate Function', snippet: "GROUP_CONCAT(${1:column} SEPARATOR ', ')" },
  { label: 'STRING_AGG', detail: 'Aggregate Function (Postgres)', snippet: "STRING_AGG(${1:column}, ', ')" },

  // Conditional / Null handling
  { label: 'COALESCE', detail: 'Return first non-null', snippet: 'COALESCE(${1:val1}, ${2:val2})' },
  { label: 'NULLIF', detail: 'Return null if equal', snippet: 'NULLIF(${1:val1}, ${2:val2})' },
  { label: 'IFNULL', detail: 'MySQL null fallback', snippet: 'IFNULL(${1:val}, ${2:fallback})' },

  // String functions
  { label: 'CONCAT', detail: 'String Concatenation', snippet: 'CONCAT(${1:str1}, ${2:str2})' },
  { label: 'LOWER', detail: 'Lowercase String', snippet: 'LOWER(${1:str})' },
  { label: 'UPPER', detail: 'Uppercase String', snippet: 'UPPER(${1:str})' },
  { label: 'TRIM', detail: 'Trim whitespace', snippet: 'TRIM(${1:str})' },
  { label: 'SUBSTRING', detail: 'Extract substring', snippet: 'SUBSTRING(${1:str}, ${2:start}, ${3:length})' },
  { label: 'LENGTH', detail: 'String length', snippet: 'LENGTH(${1:str})' },
  { label: 'REPLACE', detail: 'Replace substring', snippet: 'REPLACE(${1:str}, ${2:from}, ${3:to})' },
  { label: 'LEFT', detail: 'Left substring', snippet: 'LEFT(${1:str}, ${2:len})' },
  { label: 'RIGHT', detail: 'Right substring', snippet: 'RIGHT(${1:str}, ${2:len})' },

  // Date & Time
  { label: 'NOW', detail: 'Current date and time', snippet: 'NOW()' },
  { label: 'CURRENT_TIMESTAMP', detail: 'Current timestamp', snippet: 'CURRENT_TIMESTAMP' },
  { label: 'CURRENT_DATE', detail: 'Current date', snippet: 'CURRENT_DATE' },
  { label: 'CURRENT_TIME', detail: 'Current time', snippet: 'CURRENT_TIME' },
  { label: 'DATE', detail: 'Extract date part', snippet: 'DATE(${1:timestamp})' },
  { label: 'DATEDIFF', detail: 'Date difference', snippet: 'DATEDIFF(${1:end_date}, ${2:start_date})' },
  { label: 'DATE_ADD', detail: 'Add interval to date', snippet: 'DATE_ADD(${1:date}, INTERVAL ${2:1} ${3|DAY,MONTH,YEAR,HOUR|})' },
  { label: 'DATE_SUB', detail: 'Subtract interval from date', snippet: 'DATE_SUB(${1:date}, INTERVAL ${2:1} ${3|DAY,MONTH,YEAR,HOUR|})' },
  { label: 'EXTRACT', detail: 'Extract date/time subfield', snippet: 'EXTRACT(${1|YEAR,MONTH,DAY,HOUR,MINUTE|} FROM ${2:date})' },

  // Math
  { label: 'ROUND', detail: 'Round number', snippet: 'ROUND(${1:num}, ${2:decimals})' },
  { label: 'FLOOR', detail: 'Round down to integer', snippet: 'FLOOR(${1:num})' },
  { label: 'CEIL', detail: 'Round up to integer', snippet: 'CEIL(${1:num})' },
  { label: 'ABS', detail: 'Absolute value', snippet: 'ABS(${1:num})' },

  // JSON / Conversion
  { label: 'CAST', detail: 'Type conversion', snippet: 'CAST(${1:expr} AS ${2|VARCHAR(255),INT,DECIMAL(10,2),DATE,DATETIME,JSON|})' },
  { label: 'JSON_EXTRACT', detail: 'Extract value from JSON', snippet: "JSON_EXTRACT(${1:json_doc}, '$.${2:path}')" },
  { label: 'JSON_UNQUOTE', detail: 'Unquote JSON string', snippet: 'JSON_UNQUOTE(${1:json_val})' },

  // Window
  { label: 'ROW_NUMBER', detail: 'Window Function', snippet: 'ROW_NUMBER() OVER (PARTITION BY ${1:col} ORDER BY ${2:col})' },
  { label: 'RANK', detail: 'Window Function', snippet: 'RANK() OVER (ORDER BY ${1:col})' },
  { label: 'DENSE_RANK', detail: 'Window Function', snippet: 'DENSE_RANK() OVER (ORDER BY ${1:col})' },
  { label: 'LAG', detail: 'Access previous row', snippet: 'LAG(${1:col}, ${2:1}) OVER (ORDER BY ${3:col})' },
  { label: 'LEAD', detail: 'Access next row', snippet: 'LEAD(${1:col}, ${2:1}) OVER (ORDER BY ${3:col})' },
];

export function isInsideStringLiteral(lineContent: string, column: number): boolean {
  let insideSingle = false;
  let insideDouble = false;
  for (let i = 0; i < column - 1; i++) {
    const ch = lineContent[i];
    const prev = i > 0 ? lineContent[i - 1] : '';
    if (ch === "'" && prev !== '\\') {
      if (!insideDouble) insideSingle = !insideSingle;
    } else if (ch === '"' && prev !== '\\') {
      if (!insideSingle) insideDouble = !insideDouble;
    }
  }
  return insideSingle || insideDouble;
}

export interface ParsedQueryTables {
  aliasToTable: Map<string, string>;
  tableToAlias: Map<string, string>;
  tables: string[];
}

export function extractTableAliases(sqlText: string): ParsedQueryTables {
  const aliasToTable = new Map<string, string>();
  const tableToAlias = new Map<string, string>();
  const tables: string[] = [];

  const regex = /\b(?:FROM|JOIN|UPDATE|INTO)\s+(?:`?([a-zA-Z0-9_]+)`?\.)?`?([a-zA-Z0-9_]+)`?(?:\s+(?:AS\s+)?([a-zA-Z0-9_]+))?/gi;

  const nonAliases = new Set([
    'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'ON', 'USING',
    'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'UNION', 'SET', 'SELECT', 'VALUES',
    'AND', 'OR', 'NOT', 'AS', 'NATURAL'
  ]);

  let match: RegExpExecArray | null;
  while ((match = regex.exec(sqlText)) !== null) {
    const tableName = match[2];
    const alias = match[3];

    if (tableName) {
      const tblLower = tableName.toLowerCase();
      if (!tables.some((t) => t.toLowerCase() === tblLower)) {
        tables.push(tableName);
      }
      aliasToTable.set(tblLower, tableName);
      if (alias && !nonAliases.has(alias.toUpperCase())) {
        aliasToTable.set(alias.toLowerCase(), tableName);
        tableToAlias.set(tblLower, alias);
      } else if (!tableToAlias.has(tblLower)) {
        tableToAlias.set(tblLower, tableName);
      }
    }
  }

  return { aliasToTable, tableToAlias, tables };
}

export function stripSqlCommentsAndStrings(sqlText: string): string {
  let out = '';
  let i = 0;
  const n = sqlText.length;
  while (i < n) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];
    // Line comment
    if (ch === '-' && next === '-') {
      while (i < n && sqlText[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    // Block comment (supports nested /* */)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sqlText[i] === '/' && sqlText[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sqlText[i] === '*' && sqlText[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      out += ' ';
      continue;
    }
    // Single-quoted string
    if (ch === "'") {
      i++;
      while (i < n) {
        if (sqlText[i] === "'" && sqlText[i + 1] === "'") {
          i += 2;
        } else if (sqlText[i] === "'") {
          i++;
          break;
        } else {
          i++;
        }
      }
      out += ' ';
      continue;
    }
    // Double-quoted identifier
    if (ch === '"') {
      i++;
      while (i < n) {
        if (sqlText[i] === '"' && sqlText[i + 1] === '"') {
          i += 2;
        } else if (sqlText[i] === '"') {
          i++;
          break;
        } else {
          i++;
        }
      }
      out += ' ';
      continue;
    }
    // Dollar-quoted string ($tag$...$tag$)
    if (ch === '$') {
      const rest = sqlText.slice(i);
      const tagMatch = rest.match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const endIdx = sqlText.indexOf(tag, i + tag.length);
        if (endIdx !== -1) {
          i = endIdx + tag.length;
          out += ' ';
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

export function detectSqlParameters(sqlText: string, driver?: string): string[] {
  const params: string[] = [];
  const seen = new Set<string>();
  const stripped = stripSqlCommentsAndStrings(sqlText);

  // Match :paramName (ensure not ::type cast by checking preceding char is not :)
  const namedRegex = /(?<!:):([a-zA-Z][a-zA-Z0-9_]*)\b/g;
  let match: RegExpExecArray | null;
  while ((match = namedRegex.exec(stripped)) !== null) {
    const p = match[0];
    if (!seen.has(p)) {
      seen.add(p);
      params.push(p);
    }
  }

  // Match $1, $2
  const posRegex = /\$([0-9]+)\b/g;
  while ((match = posRegex.exec(stripped)) !== null) {
    const p = match[0];
    if (!seen.has(p)) {
      seen.add(p);
      params.push(p);
    }
  }

  // Match ? (only if no named or $ params were found; skip for PostgreSQL where ? / ?| / ?& are JSONB operators)
  if (driver !== 'postgres' && params.length === 0 && stripped.includes('?')) {
    let qIdx = 1;
    const qMatches = stripped.match(/\?/g);
    if (qMatches) {
      qMatches.forEach(() => {
        const name = `?${qIdx++}`;
        if (!seen.has(name)) {
          seen.add(name);
          params.push(name);
        }
      });
    }
  }

  return params;
}

export function isDangerousQuery(sqlText: string): boolean {
  const clean = sqlText.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  const upper = clean.toUpperCase();
  const isUpdate = /^UPDATE\s+/i.test(upper);
  const isDelete = /^DELETE\s+FROM\s+/i.test(upper);

  if (isUpdate || isDelete) {
    if (!/\bWHERE\b/i.test(upper)) {
      return true;
    }
  }
  // ClickHouse destructive mutations & partition/table drops
  if (/^ALTER\s+TABLE\s+[\s\S]*\b(?:DELETE|UPDATE)\b[\s\S]*\bWHERE\s+(?:1\s*=\s*1|1|TRUE)\s*(?:SETTINGS\b|;|$)/i.test(clean)) {
    return true;
  }
  if (/^ALTER\s+TABLE\s+[\s\S]*\bDROP\s+PARTITION\b/i.test(upper)) {
    return true;
  }
  if (/^(?:TRUNCATE\s+TABLE|DROP\s+DATABASE)\b/i.test(upper)) {
    return true;
  }
  // Qdrant destructive REST commands: DELETE /collections/<name> or POST .../points/delete with empty filter {}
  if (/^DELETE\s+\/collections\//i.test(clean) && !/\/index\//i.test(clean)) {
    return true;
  }
  if (/^POST\s+\/collections\/[^\s]+\/points\/delete/i.test(clean)) {
    const bodyMatch = clean.match(/\{[\s\S]*\}/);
    if (bodyMatch) {
      try {
        const parsed = JSON.parse(bodyMatch[0]);
        if (parsed?.filter && typeof parsed.filter === 'object' && Object.keys(parsed.filter).length === 0) {
          return true;
        }
      } catch {}
    }
  }
  // Elasticsearch destructive REST commands: DELETE /<index> (not /<index>/_doc/<id>) or POST /<index>/_delete_by_query with match_all
  if (
    /^DELETE\s+\/[a-zA-Z0-9_.*,-]+(?:\?[^\s]*)?$/i.test(clean) &&
    !/^DELETE\s+\/collections\//i.test(clean) &&
    !/\/_doc\//i.test(clean) &&
    !/\/_create\//i.test(clean)
  ) {
    return true;
  }
  if (/^POST\s+\/[^\s]+\/_delete_by_query/i.test(clean)) {
    const bodyMatch = clean.match(/\{[\s\S]*\}/);
    if (!bodyMatch) return true;
    try {
      const parsed = JSON.parse(bodyMatch[0]);
      if (!parsed?.query || parsed.query.match_all !== undefined || Object.keys(parsed.query).length === 0) {
        return true;
      }
    } catch {}
  }
  // MongoDB destructive commands: db.dropDatabase(), db.<coll>.drop(), deleteMany({}), updateMany({}, ...)
  if (
    /\bdb\s*\.\s*dropDatabase\s*\(/i.test(clean) ||
    /\bdb\s*\.\s*(?:[a-zA-Z0-9_$-]+|getCollection\(\s*["'][^"']+["']\s*\))\s*\.\s*drop\s*\(/i.test(clean) ||
    /\bdb\s*\.\s*(?:[a-zA-Z0-9_$-]+|getCollection\(\s*["'][^"']+["']\s*\))\s*\.\s*deleteMany\s*\(\s*\{\s*\}\s*\)/i.test(clean) ||
    /\bdb\s*\.\s*(?:[a-zA-Z0-9_$-]+|getCollection\(\s*["'][^"']+["']\s*\))\s*\.\s*updateMany\s*\(\s*\{\s*\}\s*,/i.test(clean)
  ) {
    return true;
  }
  return false;
}

const TOP_LEVEL_STMT_START_RE =
  /^(?:SELECT|WITH|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|EXPLAIN|SHOW|DESCRIBE|DESC|PRAGMA|USE|CALL|EXEC|MERGE|REPLACE|GRANT|REVOKE|BEGIN|COMMIT|ROLLBACK|SET|GET|POST|PUT|PATCH)\b/i;

export function hasUnclosedJsonBraces(text: string): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== '\\') {
      inString = !inString;
    } else if (!inString) {
      if (ch === '{') depth++;
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
  }
  return depth > 0;
}

export function stripLeadingSqlComments(sqlText: string): string {
  let i = 0;
  const len = sqlText.length;
  while (i < len) {
    if (/\s/.test(sqlText[i])) {
      i++;
    } else if (sqlText[i] === '-' && sqlText[i + 1] === '-') {
      const nl = sqlText.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
    } else if (sqlText[i] === '/' && sqlText[i + 1] === '*') {
      const end = sqlText.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
    } else {
      break;
    }
  }
  return sqlText.slice(i);
}

export function splitSemicolonSegments(fullText: string): Array<{ start: number; end: number; hasSemi: boolean }> {
  const segments: Array<{ start: number; end: number; hasSemi: boolean }> = [];
  let segStart = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let blockCommentDepth = 0;
  let dollarTag: string | null = null;

  for (let i = 0; i < fullText.length; i++) {
    const ch = fullText[i];
    const next = fullText[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (blockCommentDepth > 0) {
      if (ch === '/' && next === '*') {
        blockCommentDepth++;
        i++;
      } else if (ch === '*' && next === '/') {
        blockCommentDepth--;
        i++;
      }
      continue;
    }
    if (dollarTag !== null) {
      if (ch === '$' && fullText.startsWith(dollarTag, i)) {
        i += dollarTag.length - 1;
        dollarTag = null;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'" && next === "'") {
        i++;
      } else if (ch === '\\' && next) {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      if (ch === '`' && next === '`') {
        i++;
      } else if (ch === '`') {
        inBacktick = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
    } else if (ch === '/' && next === '*') {
      blockCommentDepth = 1;
      i++;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '`') {
      inBacktick = true;
    } else if (ch === '$') {
      const tagMatch = fullText.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (tagMatch) {
        dollarTag = tagMatch[0];
        i += dollarTag.length - 1;
      }
    } else if (ch === ';') {
      segments.push({ start: segStart, end: i, hasSemi: true });
      segStart = i + 1;
    }
  }

  if (segStart <= fullText.length) {
    segments.push({ start: segStart, end: fullText.length, hasSemi: false });
  }
  return segments;
}

export function findActiveSqlStatement(fullText: string, offset: number): string {
  const segments = splitSemicolonSegments(fullText);
  const blocks: Array<{ start: number; end: number; lineStart: number; lineEnd: number; text: string }> = [];

  for (const seg of segments) {
    const segText = fullText.slice(seg.start, seg.end);
    if (!segText.trim()) continue;

    // Further split semicolon-free segments on blank lines when the next block starts a new SQL statement
    const subRanges: Array<{ start: number; end: number }> = [];
    const blankLineRe = /\r?\n[ \t]*\r?\n+/g;
    let subStart = seg.start;
    let match: RegExpExecArray | null;

    while ((match = blankLineRe.exec(segText)) !== null) {
      const splitAt = seg.start + match.index;
      const afterStart = splitAt + match[0].length;
      const beforeChunk = fullText.slice(subStart, splitAt).trim();
      const afterChunk = stripLeadingSqlComments(fullText.slice(afterStart, seg.end));
      const prevEndsWithClause =
        /\b(?:AS|UNION|ALL|INTERSECT|EXCEPT)\s*$|[,(]\s*$/i.test(beforeChunk) ||
        hasUnclosedJsonBraces(beforeChunk);

      if (beforeChunk && !prevEndsWithClause && TOP_LEVEL_STMT_START_RE.test(afterChunk)) {
        subRanges.push({ start: subStart, end: splitAt });
        subStart = afterStart;
      }
    }
    subRanges.push({ start: subStart, end: seg.end });

    for (let idx = 0; idx < subRanges.length; idx++) {
      const r = subRanges[idx];
      const raw = fullText.slice(r.start, r.end);
      const trimmed = raw.trim();
      if (!trimmed) continue;

      const leadingWs = raw.length - raw.trimStart().length;
      const trailingWs = raw.length - raw.trimEnd().length;
      const stmtStart = r.start + leadingWs;
      const stmtEnd = r.end - trailingWs;
      const isLastSub = idx === subRanges.length - 1;
      const endWithSemi = isLastSub && seg.hasSemi ? seg.end + 1 : stmtEnd;

      // Expand to line boundaries (without crossing into previous/next lines' statements)
      const prevNl = fullText.lastIndexOf('\n', Math.max(0, stmtStart - 1));
      const lineStart = prevNl === -1 ? 0 : prevNl + 1;
      const nextNl = fullText.indexOf('\n', endWithSemi);
      const lineEnd = nextNl === -1 ? fullText.length : nextNl;

      blocks.push({
        start: stmtStart,
        end: endWithSemi,
        lineStart,
        lineEnd,
        text: trimmed,
      });
    }
  }

  // Exact match on statement span (including trailing semicolon or line indentation/end)
  for (const b of blocks) {
    if (offset >= b.lineStart && offset <= b.lineEnd) {
      return b.text;
    }
  }

  return '';
}

