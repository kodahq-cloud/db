import React, { useState, useEffect, useRef } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuRadio as Radio, LuPause as Pause, LuPlay as Play, LuTrash2 as Trash2 } from 'react-icons/lu';
import { Call, Events } from '@wailsio/runtime';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';

interface MongoChangeStreamModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  collectionName: string;
}

export const MongoChangeStreamModal: React.FC<MongoChangeStreamModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  collectionName,
}) => {
  const [isTailing, setIsTailing] = useState(true);
  const [streamMode, setStreamMode] = useState<'changestream' | 'polling'>('changestream');
  const [events, setEvents] = useState<{ ts: string; op: string; summary: string }[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastSeenIdRef = useRef<string | null>(null);
  const streamIdRef = useRef<string>('');

  useEffect(() => {
    if (!isOpen || !isTailing) return;

    const streamId = `cs-${connectionId}-${collectionName}-${Date.now()}`;
    streamIdRef.current = streamId;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let unsub: (() => void) | null = null;
    let disposed = false;

    const startPollingFallback = () => {
      if (disposed) return;
      setStreamMode('polling');
      const poll = async () => {
        try {
          const res = await QueryService.ExecuteQuery({
            executionId: 'mongo-tail-' + Date.now(),
            connectionId,
            database,
            schema: database,
            sql: `db.getCollection(${JSON.stringify(collectionName)}).find({}).sort({ _id: -1 }).limit(10);`,
            limit: 10,
            offset: 0,
            skipHistory: true,
          } as any);
          setErrorMsg(null);
          const rows = res?.rows || [];
          const cols = res?.columns || [];
          const idIdx = cols.findIndex((c: any) => c.name === '_id');
          if (rows.length > 0 && idIdx >= 0) {
            const newestId = String(rows[0]?.[idIdx] ?? '');
            if (lastSeenIdRef.current && newestId && newestId !== lastSeenIdRef.current) {
              const doc: Record<string, any> = {};
              cols.forEach((c: any, i: number) => {
                doc[c.name] = rows[0]?.[i];
              });
              setEvents((prev) => [
                {
                  ts: new Date().toLocaleTimeString(),
                  op: 'insert / latest',
                  summary: JSON.stringify(doc),
                },
                ...prev.slice(0, 99),
              ]);
            }
            lastSeenIdRef.current = newestId;
          }
        } catch (err: any) {
          setErrorMsg(err?.message || String(err));
        }
      };
      poll();
      pollTimer = setInterval(poll, 2500);
    };

    unsub = Events.On('mongo:changestream', (ev: any) => {
      const data = ev?.data ?? ev;
      if (!data || data.streamId !== streamId) return;
      setEvents((prev) => [
        {
          ts: String(data.ts || new Date().toLocaleTimeString()),
          op: String(data.operationType || 'change'),
          summary: JSON.stringify(data.fullDocument || data.documentKey || data),
        },
        ...prev.slice(0, 99),
      ]);
    });

    Call.ByName(
      'github.com/kodahq-cloud/db/internal/services.SchemaService.StartMongoChangeStream',
      connectionId,
      database,
      collectionName,
      streamId
    )
      .then(() => {
        if (!disposed) setStreamMode('changestream');
      })
      .catch(() => {
        // Standalone MongoDB without replica set falls back to polling
        startPollingFallback();
      });

    return () => {
      disposed = true;
      if (pollTimer) clearInterval(pollTimer);
      if (unsub) unsub();
      Call.ByName('github.com/kodahq-cloud/db/internal/services.SchemaService.StopMongoChangeStream', streamId).catch(() => {});
    };
  }, [isOpen, isTailing, connectionId, database, collectionName]);

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-3xl rounded-xl border border-border bg-surface shadow-2xl max-h-[85vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Radio className={`size-4 ${isTailing ? 'text-success animate-pulse' : 'text-muted-foreground'}`} />
            <h3 className="text-sm font-semibold text-foreground">
              Live Tail — {database}.{collectionName}
            </h3>
            <span className="text-2xs font-mono px-1.5 py-0.5 rounded bg-elevated text-foreground border border-border">
              {streamMode === 'changestream' ? 'Change Stream (watch)' : 'Polling Fallback'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsTailing((p) => !p)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-elevated hover:bg-hover text-xs text-foreground cursor-pointer"
            >
              {isTailing ? <Pause className="size-3" /> : <Play className="size-3" />}
              {isTailing ? 'Pause' : 'Resume'}
            </button>
            <button
              type="button"
              onClick={() => setEvents([])}
              className="p-1.5 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer"
              title="Clear Events"
            >
              <Trash2 className="size-3.5" />
            </button>
            <button type="button" onClick={onClose} className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-2 text-xs font-mono">
          {errorMsg && (
            <div className="rounded border border-destructive/30 bg-destructive/10 p-2 text-destructive">{errorMsg}</div>
          )}
          {events.length === 0 ? (
            <div className="text-center text-muted-foreground py-12 border border-dashed border-border rounded-lg">
              {streamMode === 'changestream'
                ? `Listening to Change Stream on ${database}.${collectionName}...`
                : `Watching ${database}.${collectionName} for new documents (polling every 2.5s)...`}
            </div>
          ) : (
            events.map((ev, i) => (
              <div key={i} className="rounded border border-border bg-surface-alt p-2.5 space-y-1">
                <div className="flex items-center gap-2 text-label">
                  <span className="text-muted-foreground">{ev.ts}</span>
                  <span className="px-1.5 py-0.5 rounded bg-success/15 text-success">{ev.op}</span>
                </div>
                <div className="text-foreground break-all">{ev.summary}</div>
              </div>
            ))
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
