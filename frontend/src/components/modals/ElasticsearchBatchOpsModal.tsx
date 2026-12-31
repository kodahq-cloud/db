import React, { useEffect, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuLayers as Layers, LuTrash2 as Trash2, LuPenLine as Edit3, LuLoaderCircle as Loader2, LuEye as Eye } from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

interface ElasticsearchBatchOpsModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  indexName: string;
  onSuccess?: () => void;
}

export const ElasticsearchBatchOpsModal: React.FC<ElasticsearchBatchOpsModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  indexName,
  onSuccess,
}) => {
  const [opMode, setOpMode] = useState<'update_by_query' | 'delete_by_query'>('update_by_query');
  const [updateAction, setUpdateAction] = useState<'set' | 'remove' | 'rename' | 'custom'>('set');
  const [queryJson, setQueryJson] = useState('{\n  "term": {\n    "status": "archived"\n  }\n}');

  const [fieldName, setFieldName] = useState('archived');
  const [fieldValue, setFieldValue] = useState('true');
  const [renameTo, setRenameTo] = useState('');
  const [customScript, setCustomScript] = useState('ctx._source.updated_at = "2026-11-23";');

  const [conflictsProceed, setConflictsProceed] = useState(true);
  const [refreshAfter, setRefreshAfter] = useState(true);

  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [isCounting, setIsCounting] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setOpMode('update_by_query');
      setUpdateAction('set');
      setQueryJson('{\n  "term": {\n    "status": "archived"\n  }\n}');
      setFieldName('archived');
      setFieldValue('true');
      setRenameTo('');
      setCustomScript('ctx._source.updated_at = "2026-11-23";');
      setConflictsProceed(true);
      setRefreshAfter(true);
      setPreviewCount(null);
      setError(null);
    }
  }, [isOpen, indexName]);

  if (!isOpen) return null;

  const parseQuery = (): Record<string, any> => {
    const trimmed = queryJson.trim();
    if (!trimmed) return { match_all: {} };
    const parsed = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Query must be a JSON object.');
    }
    return parsed;
  };

  const parseTypedScalar = (raw: string): any => {
    const t = raw.trim();
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    if (t !== '' && !Number.isNaN(Number(t))) return Number(t);
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try {
        return JSON.parse(t);
      } catch {}
    }
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1);
    }
    return t;
  };

  const buildRequestBody = (): Record<string, any> => {
    const query = parseQuery();
    if (opMode === 'delete_by_query') {
      return { query };
    }

    let script: Record<string, any>;
    if (updateAction === 'set') {
      if (!fieldName.trim()) throw new Error('Target field name is required.');
      script = {
        source: 'ctx._source[params.f] = params.v',
        lang: 'painless',
        params: { f: fieldName.trim(), v: parseTypedScalar(fieldValue) },
      };
    } else if (updateAction === 'remove') {
      if (!fieldName.trim()) throw new Error('Field name to remove is required.');
      script = {
        source: 'ctx._source.remove(params.f)',
        lang: 'painless',
        params: { f: fieldName.trim() },
      };
    } else if (updateAction === 'rename') {
      if (!fieldName.trim() || !renameTo.trim()) throw new Error('Source and target field names are required.');
      script = {
        source:
          'if (ctx._source.containsKey(params.old)) { ctx._source[params.new] = ctx._source.remove(params.old); }',
        lang: 'painless',
        params: { old: fieldName.trim(), new: renameTo.trim() },
      };
    } else {
      if (!customScript.trim()) throw new Error('Painless script source is required.');
      script = {
        source: customScript.trim(),
        lang: 'painless',
      };
    }

    return { query, script };
  };

  const handlePreviewCount = async () => {
    setError(null);
    setPreviewCount(null);
    let queryObj: Record<string, any>;
    try {
      queryObj = parseQuery();
    } catch (err: any) {
      setError(`Invalid Query JSON: ${err?.message || err}`);
      return;
    }

    setIsCounting(true);
    try {
      const cmd = `POST /${encodeURIComponent(indexName)}/_count\n${JSON.stringify({ query: queryObj })}`;
      const res = await QueryService.ExecuteQuery({
        executionId: `es-batch-cnt-${Date.now()}`,
        connectionId,
        database: 'default',
        schema: 'default',
        sql: cmd,
        limit: 1,
        offset: 0,
      } as any);
      if (res?.error) throw new Error(res.error);
      const raw = res?.rows?.[0]?.[0];
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      setPreviewCount(Number(parsed?.count ?? 0));
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setIsCounting(false);
    }
  };

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let body: Record<string, any>;
    try {
      body = buildRequestBody();
    } catch (err: any) {
      setError(err?.message || String(err));
      return;
    }

    const idxEsc = encodeURIComponent(indexName);
    const qsParams: string[] = [];
    if (conflictsProceed) qsParams.push('conflicts=proceed');
    if (refreshAfter) qsParams.push('refresh=true');
    const qs = qsParams.length > 0 ? `?${qsParams.join('&')}` : '';

    if (opMode === 'delete_by_query') {
      const ok = await confirmDialog({
        title: 'Delete Documents by Query',
        message: `Permanently delete matching documents${
          previewCount !== null ? ` (~${previewCount.toLocaleString()} docs)` : ''
        } in index "${indexName}"?`,
        confirmLabel: 'Delete Matching Docs',
        isDanger: true,
      });
      if (!ok) return;
    }

    const endpoint = opMode === 'delete_by_query' ? '_delete_by_query' : '_update_by_query';
    const cmd = `POST /${idxEsc}/${endpoint}${qs}\n${JSON.stringify(body)}`;

    setIsExecuting(true);
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: `es-batch-exec-${Date.now()}`,
        connectionId,
        database: 'default',
        schema: 'default',
        sql: cmd,
        limit: 10,
        offset: 0,
      } as any);
      if (res?.error) throw new Error(res.error);
      const raw = res?.rows?.[0]?.[0];
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const updated = Number(parsed?.updated ?? 0);
      const deleted = Number(parsed?.deleted ?? 0);
      const failures = Array.isArray(parsed?.failures) ? parsed.failures : [];
      if (failures.length > 0) {
        throw new Error(`Completed with ${failures.length} failure(s): ${JSON.stringify(failures[0])}`);
      }
      alertSuccess(
        opMode === 'delete_by_query'
          ? `Deleted ${deleted.toLocaleString()} document(s) in "${indexName}".`
          : `Updated ${updated.toLocaleString()} document(s) in "${indexName}".`,
        'Batch Operation Completed'
      );
      onSuccess?.();
      onClose();
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setIsExecuting(false);
    }
  };

  let previewRest = '';
  try {
    const qsParams: string[] = [];
    if (conflictsProceed) qsParams.push('conflicts=proceed');
    if (refreshAfter) qsParams.push('refresh=true');
    const qs = qsParams.length > 0 ? `?${qsParams.join('&')}` : '';
    const ep = opMode === 'delete_by_query' ? '_delete_by_query' : '_update_by_query';
    previewRest = `POST /${encodeURIComponent(indexName)}/${ep}${qs}\n${JSON.stringify(buildRequestBody(), null, 2)}`;
  } catch (err: any) {
    previewRest = `// ${err?.message || 'Invalid input'}`;
  }

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/65 backdrop-blur-[2px] select-none" className="w-full max-w-2xl max-h-[88vh] rounded-xl border border-border-strong bg-surface text-foreground shadow-2xl text-xs">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-strong bg-background shrink-0">
          <div className="flex items-center gap-2">
            <Layers className="size-4 text-warning" />
            <span className="font-semibold text-sm text-foreground">
              Batch Operations: <code className="text-warning font-mono">{indexName}</code>
            </span>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded text-muted-foreground hover:text-white cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleExecute} className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Operation Type */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOpMode('update_by_query')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                opMode === 'update_by_query'
                  ? 'bg-primary/20 border-primary text-accent-blue-soft'
                  : 'bg-background border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              <Edit3 className="size-3.5" />
              <span>Update by Query (_update_by_query)</span>
            </button>
            <button
              type="button"
              onClick={() => setOpMode('delete_by_query')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                opMode === 'delete_by_query'
                  ? 'bg-accent-rose-strong/20 border-accent-rose text-destructive'
                  : 'bg-background border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              <Trash2 className="size-3.5" />
              <span>Delete by Query (_delete_by_query)</span>
            </button>
          </div>

          {/* Query DSL Filter */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-label text-muted-foreground">
                Target Query DSL (empty defaults to <code>{"{\"match_all\": {}}"}</code>)
              </label>
              <button
                type="button"
                disabled={isCounting}
                onClick={handlePreviewCount}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-elevated hover:bg-hover text-foreground border border-border-strong text-2xs cursor-pointer"
              >
                {isCounting ? <Loader2 className="size-3 animate-spin" /> : <Eye className="size-3 text-accent-cyan" />}
                <span>Preview Matched Docs (_count)</span>
              </button>
            </div>
            <textarea
              rows={5}
              value={queryJson}
              onChange={(e) => setQueryJson(e.target.value)}
              spellCheck={false}
              className="w-full rounded bg-surface-alt border border-border p-2 font-mono text-label text-foreground focus:border-accent-amber focus:outline-hidden"
            />
            {previewCount !== null && (
              <div className="mt-1 text-label text-accent-cyan-soft font-mono">
                Matched documents: <strong>{previewCount.toLocaleString()}</strong>
              </div>
            )}
          </div>

          {/* Update Script Builder */}
          {opMode === 'update_by_query' && (
            <div className="rounded-lg border border-border bg-background p-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'set', label: 'Set Field Value' },
                    { id: 'remove', label: 'Remove Field' },
                    { id: 'rename', label: 'Rename Field' },
                    { id: 'custom', label: 'Custom Painless Script' },
                  ] as const
                ).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setUpdateAction(a.id)}
                    className={`px-2.5 py-1 rounded text-label cursor-pointer border ${
                      updateAction === a.id
                        ? 'bg-accent-amber/20 border-accent-amber/50 text-warning font-medium'
                        : 'bg-surface-alt border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>

              {updateAction === 'set' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-2xs text-muted-foreground mb-1">Field Name</label>
                    <input
                      type="text"
                      value={fieldName}
                      onChange={(e) => setFieldName(e.target.value)}
                      placeholder="status"
                      className="w-full rounded bg-surface-alt border border-border px-2 py-1.5 font-mono text-foreground"
                    />
                  </div>
                  <div>
                    <label className="block text-2xs text-muted-foreground mb-1">New Value (JSON / number / boolean / text)</label>
                    <input
                      type="text"
                      value={fieldValue}
                      onChange={(e) => setFieldValue(e.target.value)}
                      placeholder="true or 42 or active"
                      className="w-full rounded bg-surface-alt border border-border px-2 py-1.5 font-mono text-foreground"
                    />
                  </div>
                </div>
              )}

              {updateAction === 'remove' && (
                <div>
                  <label className="block text-2xs text-muted-foreground mb-1">Field Name to Remove from _source</label>
                  <input
                    type="text"
                    value={fieldName}
                    onChange={(e) => setFieldName(e.target.value)}
                    placeholder="legacy_field"
                    className="w-full rounded bg-surface-alt border border-border px-2 py-1.5 font-mono text-foreground"
                  />
                </div>
              )}

              {updateAction === 'rename' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-2xs text-muted-foreground mb-1">Current Field Name</label>
                    <input
                      type="text"
                      value={fieldName}
                      onChange={(e) => setFieldName(e.target.value)}
                      placeholder="old_name"
                      className="w-full rounded bg-surface-alt border border-border px-2 py-1.5 font-mono text-foreground"
                    />
                  </div>
                  <div>
                    <label className="block text-2xs text-muted-foreground mb-1">New Field Name</label>
                    <input
                      type="text"
                      value={renameTo}
                      onChange={(e) => setRenameTo(e.target.value)}
                      placeholder="new_name"
                      className="w-full rounded bg-surface-alt border border-border px-2 py-1.5 font-mono text-foreground"
                    />
                  </div>
                </div>
              )}

              {updateAction === 'custom' && (
                <div>
                  <label className="block text-2xs text-muted-foreground mb-1">Painless Script Source</label>
                  <textarea
                    rows={3}
                    value={customScript}
                    onChange={(e) => setCustomScript(e.target.value)}
                    spellCheck={false}
                    className="w-full rounded bg-surface-alt border border-border p-2 font-mono text-label text-foreground"
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-4 text-label text-foreground">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={conflictsProceed}
                onChange={(e) => setConflictsProceed(e.target.checked)}
              />
              <span><code>conflicts=proceed</code></span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={refreshAfter}
                onChange={(e) => setRefreshAfter(e.target.checked)}
              />
              <span><code>refresh=true</code></span>
            </label>
          </div>

          <details className="rounded-lg border border-border bg-surface-alt p-2">
            <summary className="cursor-pointer text-label text-muted-foreground hover:text-foreground">
              REST Request Preview
            </summary>
            <pre className="mt-2 text-2xs font-mono text-foreground whitespace-pre-wrap break-all">
              {previewRest}
            </pre>
          </details>

          {error && (
            <div className="rounded-lg bg-destructive/15 border border-destructive/40 px-3 py-2 text-label text-destructive">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-strong">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-elevated hover:bg-hover text-foreground cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isExecuting}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-white font-medium cursor-pointer disabled:opacity-50 ${
                opMode === 'delete_by_query' ? 'bg-accent-rose-strong hover:bg-accent-rose' : 'bg-warning hover:bg-warning'
              }`}
            >
              {isExecuting && <Loader2 className="size-3.5 animate-spin" />}
              <span>{opMode === 'delete_by_query' ? 'Execute Delete by Query' : 'Execute Update by Query'}</span>
            </button>
          </div>
        </form>
      </Dialog>
  );
};
