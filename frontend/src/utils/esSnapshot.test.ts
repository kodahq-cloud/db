// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildListSnapshotsCommand,
  buildCreateSnapshotCommand,
  buildSnapshotStatusCommand,
  buildRestoreSnapshotCommand,
  buildDeleteSnapshotCommand,
  parseSnapshotsList,
  parseSnapshotStatus,
} from './esSnapshot.ts';

test('encodes repository and snapshot names in REST commands', () => {
  assert.equal(buildListSnapshotsCommand('my repo'), 'GET /_snapshot/my%20repo/_all');
  assert.equal(
    buildSnapshotStatusCommand('repo/1', 'snap 1'),
    'GET /_snapshot/repo%2F1/snap%201/_status'
  );
  assert.equal(
    buildDeleteSnapshotCommand('repo 1', 'snap#2'),
    'DELETE /_snapshot/repo%201/snap%232'
  );
});

test('builds Create Snapshot command with wait_for_completion=false and optional indices', () => {
  const minimal = buildCreateSnapshotCommand({ repo: 'backup', name: 'snap-1' });
  assert.equal(minimal, 'PUT /_snapshot/backup/snap-1?wait_for_completion=false');

  const withIndices = buildCreateSnapshotCommand({
    repo: 'backup repo',
    name: 'snap 2',
    indices: 'logs-*,orders',
    includeGlobalState: false,
  });
  const [line, json] = withIndices.split('\n');
  assert.equal(line, 'PUT /_snapshot/backup%20repo/snap%202?wait_for_completion=false');
  assert.deepEqual(JSON.parse(json), {
    indices: 'logs-*,orders',
    include_global_state: false,
  });
});

test('builds Restore Snapshot command with optional indices and rename pattern/replacement', () => {
  const minimal = buildRestoreSnapshotCommand({ repo: 'backup', name: 'snap-1' });
  assert.equal(minimal, 'POST /_snapshot/backup/snap-1/_restore');

  const withRename = buildRestoreSnapshotCommand({
    repo: 'backup',
    name: 'snap 1',
    indices: 'prod-*',
    renamePattern: 'prod-(.+)',
    renameReplacement: 'restored-$1',
    includeGlobalState: false,
  });
  const [line, json] = withRename.split('\n');
  assert.equal(line, 'POST /_snapshot/backup/snap%201/_restore');
  assert.deepEqual(JSON.parse(json), {
    indices: 'prod-*',
    rename_pattern: 'prod-(.+)',
    rename_replacement: 'restored-$1',
    include_global_state: false,
  });
});

test('parses snapshots list sorted newest first and formats duration', () => {
  const list = parseSnapshotsList({
    snapshots: [
      {
        snapshot: 'older',
        state: 'SUCCESS',
        version: '8.12.0',
        start_time_in_millis: 1000,
        duration_in_millis: 1500,
        indices: ['a', 'b'],
      },
      {
        snapshot: 'newer',
        state: 'IN_PROGRESS',
        version: '8.12.0',
        start_time_in_millis: 2000,
        duration_in_millis: 65000,
        indices: ['c'],
      },
    ],
  });
  assert.deepEqual(
    list.map((s) => s.snapshot),
    ['newer', 'older']
  );
  assert.equal(list[0].durationFormatted, '1m 5s');
  assert.equal(list[1].durationFormatted, '1.5s');
});

test('parses snapshot status progress', () => {
  assert.equal(parseSnapshotStatus(null), null);
  const st = parseSnapshotStatus({
    snapshots: [
      {
        snapshot: 'snap-1',
        repository: 'backup',
        state: 'IN_PROGRESS',
        shards_stats: { done: 3, total: 6, failed: 0 },
        stats: { processed: { size_in_bytes: 500 }, total: { size_in_bytes: 1000 } },
      },
    ],
  });
  assert.equal(st?.state, 'IN_PROGRESS');
  assert.equal(st?.shardsDone, 3);
  assert.equal(st?.shardsTotal, 6);
  assert.equal(st?.percent, 50);
});
