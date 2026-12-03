import { floatArrayToBitString } from '../../utils/pgvector';

export type VectorDistanceMetric = 'cosine' | 'l2' | 'ip' | 'l1' | 'hamming' | 'jaccard';

export interface PgVectorSearchQueryInput {
  schema: string;
  tableName: string;
  vectorCol: string;
  pgKind: string;
  pgDims?: number | null;
  pgMode: 'similarity' | 'sparse' | 'two_stage' | 'hybrid' | 'by_row';
  metric: VectorDistanceMetric;
  vec: number[] | number[][] | null;
  vecJson: string;
  limit: number;
  filter?: string;
  threshold: number | null;
  pgOversample: number;
  pgSparseLiteral: string;
  pgBitLiteral: string;
  pgHybridTextCol: string;
  pgHybridLang: string;
  pgHybridQuery: string;
  textQuery: string;
  pgRrfK: number;
  pgRowId: string;
  isHybridTextColTsv: boolean;
  primaryKeyCol: string;
}

function quotePgIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Builds the PostgreSQL pgvector search SQL statement for similarity, two-stage quantized,
 * hybrid RRF, sparse/bit, and by-row modes.
 */
export function buildPgVectorSearchSql(input: PgVectorSearchQueryInput): string {
  const {
    schema,
    tableName,
    vectorCol,
    pgKind,
    pgDims,
    pgMode,
    metric,
    vec,
    vecJson,
    limit: k,
    filter = '',
    threshold,
    pgOversample,
    pgSparseLiteral,
    pgBitLiteral,
    pgHybridTextCol,
    pgHybridLang,
    pgHybridQuery,
    textQuery,
    pgRrfK,
    pgRowId,
    isHybridTextColTsv,
    primaryKeyCol,
  } = input;

  const qualifiedTbl =
    schema && schema !== 'main'
      ? `${quotePgIdent(schema)}.${quotePgIdent(tableName)}`
      : quotePgIdent(tableName);
  const colQ = quotePgIdent(vectorCol);
  const kind = pgKind || 'vector';
  const castType =
    kind === 'halfvec'
      ? pgDims ? `halfvec(${pgDims})` : 'halfvec'
      : kind === 'sparsevec'
      ? pgDims ? `sparsevec(${pgDims})` : 'sparsevec'
      : kind === 'bit'
      ? pgDims ? `bit(${pgDims})` : 'bit'
      : pgDims ? `vector(${pgDims})` : 'vector';

  const op =
    metric === 'l2'
      ? '<->'
      : metric === 'ip'
      ? '<#>'
      : metric === 'l1'
      ? '<+>'
      : metric === 'hamming'
      ? '<~>'
      : metric === 'jaccard'
      ? '<%>'
      : '<=>';

  let literalExpr = `'${vecJson}'::${castType}`;
  if (pgMode === 'sparse') {
    if (kind === 'sparsevec') {
      literalExpr = `'${pgSparseLiteral.trim().replace(/'/g, "''")}'::${castType}`;
    } else if (kind === 'bit') {
      const bitVal =
        pgBitLiteral.trim() ||
        (Array.isArray(vec) && typeof vec[0] === 'number' ? floatArrayToBitString(vec as number[]) : '');
      literalExpr = `'${bitVal.replace(/'/g, "''")}'::${castType}`;
    }
  }

  const scoreExpr =
    metric === 'l2' || metric === 'l1' || metric === 'hamming' || metric === 'jaccard'
      ? `(${colQ} ${op} ${literalExpr}) AS distance`
      : metric === 'ip'
      ? `-(${colQ} <#> ${literalExpr}) AS score`
      : `1 - (${colQ} <=> ${literalExpr}) AS score`;

  if (pgMode === 'two_stage') {
    const bitDims = pgDims || (Array.isArray(vec) && typeof vec[0] === 'number' ? (vec as number[]).length : 1536);
    const oversampleLimit = Math.min(5000, k * Math.max(2, pgOversample));
    const whereSql = filter ? `\n  WHERE (${filter.replace(/^where\s+/i, '')})` : '';
    return `WITH candidates AS (\n  SELECT *\n  FROM ${qualifiedTbl}${whereSql}\n  ORDER BY binary_quantize(${colQ})::bit(${bitDims}) <~> binary_quantize(${literalExpr})::bit(${bitDims})\n  LIMIT ${oversampleLimit}\n)\nSELECT *, ${scoreExpr}\nFROM candidates\nORDER BY ${colQ} ${op} ${literalExpr}\nLIMIT ${k};`;
  }

  if (pgMode === 'hybrid') {
    const textColQ = quotePgIdent(pgHybridTextCol);
    const langEsc = (pgHybridLang || 'english').replace(/'/g, "''");
    const tsvExpr = isHybridTextColTsv ? textColQ : `to_tsvector('${langEsc}', COALESCE(${textColQ}, ''))`;
    const pkQ = quotePgIdent(primaryKeyCol);
    const qEsc = (pgHybridQuery.trim() || textQuery.trim()).replace(/'/g, "''");
    const rrfK = Math.max(1, Number(pgRrfK) || 60);
    const candidateLimit = Math.min(1000, Math.max(k * 4, 40));
    const whereExtra = filter ? ` AND (${filter.replace(/^where\s+/i, '')})` : '';
    return `WITH dense_hits AS (\n  SELECT ${pkQ} AS doc_id, ROW_NUMBER() OVER (ORDER BY ${colQ} ${op} ${literalExpr}) AS rnk\n  FROM ${qualifiedTbl}\n  WHERE ${colQ} IS NOT NULL${whereExtra}\n  ORDER BY ${colQ} ${op} ${literalExpr}\n  LIMIT ${candidateLimit}\n),\nfts_hits AS (\n  SELECT ${pkQ} AS doc_id, ROW_NUMBER() OVER (ORDER BY ts_rank_cd(${tsvExpr}, websearch_to_tsquery('${langEsc}', '${qEsc}')) DESC) AS rnk\n  FROM ${qualifiedTbl}\n  WHERE ${tsvExpr} @@ websearch_to_tsquery('${langEsc}', '${qEsc}')${whereExtra}\n  ORDER BY rnk\n  LIMIT ${candidateLimit}\n),\nrrf AS (\n  SELECT COALESCE(d.doc_id, f.doc_id) AS doc_id,\n         COALESCE(1.0 / (${rrfK} + d.rnk), 0) + COALESCE(1.0 / (${rrfK} + f.rnk), 0) AS score\n  FROM dense_hits d\n  FULL OUTER JOIN fts_hits f ON d.doc_id = f.doc_id\n)\nSELECT t.*, rrf.score\nFROM rrf\nJOIN ${qualifiedTbl} t ON t.${pkQ} = rrf.doc_id\nORDER BY rrf.score DESC\nLIMIT ${k};`;
  }

  if (pgMode === 'by_row') {
    const pkQ = quotePgIdent(primaryKeyCol);
    const pkLit = /^\d+$/.test(pgRowId.trim()) ? pgRowId.trim() : `'${pgRowId.trim().replace(/'/g, "''")}'`;
    const scoreTarget =
      metric === 'l2' || metric === 'l1' || metric === 'hamming' || metric === 'jaccard'
        ? `(t.${colQ} ${op} target.vec) AS distance`
        : metric === 'ip'
        ? `-(t.${colQ} <#> target.vec) AS score`
        : `1 - (t.${colQ} <=> target.vec) AS score`;
    const whereExtra = filter ? ` AND (${filter.replace(/^where\s+/i, '')})` : '';
    return `WITH target AS (\n  SELECT ${colQ} AS vec FROM ${qualifiedTbl} WHERE ${pkQ} = ${pkLit} LIMIT 1\n)\nSELECT t.*, ${scoreTarget}\nFROM ${qualifiedTbl} t, target\nWHERE t.${pkQ} <> ${pkLit} AND t.${colQ} IS NOT NULL${whereExtra}\nORDER BY t.${colQ} ${op} target.vec\nLIMIT ${k};`;
  }

  const whereParts: string[] = [];
  if (filter) {
    whereParts.push(`(${filter.replace(/^where\s+/i, '')})`);
  }
  if (threshold !== null) {
    if (metric === 'l2' || metric === 'l1' || metric === 'hamming' || metric === 'jaccard') {
      whereParts.push(`(${colQ} ${op} ${literalExpr}) <= ${threshold}`);
    } else if (metric === 'ip') {
      whereParts.push(`(${colQ} <#> ${literalExpr}) <= ${-threshold}`);
    } else {
      whereParts.push(`(${colQ} <=> ${literalExpr}) <= ${Number((1 - threshold).toFixed(6))}`);
    }
  }
  const whereSql = whereParts.length > 0 ? `\nWHERE ${whereParts.join(' AND ')}` : '';
  return `SELECT *, ${scoreExpr}\nFROM ${qualifiedTbl}${whereSql}\nORDER BY ${colQ} ${op} ${literalExpr}\nLIMIT ${k};`;
}

export interface EsVectorSearchQueryInput {
  tableName: string;
  esMode: 'fulltext' | 'knn' | 'hybrid' | 'mlt' | 'sparse';
  activeVectorCol: string;
  vec: number[] | number[][] | null;
  limit: number;
  offset: number;
  filter: string;
  threshold: number | null;
  esBm25Query: string;
  esTargetFields: string;
  esFuzziness: 'AUTO' | '0' | '1' | '2';
  esOperator: 'OR' | 'AND';
  esHighlight: boolean;
  esNumCandidates: string;
  esSimilarity: string;
  esOpenSearchKnn: boolean;
  esQueryBoost: string;
  esKnnBoost: string;
  esHybridFusion: 'linear' | 'rrf';
  esRrfWindowSize: string;
  esRrfRankConstant: string;
  esMltLike: string;
  esMltById: boolean;
  esSparseCol: string;
  esSparseQuery: string;
}

/**
 * Parses a sparse query string (JSON object `{"token": 0.5}` or comma-separated `token:0.5`)
 * into a `{ token: weight }` map. Returns null when empty or invalid.
 */
export function parseEsSparseQueryVector(raw: string): Record<string, number> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          const num = Number(v);
          if (k.trim() && Number.isFinite(num)) {
            out[k.trim()] = num;
          }
        }
        return Object.keys(out).length > 0 ? out : null;
      }
    } catch {
      return null;
    }
  }
  const out: Record<string, number> = {};
  for (const part of trimmed.split(',')) {
    const idx = part.lastIndexOf(':');
    if (idx <= 0) continue;
    const token = part.slice(0, idx).trim();
    const weight = Number(part.slice(idx + 1).trim());
    if (token && Number.isFinite(weight)) {
      out[token] = weight;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Builds the Elasticsearch / OpenSearch `_search` REST command string.
 */
export function buildEsVectorSearchRest(input: EsVectorSearchQueryInput): string {
  const {
    tableName,
    esMode,
    activeVectorCol,
    vec,
    limit: k,
    offset,
    filter,
    threshold,
    esBm25Query,
    esTargetFields,
    esFuzziness,
    esOperator,
    esHighlight,
    esNumCandidates,
    esSimilarity,
    esOpenSearchKnn,
    esQueryBoost,
    esKnnBoost,
    esHybridFusion,
    esRrfWindowSize,
    esRrfRankConstant,
    esMltLike,
    esMltById,
    esSparseCol,
    esSparseQuery,
  } = input;

  let parsedEsFilter: any = null;
  if (filter) {
    if (filter.startsWith('{')) {
      try {
        parsedEsFilter = JSON.parse(filter);
      } catch {}
    }
    if (!parsedEsFilter) {
      parsedEsFilter = { query_string: { query: filter } };
    }
  }

  const idxEsc = encodeURIComponent(tableName);
  const numCand = Math.max(k, Number(esNumCandidates) || Math.max(k * 5, 50));
  const simVal =
    esSimilarity.trim() !== '' && !Number.isNaN(Number(esSimilarity)) ? Number(esSimilarity) : null;
  const targetFieldsArr = esTargetFields
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const body: Record<string, any> = { size: k };
  if (offset > 0) body.from = offset;
  if (threshold !== null) body.min_score = threshold;

  if (esMode === 'fulltext') {
    const qText = esBm25Query.trim();
    const matchObj: Record<string, any> = !qText
      ? { match_all: {} }
      : targetFieldsArr.length > 0
      ? {
          multi_match: {
            query: qText,
            fields: targetFieldsArr,
            operator: esOperator,
            ...(esFuzziness !== '0' ? { fuzziness: esFuzziness } : {}),
          },
        }
      : {
          query_string: {
            query: qText,
            default_operator: esOperator,
          },
        };
    body.query = parsedEsFilter
      ? { bool: { must: [matchObj], filter: [parsedEsFilter] } }
      : matchObj;
    if (esHighlight) {
      body.highlight = {
        pre_tags: ['**'],
        post_tags: ['**'],
        fields: { '*': {} },
      };
    }
    return `POST /${idxEsc}/_search\n${JSON.stringify(body, null, 2)}`;
  }

  if (esMode === 'mlt') {
    const mltLikeRaw = esMltLike.trim();
    const mltLikeVal = esMltById ? [{ _index: tableName, _id: mltLikeRaw }] : mltLikeRaw;
    const mltQuery: Record<string, any> = {
      more_like_this: {
        like: mltLikeVal,
        min_term_freq: 1,
        min_doc_freq: 1,
        ...(targetFieldsArr.length > 0 ? { fields: targetFieldsArr } : {}),
      },
    };
    body.query = parsedEsFilter
      ? { bool: { must: [mltQuery], filter: [parsedEsFilter] } }
      : mltQuery;
    return `POST /${idxEsc}/_search\n${JSON.stringify(body, null, 2)}`;
  }

  if (esMode === 'sparse') {
    const qVec = parseEsSparseQueryVector(esSparseQuery) || {};
    const sparseQuery: Record<string, any> = {
      sparse_vector: {
        field: esSparseCol || activeVectorCol,
        query_vector: qVec,
      },
    };
    body.query = parsedEsFilter
      ? { bool: { must: [sparseQuery], filter: [parsedEsFilter] } }
      : sparseQuery;
    return `POST /${idxEsc}/_search\n${JSON.stringify(body, null, 2)}`;
  }

  if (esMode === 'hybrid') {
    const qText = esBm25Query.trim();
    const qBoost = Number(esQueryBoost) || 1.0;
    const kBoost = Number(esKnnBoost) || 1.0;
    const textQ: Record<string, any> | null = qText
      ? targetFieldsArr.length > 0
        ? {
            multi_match: {
              query: qText,
              fields: targetFieldsArr,
              operator: esOperator,
              ...(esHybridFusion === 'rrf' && !esOpenSearchKnn ? {} : { boost: qBoost }),
            },
          }
        : {
            query_string: {
              query: qText,
              default_operator: esOperator,
              ...(esHybridFusion === 'rrf' && !esOpenSearchKnn ? {} : { boost: qBoost }),
            },
          }
      : null;

    if (!esOpenSearchKnn && esHybridFusion === 'rrf') {
      const retrievers: Record<string, any>[] = [];
      if (textQ) {
        const stdQuery = parsedEsFilter
          ? { bool: { must: [textQ], filter: [parsedEsFilter] } }
          : textQ;
        retrievers.push({ standard: { query: stdQuery } });
      }
      if (vec && vec.length > 0) {
        const knnClause: Record<string, any> = {
          field: activeVectorCol,
          query_vector: vec,
          k,
          num_candidates: numCand,
        };
        if (parsedEsFilter) knnClause.filter = parsedEsFilter;
        if (simVal !== null) knnClause.similarity = simVal;
        retrievers.push({ knn: knnClause });
      }
      const rankWindowSize = Math.max(k, Number(esRrfWindowSize) || Math.max(k * 2, 50));
      const rankConstant = Math.max(1, Number(esRrfRankConstant) || 60);
      body.retriever = {
        rrf: {
          retrievers,
          rank_window_size: rankWindowSize,
          rank_constant: rankConstant,
        },
      };
      if (esHighlight && qText) {
        body.highlight = { pre_tags: ['**'], post_tags: ['**'], fields: { '*': {} } };
      }
      return `POST /${idxEsc}/_search\n${JSON.stringify(body, null, 2)}`;
    }

    if (textQ) {
      body.query = textQ;
    }
    if (vec && vec.length > 0) {
      if (esOpenSearchKnn) {
        body.query = {
          bool: {
            should: [
              ...(body.query ? [body.query] : []),
              { knn: { [activeVectorCol]: { vector: vec, k, boost: kBoost } } },
            ],
            ...(parsedEsFilter ? { filter: [parsedEsFilter] } : {}),
          },
        };
      } else {
        const knnClause: Record<string, any> = {
          field: activeVectorCol,
          query_vector: vec,
          k,
          num_candidates: numCand,
          boost: kBoost,
        };
        if (parsedEsFilter) knnClause.filter = parsedEsFilter;
        if (simVal !== null) knnClause.similarity = simVal;
        body.knn = knnClause;
      }
    }
    if (esHighlight && qText) {
      body.highlight = { pre_tags: ['**'], post_tags: ['**'], fields: { '*': {} } };
    }
    return `POST /${idxEsc}/_search\n${JSON.stringify(body, null, 2)}`;
  }

  // Default: kNN Vector
  if (esOpenSearchKnn) {
    body.query = {
      knn: {
        [activeVectorCol]: {
          vector: vec,
          k,
          ...(parsedEsFilter ? { filter: parsedEsFilter } : {}),
        },
      },
    };
  } else {
    const knnClause: Record<string, any> = {
      field: activeVectorCol,
      query_vector: vec,
      k,
      num_candidates: numCand,
    };
    if (parsedEsFilter) knnClause.filter = parsedEsFilter;
    if (simVal !== null) knnClause.similarity = simVal;
    body.knn = knnClause;
  }
  return `POST /${idxEsc}/_search\n${JSON.stringify(body, null, 2)}`;
}
