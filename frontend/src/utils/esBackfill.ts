export function buildEsBackfillSearch(
  tableName: string,
  targetField: string,
  sourceCols: string[],
  batchSize: number,
  extraFilterJson = '',
  excludeIds: string[] = []
): string {
  const mustNot: any[] = [{ exists: { field: targetField } }];
  if (excludeIds.length > 0) mustNot.push({ ids: { values: excludeIds } });
  const bool: Record<string, any> = { must_not: mustNot };
  const trimmed = extraFilterJson.trim();
  if (trimmed) {
    let extra: any;
    try {
      extra = JSON.parse(trimmed);
    } catch (e: any) {
      throw new Error(`Invalid filter JSON: ${e?.message || e}`);
    }
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) {
      throw new Error('Filter must be a JSON Query DSL object, e.g. {"term": {"status": "published"}}.');
    }
    bool.filter = [extra];
  }
  const body = {
    size: Math.max(1, batchSize),
    _source: sourceCols,
    query: { bool },
  };
  return `POST /${encodeURIComponent(tableName)}/_search\n${JSON.stringify(body)}`;
}

export function buildEsBackfillBulk(
  tableName: string,
  targetField: string,
  updates: Array<{ id: string; index?: string; vector: number[] }>
): string {
  const lines: string[] = [];
  for (const u of updates) {
    lines.push(JSON.stringify({ update: { _index: u.index || tableName, _id: u.id } }));
    lines.push(JSON.stringify({ doc: { [targetField]: u.vector } }));
  }
  return `POST /${encodeURIComponent(tableName)}/_bulk?refresh=true\n${lines.join('\n')}\n`;
}
