export interface SnapshotEntry {
  snapshot: string;
  uuid?: string;
  state: string;
  version?: string;
  startTime?: string;
  startTimeInMillis?: number;
  durationInMillis?: number;
  durationFormatted: string;
  indices: string[];
  shardsTotal?: number;
  shardsSuccessful?: number;
  shardsFailed?: number;
  failures?: any[];
  raw: any;
}

export interface SnapshotStatusSummary {
  snapshot: string;
  repository: string;
  state: string;
  shardsDone: number;
  shardsTotal: number;
  shardsFailed: number;
  bytesProcessed: number;
  bytesTotal: number;
  percent: number | null;
  raw: any;
}

export interface CreateSnapshotParams {
  repo: string;
  name: string;
  indices?: string;
  includeGlobalState?: boolean;
  waitForCompletion?: boolean;
}

export interface RestoreSnapshotParams {
  repo: string;
  name: string;
  indices?: string;
  renamePattern?: string;
  renameReplacement?: string;
  includeGlobalState?: boolean;
}

export function formatSnapshotDuration(ms?: number): string {
  if (ms === undefined || ms === null || Number.isNaN(ms) || ms < 0) return '-';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const remSeconds = Math.round(totalSeconds % 60);
  return `${minutes}m ${remSeconds}s`;
}

export function buildListSnapshotsCommand(repo: string): string {
  const r = repo.trim();
  if (!r) throw new Error('Repository name is required');
  return `GET /_snapshot/${encodeURIComponent(r)}/_all`;
}

export function buildCreateSnapshotCommand(params: CreateSnapshotParams): string {
  const repo = params.repo.trim();
  const name = params.name.trim();
  if (!repo) throw new Error('Repository name is required');
  if (!name) throw new Error('Snapshot name is required');

  const wait = params.waitForCompletion === true ? 'true' : 'false';
  const body: Record<string, any> = {};
  if (params.indices && params.indices.trim()) {
    body.indices = params.indices.trim();
  }
  if (params.includeGlobalState !== undefined) {
    body.include_global_state = params.includeGlobalState;
  }

  const base = `PUT /_snapshot/${encodeURIComponent(repo)}/${encodeURIComponent(name)}?wait_for_completion=${wait}`;
  return Object.keys(body).length > 0 ? `${base}\n${JSON.stringify(body)}` : base;
}

export function buildSnapshotStatusCommand(repo: string, name: string): string {
  const r = repo.trim();
  const n = name.trim();
  if (!r) throw new Error('Repository name is required');
  if (!n) throw new Error('Snapshot name is required');
  return `GET /_snapshot/${encodeURIComponent(r)}/${encodeURIComponent(n)}/_status`;
}

export function buildRestoreSnapshotCommand(params: RestoreSnapshotParams): string {
  const repo = params.repo.trim();
  const name = params.name.trim();
  if (!repo) throw new Error('Repository name is required');
  if (!name) throw new Error('Snapshot name is required');

  const body: Record<string, any> = {};
  if (params.indices && params.indices.trim()) {
    body.indices = params.indices.trim();
  }
  if (params.renamePattern && params.renamePattern.trim()) {
    body.rename_pattern = params.renamePattern.trim();
  }
  if (params.renameReplacement !== undefined && params.renameReplacement.trim()) {
    body.rename_replacement = params.renameReplacement.trim();
  }
  if (params.includeGlobalState !== undefined) {
    body.include_global_state = params.includeGlobalState;
  }

  const base = `POST /_snapshot/${encodeURIComponent(repo)}/${encodeURIComponent(name)}/_restore`;
  return Object.keys(body).length > 0 ? `${base}\n${JSON.stringify(body)}` : base;
}

export function buildDeleteSnapshotCommand(repo: string, name: string): string {
  const r = repo.trim();
  const n = name.trim();
  if (!r) throw new Error('Repository name is required');
  if (!n) throw new Error('Snapshot name is required');
  return `DELETE /_snapshot/${encodeURIComponent(r)}/${encodeURIComponent(n)}`;
}

export function parseSnapshotsList(res: any): SnapshotEntry[] {
  const list = Array.isArray(res?.snapshots) ? res.snapshots : [];
  return list
    .map((s: any): SnapshotEntry => {
      const startMs =
        typeof s?.start_time_in_millis === 'number' ? s.start_time_in_millis : undefined;
      const durMs =
        typeof s?.duration_in_millis === 'number' ? s.duration_in_millis : undefined;
      return {
        snapshot: String(s?.snapshot || ''),
        uuid: s?.uuid ? String(s.uuid) : undefined,
        state: String(s?.state || 'UNKNOWN'),
        version: s?.version ? String(s.version) : undefined,
        startTime: s?.start_time ? String(s.start_time) : undefined,
        startTimeInMillis: startMs,
        durationInMillis: durMs,
        durationFormatted: formatSnapshotDuration(durMs),
        indices: Array.isArray(s?.indices) ? s.indices.map(String) : [],
        shardsTotal: typeof s?.shards?.total === 'number' ? s.shards.total : undefined,
        shardsSuccessful:
          typeof s?.shards?.successful === 'number' ? s.shards.successful : undefined,
        shardsFailed: typeof s?.shards?.failed === 'number' ? s.shards.failed : undefined,
        failures: Array.isArray(s?.failures) ? s.failures : undefined,
        raw: s,
      };
    })
    .filter((s: SnapshotEntry) => Boolean(s.snapshot))
    .sort((a: SnapshotEntry, b: SnapshotEntry) => {
      const ta = a.startTimeInMillis ?? 0;
      const tb = b.startTimeInMillis ?? 0;
      if (tb !== ta) return tb - ta;
      return a.snapshot.localeCompare(b.snapshot);
    });
}

export function parseSnapshotStatus(res: any): SnapshotStatusSummary | null {
  const snap = Array.isArray(res?.snapshots) ? res.snapshots[0] : null;
  if (!snap || typeof snap !== 'object') return null;

  const shardsDone = Number(snap?.shards_stats?.done ?? 0);
  const shardsTotal = Number(snap?.shards_stats?.total ?? 0);
  const shardsFailed = Number(snap?.shards_stats?.failed ?? 0);
  const bytesProcessed = Number(snap?.stats?.processed?.size_in_bytes ?? 0);
  const bytesTotal = Number(snap?.stats?.total?.size_in_bytes ?? 0);

  let percent: number | null = null;
  if (bytesTotal > 0) {
    percent = Math.min(100, Math.round((bytesProcessed / bytesTotal) * 100));
  } else if (shardsTotal > 0) {
    percent = Math.min(100, Math.round((shardsDone / shardsTotal) * 100));
  }

  return {
    snapshot: String(snap.snapshot || ''),
    repository: String(snap.repository || ''),
    state: String(snap.state || 'UNKNOWN'),
    shardsDone,
    shardsTotal,
    shardsFailed,
    bytesProcessed,
    bytesTotal,
    percent,
    raw: snap,
  };
}
