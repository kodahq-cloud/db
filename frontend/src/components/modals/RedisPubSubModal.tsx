import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Radio,
  Pause,
  Play,
  Trash2,
  Send,
  Search,
  Lock,
  Square,
} from 'lucide-react';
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <div className="w-full max-w-5xl rounded-xl border border-[var(--koda-border)] bg-[#14161d] shadow-2xl flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#222530]">
          <div className="flex items-center gap-2.5">
            <Radio
              className={`w-4 h-4 ${
                isSubscribed && !isPaused
                  ? 'text-emerald-400 animate-pulse'
                  : isSubscribed
                  ? 'text-amber-400'
                  : 'text-zinc-500'
              }`}
            />
            <h3 className="text-sm font-semibold text-[var(--koda-text)]">
              Redis Pub/Sub Monitor — {connectionName}
            </h3>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-[var(--koda-text)] border border-zinc-700">
              {isSubscribed ? (isPaused ? 'Paused' : 'Live') : 'Disconnected'}
            </span>
            {isReadOnly && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30">
                <Lock className="w-2.5 h-2.5" />
                Read-Only (Publish disabled)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[#232633] text-[var(--koda-text-muted)] hover:text-white cursor-pointer"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Subscription Controls */}
        <div className="px-4 py-3 border-b border-[#222530] bg-[#101218] flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] font-medium text-[var(--koda-text-muted)] mb-1">
              Channels (<span className="font-mono text-[var(--koda-text)]">SUBSCRIBE</span>, comma-separated)
            </label>
            <input
              type="text"
              value={channelsInput}
              onChange={(e) => setChannelsInput(e.target.value)}
              placeholder="e.g. alerts, orders:created"
              disabled={isSubscribed}
              className="w-full px-2.5 py-1.5 rounded bg-[#181b24] border border-[#2a2e3d] text-xs font-mono text-[var(--koda-text)] placeholder-zinc-600 focus:outline-none focus:border-[var(--koda-accent)] disabled:opacity-60"
            />
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] font-medium text-[var(--koda-text-muted)] mb-1">
              Patterns (<span className="font-mono text-[var(--koda-text)]">PSUBSCRIBE</span>, comma-separated)
            </label>
            <input
              type="text"
              value={patternsInput}
              onChange={(e) => setPatternsInput(e.target.value)}
              placeholder="e.g. *, events:*"
              disabled={isSubscribed}
              className="w-full px-2.5 py-1.5 rounded bg-[#181b24] border border-[#2a2e3d] text-xs font-mono text-[var(--koda-text)] placeholder-zinc-600 focus:outline-none focus:border-[var(--koda-accent)] disabled:opacity-60"
            />
          </div>
          <div className="flex items-center gap-2">
            {!isSubscribed ? (
              <button
                type="button"
                onClick={startSubscription}
                disabled={isStarting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                {isStarting ? 'Subscribing...' : 'Subscribe'}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopSubscription}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsPaused((p) => !p)}
              disabled={!isSubscribed}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#1d202b] hover:bg-[#272b3a] disabled:opacity-40 text-xs text-[var(--koda-text)] cursor-pointer"
            >
              {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {isPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setSelectedMsgId(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#1d202b] hover:bg-[#272b3a] text-xs text-[var(--koda-text)] cursor-pointer"
              title="Clear Feed"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          </div>
        </div>

        {/* Filter bar & Error banner */}
        <div className="px-4 py-2 border-b border-[#222530] flex items-center justify-between gap-3 bg-[#12141b]">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter messages by channel, pattern, or payload..."
              className="w-full pl-8 pr-3 py-1 rounded bg-[#181b24] border border-[#262a38] text-xs text-[var(--koda-text)] placeholder-zinc-600 focus:outline-none focus:border-[var(--koda-accent)]"
            />
          </div>
          <div className="text-[11px] font-mono text-[var(--koda-text-muted)]">
            {filteredMessages.length} / {messages.length} message{messages.length === 1 ? '' : 's'}
          </div>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Live Message Feed + Optional Payload Preview */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="flex-1 overflow-y-auto">
            {filteredMessages.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-500">
                {isSubscribed
                  ? 'Listening on dedicated Pub/Sub connection... Waiting for messages.'
                  : 'Configure channels or patterns above and click Subscribe to monitor live messages.'}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead className="sticky top-0 bg-[#181b24] text-[11px] text-[var(--koda-text-muted)] border-b border-[#252836]">
                  <tr>
                    <th className="py-2 px-3 w-28 font-medium">Time</th>
                    <th className="py-2 px-3 w-40 font-medium">Pattern</th>
                    <th className="py-2 px-3 w-48 font-medium">Channel</th>
                    <th className="py-2 px-3 font-medium">Payload</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1f222d]">
                  {filteredMessages.map((msg) => {
                    const isSelected = msg.id === selectedMsgId;
                    return (
                      <tr
                        key={msg.id}
                        onClick={() => setSelectedMsgId(isSelected ? null : msg.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[var(--koda-accent-hover)]/15' : 'hover:bg-[#1a1d27]'
                        }`}
                      >
                        <td className="py-1.5 px-3 text-zinc-500 whitespace-nowrap align-top">
                          {msg.timestamp}
                        </td>
                        <td className="py-1.5 px-3 text-purple-300 whitespace-nowrap align-top truncate max-w-[160px]">
                          {msg.pattern || <span className="text-zinc-600">—</span>}
                        </td>
                        <td className="py-1.5 px-3 text-emerald-300 whitespace-nowrap align-top truncate max-w-[200px]">
                          {msg.channel}
                        </td>
                        <td className="py-1.5 px-3 text-[var(--koda-text)] break-all align-top">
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
            <div className="w-80 border-l border-[#222530] bg-[#101218] p-3 overflow-y-auto flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--koda-text)]">Payload Inspector</span>
                <button
                  type="button"
                  onClick={() => setSelectedMsgId(null)}
                  className="text-zinc-500 hover:text-[var(--koda-text)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="text-[11px] font-mono text-[var(--koda-text-muted)] space-y-1">
                <div>
                  <span className="text-zinc-500">Channel: </span>
                  <span className="text-emerald-300">{selectedMessage.channel}</span>
                </div>
                {selectedMessage.pattern && (
                  <div>
                    <span className="text-zinc-500">Pattern: </span>
                    <span className="text-purple-300">{selectedMessage.pattern}</span>
                  </div>
                )}
                <div>
                  <span className="text-zinc-500">Time: </span>
                  <span>{selectedMessage.timestamp}</span>
                </div>
              </div>
              <pre className="flex-1 p-2.5 rounded bg-[#181b24] border border-[#262a38] text-[11px] font-mono text-[var(--koda-text)] whitespace-pre-wrap break-all overflow-y-auto">
                {tryFormatJson(selectedMessage.payload).formatted}
              </pre>
            </div>
          )}
        </div>

        {/* Publish Panel (hidden when isReadOnly) */}
        {!isReadOnly && (
          <form
            onSubmit={handlePublish}
            className="px-4 py-3 border-t border-[#222530] bg-[#101218] space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--koda-text)] uppercase tracking-wider">
                Publish Message (<span className="font-mono">PUBLISH</span>)
              </span>
              {pubStatus && (
                <span
                  className={`text-[11px] font-mono ${
                    pubStatus.startsWith('Error:') ? 'text-rose-400' : 'text-emerald-400'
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
                className="w-56 px-2.5 py-1.5 rounded bg-[#181b24] border border-[#2a2e3d] text-xs font-mono text-[var(--koda-text)] placeholder-zinc-600 focus:outline-none focus:border-[var(--koda-accent)]"
              />
              <input
                type="text"
                value={pubPayload}
                onChange={(e) => setPubPayload(e.target.value)}
                placeholder='Payload (e.g. {"user":"budi"})'
                className="flex-1 px-2.5 py-1.5 rounded bg-[#181b24] border border-[#2a2e3d] text-xs font-mono text-[var(--koda-text)] placeholder-zinc-600 focus:outline-none focus:border-[var(--koda-accent)]"
              />
              <button
                type="submit"
                disabled={isPublishing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {isPublishing ? 'Sending...' : 'Publish'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
