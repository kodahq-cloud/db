import React, { useState, useEffect, useCallback } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuChartColumn as BarChart3, LuLoaderCircle as Loader2, LuFilter as Filter } from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError } from '../../stores/useAlertStore';

interface MongoFieldAggModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  collectionName: string;
  fieldName: string;
  onFilterByValue?: (filterJson: string) => void;
}

export const MongoFieldAggModal: React.FC<MongoFieldAggModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  collectionName,
  fieldName,
  onFilterByValue,
}) => {
  const [unwindArray, setUnwindArray] = useState(false);
  const [loading, setLoading] = useState(false);
  const [buckets, setBuckets] = useState<{ value: any; count: number }[]>([]);

  const loadDistribution = useCallback(async () => {
    if (!isOpen || !connectionId || !collectionName || !fieldName) return;
    setLoading(true);
    try {
      const stages: any[] = [];
      if (unwindArray) {
        stages.push({ $unwind: `$${fieldName}` });
      }
      stages.push({ $group: { _id: `$${fieldName}`, count: { $sum: 1 } } });
      stages.push({ $sort: { count: -1 } });
      stages.push({ $limit: 25 });

      const mql = `db.getCollection(${JSON.stringify(collectionName)}).aggregate(${JSON.stringify(stages)});`;
      const res = await QueryService.ExecuteQuery({
        executionId: 'mongo-field-agg-' + Date.now(),
        connectionId,
        database,
        schema: database,
        sql: mql,
        limit: 50,
        offset: 0,
        skipHistory: true,
      } as any);

      const cols = res?.columns || [];
      const idIdx = cols.findIndex((c: any) => c.name === '_id');
      const cntIdx = cols.findIndex((c: any) => c.name === 'count');
      const list = (res?.rows || []).map((r: any[] | null) => ({
        value: idIdx >= 0 ? r?.[idIdx] : r?.[0],
        count: Number(cntIdx >= 0 ? r?.[cntIdx] : r?.[1]) || 0,
      }));
      setBuckets(list);
    } catch (err: any) {
      alertError(err?.message || String(err), 'Field Distribution Failed');
    } finally {
      setLoading(false);
    }
  }, [isOpen, connectionId, database, collectionName, fieldName, unwindArray]);

  useEffect(() => {
    if (isOpen) {
      loadDistribution();
    }
  }, [isOpen, loadDistribution]);

  if (!isOpen) return null;

  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-lg rounded-xl border border-border bg-surface shadow-2xl max-h-[85vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <BarChart3 className="size-4 text-success" />
            <h3 className="text-sm font-semibold text-foreground">
              Field Distribution — {fieldName}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-border bg-surface-alt flex items-center justify-between text-xs">
          <label className="flex items-center gap-2 text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={unwindArray}
              onChange={(e) => setUnwindArray(e.target.checked)}
            />
            <span>Unwind array elements ($unwind)</span>
          </label>
          <span className="text-muted-foreground font-mono">Top {buckets.length} values</span>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-2">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground gap-2 text-xs">
              <Loader2 className="size-4 animate-spin" />
              Aggregating values...
            </div>
          ) : buckets.length === 0 ? (
            <div className="text-center text-xs text-muted-foreground py-8">No values found.</div>
          ) : (
            buckets.map((b, i) => {
              const pct = Math.max(4, Math.round((b.count / maxCount) * 100));
              const label = b.value === null || b.value === undefined ? 'null' : String(b.value);
              return (
                <div key={i} className="rounded-lg border border-border bg-surface-alt p-2 space-y-1">
                  <div className="flex items-center justify-between text-xs font-mono gap-2">
                    <span className="text-foreground truncate">{label}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-success font-semibold">{b.count}</span>
                      {onFilterByValue && (
                        <button
                          type="button"
                          onClick={() => {
                            onFilterByValue(JSON.stringify({ [fieldName]: b.value }));
                            onClose();
                          }}
                          className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-success cursor-pointer"
                          title="Filter collection by this value"
                        >
                          <Filter className="size-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded bg-elevated overflow-hidden">
                    <div className="h-full bg-accent-emerald/70 rounded" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex justify-end px-4 py-3 border-t border-border">
          <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-md text-xs bg-elevated hover:bg-hover text-foreground cursor-pointer">
            Close
          </button>
        </div>
      </Dialog>
  );
};
