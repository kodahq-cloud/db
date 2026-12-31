import React, { useState, useMemo, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuX as X,
  LuPlus as Plus,
  LuTrash2 as Trash2,
  LuClock as Clock,
  LuSparkles as Sparkles,
  LuKey as Key,
  LuLayers as Layers,
  LuList as List,
  LuCircleCheck as CheckCircle2,
  LuCode as Code,
} from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertSuccess, alertError } from '../../stores/useAlertStore';
import { quoteRedisArg } from '../../utils/redisQuote';

interface RedisAddKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  onSuccess?: () => void;
}

type RedisKeyType = 'string' | 'hash' | 'list' | 'set' | 'zset';

function isValidZSetScore(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'inf' || trimmed === '+inf' || trimmed === '-inf') return true;
  if (trimmed === '' || trimmed === '+' || trimmed === '-') return false;
  return Number.isFinite(Number(trimmed));
}

function normalizeZSetScore(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'inf' || lower === '+inf') return '+inf';
  if (lower === '-inf') return '-inf';
  return trimmed;
}

export const RedisAddKeyModal: React.FC<RedisAddKeyModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  onSuccess,
}) => {
  const [keyName, setKeyName] = useState('');
  const [keyType, setKeyType] = useState<RedisKeyType>('string');
  const [stringValue, setStringValue] = useState('');
  const [hashEntries, setHashEntries] = useState<{ field: string; value: string }[]>([
    { field: '', value: '' },
  ]);
  const [listEntries, setListEntries] = useState<string[]>(['']);
  const [listPushSide, setListPushSide] = useState<'RPUSH' | 'LPUSH'>('RPUSH');
  const [setMembers, setSetMembers] = useState<string[]>(['']);
  const [zsetMembers, setZsetMembers] = useState<{ member: string; score: string }[]>([
    { member: '', score: '1' },
  ]);

  // TTL settings
  const [ttlMode, setTtlMode] = useState<'persist' | 'custom'>('persist');
  const [ttlAmount, setTtlAmount] = useState('3600');
  const [ttlUnit, setTtlUnit] = useState<'s' | 'm' | 'h' | 'd'>('s');
  const [overwrite, setOverwrite] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setKeyName('');
      setKeyType('string');
      setStringValue('');
      setHashEntries([{ field: '', value: '' }]);
      setListEntries(['']);
      setListPushSide('RPUSH');
      setSetMembers(['']);
      setZsetMembers([{ member: '', score: '1' }]);
      setTtlMode('persist');
      setTtlAmount('3600');
      setTtlUnit('s');
      setOverwrite(false);
    }
  }, [isOpen]);

  // Auto-detect JSON formatting for String value
  const isJson = useMemo(() => {
    if (!stringValue.trim() || !stringValue.startsWith('{') && !stringValue.startsWith('[')) {
      return false;
    }
    try {
      JSON.parse(stringValue);
      return true;
    } catch {
      return false;
    }
  }, [stringValue]);

  const handlePrettifyJson = () => {
    try {
      const parsed = JSON.parse(stringValue);
      setStringValue(JSON.stringify(parsed, null, 2));
    } catch {}
  };

  const generatedCommands = useMemo(() => {
    const k = keyName.trim() || 'my_key';
    const qk = quoteRedisArg(k);
    const cmds: string[] = [];

    if (overwrite && keyType !== 'string') {
      cmds.push(`DEL ${qk}`);
    }

    switch (keyType) {
      case 'string':
        cmds.push(`SET ${qk} ${quoteRedisArg(stringValue)}${overwrite ? '' : ' NX'}`);
        break;
      case 'hash': {
        const valid = hashEntries.filter((h) => h.field.trim() !== '');
        if (valid.length > 0) {
          const parts = valid.map((h) => `${quoteRedisArg(h.field.trim())} ${quoteRedisArg(h.value)}`).join(' ');
          cmds.push(`HSET ${qk} ${parts}`);
        } else {
          cmds.push(`HSET ${qk} "field" "value"`);
        }
        break;
      }
      case 'list': {
        const valid = listEntries.filter((item) => item !== '');
        if (valid.length > 0) {
          const parts = valid.map((item) => quoteRedisArg(item)).join(' ');
          cmds.push(`${listPushSide} ${qk} ${parts}`);
        } else {
          cmds.push(`${listPushSide} ${qk} "item1"`);
        }
        break;
      }
      case 'set': {
        const valid = setMembers.filter((m) => m.trim() !== '');
        if (valid.length > 0) {
          const parts = valid.map((m) => quoteRedisArg(m.trim())).join(' ');
          cmds.push(`SADD ${qk} ${parts}`);
        } else {
          cmds.push(`SADD ${qk} "member1"`);
        }
        break;
      }
      case 'zset': {
        const valid = zsetMembers.filter((z) => z.member.trim() !== '');
        if (valid.length > 0) {
          const parts = valid
            .map((z) => `${isValidZSetScore(z.score) ? normalizeZSetScore(z.score) : '0'} ${quoteRedisArg(z.member.trim())}`)
            .join(' ');
          cmds.push(`ZADD ${qk} ${parts}`);
        } else {
          cmds.push(`ZADD ${qk} 1 "member1"`);
        }
        break;
      }
    }

    if (ttlMode === 'custom') {
      const multiplier = ttlUnit === 'd' ? 86400 : ttlUnit === 'h' ? 3600 : ttlUnit === 'm' ? 60 : 1;
      const secs = Math.max(1, (parseInt(ttlAmount, 10) || 1) * multiplier);
      cmds.push(`EXPIRE ${qk} ${secs}`);
    }

    return cmds;
  }, [keyName, keyType, stringValue, hashEntries, listEntries, listPushSide, setMembers, zsetMembers, ttlMode, ttlAmount, ttlUnit, overwrite]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalKey = keyName.trim();
    if (!finalKey) {
      alertError('Key name cannot be empty');
      return;
    }

    if (keyType === 'zset') {
      const invalidScore = zsetMembers.find((z) => z.member.trim() !== '' && !isValidZSetScore(z.score));
      if (invalidScore) {
        alertError(`Invalid ZSet score "${invalidScore.score}". Enter a numeric value or +inf / -inf.`);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (!overwrite) {
        const existsRes = await QueryService.ExecuteQuery({
          executionId: 'exists-key-' + Date.now(),
          connectionId,
          database,
          sql: `EXISTS ${quoteRedisArg(finalKey)}`,
          limit: 10,
          offset: 0,
        } as any);
        if (existsRes?.error) {
          alertError(`Failed to check key existence: ${existsRes.error}`);
          return;
        }
        if (Number(existsRes?.rows?.[0]?.[0]) > 0) {
          alertError(`Key "${finalKey}" already exists. Enable "Overwrite existing key" to replace it.`);
          return;
        }
      }

      const fullCmd = generatedCommands.join('\n');
      const res = await QueryService.ExecuteQuery({
        executionId: 'add-key-' + Date.now(),
        connectionId,
        database,
        sql: fullCmd,
        limit: 10,
        offset: 0,
      } as any);

      if (res?.error) {
        alertError(`Failed to create key: ${res.error}`);
        return;
      }

      alertSuccess(`Key "${finalKey}" created successfully!`);
      onClose();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || 'Error executing Redis commands');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} overlayClassName="z-50 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150" className="w-full max-w-xl rounded-xl border border-border-strong bg-surface shadow-2xl text-foreground max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5 bg-elevated">
          <div className="flex items-center gap-2.5">
            <div className="flex size-7 items-center justify-center rounded-lg bg-success/15 text-success">
              <Plus className="size-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">Add New Key to Redis</h3>
              <p className="text-label text-muted-foreground font-mono">Database: {database}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Key Name & Type Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2 space-y-1">
              <label className="text-label font-semibold text-foreground uppercase tracking-wider">
                Key Name <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  autoFocus
                  required
                  placeholder="e.g. user:1001 or session:token"
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  className="w-full bg-surface-alt border border-border-strong focus:border-primary px-3 py-1.5 text-xs text-white outline-hidden rounded-lg font-mono"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-label font-semibold text-foreground uppercase tracking-wider">Data Type</label>
              <select
                value={keyType}
                onChange={(e) => setKeyType(e.target.value as RedisKeyType)}
                className="w-full bg-surface-alt border border-border-strong focus:border-primary px-2.5 py-1.5 text-xs text-white outline-hidden rounded-lg font-semibold uppercase cursor-pointer"
              >
                <option value="string">String</option>
                <option value="hash">Hash</option>
                <option value="list">List</option>
                <option value="set">Set</option>
                <option value="zset">ZSet (Sorted)</option>
              </select>
            </div>
          </div>

          {/* Value Inputs Based on Type */}
          <div className="rounded-lg border border-border bg-surface-alt p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Layers className="size-3.5 text-primary" />
                <span>Value Payload ({keyType.toUpperCase()})</span>
              </span>
              {keyType === 'string' && isJson && (
                <button
                  type="button"
                  onClick={handlePrettifyJson}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-mono bg-primary-hover/10 border border-primary/30 text-primary-hover hover:bg-primary-hover/20 cursor-pointer"
                >
                  <Sparkles className="size-3" />
                  <span>Prettify JSON</span>
                </button>
              )}
            </div>

            {/* String Type */}
            {keyType === 'string' && (
              <div>
                <textarea
                  rows={4}
                  placeholder="Enter text or JSON string..."
                  value={stringValue}
                  onChange={(e) => setStringValue(e.target.value)}
                  className="w-full bg-surface-alt border border-border focus:border-primary p-2.5 text-xs text-foreground outline-hidden rounded-lg font-mono resize-y"
                />
              </div>
            )}

            {/* Hash Type */}
            {keyType === 'hash' && (
              <div className="space-y-2">
                {hashEntries.map((entry, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Field name"
                      value={entry.field}
                      onChange={(e) => {
                        const next = [...hashEntries];
                        next[idx].field = e.target.value;
                        setHashEntries(next);
                      }}
                      className="w-1/3 bg-surface-alt border border-border px-2.5 py-1 text-xs text-white rounded font-mono"
                    />
                    <input
                      type="text"
                      placeholder="Field value"
                      value={entry.value}
                      onChange={(e) => {
                        const next = [...hashEntries];
                        next[idx].value = e.target.value;
                        setHashEntries(next);
                      }}
                      className="flex-1 bg-surface-alt border border-border px-2.5 py-1 text-xs text-white rounded font-mono"
                    />
                    {hashEntries.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setHashEntries(hashEntries.filter((_, i) => i !== idx))}
                        className="p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setHashEntries([...hashEntries, { field: '', value: '' }])}
                  className="inline-flex items-center gap-1 text-label text-primary hover:text-primary-hover font-medium cursor-pointer"
                >
                  <Plus className="size-3" />
                  <span>Add Another Field</span>
                </button>
              </div>
            )}

            {/* List Type */}
            {keyType === 'list' && (
              <div className="space-y-2">
                <div className="flex items-center gap-4 text-xs">
                  <span className="text-muted-foreground">Push Side:</span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="listSide"
                      checked={listPushSide === 'RPUSH'}
                      onChange={() => setListPushSide('RPUSH')}
                      className="accent-accent-blue"
                    />
                    <span>Append (RPUSH)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="listSide"
                      checked={listPushSide === 'LPUSH'}
                      onChange={() => setListPushSide('LPUSH')}
                      className="accent-accent-blue"
                    />
                    <span>Prepend (LPUSH)</span>
                  </label>
                </div>
                {listEntries.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-label text-muted-foreground font-mono w-6">#{idx + 1}</span>
                    <input
                      type="text"
                      placeholder="Item value"
                      value={item}
                      onChange={(e) => {
                        const next = [...listEntries];
                        next[idx] = e.target.value;
                        setListEntries(next);
                      }}
                      className="flex-1 bg-surface-alt border border-border px-2.5 py-1 text-xs text-white rounded font-mono"
                    />
                    {listEntries.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setListEntries(listEntries.filter((_, i) => i !== idx))}
                        className="p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setListEntries([...listEntries, ''])}
                  className="inline-flex items-center gap-1 text-label text-primary hover:text-primary-hover font-medium cursor-pointer"
                >
                  <Plus className="size-3" />
                  <span>Add Another Item</span>
                </button>
              </div>
            )}

            {/* Set Type */}
            {keyType === 'set' && (
              <div className="space-y-2">
                {setMembers.map((member, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Unique member"
                      value={member}
                      onChange={(e) => {
                        const next = [...setMembers];
                        next[idx] = e.target.value;
                        setSetMembers(next);
                      }}
                      className="flex-1 bg-surface-alt border border-border px-2.5 py-1 text-xs text-white rounded font-mono"
                    />
                    {setMembers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSetMembers(setMembers.filter((_, i) => i !== idx))}
                        className="p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setSetMembers([...setMembers, ''])}
                  className="inline-flex items-center gap-1 text-label text-primary hover:text-primary-hover font-medium cursor-pointer"
                >
                  <Plus className="size-3" />
                  <span>Add Another Member</span>
                </button>
              </div>
            )}

            {/* ZSet Type */}
            {keyType === 'zset' && (
              <div className="space-y-2">
                {zsetMembers.map((entry, idx) => {
                  const trimmedScore = entry.score.trim();
                  const showInvalidScore =
                    trimmedScore !== '' &&
                    trimmedScore !== '-' &&
                    trimmedScore !== '+' &&
                    !isValidZSetScore(entry.score);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Score (+inf/-inf)"
                        value={entry.score}
                        onChange={(e) => {
                          const next = [...zsetMembers];
                          next[idx].score = e.target.value;
                          setZsetMembers(next);
                        }}
                        className={`w-28 bg-surface-alt border px-2.5 py-1 text-xs text-white rounded font-mono ${
                          showInvalidScore ? 'border-accent-rose/70' : 'border-border'
                        }`}
                      />
                      <input
                        type="text"
                        placeholder="Member"
                        value={entry.member}
                        onChange={(e) => {
                          const next = [...zsetMembers];
                          next[idx].member = e.target.value;
                          setZsetMembers(next);
                        }}
                        className="flex-1 bg-surface-alt border border-border px-2.5 py-1 text-xs text-white rounded font-mono"
                      />
                      {zsetMembers.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setZsetMembers(zsetMembers.filter((_, i) => i !== idx))}
                          className="p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setZsetMembers([...zsetMembers, { member: '', score: String(zsetMembers.length + 1) }])}
                  className="inline-flex items-center gap-1 text-label text-primary hover:text-primary-hover font-medium cursor-pointer"
                >
                  <Plus className="size-3" />
                  <span>Add Another Member & Score</span>
                </button>
              </div>
            )}
          </div>

          {/* TTL Configuration */}
          <div className="space-y-2 rounded-lg border border-border bg-surface-alt p-3">
            <div className="flex items-center justify-between">
              <label className="text-label font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="size-3.5 text-warning" />
                <span>Expiration / TTL</span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTtlMode('persist')}
                  className={`px-2 py-0.5 rounded text-label font-medium transition-colors cursor-pointer ${
                    ttlMode === 'persist'
                      ? 'bg-accent-emerald-strong/20 text-success border border-success/30'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Persist (No TTL)
                </button>
                <button
                  type="button"
                  onClick={() => setTtlMode('custom')}
                  className={`px-2 py-0.5 rounded text-label font-medium transition-colors cursor-pointer ${
                    ttlMode === 'custom'
                      ? 'bg-accent-amber/20 text-warning border border-warning/30'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Set TTL
                </button>
              </div>
            </div>

            {ttlMode === 'custom' && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="number"
                  min="1"
                  value={ttlAmount}
                  onChange={(e) => setTtlAmount(e.target.value)}
                  className="flex-1 bg-surface-alt border border-border px-3 py-1 text-xs text-white rounded font-mono"
                />
                <select
                  value={ttlUnit}
                  onChange={(e) => setTtlUnit(e.target.value as any)}
                  className="bg-surface-alt border border-border px-2 py-1 text-xs text-white rounded font-medium cursor-pointer"
                >
                  <option value="s">Seconds (s)</option>
                  <option value="m">Minutes (m)</option>
                  <option value="h">Hours (h)</option>
                  <option value="d">Days (d)</option>
                </select>
              </div>
            )}
          </div>

          {/* Command Preview */}
          <div className="bg-surface-alt border border-border rounded-lg p-2.5 space-y-1">
            <span className="text-2xs uppercase font-semibold text-muted-foreground flex items-center gap-1">
              <Code className="size-3" />
              <span>Redis Command Preview</span>
            </span>
            <pre className="font-mono text-label text-warning whitespace-pre-wrap break-all">
              {generatedCommands.join('\n')}
            </pre>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(e) => setOverwrite(e.target.checked)}
              className="rounded border-border-strong bg-surface-alt text-success focus:ring-0"
            />
            <span>Overwrite existing key if it already exists</span>
          </label>

          {/* Footer buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-1.5 rounded-lg border border-border-strong bg-background hover:bg-hover text-foreground text-xs font-medium cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !keyName.trim()}
              className="px-4 py-1.5 rounded-lg bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shadow-xs"
            >
              {isSubmitting ? 'Creating Key...' : 'Create Key'}
            </button>
          </div>
        </form>
      </Dialog>
  );
};

