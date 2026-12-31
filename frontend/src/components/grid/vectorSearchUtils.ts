import type { ColumnMeta } from '../../types/domain';

export type VectorDistanceMetric = 'cosine' | 'l2' | 'ip' | 'l1' | 'hamming' | 'jaccard';

export interface VectorSearchStats {
  elapsedMs: number;
  count: number;
  maxScore?: number;
  minScore?: number;
  querySql: string;
}

export interface EmbeddingConfig {
  provider: 'openai' | 'gemini' | 'ollama';
  endpoint: string;
  model: string;
  apiKey: string;
  dimensions?: number;
}

export const EMBEDDING_CFG_KEY = 'koda_db_vector_embedding_cfg';

export function loadEmbeddingConfig(): EmbeddingConfig {
  try {
    const raw = localStorage.getItem(EMBEDDING_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const provider: EmbeddingConfig['provider'] =
        parsed.provider === 'gemini' ? 'gemini' : parsed.provider === 'ollama' ? 'ollama' : 'openai';
      let endpoint = parsed.endpoint || 'https://api.openai.com/v1/embeddings';
      return {
        provider,
        endpoint,
        model: parsed.model || (provider === 'ollama' ? 'nomic-embed-text' : 'text-embedding-3-small'),
        apiKey: parsed.apiKey || '',
        dimensions: typeof parsed.dimensions === 'number' && parsed.dimensions > 0 ? parsed.dimensions : undefined,
      };
    }
  } catch {}
  return {
    provider: 'openai',
    endpoint: 'https://api.openai.com/v1/embeddings',
    model: 'text-embedding-3-small',
    apiKey: '',
  };
}

export interface VectorSearchPanelProps {
  connectionId?: string;
  driver: string;
  database: string;
  schema: string;
  tableName: string;
  columns: ColumnMeta[];
  rows: any[][];
  primaryKeys?: string[];
  isSearching: boolean;
  isVectorSearchActive: boolean;
  searchStats: VectorSearchStats | null;
  error: string | null;
  onExecuteVectorSearch: (sql: string, sessionParams?: Record<string, string>) => void;
  onResetSearch: () => void;
  onOpenVectorIndexModal?: () => void;
  onQueryVectorChange?: (vec: number[] | null) => void;
  showVisualization?: boolean;
  onToggleVisualization?: () => void;
  excludeVectors?: boolean;
  onToggleExcludeVectors?: () => void;
}

export function quoteChIdent(ident: string): string {
  return `\`${ident.replace(/`/g, '``')}\``;
}

export interface ClickHouseVectorSearchParams {
  database?: string;
  schema?: string;
  tableName: string;
  vectorCol: string;
  vectorDataType?: string;
  vecJson: string;
  metric: VectorDistanceMetric;
  filter?: string;
  threshold?: number | null;
  limit: number;
  offset?: number;
}

export function buildClickHouseVectorSearchSql({
  database,
  schema,
  tableName,
  vectorCol,
  vectorDataType,
  vecJson,
  metric,
  filter = '',
  threshold = null,
  limit,
  offset = 0,
}: ClickHouseVectorSearchParams): string {
  const chDb = database || (schema && schema !== 'main' ? schema : '');
  const qualifiedTbl = chDb
    ? `${quoteChIdent(chDb)}.${quoteChIdent(tableName)}`
    : quoteChIdent(tableName);
  const colQ = quoteChIdent(vectorCol);

  const dtLower = (vectorDataType || '').toLowerCase();
  const elemType = dtLower.includes('bfloat16')
    ? 'BFloat16'
    : dtLower.includes('float64')
    ? 'Float64'
    : 'Float32';
  const vecExpr = `CAST(${vecJson} AS Array(${elemType}))`;

  const distExpr =
    metric === 'l2'
      ? `L2Distance(${colQ}, ${vecExpr})`
      : metric === 'l1'
      ? `L1Distance(${colQ}, ${vecExpr})`
      : metric === 'ip'
      ? `dotProduct(${colQ}, ${vecExpr})`
      : `cosineDistance(${colQ}, ${vecExpr})`;

  const scoreExpr =
    metric === 'l2' || metric === 'l1'
      ? `${distExpr} AS distance`
      : metric === 'ip'
      ? `${distExpr} AS score`
      : `1 - ${distExpr} AS score`;

  const orderExpr =
    metric === 'l2' || metric === 'l1'
      ? 'distance ASC'
      : metric === 'ip'
      ? `${distExpr} DESC`
      : `${distExpr} ASC`;

  const whereParts: string[] = [`notEmpty(${colQ})`];
  const cleanFilter = filter.trim().replace(/^where\s+/i, '');
  if (cleanFilter) {
    whereParts.push(`(${cleanFilter})`);
  }
  if (threshold !== null) {
    if (metric === 'l2' || metric === 'l1') {
      whereParts.push(`${distExpr} <= ${threshold}`);
    } else if (metric === 'ip') {
      whereParts.push(`${distExpr} >= ${threshold}`);
    } else {
      whereParts.push(`${distExpr} <= ${Number((1 - threshold).toFixed(6))}`);
    }
  }
  const whereSql = `\nWHERE ${whereParts.join(' AND ')}`;
  const offsetSql = offset > 0 ? ` OFFSET ${offset}` : '';
  return `SELECT *, ${scoreExpr}\nFROM ${qualifiedTbl}${whereSql}\nORDER BY ${orderExpr}\nLIMIT ${limit}${offsetSql};`;
}

export function parseVectorText(raw: string): number[] | number[][] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith('[') ? trimmed : `[${trimmed}]`;
  try {
    const parsed = JSON.parse(normalized);
    if (Array.isArray(parsed) && parsed.length > 0) {
      if (parsed.every((x) => typeof x === 'number' && Number.isFinite(x))) {
        return parsed;
      }
      if (
        Array.isArray(parsed[0]) &&
        parsed.every(
          (sub) =>
            Array.isArray(sub) &&
            sub.length > 0 &&
            sub.every((x) => typeof x === 'number' && Number.isFinite(x))
        )
      ) {
        return parsed;
      }
    }
  } catch {}
  return null;
}

export function splitTopLevelKw(input: string, kw: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  const upperKw = kw.toUpperCase();
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      buf += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      buf += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '(') depth++;
      else if (ch === ')' && depth > 0) depth--;
      else if (depth === 0 && i + upperKw.length <= input.length) {
        const prevSpace = i > 0 && /[\s)]/.test(input[i - 1]);
        const nextIdx = i + upperKw.length;
        const nextSpace = nextIdx < input.length && /[\s(]/.test(input[nextIdx]);
        if (prevSpace && nextSpace && input.slice(i, nextIdx).toUpperCase() === upperKw) {
          if (buf.trim()) parts.push(buf.trim());
          buf = '';
          i = nextIdx - 1;
          continue;
        }
      }
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

export function parseQdrantScalar(rawVal: string): any {
  const t = rawVal.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1);
  }
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  if (t !== '' && !Number.isNaN(Number(t))) return Number(t);
  return t;
}

export function hasBalancedOuterParens(s: string): boolean {
  if (s.length < 2 || !s.startsWith('(') || !s.endsWith(')')) return false;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0 && i < s.length - 1) return false;
      }
    }
  }
  return depth === 0;
}

export function parseSimpleQdrantFilter(raw: string): Record<string, any> | null {
  let trimmed = raw.trim();
  if (!trimmed) return null;
  while (hasBalancedOuterParens(trimmed)) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) break;
    trimmed = inner;
  }

  const orBranches = splitTopLevelKw(trimmed, 'OR');
  if (orBranches.length > 1) {
    const should = orBranches
      .map((br) => parseSimpleQdrantFilter(br))
      .filter((f): f is Record<string, any> => f !== null);
    return should.length > 0 ? { should } : null;
  }

  const protectedBetween = trimmed.replace(
    /(\b(?:NOT\s+)?BETWEEN\s+(?:'[^']*'|"[^"]*"|\S+))\s+AND\s+('[^']*'|"[^"]*"|\S+)/gi,
    '$1 \x00 $2'
  );
  const parts = splitTopLevelKw(protectedBetween, 'AND');
  const must: any[] = [];
  const mustNot: any[] = [];

  for (let part of parts) {
    part = part.trim();
    if (!part) continue;
    if (part.startsWith('(') && part.endsWith(')')) {
      const inner = part.slice(1, -1).trim();
      if (inner && (splitTopLevelKw(inner, 'OR').length > 1 || splitTopLevelKw(inner, 'AND').length > 1)) {
        const sub = parseSimpleQdrantFilter(inner.replace(/\x00/g, 'AND'));
        if (sub) must.push(sub);
        continue;
      }
      if (inner) part = inner;
    }

    const nullMatch = part.match(/^([a-zA-Z0-9_."`]+)\s+IS\s+(NOT\s+)?NULL$/i);
    if (nullMatch) {
      const key = nullMatch[1].replace(/^["`]|["`]$/g, '');
      const cond = { is_null: { key } };
      if (nullMatch[2]) mustNot.push(cond);
      else must.push(cond);
      continue;
    }

    const btwMatch = part.match(/^([a-zA-Z0-9_."`]+)\s+(NOT\s+)?BETWEEN\s+(.+?)\s*\x00\s*(.+)$/i);
    if (btwMatch) {
      const key = btwMatch[1].replace(/^["`]|["`]$/g, '');
      const cond = { key, range: { gte: parseQdrantScalar(btwMatch[3]), lte: parseQdrantScalar(btwMatch[4]) } };
      if (btwMatch[2]) mustNot.push(cond);
      else must.push(cond);
      continue;
    }

    const likeMatch = part.match(/^([a-zA-Z0-9_."`]+)\s+(NOT\s+)?(I?LIKE|CONTAINS)\s+(.+)$/i);
    if (likeMatch) {
      const key = likeMatch[1].replace(/^["`]|["`]$/g, '');
      const text = String(parseQdrantScalar(likeMatch[4])).replace(/^[%*]+|[%*]+$/g, '');
      const cond = { key, match: { text } };
      if (likeMatch[2]) mustNot.push(cond);
      else must.push(cond);
      continue;
    }

    const inMatch = part.match(/^([a-zA-Z0-9_."`]+)\s+(NOT\s+)?IN\s*\((.+)\)$/i);
    if (inMatch) {
      const key = inMatch[1].replace(/^["`]|["`]$/g, '');
      const vals = inMatch[3]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const v = parseQdrantScalar(s);
          return key.toLowerCase() === 'id' && typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
        });
      if (vals.length === 0) return null;
      const cond = key.toLowerCase() === 'id' ? { has_id: vals } : { key, match: { any: vals } };
      if (inMatch[2]) mustNot.push(cond);
      else must.push(cond);
      continue;
    }

    const m = part.match(/^([a-zA-Z0-9_."`]+)\s*(!=|<>|>=|<=|=|>|<)\s*(.+)$/);
    if (!m) return null;
    const key = m[1].replace(/^["`]|["`]$/g, '');
    const op = m[2];
    const val = parseQdrantScalar(m[3]);

    if (key.toLowerCase() === 'id') {
      const idVal = typeof val === 'string' && /^\d+$/.test(val) ? Number(val) : val;
      if (op === '=') must.push({ has_id: [idVal] });
      else if (op === '!=' || op === '<>') mustNot.push({ has_id: [idVal] });
      continue;
    }

    if (op === '=') {
      must.push({ key, match: { value: val } });
    } else if (op === '!=' || op === '<>') {
      mustNot.push({ key, match: { value: val } });
    } else {
      const rangeKey = op === '>' ? 'gt' : op === '>=' ? 'gte' : op === '<' ? 'lt' : 'lte';
      must.push({ key, range: { [rangeKey]: val } });
    }
  }
  if (must.length === 0 && mustNot.length === 0) return null;
  const out: Record<string, any> = {};
  if (must.length > 0) out.must = must;
  if (mustNot.length > 0) out.must_not = mustNot;
  return out;
}

