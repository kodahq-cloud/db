import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuX as X,
  LuRadio as Radio,
  LuPause as Pause,
  LuPlay as Play,
  LuTrash2 as Trash2,
  LuSend as Send,
  LuSearch as Search,
  LuLock as Lock,
  LuSquare as Square,
} from 'react-icons/lu';
import { Call, Events } from '@wailsio/runtime';

interface RedisPubSubModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  connectionName: string;
  isReadOnly?: boolean;
}

interface PubSubFeedItem {
  id: number;
  timestamp: string;
  channel: string;
  pattern?: string;
  payload: string;
}

const MAX_FEED_ITEMS = 500;

function parseTargets(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function tryFormatJson(raw: string): { isJson: boolean; formatted: string } {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return { isJson: false, formatted: raw };
  }
  try {
    const parsed = JSON.parse(trimmed);
    return { isJson: true, formatted: JSON.stringify(parsed, null, 2) };
  } catch {
    return { isJson: false, formatted: raw };
  }
}

export const RedisPubSubModal: React.FC<RedisPubSubModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  connectionName,
  isReadOnly = false,
}) => {
  const [channelsInput, setChannelsInput] = useState('');
  const [patternsInput, setPatternsInput] = useState('*');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [messages, setMessages] = useState<PubSubFeedItem[]>([]);
  const [selectedMsgId, setSelectedMsgId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Publish form state
  const [pubChannel, setPubChannel] = useState('');
  const [pubPayload, setPubPayload] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [pubStatus, setPubStatus] = useState<string | null>(null);

  const streamIdRef = useRef<string>('');
  const nextIdRef = useRef<number>(1);
  const isPausedRef = useRef<boolean>(false);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  const stopSubscription = async () => {
    const activeId = streamIdRef.current;
    streamIdRef.current = '';
    setIsSubscribed(false);
    if (activeId) {
      await Call.ByName(
        'github.com/kodahq-cloud/db/internal/services.SchemaService.StopRedisPubSub',
        activeId
      ).catch(() => {});
    }
  };

  const startSubscription = async () => {
    const channels = parseTargets(channelsInput);
    const patterns = parseTargets(patternsInput);
    if (channels.length === 0 && patterns.length === 0) {
      setErrorMsg('Enter at least one channel (SUBSCRIBE) or pattern (PSUBSCRIBE).');
      return;
    }

    setErrorMsg(null);
    setIsStarting(true);
    await stopSubscription();

    const streamId = `pubsub-${connectionId}-${Date.now()}`;
    streamIdRef.current = streamId;

    try {
      await Call.ByName(
        'github.com/kodahq-cloud/db/internal/services.SchemaService.StartRedisPubSub',
        connectionId,
        channels,
        patterns,
        streamId
      );
      setIsSubscribed(true);
      setIsPaused(false);
    } catch (err: any) {
      streamIdRef.current = '';
      setIsSubscribed(false);
      setErrorMsg(err?.message || String(err));
    } finally {
      setIsStarting(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      stopSubscription();
      return;
    }

    const unsub = Events.On('redis:pubsub:message', (ev: any) => {
      const data = ev?.data ?? ev;
      if (!data || !streamIdRef.current || data.streamId !== streamIdRef.current) {
        return;
      }
      if (isPausedRef.current) {
        return;
      }
      const item: PubSubFeedItem = {
        id: nextIdRef.current++,
        timestamp: String(data.timestamp || new Date().toLocaleTimeString()),
        channel: String(data.channel ?? ''),
        pattern: data.pattern ? String(data.pattern) : undefined,
        payload: String(data.payload ?? ''),
      };
      setMessages((prev) => [item, ...prev.slice(0, MAX_FEED_ITEMS - 1)]);
    });

    return () => {
      if (unsub) unsub();
      stopSubscription();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, connectionId]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;

    const ch = pubChannel.trim();
    if (!ch) {
      setPubStatus('Error: target channel is required.');
      return;
    }

    setIsPublishing(true);
    setPubStatus(null);
    try {
      const receivers = await Call.ByName(
        'github.com/kodahq-cloud/db/internal/services.SchemaService.PublishRedisMessage',
        connectionId,
        ch,
        pubPayload
      );
      setPubStatus(`Published to "${ch}" (${Number(receivers ?? 0)} subscriber${Number(receivers) === 1 ? '' : 's'})`);
    } catch (err: any) {
      setPubStatus(`Error: ${err?.message || String(err)}`);
    } finally {
      setIsPublishing(false);
    }
  };

  const filteredMessages = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.channel.toLowerCase().includes(q) ||
        (m.pattern && m.pattern.toLowerCase().includes(q)) ||
        m.payload.toLowerCase().includes(q)
    );
  }, [messages, filterText]);

  const selectedMessage = useMemo(
    () => messages.find((m) => m.id === selectedMsgId) ?? null,
    [messages, selectedMsgId]
  );

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-5xl rounded-xl border border-border bg-surface shadow-2xl max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2.5">
            <Radio
              className={`size-4 ${
                isSubscribed && !isPaused
                  ? 'text-success animate-pulse'
                  : isSubscribed
                  ? 'text-warning'
                  : 'text-muted-foreground'
              }`}
            />
            <h3 className="text-sm font-semibold text-foreground">
              Redis Pub/Sub Monitor — {connectionName}
            </h3>
            <span className="text-2xs font-mono px-1.5 py-0.5 rounded bg-elevated text-foreground border border-border">
              {isSubscribed ? (isPaused ? 'Paused' : 'Live') : 'Disconnected'}
            </span>
            {isReadOnly && (
              <span className="inline-flex items-center gap-1 text-2xs font-mono px-1.5 py-0.5 rounded bg-warning/10 text-warning border border-warning/30">
                <Lock className="size-2.5" />
                Read-Only (Publish disabled)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer"
            title="Close"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Subscription Controls */}
        <div className="px-4 py-3 border-b border-border bg-surface-alt flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-label font-medium text-muted-foreground mb-1">
              Channels (<span className="font-mono text-foreground">SUBSCRIBE</span>, comma-separated)
            </label>
            <input
              type="text"
              value={channelsInput}
              onChange={(e) => setChannelsInput(e.target.value)}
              placeholder="e.g. alerts, orders:created"
              disabled={isSubscribed}
              className="w-full px-2.5 py-1.5 rounded bg-surface border border-border text-xs font-mono text-foreground placeholder-neutral-tint focus:outline-hidden focus:border-primary disabled:opacity-60"
            />
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-label font-medium text-muted-foreground mb-1">
              Patterns (<span className="font-mono text-foreground">PSUBSCRIBE</span>, comma-separated)
            </label>
            <input
              type="text"
              value={patternsInput}
              onChange={(e) => setPatternsInput(e.target.value)}
              placeholder="e.g. *, events:*"
              disabled={isSubscribed}
              className="w-full px-2.5 py-1.5 rounded bg-surface border border-border text-xs font-mono text-foreground placeholder-neutral-tint focus:outline-hidden focus:border-primary disabled:opacity-60"
            />
          </div>
          <div className="flex items-center gap-2">
            {!isSubscribed ? (
              <button
                type="button"
                onClick={startSubscription}
                disabled={isStarting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
              >
                <Play className="size-3.5" />
                {isStarting ? 'Subscribing...' : 'Subscribe'}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopSubscription}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-accent-rose-strong hover:bg-accent-rose text-xs font-medium text-white cursor-pointer"
              >
                <Square className="size-3.5" />
                Stop
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsPaused((p) => !p)}
              disabled={!isSubscribed}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-elevated hover:bg-hover disabled:opacity-40 text-xs text-foreground cursor-pointer"
            >
              {isPaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
              {isPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setSelectedMsgId(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-elevated hover:bg-hover text-xs text-foreground cursor-pointer"
              title="Clear Feed"
            >
              <Trash2 className="size-3.5" />
              Clear
            </button>
          </div>
        </div>

        {/* Filter bar & Error banner */}
        <div className="px-4 py-2 border-b border-border flex items-center justify-between gap-3 bg-surface">
          <div className="relative flex-1 max-w-md">
            <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter messages by channel, pattern, or payload..."
              className="w-full pl-8 pr-3 py-1 rounded bg-surface border border-border text-xs text-foreground placeholder-neutral-tint focus:outline-hidden focus:border-primary"
            />
          </div>
          <div className="text-label font-mono text-muted-foreground">
            {filteredMessages.length} / {messages.length} message{messages.length === 1 ? '' : 's'}
          </div>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMsg}
          </div>
        )}

        {/* Live Message Feed + Optional Payload Preview */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="flex-1 overflow-y-auto">
            {filteredMessages.length === 0 ? (
              <div className="p-10 text-center text-xs text-muted-foreground">
                {isSubscribed
                  ? 'Listening on dedicated Pub/Sub connection... Waiting for messages.'
                  : 'Configure channels or patterns above and click Subscribe to monitor live messages.'}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead className="sticky top-0 bg-surface text-label text-muted-foreground border-b border-border">
                  <tr>
                    <th className="py-2 px-3 w-28 font-medium">Time</th>
                    <th className="py-2 px-3 w-40 font-medium">Pattern</th>
                    <th className="py-2 px-3 w-48 font-medium">Channel</th>
                    <th className="py-2 px-3 font-medium">Payload</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredMessages.map((msg) => {
                    const isSelected = msg.id === selectedMsgId;
                    return (
                      <tr
                        key={msg.id}
                        onClick={() => setSelectedMsgId(isSelected ? null : msg.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-primary-hover/15' : 'hover:bg-hover'
                        }`}
                      >
                        <td className="py-1.5 px-3 text-muted-foreground whitespace-nowrap align-top">
                          {msg.timestamp}
                        </td>
                        <td className="py-1.5 px-3 text-accent-purple-soft whitespace-nowrap align-top truncate max-w-[160px]">
                          {msg.pattern || <span className="text-muted-foreground/75">—</span>}
                        </td>
                        <td className="py-1.5 px-3 text-success whitespace-nowrap align-top truncate max-w-[200px]">
                          {msg.channel}
                        </td>
                        <td className="py-1.5 px-3 text-foreground break-all align-top">
                          <span className="line-clamp-2">{msg.payload}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {selectedMessage && (
            <div className="w-80 border-l border-border bg-surface-alt p-3 overflow-y-auto flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-label font-semibold text-foreground">Payload Inspector</span>
                <button
                  type="button"
                  onClick={() => setSelectedMsgId(null)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="text-label font-mono text-muted-foreground space-y-1">
                <div>
                  <span className="text-muted-foreground">Channel: </span>
                  <span className="text-success">{selectedMessage.channel}</span>
                </div>
                {selectedMessage.pattern && (
                  <div>
                    <span className="text-muted-foreground">Pattern: </span>
                    <span className="text-accent-purple-soft">{selectedMessage.pattern}</span>
                  </div>
                )}
                <div>
                  <span className="text-muted-foreground">Time: </span>
                  <span>{selectedMessage.timestamp}</span>
                </div>
              </div>
              <pre className="flex-1 p-2.5 rounded bg-surface border border-border text-label font-mono text-foreground whitespace-pre-wrap break-all overflow-y-auto">
                {tryFormatJson(selectedMessage.payload).formatted}
              </pre>
            </div>
          )}
        </div>

        {/* Publish Panel (hidden when isReadOnly) */}
        {!isReadOnly && (
          <form
            onSubmit={handlePublish}
            className="px-4 py-3 border-t border-border bg-surface-alt space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-label font-semibold text-foreground uppercase tracking-wider">
                Publish Message (<span className="font-mono">PUBLISH</span>)
              </span>
              {pubStatus && (
                <span
                  className={`text-label font-mono ${
                    pubStatus.startsWith('Error:') ? 'text-destructive' : 'text-success'
                  }`}
                >
                  {pubStatus}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={pubChannel}
                onChange={(e) => setPubChannel(e.target.value)}
                placeholder="Channel (e.g. events:login)"
                className="w-56 px-2.5 py-1.5 rounded bg-surface border border-border text-xs font-mono text-foreground placeholder-neutral-tint focus:outline-hidden focus:border-primary"
              />
              <input
                type="text"
                value={pubPayload}
                onChange={(e) => setPubPayload(e.target.value)}
                placeholder='Payload (e.g. {"user":"budi"})'
                className="flex-1 px-2.5 py-1.5 rounded bg-surface border border-border text-xs font-mono text-foreground placeholder-neutral-tint focus:outline-hidden focus:border-primary"
              />
              <button
                type="submit"
                disabled={isPublishing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
              >
                <Send className="size-3.5" />
                {isPublishing ? 'Sending...' : 'Publish'}
              </button>
            </div>
          </form>
        )}
      </Dialog>
  );
};
