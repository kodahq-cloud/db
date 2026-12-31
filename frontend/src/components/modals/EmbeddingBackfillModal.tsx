import React, { useRef, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import * as QueryService from '../../../bindings/github.com/kodahq-cloud/db/internal/services/queryservice';
import { LuX as X, LuSparkles as Sparkles, LuPlay as Play, LuSquare as Square, LuCircleCheck as CheckCircle2, LuTriangleAlert as AlertTriangle } from 'react-icons/lu';
import { ColumnMeta } from '../../types/domain';
import { detectPgVectorColumnKind } from '../../utils/pgvector';
import { alertError, alertSuccess } from '../../stores/useAlertStore';
import { isVectorColumn } from '../grid/gridFormatters';
import { buildEsBackfillSearch, buildEsBackfillBulk } from '../../utils/esBackfill';

export interface EmbeddingConfigLike {
  provider: 'openai' | 'gemini' | 'ollama';
  endpoint: string;
  model: string;
  apiKey: string;
  dimensions?: number;
}

export interface EmbeddingBackfillModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  schema: string;
  tableName: string;
  columns: ColumnMeta[];
  primaryKeys: string[];
  embedCfg: EmbeddingConfigLike;
  driver?: string;
  onCompleted?: () => void;
}

function qIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function formatPkLiteral(val: any): string {
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

async function fetchSingleEmbedding(text: string, cfg: EmbeddingConfigLike): Promise<number[]> {
  const endpoint = cfg.endpoint.trim();
  if (!endpoint) throw new Error('Embedding endpoint URL is required.');
  const dims = cfg.dimensions && cfg.dimensions > 0 ? Math.floor(cfg.dimensions) : undefined;

  if (cfg.provider === 'gemini') {
    const modelName = cfg.model.trim() || 'gemini-embedding-001';
    const base = endpoint.replace(/\/+$/, '');
    const url = base.includes(':embedContent')
      ? base
      : `${base}/models/${encodeURIComponent(modelName)}:embedContent`;
    const finalUrl = cfg.apiKey.trim()
      ? `${url}${url.includes('?') ? '&' : '?'}key=${encodeURIComponent(cfg.apiKey.trim())}`
      : url;
    const body: Record<string, any> = {
      model: `models/${modelName}`,
      content: { parts: [{ text }] },
    };
    if (dims) body.outputDimensionality = dims;
    const res = await fetch(finalUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Gemini error (${res.status}): ${await res.text()}`);
    const data = await res.json();
    const vec = data?.embedding?.values;
    if (!Array.isArray(vec)) throw new Error('Unexpected Gemini response format.');
    return vec;
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey.trim()) headers['Authorization'] = `Bearer ${cfg.apiKey.trim()}`;

  if (cfg.provider === 'ollama' || endpoint.includes('/api/embed')) {
    const body: Record<string, any> = {
      model: cfg.model.trim() || 'nomic-embed-text',
      input: text,
    };
    if (dims) body.dimensions = dims;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Ollama error (${res.status}): ${await res.text()}`);
    const data = await res.json();
    const vec = data?.embeddings?.[0] || data?.embedding || data?.data?.[0]?.embedding;
    if (!Array.isArray(vec)) throw new Error('Unexpected Ollama embedding response format.');
    return vec;
  }

  const body: Record<string, any> = {
    model: cfg.model.trim() || 'text-embedding-3-small',
    input: text,
  };
  if (dims) body.dimensions = dims;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Embedding API error (${res.status}): ${await res.text()}`);
  const data = await res.json();
  const vec = data?.data?.[0]?.embedding;
  if (!Array.isArray(vec)) throw new Error('Unexpected OpenAI embedding response format.');
  return vec;
}

export const EmbeddingBackfillModal: React.FC<EmbeddingBackfillModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  schema,
  tableName,
  columns,
  primaryKeys,
  embedCfg,
  driver,
  onCompleted,
}) => {
  const isEs = driver === 'elasticsearch';
  const vectorCols = columns.filter((c) => {
    if (isEs) return isVectorColumn(c.dataType, c.rawType);
    const k = detectPgVectorColumnKind(c.dataType, c.rawType).kind;
    return k === 'vector' || k === 'halfvec';
  });
  const textCols = columns.filter((c) => {
    const dt = (c.dataType || c.rawType || '').toLowerCase();
    return dt.includes('text') || dt.includes('char') || (isEs && dt.includes('keyword'));
  });

  const [targetCol, setTargetCol] = useState<string>(vectorCols[0]?.name || '');
  const [selectedSourceCols, setSelectedSourceCols] = useState<string[]>(() =>
    textCols.slice(0, 2).map((c) => c.name)
  );
  const [batchSize, setBatchSize] = useState<number>(20);
  const [whereFilter, setWhereFilter] = useState<string>(() =>
    !isEs && vectorCols[0]?.name ? `${qIdent(vectorCols[0].name)} IS NULL` : ''
  );
  const [running, setRunning] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const cancelRef = useRef(false);

  if (!isOpen) return null;

  const pkCol = primaryKeys[0] || columns[0]?.name || 'id';
  const effectiveTarget = targetCol || vectorCols[0]?.name || '';
  const targetMeta = vectorCols.find((c) => c.name === effectiveTarget);
  const targetKind = detectPgVectorColumnKind(targetMeta?.dataType, targetMeta?.rawType).kind || 'vector';

  const toggleSourceCol = (colName: string) => {
    setSelectedSourceCols((prev) =>
      prev.includes(colName) ? prev.filter((c) => c !== colName) : [...prev, colName]
    );
  };

  const runEsBackfill = async (): Promise<{ done: number; err: number }> => {
    let totalDone = 0;
    let totalErr = 0;
    const excluded: string[] = [];
    while (!cancelRef.current) {
      const searchCmd = buildEsBackfillSearch(tableName, effectiveTarget, selectedSourceCols, batchSize, whereFilter, excluded);
      const res: any = await QueryService.ExecuteQuery({
        executionId: `es-bf-sel-${Date.now()}`,
        connectionId,
        database: database || 'default',
        schema: schema || 'default',
        sql: searchCmd,
        limit: batchSize,
        offset: 0,
      } as any);
      if (res?.error) throw new Error(res.error);
      const rows: any[][] = res?.rows || [];
      if (rows.length === 0) {
        setStatusMsg(`Completed! Backfilled ${totalDone} document(s).`);
        break;
      }
      const colNames: string[] = (res?.columns || []).map((c: any) => c.name);
      const idIdx = colNames.indexOf('_id');
      const indexIdx = colNames.indexOf('_index');
      const srcIdx = selectedSourceCols.map((c) => colNames.indexOf(c));
      const updates: Array<{ id: string; index?: string; vector: number[] }> = [];
      for (const r of rows) {
        if (cancelRef.current) break;
        const id = String(r[idIdx] ?? '');
        const text = srcIdx
          .map((i) => (i >= 0 && r[i] != null ? (typeof r[i] === 'object' ? JSON.stringify(r[i]) : String(r[i])) : ''))
          .join(' ')
          .trim();
        if (!id) continue;
        if (!text) {
          excluded.push(id);
          totalErr++;
          setFailedCount(totalErr);
          continue;
        }
        try {
          const vector = await fetchSingleEmbedding(text, embedCfg);
          updates.push({ id, index: indexIdx >= 0 ? String(r[indexIdx]) : undefined, vector });
        } catch {
          excluded.push(id);
          totalErr++;
          setFailedCount(totalErr);
        }
      }
      if (updates.length > 0 && !cancelRef.current) {
        const bulkRes: any = await QueryService.ExecuteQuery({
          executionId: `es-bf-upd-${Date.now()}`,
          connectionId,
          database: database || 'default',
          schema: schema || 'default',
          sql: buildEsBackfillBulk(tableName, effectiveTarget, updates),
          limit: 1,
          offset: 0,
        } as any);
        if (bulkRes?.error) throw new Error(bulkRes.error);
        let failedIds = new Set<string>();
        try {
          const raw = bulkRes?.rows?.[0]?.[0];
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (parsed?.errors && Array.isArray(parsed.items)) {
            for (const it of parsed.items) {
              const op = it?.update || it?.index;
              if (op && (op.error || op.status >= 400)) failedIds.add(String(op._id));
            }
          }
        } catch {
          failedIds = new Set();
        }
        for (const id of failedIds) excluded.push(id);
        totalErr += failedIds.size;
        setFailedCount(totalErr);
        totalDone += updates.length - failedIds.size;
        setProcessed(totalDone);
        setStatusMsg(`Backfilled ${totalDone} document(s)...`);
      }
    }
    return { done: totalDone, err: totalErr };
  };
  const handleStart = async () => {
    if (!effectiveTarget) {
      alertError('Backfill Embeddings', 'Select a target vector/halfvec column.');
      return;
    }
    if (selectedSourceCols.length === 0) {
      alertError('Backfill Embeddings', 'Select at least one source text column.');
      return;
    }

    cancelRef.current = false;
    setRunning(true);
    setProcessed(0);
    setFailedCount(0);
    setStatusMsg('Starting backfill...');

    if (isEs) {
      try {
        const { done } = await runEsBackfill();
        if (cancelRef.current) {
          setStatusMsg(`Cancelled after ${done} document(s).`);
        } else if (done > 0) {
          alertSuccess('Backfill Embeddings', `Successfully backfilled ${done} document(s).`);
          onCompleted?.();
        }
      } catch (err: any) {
        alertError('Backfill Embeddings', err?.message || String(err));
        setStatusMsg(`Stopped: ${err?.message || String(err)}`);
      } finally {
        setRunning(false);
      }
      return;
    }
    const tblRef = schema ? `${qIdent(schema)}.${qIdent(tableName)}` : qIdent(tableName);
    const srcExpr = selectedSourceCols
      .map((c) => `COALESCE(${qIdent(c)}::text, '')`)
      .join(` || ' ' || `);
    const whereClause = whereFilter.trim() ? `WHERE ${whereFilter.trim()}` : '';

    let totalDone = 0;
    let totalErr = 0;
    let offset = 0;

    try {
      while (!cancelRef.current) {
        const useOffset = whereFilter.trim().toUpperCase().includes('IS NULL') ? 0 : offset;
        const fetchSql = `SELECT ${qIdent(pkCol)} AS __pk, (${srcExpr}) AS __src FROM ${tblRef} ${whereClause} ORDER BY ${qIdent(pkCol)} LIMIT ${Math.max(1, batchSize)} OFFSET ${useOffset};`;
        const res: any = await QueryService.ExecuteQuery({
          executionId: `pgvec-bf-sel-${Date.now()}`,
          connectionId,
          database: database || 'postgres',
          schema: schema || 'public',
          sql: fetchSql,
          limit: batchSize,
          offset: 0,
        } as any);

        if (res?.error) {
          throw new Error(res.error);
        }
        const rows: any[][] = res?.rows || [];
        if (rows.length === 0) {
          setStatusMsg(`Completed! Backfilled ${totalDone} row(s).`);
          break;
        }

        const updateStmts: string[] = [];
        for (const r of rows) {
          if (cancelRef.current) break;
          const pkVal = r[0];
          const srcText = String(r[1] ?? '').trim();
          if (!srcText) {
            totalErr++;
            setFailedCount(totalErr);
            continue;
          }
          try {
            const vec = await fetchSingleEmbedding(srcText, embedCfg);
            updateStmts.push(
              `UPDATE ${tblRef} SET ${qIdent(effectiveTarget)} = '${JSON.stringify(vec)}'::${targetKind} WHERE ${qIdent(pkCol)} = ${formatPkLiteral(pkVal)};`
            );
          } catch {
            totalErr++;
            setFailedCount(totalErr);
          }
        }

        if (updateStmts.length > 0 && !cancelRef.current) {
          const updRes: any = await QueryService.ExecuteQuery({
            executionId: `pgvec-bf-upd-${Date.now()}`,
            connectionId,
            database: database || 'postgres',
            schema: schema || 'public',
            sql: updateStmts.join('\n'),
            limit: 10,
            offset: 0,
          } as any);
          if (updRes?.error) {
            throw new Error(updRes.error);
          }
          totalDone += updateStmts.length;
          setProcessed(totalDone);
          setStatusMsg(`Backfilled ${totalDone} row(s)...`);
        }

        offset += rows.length;
        if (rows.length < batchSize) {
          setStatusMsg(`Completed! Backfilled ${totalDone} row(s).`);
          break;
        }
      }

      if (cancelRef.current) {
        setStatusMsg(`Cancelled after ${totalDone} row(s).`);
      } else if (totalDone > 0) {
        alertSuccess('Backfill Embeddings', `Successfully backfilled ${totalDone} row(s).`);
        onCompleted?.();
      }
    } catch (err: any) {
      alertError('Backfill Embeddings', err?.message || String(err));
      setStatusMsg(`Stopped: ${err?.message || String(err)}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/65 backdrop-blur-[2px]" className="w-full max-w-xl rounded-xl border border-border bg-background text-foreground shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-surface">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-accent-violet" />
            <h3 className="text-sm font-semibold text-white">Batch Backfill Null Embeddings</h3>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="p-1 rounded text-muted-foreground hover:text-white hover:bg-hover disabled:opacity-40 cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <div className="rounded bg-surface border border-border p-2.5 text-label text-foreground">
            Provider: <strong className="text-white">{embedCfg.provider}</strong> • Model:{' '}
            <code className="text-accent-cyan-soft">{embedCfg.model}</code>
            {embedCfg.dimensions ? ` • Matryoshka dims: ${embedCfg.dimensions}` : ''}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-label text-muted-foreground">Target Vector Column</span>
              <select
                value={effectiveTarget}
                onChange={(e) => {
                  setTargetCol(e.target.value);
                  if (!isEs) setWhereFilter(`${qIdent(e.target.value)} IS NULL`);
                }}
                disabled={running}
                className="w-full h-8 px-2 rounded bg-elevated border border-border font-mono text-foreground"
              >
                {vectorCols.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.dataType})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-label text-muted-foreground">Batch Size</span>
              <input
                type="number"
                min={1}
                max={200}
                value={batchSize}
                disabled={running}
                onChange={(e) => setBatchSize(Math.max(1, Number(e.target.value) || 20))}
                className="w-full h-8 px-2 rounded bg-elevated border border-border font-mono text-foreground"
              />
            </label>
          </div>

          <div className="space-y-1">
            <span className="text-label text-muted-foreground">Source Text Column(s) (concatenated)</span>
            <div className="flex flex-wrap gap-1.5">
              {textCols.map((c) => {
                const active = selectedSourceCols.includes(c.name);
                return (
                  <button
                    key={c.name}
                    type="button"
                    disabled={running}
                    onClick={() => toggleSourceCol(c.name)}
                    className={`px-2 py-1 rounded text-label font-mono border cursor-pointer ${
                      active
                        ? 'bg-accent-violet/25 border-accent-violet/50 text-accent-violet-soft'
                        : 'bg-elevated border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-label text-muted-foreground">
              {isEs ? 'Extra filter (Query DSL JSON, optional; docs missing the target field are always selected)' : 'Filter (WHERE)'}
            </span>
            <input
              type="text"
              value={whereFilter}
              placeholder={isEs ? '{"term": {"status": "published"}}' : undefined}
              disabled={running}
              onChange={(e) => setWhereFilter(e.target.value)}
              className="w-full h-8 px-2.5 rounded bg-elevated border border-border font-mono text-foreground"
            />
          </label>

          {statusMsg && (
            <div className="rounded bg-surface-alt border border-border p-2.5 flex items-center justify-between text-label">
              <span className="flex items-center gap-1.5 text-foreground">
                {running ? (
                  <Sparkles className="size-3.5 text-accent-violet animate-pulse" />
                ) : failedCount > 0 ? (
                  <AlertTriangle className="size-3.5 text-warning" />
                ) : (
                  <CheckCircle2 className="size-3.5 text-success" />
                )}
                <span>{statusMsg}</span>
              </span>
              <span className="font-mono text-muted-foreground">
                done: {processed} {failedCount > 0 ? `• skipped/err: ${failedCount}` : ''}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border bg-background">
          {running ? (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-accent-rose-strong hover:bg-accent-rose text-xs font-medium text-white cursor-pointer"
            >
              <Square className="size-3" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStart}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-accent-violet hover:bg-accent-violet text-xs font-medium text-white cursor-pointer"
            >
              <Play className="size-3.5" />
              <span>Start Backfill</span>
            </button>
          )}
        </div>
      </Dialog>
  );
};
