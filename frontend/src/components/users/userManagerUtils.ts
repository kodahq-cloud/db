import { ConnectionConfig, WorkbenchTab } from '../../types/domain';
import { quoteRedisArg } from '../../utils/redisQuote';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';

export interface UserManagerProps {
  tab: WorkbenchTab;
  connection: ConnectionConfig | null;
}

export interface DatabaseUser {
  username: string;
  host?: string;
  isLocked?: boolean;
  isRole?: boolean;
  plugin?: string;
  storage?: string;
  defaultRolesAll?: boolean;
  isSuperuser?: boolean;
  isSystem?: boolean;
  canLogin?: boolean;
  canCreateDb?: boolean;
  canCreateRole?: boolean;
  connLimit?: number;
  validUntil?: string;
}

export const MYSQL_OBJECT_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'DROP',
  'ALTER',
  'INDEX',
  'REFERENCES',
  'CREATE VIEW',
  'SHOW VIEW',
  'CREATE ROUTINE',
  'ALTER ROUTINE',
  'EXECUTE',
  'EVENT',
  'TRIGGER',
];

export const MYSQL_ADMIN_PRIVILEGES = [
  'ALL PRIVILEGES',
  'RELOAD',
  'SHUTDOWN',
  'PROCESS',
  'FILE',
  'SHOW DATABASES',
  'SUPER',
  'CREATE TEMPORARY TABLES',
  'LOCK TABLES',
  'REPLICATION SLAVE',
  'REPLICATION CLIENT',
  'CREATE USER',
];

export const POSTGRES_OBJECT_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
];

export const CLICKHOUSE_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'ALTER',
  'CREATE',
  'DROP',
  'TRUNCATE',
  'OPTIMIZE',
  'SHOW',
  'KILL QUERY',
  'ACCESS MANAGEMENT',
  'SYSTEM',
  'dictGet',
  'ALL',
];

export const ORACLE_PRIVILEGES = [
  'CREATE SESSION',
  'CREATE TABLE',
  'CREATE VIEW',
  'CREATE SEQUENCE',
  'CREATE PROCEDURE',
  'CREATE TRIGGER',
  'CONNECT',
  'RESOURCE',
  'DBA',
];

export const ORACLE_SYSTEM_USERS = new Set([
  'SYS',
  'SYSTEM',
  'OUTLN',
  'AUDSYS',
  'DBSNMP',
  'XDB',
  'WMSYS',
  'CTXSYS',
  'MDSYS',
  'ANONYMOUS',
  'SYSRAC',
  'SYSBACKUP',
  'SYSDG',
  'SYSKM',
  'SYS$UMF',
  'GSMADMIN_INTERNAL',
  'ORDDATA',
  'ORDSYS',
  'SI_INFORMTN_SCHEMA',
  'OLAPSYS',
  'LBACSYS',
  'DVSYS',
  'DVF',
  'APPQOSSYS',
  'OJVMSYS',
  'GGSYS',
  'REMOTE_SCHEDULER_AGENT',
  'XS$NULL',
  'DBSFWUSER',
]);

export function isOracleSystemUser(u: Pick<DatabaseUser, 'username' | 'isSystem'>): boolean {
  return Boolean(u.isSystem || ORACLE_SYSTEM_USERS.has(u.username.toUpperCase()));
}

export interface RedisAclDetails {
  flags: string[];
  keys: string[];
  channels: string[];
  commands: string;
  selectors: string[];
  rawLines: string[];
}

export interface RedisAclLogEntry {
  count: number;
  reason: string;
  context: string;
  object: string;
  username: string;
  ageSeconds: string;
  clientInfo: string;
  timestampCreated: string;
}

export function tryParseRedisJson(val: any): any {
  if (typeof val !== 'string') return val;
  const t = val.trim();
  if ((t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'))) {
    try {
      return JSON.parse(t);
    } catch {
      return val;
    }
  }
  return val;
}

export function redisKvToObject(raw: any): Record<string, any> {
  const val = tryParseRedisJson(raw);
  if (Array.isArray(val)) {
    const obj: Record<string, any> = {};
    for (let i = 0; i + 1 < val.length; i += 2) {
      obj[String(val[i])] = val[i + 1];
    }
    return obj;
  }
  if (val && typeof val === 'object') {
    return val as Record<string, any>;
  }
  return {};
}

export function formatRedisAclToken(tok: string): string {
  if (/[\s"'\\\0\r\n\t]/.test(tok)) {
    return quoteRedisArg(tok);
  }
  return tok;
}

export function normalizeRedisPatterns(input: string[] | string | undefined, prefix: '~' | '&', fallback: string): string[] {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
    ? input.split(/[\s,]+/)
    : [];
  const cleaned = rawList
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.startsWith(prefix) || s === 'allkeys' || s === 'allchannels' ? s : `${prefix}${s}`));
  return cleaned.length > 0 ? cleaned : [fallback];
}

export function buildRedisAclSetUserCmd(opts: {
  username: string;
  password?: string;
  active?: boolean;
  keyPatterns?: string[] | string;
  channels?: string[] | string;
  preset?: 'readonly' | 'readwrite' | 'admin' | 'custom';
  commandCategories?: string[];
  blockDangerous?: boolean;
  includeNoPass?: boolean;
  resetKeysAndChannels?: boolean;
}): string {
  const parts: string[] = ['ACL SETUSER', quoteRedisArg(opts.username)];
  parts.push(opts.active === false ? 'off' : 'on');

  if (opts.password) {
    parts.push(quoteRedisArg(`>${opts.password}`));
  } else if (opts.includeNoPass) {
    parts.push('nopass');
  }

  if (opts.resetKeysAndChannels) {
    parts.push('resetkeys');
  }
  const keys = normalizeRedisPatterns(opts.keyPatterns, '~', '~*');
  parts.push(...keys.map(formatRedisAclToken));

  if (opts.resetKeysAndChannels) {
    parts.push('resetchannels');
  }
  const chans = normalizeRedisPatterns(opts.channels, '&', '&*');
  parts.push(...chans.map(formatRedisAclToken));

  let cmds: string[] = [];
  if (opts.commandCategories && opts.commandCategories.length > 0) {
    cmds = [...opts.commandCategories];
  } else if (opts.preset === 'admin') {
    cmds = ['+@all'];
  } else if (opts.preset === 'readonly') {
    cmds = ['+@read', '-@write'];
  } else {
    cmds = ['+@read', '+@write'];
  }

  if (opts.blockDangerous && !cmds.includes('-@dangerous')) {
    cmds.push('-@dangerous');
  }

  parts.push(...cmds.map(formatRedisAclToken));
  return parts.join(' ');
}

export function parseRedisAclGetUserRows(rows: any[][]): RedisAclDetails {
  const rawLines = (rows || [])
    .filter(Boolean)
    .map((r: any) => (Array.isArray(r) ? (r.length >= 2 ? `${r[0]}: ${r[1]}` : String(r[0] ?? '')) : String(r)));

  const kv: Record<string, any> = {};
  const knownKeys = new Set(['flags', 'passwords', 'commands', 'keys', 'channels', 'selectors']);
  const firstCol = String(rows?.[0]?.[0] ?? '').toLowerCase();
  if (knownKeys.has(firstCol)) {
    for (const row of rows || []) {
      if (Array.isArray(row) && row.length >= 2) {
        kv[String(row[0]).toLowerCase()] = row[1];
      }
    }
  } else {
    for (let i = 0; i + 1 < (rows || []).length; i += 2) {
      const k = String(rows[i]?.[1] ?? rows[i]?.[0] ?? '').toLowerCase();
      const v = rows[i + 1]?.[1] ?? rows[i + 1]?.[0];
      if (k) kv[k] = v;
    }
  }

  const parseStrList = (val: any): string[] => {
    const parsed = tryParseRedisJson(val);
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    if (typeof parsed === 'string' && parsed.trim() && parsed.trim() !== '(nil)') {
      return parsed.trim().split(/\s+/).filter(Boolean);
    }
    return [];
  };

  const flags = parseStrList(kv.flags);
  const keys = parseStrList(kv.keys);
  const channels = parseStrList(kv.channels);
  const commands = kv.commands && kv.commands !== '(nil)' ? String(kv.commands) : '';
  const rawSelectors = tryParseRedisJson(kv.selectors);
  const selectors = Array.isArray(rawSelectors)
    ? rawSelectors.map((s: any) => (typeof s === 'string' ? s : JSON.stringify(s)))
    : [];

  return { flags, keys, channels, commands, selectors, rawLines };
}

export function parseRedisAclLogRows(rows: any[][]): RedisAclLogEntry[] {
  if (!Array.isArray(rows)) return [];
  const entries: RedisAclLogEntry[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length === 0) continue;
    const raw = row.length >= 2 ? row[1] : row[0];
    const obj = redisKvToObject(raw);
    if (!obj || Object.keys(obj).length === 0) continue;
    entries.push({
      count: Number(obj.count ?? 1) || 1,
      reason: String(obj.reason ?? ''),
      context: String(obj.context ?? ''),
      object: String(obj.object ?? ''),
      username: String(obj.username ?? ''),
      ageSeconds: obj['age-seconds'] != null ? String(obj['age-seconds']) : '',
      clientInfo: String(obj['client-info'] ?? ''),
      timestampCreated: obj['timestamp-created'] != null ? String(obj['timestamp-created']) : '',
    });
  }
  return entries;
}

export function parseRedisAclListRows(rows: any[][]): DatabaseUser[] {
  return (rows || [])
    .filter(Boolean)
    .map((r: any) => {
      const raw = Array.isArray(r) ? (r.length >= 2 ? r[1] : r[0]) : r;
      const line = String(raw ?? '').trim();
      const match = line.match(/^user\s+(\S+)(?:\s+(.*))?$/);
      const uname = match ? match[1] : (line.split(/\s+/)[1] || line);
      const rest = match ? (match[2] || '') : line;
      const restTokens = rest.split(/\s+/).filter(Boolean);
      const isOff = restTokens.includes('off');
      const isAll = restTokens.includes('+@all') || restTokens.includes('allcommands');
      return {
        username: uname,
        isLocked: isOff,
        canLogin: !isOff,
        isSuperuser: isAll,
        plugin: restTokens.slice(0, 4).join(' '),
      };
    })
    .filter((u) => u.username.length > 0);
}

async function buildPostgresScramVerifier(password: string): Promise<string> {
  const enc = new TextEncoder();
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const iterations = 4096;

  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltedBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    256
  );

  const hmacKey = await crypto.subtle.importKey(
    'raw',
    saltedBits,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const clientKey = await crypto.subtle.sign('HMAC', hmacKey, enc.encode('Client Key'));
  const storedKey = await crypto.subtle.digest('SHA-256', clientKey);
  const serverKey = await crypto.subtle.sign('HMAC', hmacKey, enc.encode('Server Key'));

  const toBase64 = (buf: ArrayBuffer | Uint8Array): string => {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  };

  return `SCRAM-SHA-256$${iterations}:${toBase64(salt)}$${toBase64(storedKey)}:${toBase64(serverKey)}`;
}

export async function buildPostgresPasswordValue(
  connectionId: string,
  database: string,
  schema: string,
  password: string
): Promise<string> {
  try {
    const res = await QueryService.ExecuteQuery({
      executionId: `pg-pw-enc-${Date.now()}`,
      skipHistory: true,
      connectionId,
      database,
      schema,
      sql: 'SHOW password_encryption;',
      limit: 1,
      offset: 0,
    } as any);
    const encMethod = String(res?.rows?.[0]?.[0] ?? '').trim().toLowerCase();
    if (encMethod === 'md5') {
      return password;
    }
  } catch {
    // Default to SCRAM-SHA-256 client-side verifier if SHOW password_encryption fails
  }

  try {
    if (typeof crypto !== 'undefined' && Boolean(crypto.subtle)) {
      return await buildPostgresScramVerifier(password);
    }
  } catch {
    // Fallback if Web Crypto is unavailable
  }
  return password;
}

export async function buildClickHouseSha256AuthClause(password: string): Promise<string> {
  const saltBytes = new Uint8Array(32);
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const data = new TextEncoder().encode(`${password}${saltHex}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashBytes = new Uint8Array(hashBuffer);
  const hashHex = Array.from(hashBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  return ` IDENTIFIED WITH sha256_hash BY '${hashHex}' SALT '${saltHex}'`;
}

export function generateSecurePassword(length = 16): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+-=';
  let pass = '';
  for (let i = 0; i < length; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pass;
}

export const isMySQLLike = (driver?: string) => driver === 'mysql' || driver === 'mariadb';

