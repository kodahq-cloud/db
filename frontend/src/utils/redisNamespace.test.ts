// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRedisKeyTree,
  collectAllFolderPrefixes,
  collectFolderKeys,
  collectFolderObjects,
  parseRedisScanRows,
} from './redisNamespace.ts';

test('groups keys by colon delimiter into nested folders and root leaves', () => {
  const tree = buildRedisKeyTree(['user:1:a', 'user:1:b', 'cfg'], ':');

  assert.equal(tree.length, 2);

  const userFolder = tree[0];
  assert.equal(userFolder.kind, 'folder');
  assert.equal(userFolder.name, 'user');
  assert.equal(userFolder.prefix, 'user');
  assert.equal(userFolder.keyCount, 2);
  assert.equal(userFolder.children.length, 1);

  const subFolder = userFolder.children[0];
  assert.equal(subFolder.kind, 'folder');
  assert.equal(subFolder.name, '1');
  assert.equal(subFolder.prefix, 'user:1');
  assert.equal(subFolder.keyCount, 2);
  assert.deepEqual(
    subFolder.children.map((c) => ({ kind: c.kind, name: c.name, fullKey: c.fullKey })),
    [
      { kind: 'key', name: 'a', fullKey: 'user:1:a' },
      { kind: 'key', name: 'b', fullKey: 'user:1:b' },
    ]
  );

  const cfgLeaf = tree[1];
  assert.equal(cfgLeaf.kind, 'key');
  assert.equal(cfgLeaf.name, 'cfg');
  assert.equal(cfgLeaf.fullKey, 'cfg');
});

test('preserves ObjectSummary type and TTL comment metadata on leaf nodes', () => {
  const objects = [
    { schema: 'db0', name: 'session:abc', type: 'hash', rowEstimate: 1, comment: 'ttl: 12m0s' },
    { schema: 'db0', name: 'session:def', type: 'string', rowEstimate: 1, comment: 'no ttl' },
  ];

  const tree = buildRedisKeyTree(objects, ':');
  assert.equal(tree.length, 1);
  const folder = tree[0];
  assert.equal(folder.kind, 'folder');
  assert.equal(folder.keyCount, 2);

  const firstLeaf = folder.children[0];
  assert.equal(firstLeaf.kind, 'key');
  assert.equal(firstLeaf.object.type, 'hash');
  assert.equal(firstLeaf.object.comment, 'ttl: 12m0s');
  assert.equal(firstLeaf.object.schema, 'db0');

  const secondLeaf = folder.children[1];
  assert.equal(secondLeaf.kind, 'key');
  assert.equal(secondLeaf.object.type, 'string');
  assert.equal(secondLeaf.object.comment, 'no ttl');
});

test('collapses single-child folder chains when collapseSingleChild is enabled', () => {
  const tree = buildRedisKeyTree(['app:v1:users:1', 'app:v1:users:2', 'app:v1:meta'], {
    delimiter: ':',
    collapseSingleChild: true,
  });

  // "app" has only one child folder "v1", which has folder "users" + leaf "meta",
  // so "app" + "v1" collapses to "app:v1", while "users" stays a child folder.
  assert.equal(tree.length, 1);
  const collapsed = tree[0];
  assert.equal(collapsed.kind, 'folder');
  assert.equal(collapsed.name, 'app:v1');
  assert.equal(collapsed.prefix, 'app:v1');
  assert.equal(collapsed.keyCount, 3);
  assert.equal(collapsed.children.length, 2);
  assert.equal(collapsed.children[0].kind, 'folder');
  assert.equal(collapsed.children[0].name, 'users');
  assert.equal(collapsed.children[1].kind, 'key');
  assert.equal(collapsed.children[1].name, 'meta');
});

test('supports alternative delimiters and flat fallback when delimiter is empty', () => {
  const slashTree = buildRedisKeyTree(['cache/page/home', 'cache/page/about'], '/');
  assert.equal(slashTree.length, 1);
  assert.equal(slashTree[0].kind, 'folder');
  assert.equal(slashTree[0].name, 'cache');

  const flatTree = buildRedisKeyTree(['b:1', 'a:2'], '');
  assert.equal(flatTree.length, 2);
  assert.equal(flatTree[0].kind, 'key');
  assert.equal(flatTree[0].fullKey, 'a:2');
  assert.equal(flatTree[1].kind, 'key');
  assert.equal(flatTree[1].fullKey, 'b:1');
});

test('handles key names that also act as folder prefixes', () => {
  const tree = buildRedisKeyTree(['user', 'user:1001'], ':');
  assert.equal(tree.length, 2);
  assert.equal(tree[0].kind, 'folder');
  assert.equal(tree[0].name, 'user');
  assert.equal(tree[1].kind, 'key');
  assert.equal(tree[1].name, 'user');
  assert.equal(tree[1].fullKey, 'user');
});

test('collects folder keys, objects, and prefixes recursively', () => {
  const objects = [
    { schema: 'db0', name: 'order:2026:1', type: 'hash', rowEstimate: 1, comment: 'no ttl' },
    { schema: 'db0', name: 'order:2026:2', type: 'hash', rowEstimate: 1, comment: 'no ttl' },
    { schema: 'db0', name: 'order:raw', type: 'string', rowEstimate: 1, comment: 'no ttl' },
  ];
  const tree = buildRedisKeyTree(objects, ':');
  const orderFolder = tree[0];
  assert.equal(orderFolder.kind, 'folder');

  assert.deepEqual(collectFolderKeys(orderFolder), [
    'order:2026:1',
    'order:2026:2',
    'order:raw',
  ]);
  assert.equal(collectFolderObjects(orderFolder).length, 3);
  assert.deepEqual(collectAllFolderPrefixes(tree), ['order', 'order:2026']);
});

test('parses SCAN result rows into nextCursor and deduplicated-ready key list', () => {
  const page = parseRedisScanRows([
    ['42', 1, 'user:1'],
    ['42', 2, 'user:2'],
  ]);
  assert.equal(page.nextCursor, '42');
  assert.deepEqual(page.keys, ['user:1', 'user:2']);

  const empty = parseRedisScanRows([]);
  assert.equal(empty.nextCursor, '0');
  assert.deepEqual(empty.keys, []);
});
