import React, { useEffect, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuChartColumn as BarChart3, LuLoaderCircle as Loader2, LuFilter as Filter } from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';

interface QdrantFacetModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  collectionName: string;
  fieldName: string;
  onFilterByValue?: (whereExpr: string) => void;
}

interface FacetHit {
  value: any;
  count: number;
}

export const QdrantFacetModal: React.FC<QdrantFacetModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  collectionName,
  fieldName,
  onFilterByValue,
}) => {
  const [hits, setHits] = useState<FacetHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !connectionId || !collectionName || !fieldName) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setHits([]);

    const cmd = `POST /collections/${encodeURIComponent(collectionName)}/facet\n${JSON.stringify({
      key: fieldName,
      limit: 25,
      exact: true,
    })}`;

    QueryService.ExecuteQuery({
      executionId: `qdrant-facet-${Date.now()}`,
      connectionId,
      database: 'default',
      schema: 'default',
      sql: cmd,
      limit: 50,
      offset: 0,
    } as any)
      .then((res) => {
        if (cancelled) return;
        if (res?.error) throw new Error(res.error);
        const rows = (res?.rows as any[][]) || [];
        setHits(rows.map((r) => ({ value: r[0], count: Number(r[1] || 0) })));
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, connectionId, collectionName, fieldName]);

  if (!isOpen) return null;

  const maxCount = hits.reduce((m, h) => Math.max(m, h.count), 1);

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/65 backdrop-blur-[2px] select-none" className="w-full max-w-lg max-h-[82vh] rounded-xl border border-border-strong bg-surface text-foreground shadow-2xl text-xs">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-strong bg-background shrink-0">
          <div className="flex items-center gap-2">
            <BarChart3 className="size-4 text-accent-cyan" />
            <span className="font-semibold text-sm text-foreground">
              Facet Distribution: <code className="text-accent-cyan-soft font-mono">{fieldName}</code>
            </span>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded text-muted-foreground hover:text-white cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex items-center justify-center py-10 gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>Computing facet counts...</span>
            </div>
          ) : error ? (
            <div className="rounded-lg bg-destructive/15 border border-destructive/40 p-3 text-label text-destructive">
              {error}
              <div className="text-muted-foreground mt-1">
                Tip: Qdrant Facet API requires a payload index (keyword/integer/uuid/bool) on "{fieldName}".
              </div>
            </div>
          ) : hits.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">No values found for "{fieldName}".</div>
          ) : (
            <div className="space-y-2">
              {hits.map((h, idx) => {
                const pct = Math.max(4, Math.round((h.count / maxCount) * 100));
                const displayVal = h.value === null || h.value === undefined ? 'NULL' : String(h.value);
                return (
                  <div
                    key={idx}
                    className="group flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2"
                  >
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-foreground truncate" title={displayVal}>
                          {displayVal}
                        </span>
                        <span className="font-mono text-success font-semibold shrink-0">
                          {h.count.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded bg-elevated overflow-hidden">
                        <div className="h-full bg-accent-cyan/70 rounded" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    {onFilterByValue && (
                      <button
                        type="button"
                        onClick={() => {
                          const safeField = /^[a-zA-Z0-9_.]+$/.test(fieldName)
                            ? fieldName
                            : `"${fieldName.replace(/"/g, '')}"`;
                          if (h.value === null || h.value === undefined) {
                            onFilterByValue(`${safeField} IS NULL`);
                          } else {
                            const lit =
                              typeof h.value === 'number' || typeof h.value === 'boolean'
                                ? String(h.value)
                                : `'${String(h.value).replace(/'/g, "''")}'`;
                            onFilterByValue(`${safeField} = ${lit}`);
                          }
                          onClose();
                        }}
                        className="opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 px-2 py-1 rounded bg-primary/25 hover:bg-primary text-primary-hover hover:text-white text-2xs cursor-pointer transition-all shrink-0"
                        title="Filter grid by this value"
                      >
                        <Filter className="size-3" />
                        <span>Filter</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Dialog>
  );
};
