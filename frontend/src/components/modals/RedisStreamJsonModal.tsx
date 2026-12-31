import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuX as X,
  LuRefreshCw as RefreshCw,
  LuBraces as Braces,
  LuActivity as Activity,
  LuChevronRight as ChevronRight,
  LuChevronDown as ChevronDown,
  LuPlus as Plus,
  LuTrash2 as Trash2,
  LuSave as Save,
  LuCopy as Copy,
  LuCheck as Check,
  LuSearch as Search,
  LuUsers as Users,
  LuLayers as Layers,
  LuInfo as Info,
  LuTriangleAlert as AlertTriangle,
  LuLock as Lock,
  LuSparkles as Sparkles,
  LuCircleCheck as CheckCircle2,
  LuArrowUpDown as ArrowUpDown,
} from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';
import { quoteRedisArg } from '../../utils/redisQuote';

export interface RedisStreamJsonModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  keyName: string;
  keyType: 'json' | 'ReJSON-RL' | 'stream' | string;
  isReadOnly?: boolean;
  onChanged?: () => void;
}

interface StreamEntry {
  id: string;
  fields: Record<string, string>;
  fieldList: { field: string; value: string }[];
}

interface StreamGroupInfo {
  name: string;
  consumers: number;
  pending: number;
  lastDeliveredId: string;
  entriesRead?: number | null;
  lag?: number | null;
}

interface StreamConsumerInfo {
  name: string;
  pending: number;
  idle: number;
  inactive?: number | null;
}

interface PendingEntryInfo {
  id: string;
  consumer: string;
  idleMs: number;
  deliveries: number;
}

type StreamTab = 'entries' | 'groups' | 'info';
type JsonViewMode = 'split' | 'tree' | 'editor';

function tryParseJson(raw: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof raw !== 'string') {
    return { ok: true, value: raw };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false };
  }
}

/**
 * Converts either a JSON object, a map, or a flat alternating RESP2 key-value array
 * `[k1, v1, k2, v2, ...]` into a string-keyed record.
 */
function parseKeyValueStructure(input: unknown): Record<string, unknown> {
  const parsed = typeof input === 'string' ? tryParseJson(input) : { ok: true as const, value: input };
  const val = parsed.ok ? parsed.value : input;

  if (Array.isArray(val)) {
    const out: Record<string, unknown> = {};
    for (let i = 0; i + 1 < val.length; i += 2) {
      out[String(val[i])] = val[i + 1];
    }
    return out;
  }
  if (val && typeof val === 'object') {
    return val as Record<string, unknown>;
  }
  return {};
}

/**
 * Parses QueryResult rows from `XINFO STREAM <key>` (handles both RESP3 Key/Value map rows
 * and RESP2 `#/Value` alternating rows).
 */
function parseXInfoStreamRows(
  columns: { name?: string }[] = [],
  rows: (unknown[] | null)[] = []
): Record<string, unknown> {
  const colNames = columns.map((c) => String(c.name || '').toLowerCase());
  const keyIdx = colNames.indexOf('key');
  const valIdx = colNames.indexOf('value');

  if (keyIdx >= 0 && valIdx >= 0) {
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const k = String(row[keyIdx] ?? '');
      const rawV = row[valIdx];
      const parsed = tryParseJson(rawV);
      out[k] = parsed.ok ? parsed.value : rawV;
    }
    return out;
  }

  // RESP2 fallback: rows are [[1, "length"], [2, "5"], ...]
  const flat: unknown[] = [];
  const targetIdx = valIdx >= 0 ? valIdx : 1;
  for (const row of rows) {
    if (Array.isArray(row) && row.length > targetIdx) {
      flat.push(row[targetIdx]);
    }
  }
  return parseKeyValueStructure(flat);
}

/**
 * Parses `XRANGE` / `XREVRANGE` rows from `formatRedisResult` where each row is `[#, jsonOrValue]`.
 */
function parseStreamEntries(rows: (unknown[] | null)[] = []): StreamEntry[] {
  const entries: StreamEntry[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const rawItem = row.length >= 2 ? row[1] : row[0];
    const parsed = tryParseJson(rawItem);
    const item = parsed.ok ? parsed.value : rawItem;
    if (!Array.isArray(item) || item.length < 2) continue;

    const id = String(item[0] ?? '');
    const rawFields = item[1];
    const fieldMap = parseKeyValueStructure(rawFields);
    const fields: Record<string, string> = {};
    const fieldList: { field: string; value: string }[] = [];

    for (const [k, v] of Object.entries(fieldMap)) {
      const strVal = typeof v === 'string' ? v : JSON.stringify(v);
      fields[k] = strVal;
      fieldList.push({ field: k, value: strVal });
    }
    entries.push({ id, fields, fieldList });
  }
  return entries;
}

function parseOptionalNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '(nil)' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseStreamGroups(rows: (unknown[] | null)[] = []): StreamGroupInfo[] {
  const groups: StreamGroupInfo[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const rawItem = row.length >= 2 ? row[1] : row[0];
    const kv = parseKeyValueStructure(rawItem);
    const name = String(kv['name'] ?? '').trim();
    if (!name) continue;
    groups.push({
      name,
      consumers: Number(kv['consumers'] ?? 0) || 0,
      pending: Number(kv['pending'] ?? 0) || 0,
      lastDeliveredId: String(kv['last-delivered-id'] ?? '0-0'),
      entriesRead: parseOptionalNumber(kv['entries-read']),
      lag: parseOptionalNumber(kv['lag']),
    });
  }
  return groups;
}

function parseStreamConsumers(rows: (unknown[] | null)[] = []): StreamConsumerInfo[] {
  const consumers: StreamConsumerInfo[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const rawItem = row.length >= 2 ? row[1] : row[0];
    const kv = parseKeyValueStructure(rawItem);
    const name = String(kv['name'] ?? '').trim();
    if (!name) continue;
    consumers.push({
      name,
      pending: Number(kv['pending'] ?? 0) || 0,
      idle: Number(kv['idle'] ?? 0) || 0,
      inactive: parseOptionalNumber(kv['inactive']),
    });
  }
  return consumers;
}

function parsePendingEntries(rows: (unknown[] | null)[] = []): PendingEntryInfo[] {
  const items: PendingEntryInfo[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const rawItem = row.length >= 2 ? row[1] : row[0];
    const parsed = tryParseJson(rawItem);
    const arr = parsed.ok ? parsed.value : rawItem;
    if (!Array.isArray(arr) || arr.length < 4) continue;
    items.push({
      id: String(arr[0] ?? ''),
      consumer: String(arr[1] ?? ''),
      idleMs: Number(arr[2] ?? 0) || 0,
      deliveries: Number(arr[3] ?? 0) || 0,
    });
  }
  return items;
}

function formatStreamIdTimestamp(id: string): string | null {
  const dashIdx = id.indexOf('-');
  if (dashIdx <= 0) return null;
  const ms = Number(id.slice(0, dashIdx));
  if (!Number.isFinite(ms) || ms < 1_000_000_000_000) return null;
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return null;
  }
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)} m`;
  return `${(ms / 3_600_000).toFixed(1)} h`;
}

function formatDisplayValue(val: unknown): string {
  if (val === null || val === undefined) return '(nil)';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

interface JsonTreeNodeProps {
  label: string;
  value: unknown;
  path: string;
  depth: number;
  selectedPath: string;
  isReadOnly: boolean;
  onSelectPath: (path: string, value: unknown) => void;
  onDeletePath: (path: string) => void;
}

const JsonTreeNode: React.FC<JsonTreeNodeProps> = ({
  label,
  value,
  path,
  depth,
  selectedPath,
  isReadOnly,
  onSelectPath,
  onDeletePath,
}) => {
  const isObject = value !== null && typeof value === 'object';
  const isArray = Array.isArray(value);
  const [expanded, setExpanded] = useState(depth < 2);

  const entries = useMemo(() => {
    if (!isObject) return [];
    if (isArray) {
      return (value as unknown[]).map((v, idx) => ({
        key: String(idx),
        childPath: `${path}[${idx}]`,
        val: v,
      }));
    }
    return Object.entries(value as Record<string, unknown>).map(([k, v]) => {
      const safeKey = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? `.${k}` : `["${k.replace(/"/g, '\\"')}"]`;
      return {
        key: k,
        childPath: `${path}${safeKey}`,
        val: v,
      };
    });
  }, [isObject, isArray, value, path]);

  const isSelected = selectedPath === path;

  const renderPrimitive = (v: unknown) => {
    if (v === null) return <span className="text-muted-foreground italic">null</span>;
    if (typeof v === 'boolean') return <span className="text-warning">{String(v)}</span>;
    if (typeof v === 'number') return <span className="text-accent-cyan">{String(v)}</span>;
    if (typeof v === 'string') {
      const preview = v.length > 120 ? `${v.slice(0, 120)}…` : v;
      return <span className="text-success">"{preview}"</span>;
    }
    return <span className="text-foreground">{String(v)}</span>;
  };

  return (
    <div className="select-text">
      <div
        className={`group flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono cursor-pointer transition-colors ${
          isSelected
            ? 'bg-success/15 border border-success/30 text-foreground'
            : 'hover:bg-neutral-tint-deep/70 text-foreground border border-transparent'
        }`}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
        onClick={() => onSelectPath(path, value)}
      >
        {isObject ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((prev) => !prev);
            }}
            className="p-0.5 text-muted-foreground hover:text-foreground shrink-0"
            title={expanded ? 'Collapse' : 'Expand'}
          >
            {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}

        <span className="text-accent-sky-soft shrink-0">{label}</span>
        <span className="text-muted-foreground">:</span>

        {isObject ? (
          <span className="text-muted-foreground">
            {isArray ? `Array(${entries.length})` : `Object(${entries.length})`}
          </span>
        ) : (
          <span className="truncate">{renderPrimitive(value)}</span>
        )}

        <span className="ml-auto flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
          <span className="text-2xs text-muted-foreground bg-surface px-1.5 py-0.5 rounded border border-border">
            {path}
          </span>
          {!isReadOnly && path !== '$' && path !== '.' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeletePath(path);
              }}
              className="p-0.5 text-muted-foreground hover:text-destructive rounded"
              title={`Delete path ${path}`}
            >
              <Trash2 className="size-3" />
            </button>
          )}
        </span>
      </div>

      {isObject && expanded && (
        <div>
          {entries.map((entry) => (
            <JsonTreeNode
              key={entry.childPath}
              label={entry.key}
              value={entry.val}
              path={entry.childPath}
              depth={depth + 1}
              selectedPath={selectedPath}
              isReadOnly={isReadOnly}
              onSelectPath={onSelectPath}
              onDeletePath={onDeletePath}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const RedisStreamJsonModal: React.FC<RedisStreamJsonModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  keyName,
  keyType,
  isReadOnly = false,
  onChanged,
}) => {
  const normalizedType = keyType.trim().toLowerCase();
  const isJsonMode = normalizedType === 'json' || normalizedType === 'rejson-rl';
  const isStreamMode = normalizedType === 'stream';

  // ==================== Shared execution helper ====================
  const execRedis = useCallback(
    async (cmd: string) => {
      const res = await QueryService.ExecuteQuery({
        executionId: `redis-sj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        skipHistory: true,
        connectionId,
        database,
        schema: '',
        sql: cmd,
        limit: 500,
        offset: 0,
      } as any);
      if (res?.error) {
        throw new Error(res.error);
      }
      return res;
    },
    [connectionId, database]
  );

  // ==================== RedisJSON State ====================
  const [jsonPath, setJsonPath] = useState('$');
  const [activeEditPath, setActiveEditPath] = useState('$');
  const [jsonViewMode, setJsonViewMode] = useState<JsonViewMode>('split');
  const [jsonTreeValue, setJsonTreeValue] = useState<unknown>(null);
  const [jsonEditorText, setJsonEditorText] = useState('');
  const [jsonUnwrappedRoot, setJsonUnwrappedRoot] = useState(false);
  const [jsonLoading, setJsonLoading] = useState(false);
  const [jsonSaving, setJsonSaving] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const jsonValidation = useMemo(() => {
    if (!jsonEditorText.trim()) {
      return { valid: false, error: 'JSON payload cannot be empty' };
    }
    try {
      const parsed = JSON.parse(jsonEditorText);
      return { valid: true, parsed };
    } catch (err: any) {
      return { valid: false, error: err?.message || 'Invalid JSON' };
    }
  }, [jsonEditorText]);

  const loadJsonDocument = useCallback(
    async (targetPath: string = jsonPath) => {
      if (!connectionId || !keyName) return;
      const cleanPath = targetPath.trim() || '$';
      setJsonLoading(true);
      setJsonError(null);
      try {
        const res = await execRedis(`JSON.GET ${quoteRedisArg(keyName)} ${quoteRedisArg(cleanPath)}`);
        const rawCell = res?.rows?.[0]?.[0];
        if (rawCell === undefined || rawCell === null || rawCell === '(nil)') {
          setJsonTreeValue(null);
          setJsonEditorText('');
          setJsonUnwrappedRoot(false);
          setJsonError(`Path "${cleanPath}" returned (nil)`);
          return;
        }

        const parsed = tryParseJson(rawCell);
        if (!parsed.ok) {
          setJsonTreeValue(rawCell);
          setJsonEditorText(String(rawCell));
          setJsonUnwrappedRoot(false);
          return;
        }

        // RedisJSON v2 JSONPath (`$`) wraps matches in a 1-element array `[root]`.
        let displayVal = parsed.value;
        let unwrapped = false;
        if (cleanPath === '$' && Array.isArray(displayVal) && displayVal.length === 1) {
          displayVal = displayVal[0];
          unwrapped = true;
        }

        setJsonUnwrappedRoot(unwrapped);
        setJsonTreeValue(displayVal);
        setActiveEditPath(cleanPath);
        setJsonEditorText(JSON.stringify(displayVal, null, 2));
      } catch (err: any) {
        setJsonError(err?.message || String(err));
      } finally {
        setJsonLoading(false);
      }
    },
    [connectionId, keyName, jsonPath, execRedis]
  );

  const handleSelectTreePath = (path: string, val: unknown) => {
    setActiveEditPath(path);
    setJsonEditorText(JSON.stringify(val, null, 2));
  };

  const handlePrettifyJson = () => {
    if (!jsonValidation.valid) return;
    setJsonEditorText(JSON.stringify(jsonValidation.parsed, null, 2));
  };

  const handleMinifyJson = () => {
    if (!jsonValidation.valid) return;
    setJsonEditorText(JSON.stringify(jsonValidation.parsed));
  };

  const handleSaveJson = async () => {
    if (isReadOnly) {
      alertError('Read-Only connection: JSON.SET is disabled.');
      return;
    }
    if (!jsonValidation.valid) {
      alertError(jsonValidation.error || 'Invalid JSON');
      return;
    }
    const targetPath = activeEditPath.trim() || '$';
    setJsonSaving(true);
    try {
      const compactPayload = JSON.stringify(jsonValidation.parsed);
      await execRedis(
        `JSON.SET ${quoteRedisArg(keyName)} ${quoteRedisArg(targetPath)} ${quoteRedisArg(compactPayload)}`
      );
      alertSuccess(`Saved JSON at path ${targetPath}`);
      await loadJsonDocument(jsonPath);
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'JSON.SET Failed');
    } finally {
      setJsonSaving(false);
    }
  };

  const handleDeleteJsonPath = async (pathToDelete: string) => {
    if (isReadOnly) {
      alertError('Read-Only connection: JSON.DEL is disabled.');
      return;
    }
    const cleanPath = pathToDelete.trim() || '$';
    const isRoot = cleanPath === '$' || cleanPath === '.';
    const confirmed = await confirmDialog({
      title: isRoot ? 'Delete Entire JSON Key?' : 'Delete JSON Path?',
      message: isRoot
        ? `Deleting root path "${cleanPath}" will delete the entire key "${keyName}". Continue?`
        : `Delete path "${cleanPath}" from "${keyName}" via JSON.DEL?`,
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;

    setJsonSaving(true);
    try {
      await execRedis(`JSON.DEL ${quoteRedisArg(keyName)} ${quoteRedisArg(cleanPath)}`);
      alertSuccess(`Deleted path ${cleanPath}`);
      onChanged?.();
      if (isRoot) {
        onClose();
      } else {
        setActiveEditPath('$');
        await loadJsonDocument('$');
      }
    } catch (err: any) {
      alertError(err?.message || String(err), 'JSON.DEL Failed');
    } finally {
      setJsonSaving(false);
    }
  };

  // ==================== Redis Stream State ====================
  const [streamTab, setStreamTab] = useState<StreamTab>('entries');
  const [streamInfo, setStreamInfo] = useState<Record<string, unknown>>({});
  const [streamEntries, setStreamEntries] = useState<StreamEntry[]>([]);
  const [streamGroups, setStreamGroups] = useState<StreamGroupInfo[]>([]);
  const [selectedGroupName, setSelectedGroupName] = useState<string>('');
  const [groupConsumers, setGroupConsumers] = useState<StreamConsumerInfo[]>([]);
  const [groupPending, setGroupPending] = useState<PendingEntryInfo[]>([]);
  const [streamLoading, setStreamLoading] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);

  // Range controls
  const [rangeDirection, setRangeDirection] = useState<'rev' | 'fwd'>('rev');
  const [rangeStart, setRangeStart] = useState('-');
  const [rangeEnd, setRangeEnd] = useState('+');
  const [rangeCount, setRangeCount] = useState(50);

  // XADD form
  const [showAddEntry, setShowAddEntry] = useState(false);
  const [newEntryId, setNewEntryId] = useState('*');
  const [newEntryFields, setNewEntryFields] = useState<{ field: string; value: string }[]>([
    { field: '', value: '' },
  ]);
  const [isAddingEntry, setIsAddingEntry] = useState(false);

  // XGROUP CREATE form
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupStartId, setNewGroupStartId] = useState('$');
  const [newGroupMkstream, setNewGroupMkstream] = useState(false);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);

  // XACK manual input
  const [manualAckId, setManualAckId] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadGroupDetails = useCallback(
    async (groupName: string) => {
      if (!groupName || !connectionId || !keyName) {
        setGroupConsumers([]);
        setGroupPending([]);
        return;
      }
      try {
        const [consRes, pendRes] = await Promise.all([
          execRedis(`XINFO CONSUMERS ${quoteRedisArg(keyName)} ${quoteRedisArg(groupName)}`),
          execRedis(`XPENDING ${quoteRedisArg(keyName)} ${quoteRedisArg(groupName)} - + 25`).catch(() => null),
        ]);
        setGroupConsumers(parseStreamConsumers(consRes?.rows || []));
        setGroupPending(pendRes ? parsePendingEntries(pendRes.rows || []) : []);
      } catch (err: any) {
        alertError(err?.message || String(err), 'Failed to inspect group');
      }
    },
    [connectionId, keyName, execRedis]
  );

  const loadStreamData = useCallback(async () => {
    if (!connectionId || !keyName) return;
    setStreamLoading(true);
    setStreamError(null);
    try {
      const rangeCmd =
        rangeDirection === 'rev'
          ? `XREVRANGE ${quoteRedisArg(keyName)} ${quoteRedisArg(rangeEnd.trim() || '+')} ${quoteRedisArg(rangeStart.trim() || '-')} COUNT ${rangeCount}`
          : `XRANGE ${quoteRedisArg(keyName)} ${quoteRedisArg(rangeStart.trim() || '-')} ${quoteRedisArg(rangeEnd.trim() || '+')} COUNT ${rangeCount}`;

      const [infoRes, rangeRes, groupsRes] = await Promise.all([
        execRedis(`XINFO STREAM ${quoteRedisArg(keyName)}`),
        execRedis(rangeCmd),
        execRedis(`XINFO GROUPS ${quoteRedisArg(keyName)}`).catch(() => null),
      ]);

      const parsedInfo = parseXInfoStreamRows(infoRes?.columns || [], infoRes?.rows || []);
      const parsedEntries = parseStreamEntries(rangeRes?.rows || []);
      const parsedGroups = groupsRes ? parseStreamGroups(groupsRes.rows || []) : [];

      setStreamInfo(parsedInfo);
      setStreamEntries(parsedEntries);
      setStreamGroups(parsedGroups);

      const nextSelected =
        selectedGroupName && parsedGroups.some((g) => g.name === selectedGroupName)
          ? selectedGroupName
          : parsedGroups[0]?.name || '';
      setSelectedGroupName(nextSelected);

      if (nextSelected) {
        await loadGroupDetails(nextSelected);
      } else {
        setGroupConsumers([]);
        setGroupPending([]);
      }
    } catch (err: any) {
      setStreamError(err?.message || String(err));
    } finally {
      setStreamLoading(false);
    }
  }, [
    connectionId,
    keyName,
    rangeDirection,
    rangeStart,
    rangeEnd,
    rangeCount,
    selectedGroupName,
    execRedis,
    loadGroupDetails,
  ]);

  const handleAddStreamEntry = async () => {
    if (isReadOnly) {
      alertError('Read-Only connection: XADD is disabled.');
      return;
    }
    const validPairs = newEntryFields.filter((p) => p.field.trim().length > 0);
    if (validPairs.length === 0) {
      alertError('At least one field name is required for XADD.');
      return;
    }
    const idToken = newEntryId.trim() || '*';
    const args = validPairs
      .map((p) => `${quoteRedisArg(p.field.trim())} ${quoteRedisArg(p.value)}`)
      .join(' ');

    setIsAddingEntry(true);
    try {
      const res = await execRedis(`XADD ${quoteRedisArg(keyName)} ${quoteRedisArg(idToken)} ${args}`);
      const createdId = res?.rows?.[0]?.[0] ?? idToken;
      alertSuccess(`Added stream entry ${createdId}`);
      setNewEntryId('*');
      setNewEntryFields([{ field: '', value: '' }]);
      setShowAddEntry(false);
      await loadStreamData();
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'XADD Failed');
    } finally {
      setIsAddingEntry(false);
    }
  };

  const handleDeleteStreamEntry = async (entryId: string) => {
    if (isReadOnly) {
      alertError('Read-Only connection: XDEL is disabled.');
      return;
    }
    const confirmed = await confirmDialog({
      title: 'Delete Stream Entry?',
      message: `Delete entry "${entryId}" from stream "${keyName}" via XDEL?`,
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;

    try {
      await execRedis(`XDEL ${quoteRedisArg(keyName)} ${quoteRedisArg(entryId)}`);
      alertSuccess(`Deleted entry ${entryId}`);
      await loadStreamData();
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'XDEL Failed');
    }
  };

  const handleCreateGroup = async () => {
    if (isReadOnly) {
      alertError('Read-Only connection: XGROUP CREATE is disabled.');
      return;
    }
    const gName = newGroupName.trim();
    if (!gName) {
      alertError('Consumer group name is required.');
      return;
    }
    const startId = newGroupStartId.trim() || '$';
    setIsCreatingGroup(true);
    try {
      const mk = newGroupMkstream ? ' MKSTREAM' : '';
      await execRedis(
        `XGROUP CREATE ${quoteRedisArg(keyName)} ${quoteRedisArg(gName)} ${quoteRedisArg(startId)}${mk}`
      );
      alertSuccess(`Created consumer group "${gName}"`);
      setNewGroupName('');
      setSelectedGroupName(gName);
      await loadStreamData();
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'XGROUP CREATE Failed');
    } finally {
      setIsCreatingGroup(false);
    }
  };

  const handleDestroyGroup = async (groupName: string) => {
    if (isReadOnly) {
      alertError('Read-Only connection: XGROUP DESTROY is disabled.');
      return;
    }
    const confirmed = await confirmDialog({
      title: 'Destroy Consumer Group?',
      message: `Destroy consumer group "${groupName}" on stream "${keyName}"? Pending entries and consumer state for this group will be lost.`,
      confirmLabel: 'Destroy Group',
    });
    if (!confirmed) return;

    try {
      await execRedis(`XGROUP DESTROY ${quoteRedisArg(keyName)} ${quoteRedisArg(groupName)}`);
      alertSuccess(`Destroyed consumer group "${groupName}"`);
      if (selectedGroupName === groupName) {
        setSelectedGroupName('');
      }
      await loadStreamData();
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'XGROUP DESTROY Failed');
    }
  };

  const handleAckMessage = async (groupName: string, entryId: string) => {
    if (isReadOnly) {
      alertError('Read-Only connection: XACK is disabled.');
      return;
    }
    const cleanId = entryId.trim();
    if (!cleanId) {
      alertError('Entry ID is required for XACK.');
      return;
    }
    try {
      const res = await execRedis(
        `XACK ${quoteRedisArg(keyName)} ${quoteRedisArg(groupName)} ${quoteRedisArg(cleanId)}`
      );
      const ackCount = Number(res?.rows?.[0]?.[0] ?? 0);
      if (ackCount > 0) {
        alertSuccess(`Acknowledged ${cleanId} in group "${groupName}"`);
      } else {
        alertError(`Entry ${cleanId} was not pending in group "${groupName}" (XACK returned 0).`);
      }
      setManualAckId('');
      await loadStreamData();
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'XACK Failed');
    }
  };

  // ==================== Lifecycle ====================
  useEffect(() => {
    if (!isOpen) return;
    if (isJsonMode) {
      setJsonPath('$');
      setActiveEditPath('$');
      loadJsonDocument('$');
    } else if (isStreamMode) {
      setStreamTab('entries');
      loadStreamData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, keyName, keyType, connectionId, database]);

  if (!isOpen) return null;

  const copyText = (text: string, idKey?: string) => {
    navigator.clipboard.writeText(text);
    if (idKey) {
      setCopiedId(idKey);
      setTimeout(() => setCopiedId(null), 1500);
    } else {
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 1500);
    }
  };

  const streamLength = streamInfo['length'] ?? streamEntries.length;
  const streamGroupsCount = streamInfo['groups'] ?? streamGroups.length;
  const lastGeneratedId = streamInfo['last-generated-id'];

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-sm" className="w-full max-w-6xl h-[86vh] bg-surface-alt border border-border rounded-xl shadow-2xl text-foreground">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-surface/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2 rounded-lg border ${
                isJsonMode
                  ? 'bg-success/10 border-success/30 text-success'
                  : 'bg-accent-sky/10 border-accent-sky/30 text-accent-sky'
              }`}
            >
              {isJsonMode ? <Braces className="size-5" /> : <Activity className="size-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground truncate font-mono">{keyName}</h2>
                <button
                  type="button"
                  onClick={() => copyText(keyName)}
                  className="p-1 text-muted-foreground hover:text-foreground rounded"
                  title="Copy key name"
                >
                  {copiedKey ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
                </button>
                <span
                  className={`text-2xs font-semibold uppercase px-2 py-0.5 rounded border ${
                    isJsonMode
                      ? 'bg-success/10 text-success border-success/30'
                      : 'bg-accent-sky/10 text-accent-sky border-accent-sky/30'
                  }`}
                >
                  {isJsonMode ? 'RedisJSON' : isStreamMode ? 'Redis Stream' : keyType}
                </span>
                <span className="text-2xs font-mono text-muted-foreground bg-surface border border-border px-2 py-0.5 rounded">
                  DB {database || '0'}
                </span>
                {isReadOnly && (
                  <span className="inline-flex items-center gap-1 text-2xs font-medium text-warning bg-warning/10 border border-warning/30 px-2 py-0.5 rounded">
                    <Lock className="size-3" /> Read-Only
                  </span>
                )}
              </div>
              {isStreamMode && (
                <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                  <span>
                    Length: <strong className="text-foreground font-mono">{String(streamLength)}</strong>
                  </span>
                  <span>
                    Groups: <strong className="text-foreground font-mono">{String(streamGroupsCount)}</strong>
                  </span>
                  {lastGeneratedId !== undefined && (
                    <span className="truncate">
                      Last ID: <strong className="text-foreground font-mono">{String(lastGeneratedId)}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => (isJsonMode ? loadJsonDocument(jsonPath) : loadStreamData())}
              disabled={jsonLoading || streamLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-elevated hover:bg-hover text-foreground border border-border disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${jsonLoading || streamLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-hover rounded-lg"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* ==================== REDISJSON BODY ==================== */}
        {isJsonMode && (
          <div className="flex-1 flex flex-col min-h-0">
            {/* JSONPath Toolbar */}
            <div className="px-5 py-2.5 border-b border-border bg-neutral-tint-deep/30 flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex items-center gap-1.5 flex-1 min-w-[240px]">
                <span className="text-xs font-medium text-muted-foreground shrink-0">JSONPath:</span>
                <div className="relative flex-1">
                  <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={jsonPath}
                    onChange={(e) => setJsonPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') loadJsonDocument(jsonPath);
                    }}
                    placeholder="$ or $.users[0]"
                    className="w-full pl-8 pr-3 py-1.5 text-xs font-mono bg-surface border border-border rounded-lg text-foreground focus:outline-hidden focus:border-success"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => loadJsonDocument(jsonPath)}
                  disabled={jsonLoading}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-accent-emerald-strong hover:bg-success text-white disabled:opacity-50"
                >
                  Query (JSON.GET)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setJsonPath('$');
                    loadJsonDocument('$');
                  }}
                  className="px-2 py-1.5 text-xs font-mono rounded-lg bg-elevated hover:bg-hover text-foreground border border-border"
                  title="Reset to root $"
                >
                  $
                </button>
              </div>

              <div className="flex items-center gap-1 bg-surface border border-border rounded-lg p-0.5">
                {(['split', 'tree', 'editor'] as JsonViewMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setJsonViewMode(mode)}
                    className={`px-2.5 py-1 text-xs rounded-md capitalize transition-colors ${
                      jsonViewMode === mode
                        ? 'bg-elevated text-foreground font-medium'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            {jsonError && (
              <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2 shrink-0">
                <AlertTriangle className="size-4 shrink-0 text-destructive" />
                <span className="font-mono break-all">{jsonError}</span>
              </div>
            )}

            {/* Main Split / Tree / Editor */}
            <div className="flex-1 grid grid-cols-12 min-h-0 divide-x divide-neutral-tint-deep">
              {(jsonViewMode === 'split' || jsonViewMode === 'tree') && (
                <div
                  className={`${
                    jsonViewMode === 'tree' ? 'col-span-12' : 'col-span-5'
                  } flex flex-col min-h-0 bg-surface-alt`}
                >
                  <div className="px-4 py-2 border-b border-border/80 flex items-center justify-between text-xs text-muted-foreground bg-neutral-tint-deep/20 shrink-0">
                    <span className="font-medium text-foreground">JSON Tree</span>
                    {jsonUnwrappedRoot && (
                      <span className="text-2xs text-success bg-success/10 px-1.5 py-0.5 rounded border border-success/20">
                        Root `$` unwrapped
                      </span>
                    )}
                  </div>
                  <div className="flex-1 overflow-auto p-3">
                    {jsonTreeValue === null && !jsonError ? (
                      <div className="text-xs text-muted-foreground italic p-4 text-center">
                        {jsonLoading ? 'Loading JSON document...' : 'No JSON document loaded.'}
                      </div>
                    ) : (
                      <JsonTreeNode
                        label={jsonPath.trim() || '$'}
                        value={jsonTreeValue}
                        path={jsonPath.trim() || '$'}
                        depth={0}
                        selectedPath={activeEditPath}
                        isReadOnly={isReadOnly}
                        onSelectPath={handleSelectTreePath}
                        onDeletePath={handleDeleteJsonPath}
                      />
                    )}
                  </div>
                </div>
              )}

              {(jsonViewMode === 'split' || jsonViewMode === 'editor') && (
                <div
                  className={`${
                    jsonViewMode === 'editor' ? 'col-span-12' : 'col-span-7'
                  } flex flex-col min-h-0 bg-surface-alt`}
                >
                  <div className="px-4 py-2 border-b border-border/80 flex flex-wrap items-center justify-between gap-2 bg-neutral-tint-deep/20 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs text-muted-foreground">Target Path:</span>
                      <input
                        type="text"
                        value={activeEditPath}
                        onChange={(e) => setActiveEditPath(e.target.value)}
                        className="px-2 py-0.5 text-xs font-mono bg-surface border border-border rounded text-success w-44 focus:outline-hidden focus:border-success"
                      />
                      {jsonValidation.valid ? (
                        <span className="inline-flex items-center gap-1 text-label text-success">
                          <CheckCircle2 className="size-3" /> Valid JSON
                        </span>
                      ) : (
                        <span className="text-label text-warning truncate max-w-[200px]" title={jsonValidation.error}>
                          {jsonValidation.error}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handlePrettifyJson}
                        disabled={!jsonValidation.valid}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded bg-elevated hover:bg-hover text-foreground disabled:opacity-40"
                      >
                        <Sparkles className="size-3" /> Prettify
                      </button>
                      <button
                        type="button"
                        onClick={handleMinifyJson}
                        disabled={!jsonValidation.valid}
                        className="px-2 py-1 text-xs rounded bg-elevated hover:bg-hover text-foreground disabled:opacity-40"
                      >
                        Minify
                      </button>
                      {!isReadOnly && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDeleteJsonPath(activeEditPath)}
                            disabled={jsonSaving}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-destructive/10 hover:bg-accent-rose/20 text-destructive border border-destructive/30 disabled:opacity-50"
                            title="Delete target path via JSON.DEL"
                          >
                            <Trash2 className="size-3" /> JSON.DEL
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveJson}
                            disabled={jsonSaving || !jsonValidation.valid}
                            className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded bg-accent-emerald-strong hover:bg-success text-white disabled:opacity-50"
                            title="Save JSON at target path via JSON.SET"
                          >
                            <Save className="size-3" /> {jsonSaving ? 'Saving...' : 'JSON.SET'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <textarea
                    value={jsonEditorText}
                    onChange={(e) => setJsonEditorText(e.target.value)}
                    readOnly={isReadOnly}
                    spellCheck={false}
                    className="flex-1 w-full p-4 bg-surface-alt text-foreground font-mono text-xs leading-relaxed resize-none focus:outline-hidden"
                    placeholder="Enter valid JSON..."
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== REDIS STREAM BODY ==================== */}
        {isStreamMode && (
          <div className="flex-1 flex flex-col min-h-0">
            {/* Stream Tabs */}
            <div className="px-5 border-b border-border bg-neutral-tint-deep/30 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setStreamTab('entries')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                    streamTab === 'entries'
                      ? 'border-accent-sky text-accent-sky-soft'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Layers className="size-3.5" />
                  Entries ({streamEntries.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStreamTab('groups')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                    streamTab === 'groups'
                      ? 'border-accent-sky text-accent-sky-soft'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Users className="size-3.5" />
                  Consumer Groups ({streamGroups.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStreamTab('info')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                    streamTab === 'info'
                      ? 'border-accent-sky text-accent-sky-soft'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Info className="size-3.5" />
                  Stream Info
                </button>
              </div>
            </div>

            {streamError && (
              <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2 shrink-0">
                <AlertTriangle className="size-4 shrink-0 text-destructive" />
                <span className="font-mono break-all">{streamError}</span>
              </div>
            )}

            {/* Tab 1: Entries (XRANGE / XREVRANGE + XADD + XDEL) */}
            {streamTab === 'entries' && (
              <div className="flex-1 flex flex-col min-h-0">
                {/* Range & XADD toolbar */}
                <div className="px-5 py-2.5 border-b border-border bg-neutral-tint-deep/20 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRangeDirection((d) => (d === 'rev' ? 'fwd' : 'rev'))}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-elevated hover:bg-hover text-foreground border border-border"
                      title="Toggle XREVRANGE vs XRANGE"
                    >
                      <ArrowUpDown className="size-3.5 text-accent-sky" />
                      {rangeDirection === 'rev' ? 'Newest (XREVRANGE)' : 'Oldest (XRANGE)'}
                    </button>
                    <input
                      type="text"
                      value={rangeStart}
                      onChange={(e) => setRangeStart(e.target.value)}
                      placeholder="Start (-)"
                      className="w-28 px-2.5 py-1.5 text-xs font-mono bg-surface border border-border rounded-lg text-foreground focus:outline-hidden focus:border-accent-sky"
                      title="Start ID (- for min)"
                    />
                    <span className="text-muted-foreground text-xs">→</span>
                    <input
                      type="text"
                      value={rangeEnd}
                      onChange={(e) => setRangeEnd(e.target.value)}
                      placeholder="End (+)"
                      className="w-28 px-2.5 py-1.5 text-xs font-mono bg-surface border border-border rounded-lg text-foreground focus:outline-hidden focus:border-accent-sky"
                      title="End ID (+ for max)"
                    />
                    <select
                      value={rangeCount}
                      onChange={(e) => setRangeCount(Number(e.target.value))}
                      className="px-2 py-1.5 text-xs bg-surface border border-border rounded-lg text-foreground focus:outline-hidden focus:border-accent-sky"
                    >
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={250}>250</option>
                    </select>
                    <button
                      type="button"
                      onClick={loadStreamData}
                      disabled={streamLoading}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-elevated hover:bg-hover text-foreground border border-border disabled:opacity-50"
                    >
                      Query
                    </button>
                  </div>

                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => setShowAddEntry((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-accent-sky hover:bg-accent-sky text-white"
                    >
                      <Plus className="size-3.5" /> Add Entry (XADD)
                    </button>
                  )}
                </div>

                {/* Collapsible XADD Form */}
                {showAddEntry && !isReadOnly && (
                  <div className="px-5 py-3 border-b border-border bg-neutral-tint-deep/50 space-y-2.5 shrink-0">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-accent-sky-soft">New Stream Entry (XADD)</span>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">Entry ID:</span>
                        <input
                          type="text"
                          value={newEntryId}
                          onChange={(e) => setNewEntryId(e.target.value)}
                          placeholder="* (auto)"
                          className="w-36 px-2.5 py-1 text-xs font-mono bg-surface-alt border border-border rounded text-foreground focus:outline-hidden focus:border-accent-sky"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {newEntryFields.map((pair, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={pair.field}
                            onChange={(e) => {
                              const next = [...newEntryFields];
                              next[idx] = { ...next[idx], field: e.target.value };
                              setNewEntryFields(next);
                            }}
                            placeholder="field"
                            className="w-1/3 px-2.5 py-1.5 text-xs font-mono bg-surface-alt border border-border rounded text-foreground focus:outline-hidden focus:border-accent-sky"
                          />
                          <input
                            type="text"
                            value={pair.value}
                            onChange={(e) => {
                              const next = [...newEntryFields];
                              next[idx] = { ...next[idx], value: e.target.value };
                              setNewEntryFields(next);
                            }}
                            placeholder="value"
                            className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-surface-alt border border-border rounded text-foreground focus:outline-hidden focus:border-accent-sky"
                          />
                          {newEntryFields.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setNewEntryFields(newEntryFields.filter((_, i) => i !== idx))
                              }
                              className="p-1 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => setNewEntryFields([...newEntryFields, { field: '', value: '' }])}
                        className="inline-flex items-center gap-1 text-xs text-accent-sky hover:text-accent-sky-soft"
                      >
                        <Plus className="size-3.5" /> Add Field
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAddEntry(false)}
                          className="px-3 py-1 text-xs rounded bg-elevated hover:bg-hover text-foreground"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleAddStreamEntry}
                          disabled={isAddingEntry}
                          className="px-3 py-1 text-xs font-medium rounded bg-accent-sky hover:bg-accent-sky text-white disabled:opacity-50"
                        >
                          {isAddingEntry ? 'Adding...' : 'Execute XADD'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Entries Table */}
                <div className="flex-1 overflow-auto">
                  {streamEntries.length === 0 ? (
                    <div className="p-8 text-center text-xs text-muted-foreground">
                      {streamLoading ? 'Loading stream entries...' : 'No entries found in the specified range.'}
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 bg-surface border-b border-border text-label uppercase text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2 font-medium w-56">Entry ID</th>
                          <th className="px-4 py-2 font-medium">Fields</th>
                          <th className="px-4 py-2 font-medium w-24 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-tint-deep/70 text-xs">
                        {streamEntries.map((entry) => {
                          const ts = formatStreamIdTimestamp(entry.id);
                          return (
                            <tr key={entry.id} className="hover:bg-hover/40 align-top">
                              <td className="px-4 py-2.5 font-mono">
                                <div className="text-accent-sky-soft font-medium">{entry.id}</div>
                                {ts && <div className="text-2xs text-muted-foreground mt-0.5">{ts}</div>}
                              </td>
                              <td className="px-4 py-2.5">
                                <div className="flex flex-wrap gap-1.5">
                                  {entry.fieldList.map((kv, i) => (
                                    <div
                                      key={`${entry.id}-${kv.field}-${i}`}
                                      className="inline-flex items-baseline gap-1.5 px-2 py-1 rounded bg-surface border border-border font-mono text-label max-w-full"
                                    >
                                      <span className="text-warning shrink-0">{kv.field}:</span>
                                      <span className="text-foreground break-all">{kv.value}</span>
                                    </div>
                                  ))}
                                </div>
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => copyText(entry.id, entry.id)}
                                    className="p-1 text-muted-foreground hover:text-foreground rounded"
                                    title="Copy Entry ID"
                                  >
                                    {copiedId === entry.id ? (
                                      <Check className="size-3.5 text-success" />
                                    ) : (
                                      <Copy className="size-3.5" />
                                    )}
                                  </button>
                                  {!isReadOnly && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteStreamEntry(entry.id)}
                                      className="p-1 text-muted-foreground hover:text-destructive rounded"
                                      title="Delete entry via XDEL"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {/* Tab 2: Consumer Groups (XINFO GROUPS, XINFO CONSUMERS, XGROUP CREATE/DESTROY, XACK) */}
            {streamTab === 'groups' && (
              <div className="flex-1 flex flex-col min-h-0 overflow-auto p-5 space-y-5">
                {/* Create Group Bar */}
                {!isReadOnly && (
                  <div className="p-3.5 rounded-xl bg-neutral-tint-deep/50 border border-border flex flex-wrap items-center gap-2.5">
                    <span className="text-xs font-semibold text-foreground mr-1">Create Group (XGROUP CREATE):</span>
                    <input
                      type="text"
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      placeholder="Group name"
                      className="w-44 px-2.5 py-1.5 text-xs font-mono bg-surface-alt border border-border rounded-lg text-foreground focus:outline-hidden focus:border-accent-sky"
                    />
                    <input
                      type="text"
                      value={newGroupStartId}
                      onChange={(e) => setNewGroupStartId(e.target.value)}
                      placeholder="$ or 0"
                      className="w-24 px-2.5 py-1.5 text-xs font-mono bg-surface-alt border border-border rounded-lg text-foreground focus:outline-hidden focus:border-accent-sky"
                      title="Start ID ($ = new messages, 0 = from beginning)"
                    />
                    <label className="inline-flex items-center gap-1.5 text-xs text-foreground cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={newGroupMkstream}
                        onChange={(e) => setNewGroupMkstream(e.target.checked)}
                        className="rounded border-border bg-surface-alt text-accent-sky"
                      />
                      MKSTREAM
                    </label>
                    <button
                      type="button"
                      onClick={handleCreateGroup}
                      disabled={isCreatingGroup || !newGroupName.trim()}
                      className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-accent-sky hover:bg-accent-sky text-white disabled:opacity-50"
                    >
                      <Plus className="size-3.5" />
                      {isCreatingGroup ? 'Creating...' : 'Create Group'}
                    </button>
                  </div>
                )}

                {/* Groups Table */}
                <div className="rounded-xl border border-border overflow-hidden">
                  <div className="px-4 py-2.5 bg-surface/60 border-b border-border flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">Consumer Groups (XINFO GROUPS)</span>
                  </div>
                  {streamGroups.length === 0 ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">
                      No consumer groups configured on this stream.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-neutral-tint-deep/40 border-b border-border text-label uppercase text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2 font-medium">Group</th>
                          <th className="px-4 py-2 font-medium">Consumers</th>
                          <th className="px-4 py-2 font-medium">Pending</th>
                          <th className="px-4 py-2 font-medium">Lag</th>
                          <th className="px-4 py-2 font-medium">Last Delivered ID</th>
                          <th className="px-4 py-2 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-tint-deep/70">
                        {streamGroups.map((g) => {
                          const isSelected = selectedGroupName === g.name;
                          return (
                            <tr
                              key={g.name}
                              onClick={() => {
                                setSelectedGroupName(g.name);
                                loadGroupDetails(g.name);
                              }}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-accent-sky/10' : 'hover:bg-neutral-tint-deep/50'
                              }`}
                            >
                              <td className="px-4 py-2.5 font-mono font-medium text-accent-sky-soft">{g.name}</td>
                              <td className="px-4 py-2.5 font-mono">{g.consumers}</td>
                              <td className="px-4 py-2.5 font-mono">
                                <span
                                  className={
                                    g.pending > 0 ? 'text-warning font-semibold' : 'text-foreground'
                                  }
                                >
                                  {g.pending}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 font-mono text-foreground">
                                {g.lag !== null && g.lag !== undefined ? g.lag : '—'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-muted-foreground">{g.lastDeliveredId}</td>
                              <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    onClick={() => handleDestroyGroup(g.name)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-label rounded bg-destructive/10 hover:bg-accent-rose/20 text-destructive border border-destructive/30"
                                    title="Destroy group via XGROUP DESTROY"
                                  >
                                    <Trash2 className="size-3" /> Destroy
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Selected Group Consumers + Pending / XACK */}
                {selectedGroupName && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* XINFO CONSUMERS */}
                    <div className="rounded-xl border border-border overflow-hidden">
                      <div className="px-4 py-2.5 bg-surface/60 border-b border-border flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground">
                          Consumers in <span className="font-mono text-accent-sky-soft">{selectedGroupName}</span> (XINFO CONSUMERS)
                        </span>
                      </div>
                      {groupConsumers.length === 0 ? (
                        <div className="p-5 text-center text-xs text-muted-foreground">
                          No active consumers in this group.
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-neutral-tint-deep/40 border-b border-border text-label uppercase text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-medium">Consumer</th>
                              <th className="px-3 py-2 font-medium">Pending</th>
                              <th className="px-3 py-2 font-medium">Idle</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-tint-deep/70">
                            {groupConsumers.map((c) => (
                              <tr key={c.name} className="hover:bg-hover/40">
                                <td className="px-3 py-2 font-mono text-foreground">{c.name}</td>
                                <td className="px-3 py-2 font-mono text-warning">{c.pending}</td>
                                <td className="px-3 py-2 font-mono text-muted-foreground">{formatDurationMs(c.idle)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>

                    {/* Pending & XACK */}
                    <div className="rounded-xl border border-border overflow-hidden flex flex-col">
                      <div className="px-4 py-2.5 bg-surface/60 border-b border-border flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          Pending Entries &amp; XACK
                        </span>
                        {!isReadOnly && (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={manualAckId}
                              onChange={(e) => setManualAckId(e.target.value)}
                              placeholder="Entry ID to XACK"
                              className="w-36 px-2 py-1 text-label font-mono bg-surface-alt border border-border rounded text-foreground focus:outline-hidden focus:border-success"
                            />
                            <button
                              type="button"
                              onClick={() => handleAckMessage(selectedGroupName, manualAckId)}
                              disabled={!manualAckId.trim()}
                              className="px-2.5 py-1 text-label font-medium rounded bg-accent-emerald-strong hover:bg-success text-white disabled:opacity-40"
                            >
                              XACK
                            </button>
                          </div>
                        )}
                      </div>
                      {groupPending.length === 0 ? (
                        <div className="p-5 text-center text-xs text-muted-foreground">
                          No pending entries in PEL.
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-neutral-tint-deep/40 border-b border-border text-label uppercase text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-medium">Entry ID</th>
                              <th className="px-3 py-2 font-medium">Consumer</th>
                              <th className="px-3 py-2 font-medium">Idle / Deliv</th>
                              <th className="px-3 py-2 font-medium text-right">Ack</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-tint-deep/70">
                            {groupPending.map((p) => (
                              <tr key={p.id} className="hover:bg-hover/40">
                                <td className="px-3 py-2 font-mono text-accent-sky-soft">{p.id}</td>
                                <td className="px-3 py-2 font-mono text-foreground">{p.consumer}</td>
                                <td className="px-3 py-2 font-mono text-muted-foreground">
                                  {formatDurationMs(p.idleMs)} / {p.deliveries}x
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {!isReadOnly && (
                                    <button
                                      type="button"
                                      onClick={() => handleAckMessage(selectedGroupName, p.id)}
                                      className="px-2 py-0.5 text-label rounded bg-success/15 hover:bg-accent-emerald/25 text-success border border-success/30"
                                    >
                                      XACK
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Stream Info (XINFO STREAM) */}
            {streamTab === 'info' && (
              <div className="flex-1 overflow-auto p-5">
                <div className="rounded-xl border border-border overflow-hidden">
                  <div className="px-4 py-2.5 bg-surface/60 border-b border-border text-xs font-semibold text-foreground">
                    XINFO STREAM Metadata
                  </div>
                  <table className="w-full text-left border-collapse text-xs">
                    <tbody className="divide-y divide-neutral-tint-deep/70">
                      {Object.entries(streamInfo).map(([k, v]) => (
                        <tr key={k} className="hover:bg-hover/40">
                          <td className="px-4 py-2.5 font-mono text-accent-sky-soft w-64 align-top">{k}</td>
                          <td className="px-4 py-2.5 font-mono text-foreground break-all">
                            {formatDisplayValue(v)}
                          </td>
                        </tr>
                      ))}
                      {Object.keys(streamInfo).length === 0 && (
                        <tr>
                          <td colSpan={2} className="p-6 text-center text-muted-foreground">
                            No XINFO STREAM metadata available.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Fallback if unsupported type */}
        {!isJsonMode && !isStreamMode && (
          <div className="flex-1 flex items-center justify-center p-8 text-sm text-muted-foreground">
            Unsupported key type <span className="font-mono text-foreground mx-1.5">{keyType}</span> for
            RedisStreamJsonModal.
          </div>
        )}
      </Dialog>
  );
};
