import React, { useState, useEffect, useRef } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuWandSparkles as Wand2, LuPlay as Play, LuSquare as Square } from 'react-icons/lu';
import { SchemaService, QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { ColumnMeta, resolveConnectionEnv } from '../../types/domain';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { alertError, alertSuccess } from '../../stores/useAlertStore';
import { createIdentityGenerator, generateMockValue } from '../../utils/mockData';
import { APP_DEFAULTS } from '../../config/defaults';

const MAX_MOCK_ROWS = APP_DEFAULTS.mockMaxRows;
const MOCK_INSERT_BATCH_SIZE = APP_DEFAULTS.mockInsertBatchSize;

interface MockProgress {
  inserted: number;
  total: number;
  batchCurrent: number;
  batchTotal: number;
}

interface MockDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  schema: string;
  tableName: string;
  onSuccess?: () => void;
}

export const MockDataModal: React.FC<MockDataModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  schema,
  tableName,
  onSuccess,
}) => {
  const [columns, setColumns] = useState<ColumnMeta[]>([]);
  const [selectedCols, setSelectedCols] = useState<Record<string, boolean>>({});
  const [rowCount, setRowCount] = useState<number>(APP_DEFAULTS.mockDefaultRows);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState<MockProgress | null>(null);
  const cancelRef = useRef(false);

  const connections = useConnectionStore((s) => s.connections);
  const activeConn = connections.find((c) => c.id === connectionId);
  const isProd = resolveConnectionEnv(activeConn) === 'prod';

  useEffect(() => {
    if (!isOpen || !connectionId || !tableName) return;
    setProgress(null);
    cancelRef.current = false;
    SchemaService.GetTableStructure(connectionId, database, schema, tableName)
      .then((res) => {
        const cols = (res?.columns || []) as ColumnMeta[];
        setColumns(cols);
        const isES = activeConn?.driver === 'elasticsearch';
        const isQdrant = activeConn?.driver === 'qdrant';
        const isMongo = activeConn?.driver === 'mongodb';
        const init: Record<string, boolean> = {};
        cols.forEach((c) => {
          if (isES && (c.name === '_id' || c.name === '_score')) {
            init[c.name] = false;
          } else if (isQdrant && c.name === 'score') {
            init[c.name] = false;
          } else if (isMongo && c.name === '_id') {
            init[c.name] = false;
          } else if ((c as any).defaultKind === 'GENERATED_STORED') {
            init[c.name] = false;
          } else {
            init[c.name] = !c.isAutoIncrement;
          }
        });
        setSelectedCols(init);
      })
      .catch((err) => alertError(err?.message || 'Failed to load table structure'));
  }, [isOpen, connectionId, database, schema, tableName]);

  if (!isOpen || isProd) return null;

  const handleStop = () => {
    cancelRef.current = true;
  };

  const handleGenerate = async () => {
    if (isProd) {
      alertError('Generate Mock Data is disabled on PROD connections.');
      return;
    }
    const activeCols = columns.filter((c) => selectedCols[c.name]);
    if (activeCols.length === 0) {
      alertError('Select at least one column to populate.');
      return;
    }
    const count = Math.max(1, Math.min(MAX_MOCK_ROWS, rowCount));
    const batchTotal = Math.ceil(count / MOCK_INSERT_BATCH_SIZE);
    cancelRef.current = false;
    setIsGenerating(true);
    setProgress({
      inserted: 0,
      total: count,
      batchCurrent: 0,
      batchTotal,
    });

    try {
      const nextIdentity = createIdentityGenerator();
      let totalAffected = 0;

      for (let offset = 0; offset < count; offset += MOCK_INSERT_BATCH_SIZE) {
        if (cancelRef.current) break;

        const batchCurrent = Math.floor(offset / MOCK_INSERT_BATCH_SIZE) + 1;
        const batchLen = Math.min(MOCK_INSERT_BATCH_SIZE, count - offset);
        const batch = Array.from({ length: batchLen }, (_, bIdx) => {
          const idx = offset + bIdx;
          const identity = nextIdentity();
          const row: Record<string, any> = {};
          activeCols.forEach((c) => {
            row[c.name] = generateMockValue(c, idx, identity);
          });
          return {
            type: 'insert',
            primaryKey: {},
            changes: row,
          };
        });

        const affected = await QueryService.SubmitChanges(
          connectionId,
          database,
          schema,
          tableName,
          batch as any
        );
        totalAffected += Number(affected) || batch.length;

        setProgress({
          inserted: Math.min(count, offset + batchLen),
          total: count,
          batchCurrent,
          batchTotal,
        });
      }

      if (cancelRef.current) {
        alertSuccess(
          `Stopped after inserting ${totalAffected.toLocaleString()} of ${count.toLocaleString()} mock rows into "${tableName}".`
        );
      } else {
        alertSuccess(
          `Inserted ${(totalAffected || count).toLocaleString()} mock rows into "${tableName}".`
        );
      }
      onSuccess?.();
      onClose();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Mock Data Generation Failed');
    } finally {
      setIsGenerating(false);
      setProgress(null);
      cancelRef.current = false;
    }
  };

  const percent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.inserted / progress.total) * 100))
    : 0;

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/65 backdrop-blur-xs" className="w-[520px] max-w-full rounded-xl bg-surface border border-border text-xs text-foreground shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-background">
          <div className="flex items-center gap-2">
            <Wand2 className="size-4 text-accent-purple" />
            <span className="font-semibold text-sm text-white">Generate Mock Data — {tableName}</span>
          </div>
          <button
            onClick={isGenerating ? handleStop : onClose}
            className="text-muted-foreground hover:text-white cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div>
            <label className="block text-label text-muted-foreground mb-1">
              Number of Rows (1–{MAX_MOCK_ROWS.toLocaleString()})
            </label>
            <input
              type="number"
              min={1}
              max={MAX_MOCK_ROWS}
              disabled={isGenerating}
              value={rowCount}
              onChange={(e) => setRowCount(Math.min(MAX_MOCK_ROWS, Math.max(0, Number(e.target.value))))}
              className="w-40 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono focus:border-primary focus:outline-hidden disabled:opacity-50"
            />
          </div>

          <div>
            <label className="block text-label text-muted-foreground mb-1.5">Columns to Populate</label>
            <div className="max-h-56 overflow-y-auto rounded border border-border bg-surface-alt divide-y divide-border">
              {columns.map((c) => (
                <label
                  key={c.name}
                  className="flex items-center justify-between px-3 py-1.5 hover:bg-hover cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={isGenerating}
                      checked={Boolean(selectedCols[c.name])}
                      onChange={(e) =>
                        setSelectedCols((prev) => ({ ...prev, [c.name]: e.target.checked }))
                      }
                      className="rounded border-border-strong bg-elevated disabled:opacity-50"
                    />
                    <span className="font-mono text-foreground">{c.name}</span>
                    {c.isAutoIncrement && (
                      <span className="text-2xs px-1.5 py-0.5 rounded bg-elevated text-muted-foreground">
                        auto
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-label text-muted-foreground">{c.dataType}</span>
                </label>
              ))}
            </div>
          </div>

          {isGenerating && progress && (
            <div className="rounded-lg border border-accent-purple/25 bg-surface-alt p-3 space-y-2">
              <div className="flex items-center justify-between text-label">
                <span className="text-foreground font-medium">
                  Inserting rows...{' '}
                  <span className="font-mono text-accent-purple-soft">
                    {progress.inserted.toLocaleString()} / {progress.total.toLocaleString()}
                  </span>
                </span>
                <span className="font-mono text-accent-purple font-semibold">{percent}%</span>
              </div>

              <div className="w-full h-2 rounded-full bg-elevated overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-accent-purple to-accent-purple transition-all duration-150"
                  style={{ width: `${percent}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-2xs text-muted-foreground font-mono">
                <span>
                  Batch {progress.batchCurrent.toLocaleString()} of {progress.batchTotal.toLocaleString()}
                </span>
                <span>{MOCK_INSERT_BATCH_SIZE} rows / batch</span>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-border bg-background">
          {isGenerating ? (
            <button
              type="button"
              onClick={handleStop}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-accent-rose/40 bg-destructive/10 hover:bg-accent-rose/20 text-destructive cursor-pointer"
            >
              <Square className="size-3 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded border border-border hover:bg-elevated cursor-pointer"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded bg-accent-purple hover:bg-accent-purple text-white font-medium cursor-pointer disabled:opacity-50"
          >
            <Play className="size-3.5" />
            <span>
              {isGenerating
                ? `Generating (${percent}%)...`
                : `Insert ${rowCount.toLocaleString()} Rows`}
            </span>
          </button>
        </div>
      </Dialog>
  );
};
