import type { ObjectSummary } from '../types/domain';

export const REDIS_NAMESPACE_DELIMITERS = [':', '/', '.', '-'] as const;
export type RedisNamespaceDelimiter = (typeof REDIS_NAMESPACE_DELIMITERS)[number];

export interface RedisFolderNode {
  kind: 'folder';
  /** Display segment name (e.g. "user" or collapsed "user:1"). */
  name: string;
  /** Full prefix path without trailing delimiter (e.g. "user" or "user:1"). */
  prefix: string;
  /** Total number of descendant leaf keys in this folder. */
  keyCount: number;
  /** Sorted children (folders first, then leaves). */
  children: RedisTreeNode[];
}

export interface RedisKeyLeafNode {
  kind: 'key';
  /** Display name (the final segment of the key, or full key if no delimiter). */
  name: string;
  /** Full Redis key name. */
  fullKey: string;
  /** Original ObjectSummary preserving type and TTL comment metadata. */
  object: ObjectSummary;
}

export type RedisTreeNode = RedisFolderNode | RedisKeyLeafNode;

export interface BuildRedisKeyTreeOptions {
  /** Delimiter used to split Redis keys into namespace folders (default: ':'). */
  delimiter?: string;
  /** Collapse single-child folder chains (e.g. a -> b -> [k1, k2] into "a:b" -> [k1, k2]). */
  collapseSingleChild?: boolean;
}

interface MutableFolder {
  name: string;
  prefix: string;
  folders: Map<string, MutableFolder>;
  leaves: RedisKeyLeafNode[];
}

function toObjectSummary(item: ObjectSummary | string): ObjectSummary {
  if (typeof item === 'string') {
    return {
      schema: 'db0',
      name: item,
      type: 'string',
      rowEstimate: 1,
    };
  }
  return item;
}

function finalizeFolder(
  folder: MutableFolder,
  delimiter: string,
  collapseSingleChild: boolean
): RedisFolderNode {
  const childFolders: RedisFolderNode[] = [];
  for (const sub of folder.folders.values()) {
    childFolders.push(finalizeFolder(sub, delimiter, collapseSingleChild));
  }

  childFolders.sort((a, b) => a.name.localeCompare(b.name));
  const sortedLeaves = [...folder.leaves].sort((a, b) => a.name.localeCompare(b.name));

  let children: RedisTreeNode[] = [...childFolders, ...sortedLeaves];
  let name = folder.name;
  let prefix = folder.prefix;

  if (
    collapseSingleChild &&
    children.length === 1 &&
    children[0].kind === 'folder'
  ) {
    const onlyChild = children[0];
    name = `${name}${delimiter}${onlyChild.name}`;
    prefix = onlyChild.prefix;
    children = onlyChild.children;
  }

  let keyCount = sortedLeaves.length;
  for (const f of childFolders) {
    keyCount += f.keyCount;
  }

  return {
    kind: 'folder',
    name,
    prefix,
    keyCount,
    children,
  };
}

/**
 * Builds a hierarchical namespace tree from Redis keys split on a delimiter.
 * Preserves each leaf's ObjectSummary (type, TTL comment, schema, etc.).
 */
export function buildRedisKeyTree(
  items: readonly (ObjectSummary | string)[],
  delimiterOrOptions?: string | BuildRedisKeyTreeOptions
): RedisTreeNode[] {
  const opts: BuildRedisKeyTreeOptions =
    typeof delimiterOrOptions === 'string'
      ? { delimiter: delimiterOrOptions }
      : delimiterOrOptions ?? {};

  const delimiter = opts.delimiter !== undefined ? opts.delimiter : ':';
  const collapseSingleChild = opts.collapseSingleChild ?? false;

  if (!delimiter) {
    return items
      .map((item) => {
        const obj = toObjectSummary(item);
        return {
          kind: 'key' as const,
          name: obj.name,
          fullKey: obj.name,
          object: obj,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  const root: MutableFolder = {
    name: '',
    prefix: '',
    folders: new Map(),
    leaves: [],
  };

  for (const item of items) {
    const obj = toObjectSummary(item);
    const fullKey = obj.name;
    const parts = fullKey.split(delimiter);

    if (parts.length <= 1) {
      root.leaves.push({
        kind: 'key',
        name: fullKey,
        fullKey,
        object: obj,
      });
      continue;
    }

    let current = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const segment = parts[i];
      const prefix = i === 0 && !current.prefix ? segment : `${current.prefix}${delimiter}${segment}`;
      let next = current.folders.get(segment);
      if (!next) {
        next = {
          name: segment,
          prefix,
          folders: new Map(),
          leaves: [],
        };
        current.folders.set(segment, next);
      }
      current = next;
    }

    const leafSegment = parts[parts.length - 1];
    current.leaves.push({
      kind: 'key',
      name: leafSegment === '' ? fullKey : leafSegment,
      fullKey,
      object: obj,
    });
  }

  const rootFolders = Array.from(root.folders.values())
    .map((f) => finalizeFolder(f, delimiter, collapseSingleChild))
    .sort((a, b) => a.name.localeCompare(b.name));
  const rootLeaves = [...root.leaves].sort((a, b) => a.name.localeCompare(b.name));

  return [...rootFolders, ...rootLeaves];
}

/** Recursively collects all full key names inside a namespace folder. */
export function collectFolderKeys(folder: RedisFolderNode): string[] {
  const keys: string[] = [];
  for (const child of folder.children) {
    if (child.kind === 'key') {
      keys.push(child.fullKey);
    } else {
      keys.push(...collectFolderKeys(child));
    }
  }
  return keys;
}

/** Recursively collects all ObjectSummary entries inside a namespace folder. */
export function collectFolderObjects(folder: RedisFolderNode): ObjectSummary[] {
  const objects: ObjectSummary[] = [];
  for (const child of folder.children) {
    if (child.kind === 'key') {
      objects.push(child.object);
    } else {
      objects.push(...collectFolderObjects(child));
    }
  }
  return objects;
}

/** Collects all folder prefixes in the tree (useful for Expand All). */
export function collectAllFolderPrefixes(nodes: readonly RedisTreeNode[]): string[] {
  const prefixes: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      prefixes.push(node.prefix);
      prefixes.push(...collectAllFolderPrefixes(node.children));
    }
  }
  return prefixes;
}

export interface ParsedRedisScanPage {
  nextCursor: string;
  keys: string[];
}

/**
 * Parses rows returned by `QueryService.ExecuteQuery` for a Redis `SCAN` command.
 * The Go Redis driver formats SCAN results as `[cursor, rowNumber, keyName]`.
 */
export function parseRedisScanRows(rows: readonly (readonly unknown[] | null)[] | null | undefined): ParsedRedisScanPage {
  if (!rows || rows.length === 0) {
    return { nextCursor: '0', keys: [] };
  }
  let nextCursor = '0';
  const keys: string[] = [];
  for (const row of rows) {
    if (!row || row.length === 0) continue;
    if (row.length >= 3) {
      nextCursor = String(row[0] ?? '0');
      const k = String(row[2] ?? '');
      if (k) keys.push(k);
    } else {
      const k = String(row[row.length - 1] ?? '');
      if (k) keys.push(k);
    }
  }
  return { nextCursor, keys };
}
