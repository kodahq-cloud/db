import React, { useState, useMemo } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuX as X,
  LuPlus as Plus,
  LuPlay as Play,
  LuTrash2 as Trash2,
  LuArrowUp as ArrowUp,
  LuArrowDown as ArrowDown,
  LuCopy as Copy,
  LuLayers as Layers,
  LuLoaderCircle as Loader2,
  LuTerminal as Terminal,
} from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError } from '../../stores/useAlertStore';

interface MongoAggregationModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  collectionName: string;
  onOpenInConsole?: (mql: string) => void;
}

interface PipelineStage {
  id: string;
  operator: string;
  body: string;
  enabled: boolean;
}

const STAGE_TEMPLATES: Record<string, string> = {
  $match: '{\n  "status": "active"\n}',
  $project: '{\n  "_id": 1,\n  "name": 1\n}',
  $group: '{\n  "_id": "$category",\n  "count": { "$sum": 1 }\n}',
  $sort: '{\n  "count": -1\n}',
  $limit: '20',
  $skip: '0',
  $unwind: '"$tags"',
  $lookup: '{\n  "from": "other_collection",\n  "localField": "refId",\n  "foreignField": "_id",\n  "as": "joined"\n}',
  $addFields: '{\n  "computed": true\n}',
  $count: '"totalCount"',
};

export const MongoAggregationModal: React.FC<MongoAggregationModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  collectionName,
  onOpenInConsole,
}) => {
  const [stages, setStages] = useState<PipelineStage[]>([
    { id: '1', operator: '$match', body: STAGE_TEMPLATES.$match, enabled: true },
    { id: '2', operator: '$limit', body: '20', enabled: true },
  ]);
  const [previewRows, setPreviewRows] = useState<any[][]>([]);
  const [previewCols, setPreviewCols] = useState<string[]>([]);
  const [isRunning, setIsRunning] = useState(false);

  const generatedMql = useMemo(() => {
    const active = stages.filter((s) => s.enabled);
    const stageStrs = active.map((s) => `  { ${JSON.stringify(s.operator)}: ${s.body.trim()} }`);
    return `db.getCollection(${JSON.stringify(collectionName)}).aggregate([\n${stageStrs.join(',\n')}\n]);`;
  }, [stages, collectionName]);

  if (!isOpen) return null;

  const addStage = (op: string) => {
    setStages((prev) => [
      ...prev,
      {
        id: String(Date.now() + Math.random()),
        operator: op,
        body: STAGE_TEMPLATES[op] || '{}',
        enabled: true,
      },
    ]);
  };

  const moveStage = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= stages.length) return;
    setStages((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const runPreview = async (upToIndex?: number) => {
    setIsRunning(true);
    try {
      const slice = upToIndex !== undefined ? stages.slice(0, upToIndex + 1) : stages;
      const active = slice.filter((s) => s.enabled);
      const hasLimit = active.some((s) => s.operator === '$limit');
      const stageStrs = active.map((s) => `{ ${JSON.stringify(s.operator)}: ${s.body.trim()} }`);
      if (!hasLimit) {
        stageStrs.push('{ "$limit": 20 }');
      }
      const mql = `db.getCollection(${JSON.stringify(collectionName)}).aggregate([\n${stageStrs.join(',\n')}\n]);`;
      const res = await QueryService.ExecuteQuery({
        executionId: 'mongo-agg-' + Date.now(),
        connectionId,
        database,
        schema: database,
        sql: mql,
        limit: 50,
        offset: 0,
      } as any);
      setPreviewCols((res?.columns || []).map((c: any) => c.name));
      setPreviewRows((res?.rows || []).filter((r): r is any[] => Array.isArray(r)));
    } catch (err: any) {
      alertError(err?.message || String(err), 'Aggregation Preview Failed');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-5xl rounded-xl border border-border bg-surface shadow-2xl max-h-[92vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Layers className="size-4 text-success" />
            <h3 className="text-sm font-semibold text-foreground">
              Aggregation Pipeline Builder — {database}.{collectionName}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-border bg-surface-alt flex flex-wrap items-center gap-1.5 text-label">
          <span className="text-muted-foreground mr-1">Add Stage:</span>
          {Object.keys(STAGE_TEMPLATES).map((op) => (
            <button
              key={op}
              type="button"
              onClick={() => addStage(op)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-elevated hover:bg-hover border border-border-strong text-success font-mono cursor-pointer"
            >
              <Plus className="size-2.5" />
              {op}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          <div className="p-4 overflow-y-auto space-y-3">
            {stages.map((st, idx) => (
              <div
                key={st.id}
                className={`rounded-lg border p-3 space-y-2 ${
                  st.enabled ? 'border-border bg-surface-alt' : 'border-border bg-surface-alt opacity-60'
                }`}
              >
                <div className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={st.enabled}
                    onChange={(e) =>
                      setStages((prev) =>
                        prev.map((x) => (x.id === st.id ? { ...x, enabled: e.target.checked } : x))
                      )
                    }
                  />
                  <span className="font-mono font-semibold text-success">
                    Stage {idx + 1}: {st.operator}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => runPreview(idx)}
                      className="px-2 py-0.5 rounded bg-accent-emerald-strong/20 hover:bg-accent-emerald-strong/30 text-success text-2xs cursor-pointer"
                      title="Preview output up to this stage"
                    >
                      Preview
                    </button>
                    <button type="button" onClick={() => moveStage(idx, -1)} className="p-1 text-muted-foreground hover:text-white cursor-pointer">
                      <ArrowUp className="size-3" />
                    </button>
                    <button type="button" onClick={() => moveStage(idx, 1)} className="p-1 text-muted-foreground hover:text-white cursor-pointer">
                      <ArrowDown className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setStages((prev) => [
                          ...prev.slice(0, idx + 1),
                          { ...st, id: String(Date.now() + Math.random()) },
                          ...prev.slice(idx + 1),
                        ])
                      }
                      className="p-1 text-muted-foreground hover:text-white cursor-pointer"
                      title="Duplicate stage"
                    >
                      <Copy className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setStages((prev) => prev.filter((x) => x.id !== st.id))}
                      className="p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                      title="Remove stage"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={st.body}
                  onChange={(e) =>
                    setStages((prev) =>
                      prev.map((x) => (x.id === st.id ? { ...x, body: e.target.value } : x))
                    )
                  }
                  spellCheck={false}
                  className="w-full rounded border border-border bg-surface-alt p-2 font-mono text-label text-foreground outline-hidden focus:border-accent-emerald/60"
                />
              </div>
            ))}
          </div>

          <div className="p-4 overflow-y-auto flex flex-col gap-3 bg-surface-alt">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Pipeline Preview ({previewRows.length} rows)
              </span>
              <button
                type="button"
                onClick={() => runPreview()}
                disabled={isRunning}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-accent-emerald-strong hover:bg-success text-white text-xs font-medium cursor-pointer"
              >
                {isRunning ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                Run Pipeline
              </button>
            </div>

            {previewCols.length > 0 ? (
              <div className="flex-1 overflow-auto rounded-lg border border-border">
                <table className="w-full text-left font-mono text-label">
                  <thead className="bg-surface text-muted-foreground border-b border-border">
                    <tr>
                      {previewCols.map((c) => (
                        <th key={c} className="px-2.5 py-1.5 whitespace-nowrap">{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {previewRows.map((r, rIdx) => (
                      <tr key={rIdx} className="hover:bg-hover">
                        {previewCols.map((_, cIdx) => (
                          <td key={cIdx} className="px-2.5 py-1.5 max-w-[240px] truncate text-foreground">
                            {r[cIdx] === null || r[cIdx] === undefined ? 'null' : String(r[cIdx])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-lg min-h-[180px]">
                Click "Run Pipeline" or "Preview" on any stage to inspect output documents.
              </div>
            )}

            <div>
              <div className="text-label text-muted-foreground mb-1">Generated MQL</div>
              <pre className="rounded-lg border border-border bg-surface-alt p-2.5 font-mono text-label text-success overflow-x-auto max-h-36">
                {generatedMql}
              </pre>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border">
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-hover text-foreground cursor-pointer">
            Close
          </button>
          {onOpenInConsole && (
            <button
              type="button"
              onClick={() => {
                onOpenInConsole(generatedMql);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium bg-primary hover:bg-primary-hover text-white cursor-pointer"
            >
              <Terminal className="size-3.5" />
              Open in Query Console
            </button>
          )}
        </div>
      </Dialog>
  );
};
