import React, { useState, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuSave as Save, LuBraces as Braces, LuSparkles as Sparkles, LuLoaderCircle as Loader2 } from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess } from '../../stores/useAlertStore';

interface MongoDocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  collectionName: string;
  mode: 'insert' | 'edit' | 'clone';
  initialDocument?: Record<string, any> | null;
  onSaved?: () => void;
}

export const MongoDocumentModal: React.FC<MongoDocumentModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  collectionName,
  mode,
  initialDocument,
  onSaved,
}) => {
  const [docText, setDocText] = useState('{\n  \n}');
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingFullDoc, setIsLoadingFullDoc] = useState(false);
  const [loadDocFailed, setLoadDocFailed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const buildIdFilterExpr = (rawId: any) => {
    const idStr = String(rawId);
    return /^[a-fA-F0-9]{24}$/.test(idStr)
      ? `{ "_id": ObjectId("${idStr}") }`
      : JSON.stringify({ _id: rawId });
  };

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setErrorMsg(null);
    setLoadDocFailed(false);
    setIsLoadingFullDoc(false);

    if (mode === 'insert') {
      setDocText('{\n  "name": "",\n  "createdAt": ISODate("2026-01-01T00:00:00Z")\n}');
      return;
    }

    if (initialDocument) {
      // Omit null/undefined grid placeholders so fields belonging only to sibling documents are never injected.
      const fallbackDoc: Record<string, any> = {};
      for (const [k, v] of Object.entries(initialDocument)) {
        if (v === undefined || v === null) continue;
        if (mode === 'clone' && k === '_id') continue;
        fallbackDoc[k] = v;
      }
      setDocText(JSON.stringify(fallbackDoc, null, 2));

      const rawId = initialDocument._id;
      if (rawId !== undefined && rawId !== null && connectionId && collectionName) {
        const collRef = `db.getCollection(${JSON.stringify(collectionName)})`;
        const filterExpr = buildIdFilterExpr(rawId);
        setIsLoadingFullDoc(true);
        QueryService.ExecuteQuery({
          executionId: 'mongo-doc-get-' + Date.now(),
          connectionId,
          database,
          schema: database,
          sql: `${collRef}.findOne(${filterExpr});`,
          limit: 1,
          offset: 0,
        } as any)
          .then((res) => {
            if (cancelled) return;
            if (res?.error) {
              if (mode === 'edit') {
                setLoadDocFailed(true);
                setErrorMsg(`Failed to load full document (${res.error}); saving disabled to avoid overwriting omitted fields.`);
              }
              return;
            }
            if (!res?.columns || !res?.rows?.[0]) {
              if (mode === 'edit') {
                setLoadDocFailed(true);
                setErrorMsg('Document not found via findOne; saving disabled to avoid overwriting omitted fields.');
              }
              return;
            }
            const fullDoc: Record<string, any> = {};
            const row = res.rows[0];
            res.columns.forEach((col, idx) => {
              if (mode === 'clone' && col.name === '_id') return;
              const val = row[idx];
              if (val === undefined) return;
              if (typeof val === 'string') {
                const dt = (col.dataType || '').toLowerCase();
                const trimmedVal = val.trim();
                if (dt === 'object' || dt === 'array' || trimmedVal.startsWith('{') || trimmedVal.startsWith('[')) {
                  try {
                    fullDoc[col.name] = JSON.parse(val);
                    return;
                  } catch {
                    // keep string if not valid JSON
                  }
                }
              }
              fullDoc[col.name] = val;
            });
            setDocText(JSON.stringify(fullDoc, null, 2));
          })
          .catch((err: any) => {
            if (cancelled) return;
            if (mode === 'edit') {
              setLoadDocFailed(true);
              setErrorMsg(`Failed to load full document (${err?.message || String(err)}); saving disabled to avoid overwriting omitted fields.`);
            }
          })
          .finally(() => {
            if (!cancelled) {
              setIsLoadingFullDoc(false);
            }
          });
      }
    } else {
      setDocText('{\n  \n}');
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, initialDocument, connectionId, database, collectionName]);

  if (!isOpen) return null;

  const insertSnippet = (snippet: string) => {
    setDocText((prev) => prev.trimEnd() + '\n' + snippet);
  };

  const handleFormat = () => {
    try {
      const parsed = JSON.parse(docText);
      setDocText(JSON.stringify(parsed, null, 2));
      setErrorMsg(null);
    } catch (e: any) {
      setErrorMsg('Cannot format strict JSON (if using ObjectId/ISODate helpers, MQL parser will still execute it): ' + (e?.message || ''));
    }
  };

  const handleSave = async () => {
    const trimmed = docText.trim();
    if (!trimmed) {
      setErrorMsg('Document body cannot be empty.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const collRef = `db.getCollection(${JSON.stringify(collectionName)})`;
      let mql = '';

      if (mode === 'insert' || mode === 'clone') {
        if (trimmed.startsWith('[')) {
          mql = `${collRef}.insertMany(${trimmed});`;
        } else {
          mql = `${collRef}.insertOne(${trimmed});`;
        }
      } else {
        if (isLoadingFullDoc || loadDocFailed) {
          throw new Error('Full document has not loaded yet.');
        }
        const rawId = initialDocument?._id;
        if (rawId === undefined || rawId === null) {
          throw new Error('Cannot replace document without _id');
        }
        const filterExpr = buildIdFilterExpr(rawId);
        mql = `${collRef}.replaceOne(${filterExpr}, ${trimmed});`;
      }

      await QueryService.ExecuteQuery({
        executionId: 'mongo-doc-' + Date.now(),
        connectionId,
        database,
        schema: database,
        sql: mql,
        limit: 10,
        offset: 0,
      } as any);

      alertSuccess(
        mode === 'edit'
          ? `Document updated in "${collectionName}".`
          : `Document inserted into "${collectionName}".`,
        'MongoDB Document Saved'
      );
      onSaved?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setErrorMsg(msg);
      alertError(msg, 'Failed to Save Document');
    } finally {
      setIsSaving(false);
    }
  };

  const title =
    mode === 'edit'
      ? `Edit Document — ${collectionName}`
      : mode === 'clone'
      ? `Clone Document — ${collectionName}`
      : `Insert Document(s) — ${collectionName}`;

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-2xl rounded-xl border border-border bg-surface shadow-2xl max-h-[88vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Braces className="size-4 text-success" />
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-border bg-surface-alt flex flex-wrap items-center gap-1.5 text-label">
          <span className="text-muted-foreground mr-1">BSON Helpers:</span>
          {[
            { label: 'ObjectId()', snippet: 'ObjectId("000000000000000000000000")' },
            { label: 'ISODate()', snippet: `ISODate("${new Date().toISOString()}")` },
            { label: 'NumberDecimal()', snippet: 'NumberDecimal("0.00")' },
            { label: 'NumberLong()', snippet: 'NumberLong("0")' },
            { label: 'UUID()', snippet: 'UUID("00000000-0000-4000-8000-000000000000")' },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={() => insertSnippet(b.snippet)}
              className="px-2 py-0.5 rounded bg-elevated hover:bg-hover border border-border-strong text-success font-mono cursor-pointer"
            >
              {b.label}
            </button>
          ))}
          <button
            type="button"
            onClick={handleFormat}
            className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground cursor-pointer"
          >
            <Sparkles className="size-3" /> Format JSON
          </button>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-2">
          <p className="text-label text-muted-foreground">
            {mode === 'insert'
              ? 'Enter a single JSON/MQL document {...} or an array of documents [{...}, {...}] for insertMany.'
              : mode === 'clone'
              ? 'Review or modify the cloned document before inserting.'
              : 'Modify the document JSON/MQL. Saving executes replaceOne on the matching _id.'}
          </p>
          <textarea
            value={docText}
            onChange={(e) => setDocText(e.target.value)}
            spellCheck={false}
            rows={16}
            className="w-full rounded-lg border border-border bg-surface-alt p-3 text-xs font-mono text-foreground focus:border-accent-emerald/60 outline-hidden resize-y"
          />
          {errorMsg && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive font-mono">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-hover text-foreground cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || (mode === 'edit' && (isLoadingFullDoc || loadDocFailed))}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-white cursor-pointer"
          >
            {isSaving || (mode === 'edit' && isLoadingFullDoc) ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Save className="size-3.5" />
            )}
            {mode === 'edit' ? 'Replace Document' : 'Insert Document'}
          </button>
        </div>
      </Dialog>
  );
};
