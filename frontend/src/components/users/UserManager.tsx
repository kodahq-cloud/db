import React, { useEffect, useState, useMemo } from 'react';
import { getDefaultDatabase, getDefaultSchema } from '../../utils/driverCapabilities';
import {
  Users,
  User,
  UserPlus,
  Shield,
  Key,
  Trash2,
  RefreshCw,
  Search,
  Lock,
  Unlock,
  Check,
  Eye,
  EyeOff,
  Sparkles,
  AlertCircle,
  FileCode,
  X,
} from 'lucide-react';
import { ConnectionConfig, WorkbenchTab, resolveConnectionEnv } from '../../types/domain';
import { MongoUserManagerPanel } from './MongoUserManagerPanel';
import { QueryService, SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { mssqlString, quoteMySqlAccount, quoteMySqlString, quoteSqlIdentifier } from '../../utils/sqlIdentifier';
import {
  buildMssqlCreateUserSql,
  buildMssqlDropLoginSql,
  buildMySqlCreateRoleSql,
  buildMySqlDropRoleSql,
  buildMySqlGrantRoleSql,
  buildMySqlRevokeRoleSql,
  buildMySqlSetDefaultRoleSql,
  buildPgCreateRoleSql,
  buildPgPermissionSql,
  formatMySqlRoleRef,
  MssqlMappedDatabaseUser,
  MySqlLikeDriver,
} from '../../utils/userManagerSql';
import { quoteRedisArg } from '../../utils/redisQuote';
import { alertSuccess, alertError, alertWarning, confirmDialog } from '../../stores/useAlertStore';

interface UserManagerProps {
  tab: WorkbenchTab;
  connection: ConnectionConfig | null;
}

interface DatabaseUser {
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

const MYSQL_OBJECT_PRIVILEGES = [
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

const MYSQL_ADMIN_PRIVILEGES = [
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

const POSTGRES_OBJECT_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
];

const CLICKHOUSE_PRIVILEGES = [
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

const ORACLE_PRIVILEGES = [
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

const ORACLE_SYSTEM_USERS = new Set([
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

function isOracleSystemUser(u: Pick<DatabaseUser, 'username' | 'isSystem'>): boolean {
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

function tryParseRedisJson(val: any): any {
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

function redisKvToObject(raw: any): Record<string, any> {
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

function formatRedisAclToken(tok: string): string {
  if (/[\s"'\\\0\r\n\t]/.test(tok)) {
    return quoteRedisArg(tok);
  }
  return tok;
}

function normalizeRedisPatterns(input: string[] | string | undefined, prefix: '~' | '&', fallback: string): string[] {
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

async function buildPostgresPasswordValue(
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

async function buildClickHouseSha256AuthClause(password: string): Promise<string> {
  const saltBytes = new Uint8Array(32);
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const data = new TextEncoder().encode(`${password}${saltHex}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashBytes = new Uint8Array(hashBuffer);
  const hashHex = Array.from(hashBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  return ` IDENTIFIED WITH sha256_hash BY '${hashHex}' SALT '${saltHex}'`;
}

function generateSecurePassword(length = 16): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+-=';
  let pass = '';
  for (let i = 0; i < length; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pass;
}

const isMySQLLike = (driver?: string) => driver === 'mysql' || driver === 'mariadb';

export const UserManager: React.FC<UserManagerProps> = ({ tab, connection }) => {
  const { treeDatabases } = useConnectionStore();
  const availableDatabases = useMemo(() => {
    if (!connection) return [];
    return treeDatabases[connection.id] || (connection.databaseName ? [connection.databaseName] : []);
  }, [connection, treeDatabases]);

  const [users, setUsers] = useState<DatabaseUser[]>([]);
  const [mysqlRoles, setMysqlRoles] = useState<DatabaseUser[]>([]);
  const [mysqlServerInfo, setMysqlServerInfo] = useState<{ supportsRoles: boolean; flavor?: string } | null>(null);
  const [mysqlActiveTab, setMysqlActiveTab] = useState<'users' | 'roles'>('users');
  const [redisActiveTab, setRedisActiveTab] = useState<'users' | 'acllog'>('users');
  const [redisAclLogs, setRedisAclLogs] = useState<RedisAclLogEntry[]>([]);
  const [redisAclLogLoading, setRedisAclLogLoading] = useState(false);
  const [redisAclLogError, setRedisAclLogError] = useState<string | null>(null);
  const [mssqlDatabases, setMssqlDatabases] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Create MySQL/MariaDB Role Modal State
  const [createRoleModal, setCreateRoleModal] = useState<{
    isOpen: boolean;
    roleName: string;
    roleHost: string;
    isExecuting: boolean;
  }>({
    isOpen: false,
    roleName: '',
    roleHost: '%',
    isExecuting: false,
  });

  // Create User Modal State
  const [createModal, setCreateModal] = useState<{
    isOpen: boolean;
    username: string;
    host: string;
    password: string;
    showPassword: boolean;
    preset: 'readonly' | 'readwrite' | 'admin' | 'custom';
    selectedPrivileges: string[];
    dbScope: string;
    // Postgres specific
    pgSuperuser: boolean;
    pgCreateDb: boolean;
    pgCreateRole: boolean;
    pgCanLogin: boolean;
    pgConnLimit: string;
    pgValidUntil: string;
    pgApplyToFutureTables: boolean;
    // MySQL / MariaDB specific
    mysqlAuthPlugin: string;
    mysqlRequireSsl: boolean;
    mysqlPasswordExpire: boolean;
    mysqlAccountLock: boolean;
    // Oracle specific
    oracleTablespace: string;
    oracleQuota: string;
    // MSSQL specific
    mssqlTargetDb: string;
    // Redis specific
    redisKeyPatterns: string;
    redisChannels: string;
    redisBlockDangerous: boolean;
    isExecuting: boolean;
  }>({
    isOpen: false,
    username: '',
    host: '%',
    password: '',
    showPassword: false,
    preset: 'readwrite',
    selectedPrivileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    dbScope: '*.*',
    pgSuperuser: false,
    pgCreateDb: false,
    pgCreateRole: false,
    pgCanLogin: true,
    pgConnLimit: '-1',
    pgValidUntil: '',
    pgApplyToFutureTables: false,
    mysqlAuthPlugin: '',
    mysqlRequireSsl: false,
    mysqlPasswordExpire: false,
    mysqlAccountLock: false,
    oracleTablespace: 'USERS',
    oracleQuota: 'UNLIMITED',
    mssqlTargetDb: '',
    redisKeyPatterns: '~*',
    redisChannels: '&*',
    redisBlockDangerous: false,
    isExecuting: false,
  });

  // Edit Permissions Modal State
  const [permissionModal, setPermissionModal] = useState<{
    isOpen: boolean;
    user: DatabaseUser | null;
    rawGrants: string[];
    isLoadingGrants: boolean;
    dbScope: string;
    chTableScope: string;
    selectedPrivileges: string[];
    withGrantOption: boolean;
    // Postgres specific
    pgSuperuser: boolean;
    pgCreateDb: boolean;
    pgCreateRole: boolean;
    pgCanLogin: boolean;
    pgConnLimit: string;
    pgValidUntil: string;
    pgApplyToFutureTables: boolean;
    pgTab: 'privileges' | 'memberOf';
    pgMemberOf: string[];
    pgInitialMemberOf: string[];
    pgRoleToAdd: string;
    // MySQL / MariaDB role membership & default role
    mysqlPermTab: 'privileges' | 'roles';
    mysqlAssignedRoles: { name: string; host?: string; isDefault?: boolean }[];
    mysqlRoleToGrant: string;
    mysqlDefaultRoleMode: 'ALL' | 'NONE' | 'SINGLE';
    mysqlDefaultRoleName: string;
    // Redis specific
    redisKeyPatterns: string;
    redisChannels: string;
    redisBlockDangerous: boolean;
    redisAclDetails: RedisAclDetails | null;
    isExecuting: boolean;
  }>({
    isOpen: false,
    user: null,
    rawGrants: [],
    isLoadingGrants: false,
    dbScope: '*.*',
    chTableScope: '',
    selectedPrivileges: [],
    withGrantOption: false,
    pgSuperuser: false,
    pgCreateDb: false,
    pgCreateRole: false,
    pgCanLogin: true,
    pgConnLimit: '-1',
    pgValidUntil: '',
    pgApplyToFutureTables: false,
    pgTab: 'privileges',
    pgMemberOf: [],
    pgInitialMemberOf: [],
    pgRoleToAdd: '',
    mysqlPermTab: 'privileges',
    mysqlAssignedRoles: [],
    mysqlRoleToGrant: '',
    mysqlDefaultRoleMode: 'NONE',
    mysqlDefaultRoleName: '',
    redisKeyPatterns: '~*',
    redisChannels: '&*',
    redisBlockDangerous: false,
    redisAclDetails: null,
    isExecuting: false,
  });

  // Change Password Modal State
  const [passwordModal, setPasswordModal] = useState<{
    isOpen: boolean;
    user: DatabaseUser | null;
    password: string;
    showPassword: boolean;
    isExecuting: boolean;
  }>({
    isOpen: false,
    user: null,
    password: '',
    showPassword: false,
    isExecuting: false,
  });

  // MSSQL Delete Login Modal State
  const [mssqlDeleteModal, setMssqlDeleteModal] = useState<{
    isOpen: boolean;
    user: DatabaseUser | null;
    isLoading: boolean;
    mappedUsers: MssqlMappedDatabaseUser[];
    selectedDatabases: string[];
    activeSessions: {
      sessionId: number;
      hostName: string;
      programName: string;
      status: string;
      dbName: string;
    }[];
    sessionsError: string | null;
    killActiveSessions: boolean;
    isExecuting: boolean;
  }>({
    isOpen: false,
    user: null,
    isLoading: false,
    mappedUsers: [],
    selectedDatabases: [],
    activeSessions: [],
    sessionsError: null,
    killActiveSessions: false,
    isExecuting: false,
  });

  const loadUsers = async () => {
    if (!connection) return;
    if (connection.driver === 'sqlite' || connection.driver === 'mongodb') {
      setUsers([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    const execId = `list-users-${Date.now()}`;
    const targetDb = connection.databaseName || getDefaultDatabase(connection.driver);
    const targetSchema = getDefaultSchema(connection.driver, targetDb || 'main');

    try {
      if (isMySQLLike(connection.driver)) {
        let supportsRoles = false;
        try {
          const info = await SchemaService.GetServerInfo(connection.id);
          supportsRoles = Boolean(info?.supportsRoles);
          setMysqlServerInfo({ supportsRoles, flavor: info?.flavor });
        } catch {
          setMysqlServerInfo(null);
        }

        let res: any = null;
        if (connection.driver === 'mariadb') {
          try {
            res = await QueryService.ExecuteQuery({
              executionId: execId,
              skipHistory: true,
              connectionId: connection.id,
              database: targetDb,
              schema: targetSchema,
              sql: `SELECT User, Host, IF(JSON_VALUE(Priv, '$.account_locked') IN ('1', 'true'), 'Y', 'N') AS account_locked, COALESCE(JSON_VALUE(Priv, '$.plugin'), '') AS plugin FROM mysql.global_priv WHERE COALESCE(JSON_EXTRACT(Priv, '$.is_role'), 0) = 0 ORDER BY User, Host;`,
              limit: 500,
              offset: 0,
            } as any);
          } catch {
            try {
              res = await QueryService.ExecuteQuery({
                executionId: `${execId}-user`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: targetSchema,
                sql: `SELECT User, Host, 'N' AS account_locked, plugin FROM mysql.user ORDER BY User, Host;`,
                limit: 500,
                offset: 0,
              } as any);
            } catch {
              res = await QueryService.ExecuteQuery({
                executionId: `${execId}-fallback`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: targetSchema,
                sql: `SELECT User, Host FROM mysql.user ORDER BY User, Host;`,
                limit: 500,
                offset: 0,
              } as any);
            }
          }

          if (res && res.rows) {
            const parsed: DatabaseUser[] = (res.rows as any[]).filter(Boolean).map((r: any) => ({
              username: String(r[0] ?? ''),
              host: String(r[1] ?? '%'),
              isLocked: r[2] === 'Y',
              plugin: r[3] ? String(r[3]) : undefined,
            }));
            setUsers(parsed);
          }

          if (supportsRoles) {
            try {
              const roleRes = await QueryService.ExecuteQuery({
                executionId: `${execId}-roles`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: targetSchema,
                sql: `SELECT User FROM mysql.global_priv WHERE COALESCE(JSON_EXTRACT(Priv, '$.is_role'), 0) = 1 ORDER BY User;`,
                limit: 500,
                offset: 0,
              } as any);
              const parsedRoles: DatabaseUser[] = ((roleRes?.rows || []) as any[])
                .filter(Boolean)
                .map((r: any) => ({
                  username: String(r[0] ?? ''),
                  isRole: true,
                }))
                .filter((r) => r.username.length > 0);
              setMysqlRoles(parsedRoles);
            } catch {
              try {
                const appRes = await QueryService.ExecuteQuery({
                  executionId: `${execId}-app-roles`,
                  skipHistory: true,
                  connectionId: connection.id,
                  database: targetDb,
                  schema: targetSchema,
                  sql: `SELECT DISTINCT ROLE_NAME FROM information_schema.applicable_roles ORDER BY ROLE_NAME;`,
                  limit: 500,
                  offset: 0,
                } as any);
                const parsedRoles: DatabaseUser[] = ((appRes?.rows || []) as any[])
                  .filter(Boolean)
                  .map((r: any) => ({
                    username: String(r[0] ?? ''),
                    isRole: true,
                  }))
                  .filter((r) => r.username.length > 0);
                setMysqlRoles(parsedRoles);
              } catch {
                setMysqlRoles([]);
              }
            }
          } else {
            setMysqlRoles([]);
          }
        } else {
          const roleKeySet = new Set<string>();
          if (supportsRoles) {
            try {
              const edgeRes = await QueryService.ExecuteQuery({
                executionId: `${execId}-role-edges`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: targetSchema,
                sql: `SELECT DISTINCT FROM_USER, FROM_HOST FROM mysql.role_edges;`,
                limit: 500,
                offset: 0,
              } as any);
              for (const r of (edgeRes?.rows || []) as any[]) {
                if (r && r[0]) {
                  roleKeySet.add(`${String(r[0])}@${String(r[1] ?? '%')}`);
                }
              }
            } catch {
              // Ignore if mysql.role_edges is not readable
            }
          }

          let hasRoleDetectCols = false;
          try {
            res = await QueryService.ExecuteQuery({
              executionId: execId,
              skipHistory: true,
              connectionId: connection.id,
              database: targetDb,
              schema: targetSchema,
              sql: supportsRoles
                ? `SELECT user, host, account_locked, plugin, password_expired, IF(authentication_string = '', 1, 0) FROM mysql.user ORDER BY user, host;`
                : `SELECT user, host, account_locked, plugin FROM mysql.user ORDER BY user, host;`,
              limit: 500,
              offset: 0,
            } as any);
            hasRoleDetectCols = supportsRoles;
          } catch {
            // Fallback if older MySQL without account_locked or plugin
            try {
              res = await QueryService.ExecuteQuery({
                executionId: `${execId}-fallback`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: targetSchema,
                sql: `SELECT user, host FROM mysql.user ORDER BY user, host;`,
                limit: 500,
                offset: 0,
              } as any);
            } catch {
              res = await QueryService.ExecuteQuery({
                executionId: `${execId}-self`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: targetSchema,
                sql: `SELECT SUBSTRING_INDEX(CURRENT_USER(), '@', 1), SUBSTRING_INDEX(CURRENT_USER(), '@', -1);`,
                limit: 1,
                offset: 0,
              } as any);
              setErrorMessage('Limited view: SELECT privilege on mysql.* is required to list all users.');
            }
          }

          if (res && res.rows) {
            const parsedUsers: DatabaseUser[] = [];
            const parsedRoles: DatabaseUser[] = [];
            for (const r of (res.rows as any[]).filter(Boolean)) {
              const uname = String(r[0] ?? '');
              const host = String(r[1] ?? '%');
              const isLocked = r[2] === 'Y';
              const plugin = r[3] ? String(r[3]) : undefined;
              const isRoleAccount =
                supportsRoles &&
                (roleKeySet.has(`${uname}@${host}`) ||
                  (hasRoleDetectCols && isLocked && r[4] === 'Y' && Number(r[5]) === 1));
              if (isRoleAccount) {
                parsedRoles.push({ username: uname, host, isLocked, plugin, isRole: true });
              } else {
                parsedUsers.push({ username: uname, host, isLocked, plugin, isRole: false });
              }
            }
            setUsers(parsedUsers);
            setMysqlRoles(parsedRoles);
          }
        }
      } else if (connection.driver === 'postgres') {
        setMysqlRoles([]);
        setMysqlServerInfo(null);
        const res = await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql: `SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolconnlimit, rolvaliduntil::text FROM pg_roles ORDER BY rolname;`,
          limit: 500,
          offset: 0,
        } as any);

        if (res && res.rows) {
          const parsed: DatabaseUser[] = (res.rows as any[]).filter(Boolean).map((r: any) => ({
            username: String(r[0] ?? ''),
            isSuperuser: !!r[1],
            canCreateRole: !!r[3],
            canCreateDb: !!r[4],
            canLogin: !!r[5],
            connLimit: typeof r[6] === 'number' ? r[6] : undefined,
            validUntil: r[7] ? String(r[7]) : undefined,
          }));
          setUsers(parsed);
        }
      } else if (connection.driver === 'mssql') {
        const res = await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql: `SELECT name, type_desc, is_disabled FROM sys.server_principals WHERE type IN ('S','U','G') AND name NOT LIKE '##%' ORDER BY name;`,
          limit: 500,
          offset: 0,
        } as any);

        if (res && res.rows) {
          const parsed: DatabaseUser[] = (res.rows as any[]).filter(Boolean).map((r: any) => ({
            username: String(r[0] ?? ''),
            plugin: r[1] ? String(r[1]) : 'SQL_LOGIN',
            isLocked: Boolean(r[2]),
            canLogin: !Boolean(r[2]),
          }));
          setUsers(parsed);
        }
      } else if (connection.driver === 'clickhouse') {
        const res = await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql: `SELECT name, toString(auth_type), storage, default_roles_all FROM system.users ORDER BY name;`,
          limit: 500,
          offset: 0,
        } as any);

        if (res && res.rows) {
          const parsed: DatabaseUser[] = (res.rows as any[]).filter(Boolean).map((r: any) => ({
            username: String(r[0] ?? ''),
            plugin: r[1] ? String(r[1]) : undefined,
            storage: r[2] ? String(r[2]) : undefined,
            defaultRolesAll: Boolean(r[3]),
            canLogin: true,
          }));
          setUsers(parsed);
        }
      } else if (connection.driver === 'oracle') {
        let res: any = null;
        let hasMaintainedCol = true;
        try {
          res = await QueryService.ExecuteQuery({
            executionId: execId,
            skipHistory: true,
            connectionId: connection.id,
            database: targetDb,
            schema: targetSchema,
            sql: `SELECT USERNAME, ACCOUNT_STATUS, ORACLE_MAINTAINED FROM DBA_USERS ORDER BY USERNAME`,
            limit: 500,
            offset: 0,
          } as any);
        } catch {
          hasMaintainedCol = false;
          try {
            res = await QueryService.ExecuteQuery({
              executionId: `${execId}-dba`,
              skipHistory: true,
              connectionId: connection.id,
              database: targetDb,
              schema: targetSchema,
              sql: `SELECT USERNAME, ACCOUNT_STATUS FROM DBA_USERS ORDER BY USERNAME`,
              limit: 500,
              offset: 0,
            } as any);
          } catch {
            res = await QueryService.ExecuteQuery({
              executionId: `${execId}-all`,
              skipHistory: true,
              connectionId: connection.id,
              database: targetDb,
              schema: targetSchema,
              sql: `SELECT USERNAME, 'OPEN' FROM ALL_USERS ORDER BY USERNAME`,
              limit: 500,
              offset: 0,
            } as any);
          }
        }

        if (res && res.rows) {
          const parsed: DatabaseUser[] = (res.rows as any[]).filter(Boolean).map((r: any) => {
            const uname = String(r[0] ?? '');
            const status = String(r[1] ?? 'OPEN');
            const oracleMaintained = hasMaintainedCol ? String(r[2] ?? '').toUpperCase() === 'Y' : false;
            const locked = status.toUpperCase().includes('LOCKED');
            return {
              username: uname,
              plugin: status,
              isLocked: locked,
              canLogin: !locked,
              isSystem: isOracleSystemUser({ username: uname, isSystem: oracleMaintained }),
            };
          });
          setUsers(parsed);
        }
      } else if (connection.driver === 'redis') {
        const res = await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql: `ACL LIST`,
          limit: 500,
          offset: 0,
        } as any);

        if (res && res.rows) {
          setUsers(parseRedisAclListRows(res.rows as any[][]));
        }
      }
    } catch (err: any) {
      console.error('Failed to list database users:', err);
      setErrorMessage(err?.message || String(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, [connection?.id]);

  const loadRedisAclLogs = async () => {
    if (!connection || connection.driver !== 'redis') return;
    setRedisAclLogLoading(true);
    setRedisAclLogError(null);
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: `redis-acllog-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: 'db0',
        schema: 'db0',
        sql: 'ACL LOG 50',
        limit: 100,
        offset: 0,
      } as any);
      if (res?.error) {
        setRedisAclLogError(res.error);
        setRedisAclLogs([]);
        return;
      }
      setRedisAclLogs(parseRedisAclLogRows((res?.rows || []) as any[][]));
    } catch (err: any) {
      setRedisAclLogError(err?.message || 'Failed to load Redis ACL LOG');
    } finally {
      setRedisAclLogLoading(false);
    }
  };

  const handleResetRedisAclLog = async () => {
    if (!connection || connection.driver !== 'redis') return;
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: `redis-acllog-reset-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: 'db0',
        schema: 'db0',
        sql: 'ACL LOG RESET',
        limit: 10,
        offset: 0,
      } as any);
      if (res?.error) {
        alertError(res.error, 'Failed to Reset ACL Log');
        return;
      }
      alertSuccess('Redis ACL security log cleared.');
      await loadRedisAclLogs();
    } catch (err: any) {
      alertError(err?.message || 'Failed to reset Redis ACL LOG');
    }
  };

  // Open Create User Modal
  const handleOpenCreateModal = () => {
    const generated = generateSecurePassword(14);
    const defaultMssqlDb =
      connection?.driver === 'mssql'
        ? connection.databaseName && connection.databaseName.toLowerCase() !== 'master'
          ? connection.databaseName
          : (mssqlDatabases.length > 0 ? mssqlDatabases : availableDatabases).find(
              (db) => !['master', 'tempdb', 'model', 'msdb'].includes(db.toLowerCase())
            ) ||
            connection.databaseName ||
            availableDatabases[0] ||
            'master'
        : '';

    setCreateModal({
      isOpen: true,
      username: '',
      host: '%',
      password: generated,
      showPassword: false,
      preset: 'readwrite',
      selectedPrivileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      dbScope: '*.*',
      pgSuperuser: false,
      pgCreateDb: false,
      pgCreateRole: false,
      pgCanLogin: true,
      pgConnLimit: '-1',
      pgValidUntil: '',
      pgApplyToFutureTables: false,
      mysqlAuthPlugin: '',
      mysqlRequireSsl: false,
      mysqlPasswordExpire: false,
      mysqlAccountLock: false,
      oracleTablespace: 'USERS',
      oracleQuota: 'UNLIMITED',
      mssqlTargetDb: defaultMssqlDb,
      redisKeyPatterns: '~*',
      redisChannels: '&*',
      redisBlockDangerous: false,
      isExecuting: false,
    });

    if (connection?.driver === 'mssql') {
      SchemaService.GetDatabases(connection.id)
        .then((dbs) => {
          const list = (dbs || []).filter(Boolean);
          if (list.length > 0) {
            setMssqlDatabases(list);
            setCreateModal((prev) => {
              if (prev.mssqlTargetDb && list.includes(prev.mssqlTargetDb)) {
                return prev;
              }
              const preferred =
                list.find((db) => !['master', 'tempdb', 'model', 'msdb'].includes(db.toLowerCase())) ||
                list[0];
              return { ...prev, mssqlTargetDb: preferred };
            });
          }
        })
        .catch(() => {
          // Fall back to availableDatabases from connection store
        });
    }
  };

  // Preset Selection for Create Modal
  const handleSelectCreatePreset = (preset: 'readonly' | 'readwrite' | 'admin' | 'custom') => {
    let privs: string[] = [];
    if (preset === 'readonly') privs = ['SELECT'];
    else if (preset === 'readwrite') privs = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
    else if (preset === 'admin') privs = ['ALL PRIVILEGES'];
    setCreateModal((prev) => ({
      ...prev,
      preset,
      selectedPrivileges: privs,
      ...(connection?.driver === 'postgres'
        ? {
            pgSuperuser: preset === 'admin',
            pgCreateDb: preset === 'admin',
            pgCreateRole: preset === 'admin',
            pgCanLogin: true,
          }
        : {}),
      ...(connection?.driver === 'oracle'
        ? {
            oracleQuota: preset === 'readonly' ? 'NONE' : 'UNLIMITED',
          }
        : {}),
    }));
  };

  // Submit Create User
  const handleConfirmCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection) return;

    const uname = createModal.username.trim();
    if (!uname) {
      alertWarning('Please enter a username.');
      return;
    }

    setCreateModal((prev) => ({ ...prev, isExecuting: true }));
    const execId = `create-user-${Date.now()}`;
    const targetDb = connection.databaseName || getDefaultDatabase(connection.driver);
    const targetSchema = getDefaultSchema(connection.driver, targetDb || 'main');

    try {
      if (isMySQLLike(connection.driver)) {
        const host = createModal.host.trim() || '%';
        const pass = createModal.password;
        const account = quoteMySqlAccount(uname, host);
        const plugin = createModal.mysqlAuthPlugin.trim();
        let authClause = '';
        if (plugin) {
          if (connection.driver === 'mariadb') {
            authClause =
              plugin === 'unix_socket' || !pass
                ? ` IDENTIFIED VIA ${plugin}`
                : ` IDENTIFIED VIA ${plugin} USING PASSWORD(${quoteMySqlString(pass)})`;
          } else {
            authClause = pass
              ? ` IDENTIFIED WITH ${plugin} BY ${quoteMySqlString(pass)}`
              : ` IDENTIFIED WITH ${plugin}`;
          }
        } else if (pass) {
          authClause = ` IDENTIFIED BY ${quoteMySqlString(pass)}`;
        }
        const extraOpts = [
          createModal.mysqlRequireSsl ? 'REQUIRE SSL' : '',
          createModal.mysqlPasswordExpire ? 'PASSWORD EXPIRE' : '',
          createModal.mysqlAccountLock ? 'ACCOUNT LOCK' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const createSql = `CREATE USER ${account}${authClause}${extraOpts ? ` ${extraOpts}` : ''};`;

        let grantSql = '';
        if (createModal.selectedPrivileges.length > 0) {
          const privsStr = createModal.selectedPrivileges.includes('ALL PRIVILEGES')
            ? 'ALL PRIVILEGES'
            : createModal.selectedPrivileges.join(', ');
          const scope = createModal.dbScope === '*.*' ? '*.*' : `${quoteSqlIdentifier('mysql', createModal.dbScope)}.*`;
          grantSql = `GRANT ${privsStr} ON ${scope} TO ${account};`;
        }

        const fullSql = `${createSql} ${grantSql}`;

        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql: fullSql,
          limit: 10,
          offset: 0,
        } as any);

        alertSuccess(`User '${uname}'@'${host}' created successfully.`, 'User Created');
      } else if (connection.driver === 'postgres') {
        let passClause = '';
        if (createModal.password) {
          const safePgPassword = await buildPostgresPasswordValue(
            connection.id,
            targetDb,
            targetSchema,
            createModal.password
          );
          passClause = ` PASSWORD '${safePgPassword.replace(/'/g, "''")}'`;
        }
        const parsedConnLimit =
          createModal.pgConnLimit.trim() !== '' && !Number.isNaN(Number(createModal.pgConnLimit))
            ? Number(createModal.pgConnLimit)
            : undefined;
        const fullSql = buildPgCreateRoleSql({
          username: uname,
          schema: targetSchema,
          passwordClause: passClause,
          canLogin: createModal.pgCanLogin,
          superuser: createModal.pgSuperuser,
          createDb: createModal.pgCreateDb,
          createRole: createModal.pgCreateRole,
          connLimit: parsedConnLimit,
          validUntil: createModal.pgValidUntil.trim() || undefined,
          selectedPrivileges: createModal.selectedPrivileges,
          applyToFutureTables: createModal.pgApplyToFutureTables,
        });

        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql: fullSql,
          limit: 10,
          offset: 0,
        } as any);

        alertSuccess(`Role/User "${uname}" created successfully.`, 'User Created');
      } else if (connection.driver === 'oracle') {
        const orclUser = quoteSqlIdentifier('oracle', uname);
        const safePass = createModal.password.replace(/"/g, '""');
        const tsName = createModal.oracleTablespace.trim() || 'USERS';
        const tsIdent = quoteSqlIdentifier('oracle', tsName);
        const quotaVal = (createModal.oracleQuota || '').trim().toUpperCase();
        const validQuota = quotaVal === 'UNLIMITED' || /^\d+[KMGTP]?$/.test(quotaVal) ? quotaVal : '';
        const tablespaceClause = ` DEFAULT TABLESPACE ${tsIdent}`;
        const quotaClause = validQuota ? ` QUOTA ${validQuota} ON ${tsIdent}` : '';
        const createSql = `CREATE USER ${orclUser} IDENTIFIED BY "${safePass}"${tablespaceClause}${quotaClause}`;
        const grantSql =
          createModal.preset === 'admin'
            ? `GRANT CONNECT, RESOURCE, DBA TO ${orclUser}`
            : createModal.preset === 'readwrite'
            ? `GRANT CREATE SESSION, CREATE TABLE, CREATE VIEW, CREATE SEQUENCE, CREATE PROCEDURE TO ${orclUser}`
            : `GRANT CREATE SESSION TO ${orclUser}`;

        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: '',
          sql: createSql,
          limit: 10,
          offset: 0,
        } as any);

        await QueryService.ExecuteQuery({
          executionId: `${execId}-grant`,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: '',
          sql: grantSql,
          limit: 10,
          offset: 0,
        } as any);

        alertSuccess(`Oracle user "${uname}" created successfully.`, 'User Created');
      } else if (connection.driver === 'mssql') {
        const mssqlTargetDb = createModal.mssqlTargetDb || targetDb || 'master';
        const fullSql = buildMssqlCreateUserSql(
          uname,
          createModal.password,
          mssqlTargetDb,
          createModal.preset
        );
        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: 'dbo',
          sql: fullSql,
          limit: 10,
          offset: 0,
        } as any);
        alertSuccess(
          `SQL Server login/user [${uname}] created in [${mssqlTargetDb}] successfully.`,
          'User Created'
        );
      } else if (connection.driver === 'clickhouse') {
        const chUser = quoteSqlIdentifier('clickhouse', uname);
        const passClause = createModal.password ? await buildClickHouseSha256AuthClause(createModal.password) : '';
        let fullSql = `CREATE USER IF NOT EXISTS ${chUser}${passClause};`;
        if (createModal.preset === 'admin') {
          fullSql += ` GRANT ALL ON *.* TO ${chUser} WITH GRANT OPTION;`;
        } else if (createModal.preset === 'readonly') {
          fullSql += ` GRANT SELECT ON *.* TO ${chUser};`;
        } else {
          fullSql += ` GRANT SELECT, INSERT, ALTER ON *.* TO ${chUser};`;
        }
        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: 'default',
          sql: fullSql,
          limit: 10,
          offset: 0,
        } as any);
        alertSuccess(`ClickHouse user "${uname}" created successfully.`, 'User Created');
      } else if (connection.driver === 'redis') {
        if (!uname || /[\s\0]/.test(uname)) {
          alertError('Redis ACL username cannot be empty or contain whitespace or null bytes.', 'Invalid Username');
          setCreateModal((prev) => ({ ...prev, isExecuting: false }));
          return;
        }
        const fullSql = buildRedisAclSetUserCmd({
          username: uname,
          password: createModal.password || undefined,
          active: true,
          keyPatterns: createModal.redisKeyPatterns,
          channels: createModal.redisChannels,
          preset: createModal.preset,
          blockDangerous: createModal.redisBlockDangerous,
          includeNoPass: true,
        });
        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: 'db0',
          schema: 'db0',
          sql: fullSql,
          limit: 10,
          offset: 0,
        } as any);
        alertSuccess(`Redis ACL user "${uname}" created successfully.`, 'User Created');
      }

      setCreateModal((prev) => ({ ...prev, isOpen: false, isExecuting: false }));
      await loadUsers();
    } catch (err: any) {
      setCreateModal((prev) => ({ ...prev, isExecuting: false }));
      alertError(err?.message || String(err), 'Failed to Create User');
    }
  };

  // Open Permission Modal
  const handleOpenPermissionModal = async (u: DatabaseUser) => {
    if (!connection) return;
    if (connection.driver === 'clickhouse' && u.storage?.toLowerCase().includes('xml')) {
      alertWarning(
        `User "${u.username}" is defined in users.xml (read-only storage) and cannot be modified via SQL.`,
        'Read-Only User'
      );
      return;
    }
    if (connection.driver === 'oracle' && isOracleSystemUser(u)) {
      alertWarning(
        `Oracle system account "${u.username}" is protected and cannot have its privileges modified here.`,
        'System User Protected'
      );
      return;
    }

    setPermissionModal({
      isOpen: true,
      user: u,
      rawGrants: [],
      isLoadingGrants: true,
      dbScope: '*.*',
      chTableScope: '',
      selectedPrivileges: [],
      withGrantOption: false,
      pgSuperuser: !!u.isSuperuser,
      pgCreateDb: !!u.canCreateDb,
      pgCreateRole: !!u.canCreateRole,
      pgCanLogin: u.canLogin !== false,
      pgConnLimit: u.connLimit !== undefined ? String(u.connLimit) : '-1',
      pgValidUntil: u.validUntil || '',
      pgApplyToFutureTables: false,
      pgTab: 'privileges',
      pgMemberOf: [],
      pgInitialMemberOf: [],
      pgRoleToAdd: '',
      mysqlPermTab: 'privileges',
      mysqlAssignedRoles: [],
      mysqlRoleToGrant: '',
      mysqlDefaultRoleMode: 'NONE',
      mysqlDefaultRoleName: '',
      redisKeyPatterns: '~*',
      redisChannels: '&*',
      redisBlockDangerous: false,
      redisAclDetails: null,
      isExecuting: false,
    });

    if (isMySQLLike(connection.driver)) {
      try {
        const driver = connection.driver as MySqlLikeDriver;
        const host = u.host || '%';
        const targetDb = connection.databaseName || '';
        const targetRef = u.isRole
          ? formatMySqlRoleRef(driver, u.username, u.host)
          : quoteMySqlAccount(u.username, host);
        const res = await QueryService.ExecuteQuery({
          executionId: `grants-${Date.now()}`,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: 'main',
          sql: `SHOW GRANTS FOR ${targetRef};`,
          limit: 100,
          offset: 0,
        } as any);

        const grants = ((res?.rows || []) as any[]).filter(Boolean).map((r: any) => String(r[0] ?? ''));
        const hasAll = grants.some((g) => g.toUpperCase().includes('ALL PRIVILEGES'));
        const detectedPrivs: string[] = [];

        if (hasAll) {
          detectedPrivs.push('ALL PRIVILEGES');
        } else {
          [...MYSQL_OBJECT_PRIVILEGES, ...MYSQL_ADMIN_PRIVILEGES].forEach((p) => {
            if (p !== 'ALL PRIVILEGES' && grants.some((g) => g.toUpperCase().includes(p))) {
              detectedPrivs.push(p);
            }
          });
        }

        const withGrant = grants.some((g) => g.toUpperCase().includes('WITH GRANT OPTION'));

        let assignedRoles: { name: string; host?: string; isDefault?: boolean }[] = [];
        let defaultMode: 'ALL' | 'NONE' | 'SINGLE' = 'NONE';
        let defaultRoleName = '';

        if (!u.isRole && mysqlServerInfo?.supportsRoles) {
          if (driver === 'mariadb') {
            try {
              const mapRes = await QueryService.ExecuteQuery({
                executionId: `mariadb-roles-map-${Date.now()}`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: 'main',
                sql: `SELECT Role FROM mysql.roles_mapping WHERE User = '${u.username.replace(/'/g, "''")}' AND Host = '${host.replace(/'/g, "''")}' ORDER BY Role;`,
                limit: 100,
                offset: 0,
              } as any);
              assignedRoles = ((mapRes?.rows || []) as any[])
                .filter(Boolean)
                .map((r: any) => ({ name: String(r[0] ?? '') }))
                .filter((r) => r.name.length > 0);
            } catch {
              try {
                const appRes = await QueryService.ExecuteQuery({
                  executionId: `mariadb-app-roles-${Date.now()}`,
                  skipHistory: true,
                  connectionId: connection.id,
                  database: targetDb,
                  schema: 'main',
                  sql: `SELECT ROLE_NAME, IS_DEFAULT FROM information_schema.applicable_roles WHERE GRANTEE = '''${u.username.replace(/'/g, "''")}''@''${host.replace(/'/g, "''")}''';`,
                  limit: 100,
                  offset: 0,
                } as any);
                assignedRoles = ((appRes?.rows || []) as any[])
                  .filter(Boolean)
                  .map((r: any) => ({
                    name: String(r[0] ?? ''),
                    isDefault: String(r[1] ?? '').toUpperCase() === 'YES',
                  }))
                  .filter((r) => r.name.length > 0);
              } catch {
                // Fallback: parse SHOW GRANTS
              }
            }

            try {
              const defRes = await QueryService.ExecuteQuery({
                executionId: `mariadb-def-role-${Date.now()}`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: 'main',
                sql: `SELECT COALESCE(JSON_VALUE(Priv, '$.default_role'), '') FROM mysql.global_priv WHERE User = '${u.username.replace(/'/g, "''")}' AND Host = '${host.replace(/'/g, "''")}';`,
                limit: 1,
                offset: 0,
              } as any);
              const defVal = String(defRes?.rows?.[0]?.[0] ?? '').trim();
              if (defVal) {
                defaultMode = 'SINGLE';
                defaultRoleName = defVal;
                assignedRoles = assignedRoles.map((r) => ({
                  ...r,
                  isDefault: r.name === defVal,
                }));
              }
            } catch {
              const defFromApp = assignedRoles.find((r) => r.isDefault);
              if (defFromApp) {
                defaultMode = 'SINGLE';
                defaultRoleName = defFromApp.name;
              }
            }
          } else {
            try {
              const edgeRes = await QueryService.ExecuteQuery({
                executionId: `mysql-role-edges-${Date.now()}`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: 'main',
                sql: `SELECT FROM_USER, FROM_HOST FROM mysql.role_edges WHERE TO_USER = '${u.username.replace(/'/g, "''")}' AND TO_HOST = '${host.replace(/'/g, "''")}' ORDER BY FROM_USER;`,
                limit: 100,
                offset: 0,
              } as any);
              assignedRoles = ((edgeRes?.rows || []) as any[])
                .filter(Boolean)
                .map((r: any) => ({ name: String(r[0] ?? ''), host: String(r[1] ?? '%') }))
                .filter((r) => r.name.length > 0);
            } catch {
              // Fallback: parse GRANT `role`@`host` TO `user`@`host` from SHOW GRANTS
              for (const g of grants) {
                const m = g.match(/^GRANT\s+`([^`]+)`(?:@`([^`]+)`)?\s+TO\s+/i);
                if (m && m[1]) {
                  assignedRoles.push({ name: m[1], host: m[2] || '%' });
                }
              }
            }

            try {
              const defRes = await QueryService.ExecuteQuery({
                executionId: `mysql-def-roles-${Date.now()}`,
                skipHistory: true,
                connectionId: connection.id,
                database: targetDb,
                schema: 'main',
                sql: `SELECT DEFAULT_ROLE_USER, DEFAULT_ROLE_HOST FROM mysql.default_roles WHERE USER = '${u.username.replace(/'/g, "''")}' AND HOST = '${host.replace(/'/g, "''")}';`,
                limit: 100,
                offset: 0,
              } as any);
              const defRows = ((defRes?.rows || []) as any[]).filter(Boolean);
              if (defRows.length > 0) {
                const defSet = new Set(defRows.map((r: any) => `${String(r[0] ?? '')}@${String(r[1] ?? '%')}`));
                assignedRoles = assignedRoles.map((r) => ({
                  ...r,
                  isDefault: defSet.has(`${r.name}@${r.host || '%'}`),
                }));
                if (assignedRoles.length > 0 && assignedRoles.every((r) => r.isDefault)) {
                  defaultMode = 'ALL';
                } else {
                  defaultMode = 'SINGLE';
                  defaultRoleName = String(defRows[0][0] ?? '');
                }
              }
            } catch {
              // Ignore if mysql.default_roles is not accessible
            }
          }
        }

        setPermissionModal((prev) => ({
          ...prev,
          rawGrants: grants,
          selectedPrivileges: detectedPrivs,
          withGrantOption: withGrant,
          mysqlAssignedRoles: assignedRoles,
          mysqlDefaultRoleMode: defaultMode,
          mysqlDefaultRoleName: defaultRoleName,
          isLoadingGrants: false,
        }));
      } catch (err: any) {
        console.warn('Could not load raw grants:', err);
        setPermissionModal((prev) => ({ ...prev, isLoadingGrants: false }));
      }
    } else if (connection.driver === 'postgres') {
      try {
        const targetDb = connection.databaseName || 'postgres';
        const escapedUser = u.username.replace(/'/g, "''");
        const [grantsRes, membersRes] = await Promise.allSettled([
          QueryService.ExecuteQuery({
            executionId: `grants-${Date.now()}`,
            skipHistory: true,
            connectionId: connection.id,
            database: targetDb,
            schema: 'public',
            sql: `SELECT DISTINCT privilege_type FROM information_schema.role_table_grants WHERE grantee = '${escapedUser}';`,
            limit: 100,
            offset: 0,
          } as any),
          QueryService.ExecuteQuery({
            executionId: `pg-members-${Date.now()}`,
            skipHistory: true,
            connectionId: connection.id,
            database: targetDb,
            schema: 'public',
            sql: `SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = '${escapedUser}') ORDER BY r.rolname;`,
            limit: 200,
            offset: 0,
          } as any),
        ]);

        const privs =
          grantsRes.status === 'fulfilled'
            ? ((grantsRes.value?.rows || []) as any[]).filter(Boolean).map((r: any) => String(r[0] ?? '').toUpperCase())
            : [];
        const detectedPrivs = privs.filter((p) => POSTGRES_OBJECT_PRIVILEGES.includes(p));
        const memberRoles =
          membersRes.status === 'fulfilled'
            ? ((membersRes.value?.rows || []) as any[])
                .filter(Boolean)
                .map((r: any) => String(r[0] ?? ''))
                .filter(Boolean)
            : [];

        setPermissionModal((prev) => ({
          ...prev,
          rawGrants: privs.map((p) => `TABLE: ${p}`),
          selectedPrivileges: detectedPrivs,
          pgMemberOf: memberRoles,
          pgInitialMemberOf: memberRoles,
          isLoadingGrants: false,
        }));
      } catch (err: any) {
        console.warn('Could not load PostgreSQL grants:', err);
        setPermissionModal((prev) => ({ ...prev, isLoadingGrants: false }));
      }
    } else if (connection.driver === 'clickhouse') {
      try {
        const targetDb = connection.databaseName || 'default';
        const res = await QueryService.ExecuteQuery({
          executionId: `grants-${Date.now()}`,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: 'default',
          sql: `SHOW GRANTS FOR ${quoteSqlIdentifier('clickhouse', u.username)};`,
          limit: 100,
          offset: 0,
        } as any);

        const grants = ((res?.rows || []) as any[]).filter(Boolean).map((r: any) => String(r[0] ?? ''));
        const upperGrants = grants.map((g) => g.toUpperCase());
        const hasAll = upperGrants.some((g) => /\bGRANT\s+ALL(\s+PRIVILEGES)?\s+ON\b/.test(g));
        const detectedPrivs: string[] = [];

        if (hasAll) {
          detectedPrivs.push('ALL');
        } else {
          CLICKHOUSE_PRIVILEGES.forEach((p) => {
            if (p !== 'ALL') {
              const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const re = new RegExp(`\\b${escaped}\\b`, 'i');
              if (grants.some((g) => re.test(g))) {
                detectedPrivs.push(p);
              }
            }
          });
        }

        const withGrant = upperGrants.some((g) => g.includes('WITH GRANT OPTION'));

        setPermissionModal((prev) => ({
          ...prev,
          rawGrants: grants,
          selectedPrivileges: detectedPrivs,
          withGrantOption: withGrant,
          isLoadingGrants: false,
        }));
      } catch (err: any) {
        console.warn('Could not load ClickHouse grants:', err);
        setPermissionModal((prev) => ({ ...prev, isLoadingGrants: false }));
      }
    } else if (connection.driver === 'oracle') {
      try {
        const safeOrclUser = u.username.replace(/'/g, "''");
        const [sysRes, roleRes] = await Promise.allSettled([
          QueryService.ExecuteQuery({
            executionId: `orcl-sys-${Date.now()}`,
            skipHistory: true,
            connectionId: connection.id,
            database: connection.databaseName || '',
            schema: '',
            sql: `SELECT PRIVILEGE FROM DBA_SYS_PRIVS WHERE GRANTEE = '${safeOrclUser}'`,
            limit: 200,
            offset: 0,
          } as any),
          QueryService.ExecuteQuery({
            executionId: `orcl-role-${Date.now()}`,
            skipHistory: true,
            connectionId: connection.id,
            database: connection.databaseName || '',
            schema: '',
            sql: `SELECT GRANTED_ROLE FROM DBA_ROLE_PRIVS WHERE GRANTEE = '${safeOrclUser}'`,
            limit: 200,
            offset: 0,
          } as any),
        ]);

        const sysPrivs =
          sysRes.status === 'fulfilled'
            ? ((sysRes.value?.rows || []) as any[]).filter(Boolean).map((r: any) => String(r[0] ?? '').toUpperCase())
            : [];
        const roles =
          roleRes.status === 'fulfilled'
            ? ((roleRes.value?.rows || []) as any[]).filter(Boolean).map((r: any) => String(r[0] ?? '').toUpperCase())
            : [];

        const allGrants = Array.from(new Set([...sysPrivs, ...roles].filter(Boolean)));
        const detectedPrivs = allGrants.filter((p) => ORACLE_PRIVILEGES.includes(p));

        setPermissionModal((prev) => ({
          ...prev,
          rawGrants: allGrants,
          selectedPrivileges: detectedPrivs,
          isLoadingGrants: false,
        }));
      } catch (err: any) {
        console.warn('Could not load Oracle privileges:', err);
        setPermissionModal((prev) => ({ ...prev, isLoadingGrants: false }));
      }
    } else if (connection.driver === 'redis') {
      try {
        const res = await QueryService.ExecuteQuery({
          executionId: `redis-acl-${Date.now()}`,
          skipHistory: true,
          connectionId: connection.id,
          database: 'db0',
          schema: 'db0',
          sql: `ACL GETUSER ${quoteRedisArg(u.username)}`,
          limit: 100,
          offset: 0,
        } as any);
        const details = parseRedisAclGetUserRows((res?.rows || []) as any[][]);
        const cmdStr = details.commands || details.rawLines.join(' ');
        const detectedPrivs: string[] = [];
        if (u.isSuperuser || /\+@all\b/i.test(cmdStr) || details.flags.includes('allcommands')) {
          detectedPrivs.push('+@all');
        } else {
          if (/\+@read\b/i.test(cmdStr)) detectedPrivs.push('+@read');
          if (/\+@write\b/i.test(cmdStr)) detectedPrivs.push('+@write');
        }
        if (/\+@pubsub\b/i.test(cmdStr)) detectedPrivs.push('+@pubsub');
        if (/\+@scripting\b/i.test(cmdStr)) detectedPrivs.push('+@scripting');
        if (/\+@connection\b/i.test(cmdStr)) detectedPrivs.push('+@connection');

        const isDangerousBlocked = /-\@dangerous\b/i.test(cmdStr);
        const keyStr = details.keys.length > 0 ? details.keys.join(' ') : '~*';
        const chanStr = details.channels.length > 0 ? details.channels.join(' ') : '&*';
        const isActive = details.flags.length > 0 ? !details.flags.includes('off') : !u.isLocked;

        setPermissionModal((prev) => ({
          ...prev,
          rawGrants: details.rawLines,
          selectedPrivileges: detectedPrivs,
          pgCanLogin: isActive,
          redisKeyPatterns: keyStr,
          redisChannels: chanStr,
          redisBlockDangerous: isDangerousBlocked,
          redisAclDetails: details,
          isLoadingGrants: false,
        }));
      } catch (err: any) {
        console.warn('Could not load Redis ACL details:', err);
        setPermissionModal((prev) => ({ ...prev, isLoadingGrants: false }));
      }
    } else {
      setPermissionModal((prev) => ({ ...prev, isLoadingGrants: false }));
    }
  };

  // Toggle privilege checkbox in permission modal
  const handleTogglePrivilege = (priv: string) => {
    setPermissionModal((prev) => {
      const current = prev.selectedPrivileges;
      if (priv === 'ALL PRIVILEGES' || priv === 'ALL') {
        return {
          ...prev,
          selectedPrivileges: current.includes(priv) ? [] : [priv],
        };
      }
      const withoutAll = current.filter((p) => p !== 'ALL PRIVILEGES' && p !== 'ALL');
      if (withoutAll.includes(priv)) {
        return {
          ...prev,
          selectedPrivileges: withoutAll.filter((p) => p !== priv),
        };
      }
      return {
        ...prev,
        selectedPrivileges: [...withoutAll, priv],
      };
    });
  };

  // Submit Save Permissions
  const handleConfirmSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    const { user, dbScope, selectedPrivileges, withGrantOption, isExecuting } = permissionModal;
    if (!connection || !user || isExecuting) return;

    setPermissionModal((prev) => ({ ...prev, isExecuting: true }));
    const execId = `update-perm-${Date.now()}`;
    const targetDb = connection.databaseName || getDefaultDatabase(connection.driver);
    const targetSchema = getDefaultSchema(connection.driver, targetDb || 'main');

    try {
      if (isMySQLLike(connection.driver)) {
        const driver = connection.driver as MySqlLikeDriver;
        const host = user.host || '%';
        const scope = dbScope === '*.*' ? '*.*' : `${quoteSqlIdentifier('mysql', dbScope)}.*`;
        const account = user.isRole
          ? formatMySqlRoleRef(driver, user.username, user.host)
          : quoteMySqlAccount(user.username, host);
        const grantOpt = withGrantOption ? ' WITH GRANT OPTION' : '';

        // Revoke existing on this scope and re-grant chosen privileges
        let sql = '';
        if (selectedPrivileges.length === 0) {
          sql = `REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${account};`;
        } else {
          const privsStr = selectedPrivileges.includes('ALL PRIVILEGES')
            ? 'ALL PRIVILEGES'
            : selectedPrivileges.join(', ');
          sql = `GRANT ${privsStr} ON ${scope} TO ${account}${grantOpt};`;
        }

        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql,
          limit: 10,
          offset: 0,
        } as any);

        alertSuccess(
          user.isRole
            ? `Permissions updated for role '${user.username}'.`
            : `Permissions updated for '${user.username}'@'${host}'.`,
          'Permissions Updated'
        );
      } else if (connection.driver === 'postgres') {
        const parsedConnLimit =
          permissionModal.pgConnLimit.trim() !== '' && !Number.isNaN(Number(permissionModal.pgConnLimit))
            ? Number(permissionModal.pgConnLimit)
            : null;
        const grantRoles = permissionModal.pgMemberOf.filter(
          (r) => !permissionModal.pgInitialMemberOf.includes(r)
        );
        const revokeRoles = permissionModal.pgInitialMemberOf.filter(
          (r) => !permissionModal.pgMemberOf.includes(r)
        );
        const sql = buildPgPermissionSql({
          username: user.username,
          schema: targetSchema,
          superuser: permissionModal.pgSuperuser,
          createDb: permissionModal.pgCreateDb,
          createRole: permissionModal.pgCreateRole,
          canLogin: permissionModal.pgCanLogin,
          selectedPrivileges,
          applyToFutureTables: permissionModal.pgApplyToFutureTables,
          connLimit: parsedConnLimit,
          validUntil: permissionModal.pgValidUntil,
          grantRoles,
          revokeRoles,
        });

        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: targetSchema,
          sql,
          limit: 10,
          offset: 0,
        } as any);

        alertSuccess(`Permissions updated for role "${user.username}".`, 'Permissions Updated');
      } else if (connection.driver === 'clickhouse') {
        const qUser = quoteSqlIdentifier('clickhouse', user.username);
        const trimmedTable = permissionModal.chTableScope.trim();
        const scopeSql =
          dbScope === '*.*'
            ? '*.*'
            : trimmedTable
            ? `${quoteSqlIdentifier('clickhouse', dbScope)}.${quoteSqlIdentifier('clickhouse', trimmedTable)}`
            : `${quoteSqlIdentifier('clickhouse', dbScope)}.*`;

        let sql = `REVOKE ALL ON ${scopeSql} FROM ${qUser};`;
        if (selectedPrivileges.length > 0) {
          const privsSql =
            selectedPrivileges.includes('ALL') || selectedPrivileges.includes('ALL PRIVILEGES')
              ? 'ALL'
              : selectedPrivileges.join(', ');
          const grantOpt = withGrantOption ? ' WITH GRANT OPTION' : '';
          sql += ` GRANT ${privsSql} ON ${scopeSql} TO ${qUser}${grantOpt};`;
        }

        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: 'default',
          sql,
          limit: 10,
          offset: 0,
        } as any);

        alertSuccess(`Permissions updated for ClickHouse user "${user.username}".`, 'Permissions Updated');
      } else if (connection.driver === 'oracle') {
        if (isOracleSystemUser(user)) {
          alertError(`Cannot modify protected Oracle system user "${user.username}".`, 'System User Protected');
          setPermissionModal((prev) => ({ ...prev, isExecuting: false }));
          return;
        }
        const orclUser = quoteSqlIdentifier('oracle', user.username);
        const existingManaged = permissionModal.rawGrants.filter((p) => ORACLE_PRIVILEGES.includes(p));
        const toRevoke = existingManaged.filter((p) => !selectedPrivileges.includes(p));
        const toGrant = selectedPrivileges.filter((p) => ORACLE_PRIVILEGES.includes(p) && !existingManaged.includes(p));

        if (toRevoke.length > 0) {
          await QueryService.ExecuteQuery({
            executionId: `${execId}-revoke`,
            skipHistory: true,
            connectionId: connection.id,
            database: targetDb,
            schema: '',
            sql: `REVOKE ${toRevoke.join(', ')} FROM ${orclUser}`,
            limit: 10,
            offset: 0,
          } as any);
        }

        if (toGrant.length > 0) {
          await QueryService.ExecuteQuery({
            executionId: `${execId}-grant`,
            skipHistory: true,
            connectionId: connection.id,
            database: targetDb,
            schema: '',
            sql: `GRANT ${toGrant.join(', ')} TO ${orclUser}`,
            limit: 10,
            offset: 0,
          } as any);
        }

        alertSuccess(`Privileges updated for Oracle user "${user.username}".`, 'Permissions Updated');
      } else if (connection.driver === 'redis') {
        if (!user.username || /[\s\0]/.test(user.username)) {
          alertError('Redis ACL username cannot be empty or contain whitespace or null bytes.', 'Invalid Username');
          setPermissionModal((prev) => ({ ...prev, isExecuting: false }));
          return;
        }
        const extraCategories = selectedPrivileges.filter((p) => !['+@all', '+@read', '+@write'].includes(p));
        const permFlags = selectedPrivileges.includes('+@all')
          ? ['+@all', ...extraCategories]
          : [
              selectedPrivileges.includes('+@read') ? '+@read' : '-@read',
              selectedPrivileges.includes('+@write') ? '+@write' : '-@write',
              ...extraCategories,
            ];
        const sql = buildRedisAclSetUserCmd({
          username: user.username,
          active: permissionModal.pgCanLogin,
          keyPatterns: permissionModal.redisKeyPatterns,
          channels: permissionModal.redisChannels,
          commandCategories: permFlags,
          blockDangerous: permissionModal.redisBlockDangerous,
          resetKeysAndChannels: true,
        });
        await QueryService.ExecuteQuery({
          executionId: execId,
          skipHistory: true,
          connectionId: connection.id,
          database: 'db0',
          schema: 'db0',
          sql,
          limit: 10,
          offset: 0,
        } as any);

        alertSuccess(`ACL rules updated for Redis user "${user.username}".`, 'Permissions Updated');
      }

      setPermissionModal((prev) => ({ ...prev, isOpen: false, isExecuting: false }));
      await loadUsers();
    } catch (err: any) {
      setPermissionModal((prev) => ({ ...prev, isExecuting: false }));
      alertError(err?.message || String(err), 'Failed to Update Permissions');
    }
  };

  // MySQL / MariaDB Role Management Handlers (MY-24)
  const handleConfirmCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !isMySQLLike(connection.driver)) return;
    const roleName = createRoleModal.roleName.trim();
    if (!roleName) {
      alertWarning('Please enter a role name.');
      return;
    }
    setCreateRoleModal((prev) => ({ ...prev, isExecuting: true }));
    const driver = connection.driver as MySqlLikeDriver;
    const targetDb = connection.databaseName || getDefaultDatabase(connection.driver);
    try {
      const sql = buildMySqlCreateRoleSql(
        driver,
        roleName,
        driver === 'mysql' ? createRoleModal.roleHost.trim() || '%' : undefined
      );
      await QueryService.ExecuteQuery({
        executionId: `create-role-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: targetDb,
        schema: 'main',
        sql,
        limit: 10,
        offset: 0,
      } as any);
      alertSuccess(`Role '${roleName}' created successfully.`, 'Role Created');
      setCreateRoleModal({ isOpen: false, roleName: '', roleHost: '%', isExecuting: false });
      await loadUsers();
    } catch (err: any) {
      setCreateRoleModal((prev) => ({ ...prev, isExecuting: false }));
      alertError(err?.message || String(err), 'Failed to Create Role');
    }
  };

  const handleDeleteMySqlRole = async (role: DatabaseUser) => {
    if (!connection || !isMySQLLike(connection.driver)) return;
    const driver = connection.driver as MySqlLikeDriver;
    const label = driver === 'mysql' && role.host ? `'${role.username}'@'${role.host}'` : `'${role.username}'`;
    const ok = await confirmDialog({
      title: 'Drop Role',
      message: `Are you sure you want to permanently drop role ${label}?`,
      confirmLabel: 'Drop Role',
      isDanger: true,
    });
    if (!ok) return;

    try {
      const sql = buildMySqlDropRoleSql(driver, role.username, role.host);
      await QueryService.ExecuteQuery({
        executionId: `drop-role-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: connection.databaseName || '',
        schema: 'main',
        sql,
        limit: 10,
        offset: 0,
      } as any);
      alertSuccess(`Role ${label} dropped.`, 'Role Dropped');
      await loadUsers();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Drop Role');
    }
  };

  const handleGrantMySqlRole = async () => {
    const user = permissionModal.user;
    const roleVal = permissionModal.mysqlRoleToGrant.trim();
    if (!connection || !isMySQLLike(connection.driver) || !user || !roleVal) return;

    const driver = connection.driver as MySqlLikeDriver;
    const matchedRole = mysqlRoles.find((r) => `${r.username}@${r.host || '%'}` === roleVal || r.username === roleVal);
    const roleName = matchedRole ? matchedRole.username : roleVal;
    const roleHost = matchedRole?.host;
    const targetHost = user.host || '%';

    try {
      const sql = buildMySqlGrantRoleSql(driver, roleName, user.username, targetHost, roleHost);
      await QueryService.ExecuteQuery({
        executionId: `grant-role-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: connection.databaseName || '',
        schema: 'main',
        sql,
        limit: 10,
        offset: 0,
      } as any);
      setPermissionModal((prev) => ({
        ...prev,
        mysqlAssignedRoles: prev.mysqlAssignedRoles.some(
          (r) => r.name === roleName && (r.host || '%') === (roleHost || '%')
        )
          ? prev.mysqlAssignedRoles
          : [...prev.mysqlAssignedRoles, { name: roleName, host: roleHost }],
        mysqlRoleToGrant: '',
      }));
      alertSuccess(`Granted role '${roleName}' to '${user.username}'@'${targetHost}'.`, 'Role Granted');
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Grant Role');
    }
  };

  const handleRevokeMySqlRole = async (roleName: string, roleHost?: string) => {
    const user = permissionModal.user;
    if (!connection || !isMySQLLike(connection.driver) || !user) return;
    const driver = connection.driver as MySqlLikeDriver;
    const targetHost = user.host || '%';

    try {
      const sql = buildMySqlRevokeRoleSql(driver, roleName, user.username, targetHost, roleHost);
      await QueryService.ExecuteQuery({
        executionId: `revoke-role-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: connection.databaseName || '',
        schema: 'main',
        sql,
        limit: 10,
        offset: 0,
      } as any);
      setPermissionModal((prev) => ({
        ...prev,
        mysqlAssignedRoles: prev.mysqlAssignedRoles.filter(
          (r) => !(r.name === roleName && (r.host || '%') === (roleHost || '%'))
        ),
      }));
      alertSuccess(`Revoked role '${roleName}' from '${user.username}'@'${targetHost}'.`, 'Role Revoked');
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Revoke Role');
    }
  };

  const handleSetMySqlDefaultRole = async (mode: 'ALL' | 'NONE' | 'SINGLE', roleName?: string) => {
    const user = permissionModal.user;
    if (!connection || !isMySQLLike(connection.driver) || !user) return;
    const driver = connection.driver as MySqlLikeDriver;
    const targetHost = user.host || '%';

    let rolesArg: { name: string; host?: string }[] | undefined;
    if (mode === 'SINGLE') {
      const targetName = roleName || permissionModal.mysqlDefaultRoleName;
      if (!targetName) {
        alertWarning('Please select a default role.');
        return;
      }
      const matched = permissionModal.mysqlAssignedRoles.find((r) => r.name === targetName);
      rolesArg = [{ name: targetName, host: matched?.host }];
    }

    try {
      const sql = buildMySqlSetDefaultRoleSql(
        driver,
        user.username,
        targetHost,
        mode === 'SINGLE' ? 'LIST' : mode,
        rolesArg
      );
      await QueryService.ExecuteQuery({
        executionId: `set-def-role-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: connection.databaseName || '',
        schema: 'main',
        sql,
        limit: 10,
        offset: 0,
      } as any);
      setPermissionModal((prev) => ({
        ...prev,
        mysqlDefaultRoleMode: mode,
        mysqlDefaultRoleName: mode === 'SINGLE' ? (rolesArg?.[0]?.name || '') : '',
        mysqlAssignedRoles: prev.mysqlAssignedRoles.map((r) => ({
          ...r,
          isDefault:
            mode === 'ALL' ? true : mode === 'NONE' ? false : r.name === rolesArg?.[0]?.name,
        })),
      }));
      alertSuccess(`Default role updated for '${user.username}'@'${targetHost}'.`, 'Default Role Updated');
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Set Default Role');
    }
  };

  // Toggle Account Lock (MySQL / MariaDB only)
  const handleToggleLockAccount = async (u: DatabaseUser) => {
    if (!connection || !isMySQLLike(connection.driver)) return;
    const host = u.host || '%';
    const action = u.isLocked ? 'ACCOUNT UNLOCK' : 'ACCOUNT LOCK';
    const actionLabel = u.isLocked ? 'Unlock' : 'Lock';

    const ok = await confirmDialog({
      title: `${actionLabel} User Account`,
      message: `Are you sure you want to ${actionLabel.toLowerCase()} user account '${u.username}'@'${host}'?`,
      confirmLabel: actionLabel,
    });
    if (!ok) return;

    try {
      const sql = `ALTER USER ${quoteMySqlAccount(u.username, host)} ${action};`;
      await QueryService.ExecuteQuery({
        executionId: `lock-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: connection.databaseName || '',
        schema: 'main',
        sql,
        limit: 10,
        offset: 0,
      } as any);

      alertSuccess(`Account '${u.username}'@'${host}' has been ${u.isLocked ? 'unlocked' : 'locked'}.`);
      await loadUsers();
    } catch (err: any) {
      alertError(err?.message || String(err), `Failed to ${actionLabel} Account`);
    }
  };

  // Open Password Modal
  const handleOpenPasswordModal = (u: DatabaseUser) => {
    if (connection?.driver === 'clickhouse' && u.storage?.toLowerCase().includes('xml')) {
      alertWarning(
        `User "${u.username}" is defined in users.xml (read-only storage) and cannot have its password changed via SQL.`,
        'Read-Only User'
      );
      return;
    }
    if (connection?.driver === 'oracle' && isOracleSystemUser(u)) {
      alertWarning(
        `Oracle system account "${u.username}" is protected and cannot have its password changed here.`,
        'System User Protected'
      );
      return;
    }
    setPasswordModal({
      isOpen: true,
      user: u,
      password: '',
      showPassword: false,
      isExecuting: false,
    });
  };

  // Confirm Change Password
  const handleConfirmChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const { user, password, isExecuting } = passwordModal;
    if (!connection || !user || isExecuting) return;

    if (!password) {
      alertWarning('Password cannot be empty.');
      return;
    }

    setPasswordModal((prev) => ({ ...prev, isExecuting: true }));
    const execId = `chpass-${Date.now()}`;
    const targetDb = connection.databaseName || getDefaultDatabase(connection.driver);
    const targetSchema = getDefaultSchema(connection.driver, targetDb || 'main');

    try {
      let sql = '';
      if (isMySQLLike(connection.driver)) {
        const host = user.host || '%';
        sql = `ALTER USER ${quoteMySqlAccount(user.username, host)} IDENTIFIED BY ${quoteMySqlString(password)};`;
      } else if (connection.driver === 'postgres') {
        const pgUser = quoteSqlIdentifier('postgres', user.username);
        const safePgPassword = await buildPostgresPasswordValue(
          connection.id,
          targetDb,
          targetSchema,
          password
        );
        sql = `ALTER ROLE ${pgUser} WITH PASSWORD '${safePgPassword.replace(/'/g, "''")}';`;
      } else if (connection.driver === 'mssql') {
        const mssqlUser = quoteSqlIdentifier('mssql', user.username);
        sql = `ALTER LOGIN ${mssqlUser} WITH PASSWORD = ${mssqlString(password)};`;
      } else if (connection.driver === 'clickhouse') {
        const chUser = quoteSqlIdentifier('clickhouse', user.username);
        const authClause = await buildClickHouseSha256AuthClause(password);
        sql = `ALTER USER ${chUser}${authClause};`;
      } else if (connection.driver === 'oracle') {
        const orclUser = quoteSqlIdentifier('oracle', user.username);
        sql = `ALTER USER ${orclUser} IDENTIFIED BY "${password.replace(/"/g, '""')}"`;
      } else if (connection.driver === 'redis') {
        if (!user.username || /[\s\0]/.test(user.username)) {
          alertError('Redis ACL username cannot be empty or contain whitespace or null bytes.', 'Invalid Username');
          setPasswordModal((prev) => ({ ...prev, isExecuting: false }));
          return;
        }
        sql = `ACL SETUSER ${quoteRedisArg(user.username)} ${quoteRedisArg(`>${password}`)}`;
      }

      await QueryService.ExecuteQuery({
        executionId: execId,
        skipHistory: true,
        connectionId: connection.id,
        database: targetDb,
        schema: targetSchema,
        sql,
        limit: 10,
        offset: 0,
      } as any);

      alertSuccess(`Password updated for user "${user.username}".`, 'Password Changed');
      setPasswordModal((prev) => ({ ...prev, isOpen: false, isExecuting: false }));
    } catch (err: any) {
      setPasswordModal((prev) => ({ ...prev, isExecuting: false }));
      alertError(err?.message || String(err), 'Failed to Change Password');
    }
  };

  // Delete User
  const handleDeleteUser = async (u: DatabaseUser) => {
    if (!connection) return;
    if (connection.driver === 'clickhouse' && u.storage?.toLowerCase().includes('xml')) {
      alertWarning(
        `User "${u.username}" is defined in users.xml (read-only storage) and cannot be dropped via SQL.`,
        'Read-Only User'
      );
      return;
    }
    if (connection.driver === 'postgres' && u.username.startsWith('pg_')) {
      alertError(`Cannot drop predefined PostgreSQL system role "${u.username}".`, 'System Role Protected');
      return;
    }
    if (connection.driver === 'oracle' && isOracleSystemUser(u)) {
      alertError(`Cannot drop protected Oracle system user "${u.username}".`, 'System User Protected');
      return;
    }
    if (connection.driver === 'redis' && u.username === 'default') {
      alertError('Cannot delete built-in Redis "default" user.', 'System User Protected');
      return;
    }

    if (connection.driver === 'mssql') {
      await handleOpenMssqlDeleteModal(u);
      return;
    }

    const identifier =
      isMySQLLike(connection.driver)
        ? `'${u.username}'@'${u.host || '%'}'`
        : `"${u.username}"`;

    const ok = await confirmDialog({
      title: 'Delete User Account',
      message: `Are you sure you want to permanently delete user account ${identifier}? All privileges granted to this user will be revoked immediately. This action cannot be undone.`,
      confirmLabel: 'Delete User',
      isDanger: true,
    });
    if (!ok) return;

    const execId = `del-user-${Date.now()}`;
    const targetDb = connection.databaseName || getDefaultDatabase(connection.driver);
    const targetSchema = getDefaultSchema(connection.driver, targetDb || 'main');

    try {
      const sql =
        isMySQLLike(connection.driver)
          ? `DROP USER ${quoteMySqlAccount(u.username, u.host || '%')};`
          : connection.driver === 'clickhouse'
          ? `DROP USER IF EXISTS \`${u.username.replace(/`/g, '``')}\`;`
          : connection.driver === 'oracle'
          ? `DROP USER "${u.username.replace(/"/g, '""')}" CASCADE`
          : connection.driver === 'redis'
          ? `ACL DELUSER ${quoteRedisArg(u.username)}`
          : `DROP ROLE "${u.username.replace(/"/g, '""')}";`;

      await QueryService.ExecuteQuery({
        executionId: execId,
        skipHistory: true,
        connectionId: connection.id,
        database: targetDb,
        schema: targetSchema,
        sql,
        limit: 10,
        offset: 0,
      } as any);

      alertSuccess(`User ${identifier} has been deleted.`, 'User Deleted');
      await loadUsers();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Delete User');
    }
  };

  // Open MSSQL Delete Login Modal (inspect mapped DBs & active sessions)
  const handleOpenMssqlDeleteModal = async (u: DatabaseUser) => {
    if (!connection) return;
    setMssqlDeleteModal({
      isOpen: true,
      user: u,
      isLoading: true,
      mappedUsers: [],
      selectedDatabases: [],
      activeSessions: [],
      sessionsError: null,
      killActiveSessions: false,
      isExecuting: false,
    });

    const targetDb = connection.databaseName || 'master';
    const mappedUsers: MssqlMappedDatabaseUser[] = [];
    let activeSessions: {
      sessionId: number;
      hostName: string;
      programName: string;
      status: string;
      dbName: string;
    }[] = [];
    let sessionsError: string | null = null;

    try {
      // 1. Fetch online databases
      const dbRes = await QueryService.ExecuteQuery({
        executionId: `mssql-del-dbs-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: targetDb,
        schema: 'dbo',
        sql: `SELECT name FROM sys.databases WHERE state_desc = 'ONLINE' ORDER BY name;`,
        limit: 500,
        offset: 0,
      } as any);

      const onlineDbs = ((dbRes?.rows || []) as any[])
        .filter(Boolean)
        .map((r: any) => String(r[0] ?? ''))
        .filter(Boolean);

      // 2. Query mapped database_principals per online database (avoiding sp_MSforeachdb)
      const loginLit = mssqlString(u.username);
      for (const db of onlineDbs) {
        try {
          const qDb = quoteSqlIdentifier('mssql', db);
          const mapRes = await QueryService.ExecuteQuery({
            executionId: `mssql-del-map-${Date.now()}-${db}`,
            skipHistory: true,
            connectionId: connection.id,
            database: targetDb,
            schema: 'dbo',
            sql: `SELECT dp.name FROM ${qDb}.sys.database_principals dp INNER JOIN sys.server_principals sp ON dp.sid = sp.sid WHERE sp.name = ${loginLit} AND dp.type IN ('S', 'U', 'G') AND dp.principal_id > 4;`,
            limit: 50,
            offset: 0,
          } as any);
          const rows = (mapRes?.rows || []) as any[];
          for (const row of rows) {
            if (row && row[0]) {
              mappedUsers.push({
                database: db,
                dbUsername: String(row[0]),
              });
            }
          }
        } catch {
          // Skip databases the current user cannot inspect
        }
      }

      // 3. Query active sessions for this login
      try {
        const sessRes = await QueryService.ExecuteQuery({
          executionId: `mssql-del-sess-${Date.now()}`,
          skipHistory: true,
          connectionId: connection.id,
          database: targetDb,
          schema: 'dbo',
          sql: `SELECT session_id, ISNULL(host_name, ''), ISNULL(program_name, ''), ISNULL(status, ''), ISNULL(DB_NAME(database_id), '') FROM sys.dm_exec_sessions WHERE login_name = ${loginLit};`,
          limit: 100,
          offset: 0,
        } as any);
        activeSessions = ((sessRes?.rows || []) as any[]).filter(Boolean).map((r: any) => ({
          sessionId: Number(r[0] ?? 0),
          hostName: String(r[1] ?? ''),
          programName: String(r[2] ?? ''),
          status: String(r[3] ?? ''),
          dbName: String(r[4] ?? ''),
        }));
      } catch (err: any) {
        sessionsError = err?.message || 'Unable to query active sessions (VIEW SERVER STATE permission may be required).';
      }
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Inspect MSSQL Login');
    }

    setMssqlDeleteModal((prev) => ({
      ...prev,
      isLoading: false,
      mappedUsers,
      selectedDatabases: mappedUsers.map((m) => m.database),
      activeSessions,
      sessionsError,
    }));
  };

  // Confirm MSSQL Delete Login
  const handleConfirmMssqlDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !mssqlDeleteModal.user) return;

    setMssqlDeleteModal((prev) => ({ ...prev, isExecuting: true }));
    const loginName = mssqlDeleteModal.user.username;
    const selectedMapped = mssqlDeleteModal.mappedUsers.filter((m) =>
      mssqlDeleteModal.selectedDatabases.includes(m.database)
    );
    const killSessionIds = mssqlDeleteModal.killActiveSessions
      ? mssqlDeleteModal.activeSessions.map((s) => s.sessionId)
      : [];

    const sql = buildMssqlDropLoginSql({
      loginName,
      mappedUsers: selectedMapped,
      killSessionIds,
    });

    try {
      await QueryService.ExecuteQuery({
        executionId: `del-mssql-login-${Date.now()}`,
        skipHistory: true,
        connectionId: connection.id,
        database: connection.databaseName || 'master',
        schema: 'dbo',
        sql,
        limit: 10,
        offset: 0,
      } as any);

      alertSuccess(`Login [${loginName}] has been deleted.`, 'Login Deleted');
      setMssqlDeleteModal((prev) => ({ ...prev, isOpen: false, isExecuting: false }));
      await loadUsers();
    } catch (err: any) {
      setMssqlDeleteModal((prev) => ({ ...prev, isExecuting: false }));
      alertError(err?.message || String(err), 'Failed to Delete Login');
    }
  };

  // Filtered users
  const filteredUsers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        (u.host && u.host.toLowerCase().includes(q)) ||
        (u.plugin && u.plugin.toLowerCase().includes(q))
    );
  }, [users, searchQuery]);

  // Filtered MySQL/MariaDB roles
  const filteredRoles = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return mysqlRoles;
    return mysqlRoles.filter(
      (r) => r.username.toLowerCase().includes(q) || (r.host && r.host.toLowerCase().includes(q))
    );
  }, [mysqlRoles, searchQuery]);

  if (!connection) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[var(--koda-surface)] text-zinc-500 text-sm">
        Connection not found or no longer available.
      </div>
    );
  }

  // MongoDB RBAC Manager
  if (connection.driver === 'mongodb') {
    return <MongoUserManagerPanel connection={connection} />;
  }

  // SQLite Message
  if (connection.driver === 'sqlite') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[var(--koda-surface)] p-6 text-center select-none">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 mb-4 shadow-lg">
          <AlertCircle className="h-7 w-7" />
        </div>
        <h3 className="text-base font-semibold text-[var(--koda-text)] mb-1">
          SQLite User Management
        </h3>
        <p className="text-xs text-[var(--koda-text-muted)] max-w-md leading-relaxed mb-4">
          SQLite is a local, serverless database engine that does not maintain network user accounts or grant-based permissions. File permissions are handled directly by the operating system.
        </p>
        <span className="text-[11px] font-mono text-zinc-500 bg-[var(--koda-bg)] px-3 py-1.5 rounded border border-[var(--koda-border)]">
          File: {connection.filePath || connection.name}
        </span>
      </div>
    );
  }

  const connEnv = resolveConnectionEnv(connection);
  const showMysqlRoleTabs = isMySQLLike(connection.driver) && Boolean(mysqlServerInfo?.supportsRoles);
  const isMysqlRolesTab = showMysqlRoleTabs && mysqlActiveTab === 'roles';

  return (
    <div className="flex-1 flex flex-col bg-[var(--koda-surface)] text-[var(--koda-text)] min-h-0 select-none">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400">
            <Users className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-xs font-semibold text-white truncate">
              {connection.name}
            </h2>
            <span className="text-[10px] font-mono uppercase bg-[var(--koda-elevated)] text-[var(--koda-text-muted)] px-1.5 py-0.5 rounded border border-[#2e313d]">
              {connection.driver}
            </span>
            {connEnv !== 'local' && (
              <span
                className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border ${
                  connEnv === 'prod'
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {connEnv}
              </span>
            )}
            <span className="text-[11px] text-[var(--koda-text-muted)] font-mono">
              • {isMysqlRolesTab ? `${mysqlRoles.length} ${mysqlRoles.length === 1 ? 'role' : 'roles'}` : `${users.length} ${users.length === 1 ? 'user' : 'users'}`}
            </span>
          </div>

          {showMysqlRoleTabs && (
            <div className="flex items-center gap-1 ml-2 bg-[var(--koda-surface)] p-0.5 rounded-md border border-[var(--koda-border)]">
              <button
                type="button"
                onClick={() => setMysqlActiveTab('users')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  mysqlActiveTab === 'users'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                }`}
              >
                Users ({users.length})
              </button>
              <button
                type="button"
                onClick={() => setMysqlActiveTab('roles')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  mysqlActiveTab === 'roles'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                }`}
              >
                Roles ({mysqlRoles.length})
              </button>
            </div>
          )}

          {connection.driver === 'redis' && (
            <div className="flex items-center gap-1 ml-2 bg-[var(--koda-surface)] p-0.5 rounded-md border border-[var(--koda-border)]">
              <button
                type="button"
                onClick={() => setRedisActiveTab('users')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  redisActiveTab === 'users'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                }`}
              >
                Users ({users.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setRedisActiveTab('acllog');
                  loadRedisAclLogs();
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  redisActiveTab === 'acllog'
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                    : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                }`}
              >
                ACL Security Log
              </button>
            </div>
          )}
        </div>

        {/* Search & Actions */}
        <div className="flex items-center gap-2">
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 h-3.5 w-3.5 text-zinc-500 pointer-events-none" />
            <input
              type="text"
              placeholder={
                connection.driver === 'redis' && redisActiveTab === 'acllog'
                  ? 'Search ACL log...'
                  : isMysqlRolesTab
                  ? 'Search roles...'
                  : 'Search users...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-[var(--koda-surface)] pl-8 pr-3 py-1 rounded text-xs text-[var(--koda-text)] placeholder-zinc-500 border border-[var(--koda-border)] focus:border-[var(--koda-accent)] focus:outline-none w-48 sm:w-60 transition-all"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              if (connection.driver === 'redis' && redisActiveTab === 'acllog') {
                loadRedisAclLogs();
              } else {
                loadUsers();
              }
            }}
            disabled={isLoading || redisAclLogLoading}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs bg-[var(--koda-elevated)] hover:bg-[#2c303c] text-[var(--koda-text)] border border-[var(--koda-border)] transition-colors cursor-pointer disabled:opacity-50"
            title={connection.driver === 'redis' && redisActiveTab === 'acllog' ? 'Refresh ACL Log' : 'Refresh Users'}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading || redisAclLogLoading ? 'animate-spin text-[var(--koda-accent)]' : ''}`} />
            <span>Refresh</span>
          </button>

          {isMysqlRolesTab ? (
            <button
              type="button"
              onClick={() =>
                setCreateRoleModal({ isOpen: true, roleName: '', roleHost: '%', isExecuting: false })
              }
              className="flex items-center gap-1.5 px-3 py-1 rounded text-xs bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold shadow transition-colors cursor-pointer"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Create Role</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleOpenCreateModal}
              className="flex items-center gap-1.5 px-3 py-1 rounded text-xs bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold shadow transition-colors cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Create User</span>
            </button>
          )}
        </div>
      </div>

      {/* Error Notice */}
      {errorMessage && (
        <div className="mx-4 mt-3 p-3 rounded-lg bg-rose-950/40 border border-rose-800/50 text-rose-200 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            <span className="truncate">{errorMessage}</span>
          </div>
          <button
            onClick={loadUsers}
            className="text-rose-400 hover:underline font-medium ml-3 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Users / Roles / Redis ACL Log Table */}
      <div className="flex-1 overflow-auto p-4 min-h-0">
        {connection.driver === 'redis' && redisActiveTab === 'acllog' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs text-[var(--koda-text-muted)]">
                Recent Redis ACL authentication &amp; authorization failures (<span className="font-mono text-[var(--koda-text)]">ACL LOG 50</span>)
              </div>
              <button
                type="button"
                onClick={handleResetRedisAclLog}
                className="px-2.5 py-1 rounded text-[11px] bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 border border-rose-500/30 cursor-pointer transition-colors"
              >
                Clear ACL Log (RESET)
              </button>
            </div>
            {redisAclLogError && (
              <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-800/50 text-rose-200 text-xs">
                {redisAclLogError}
              </div>
            )}
            <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--koda-border)] bg-[var(--koda-surface)] text-[var(--koda-text-muted)] font-medium">
                    <th className="py-2 px-3">User</th>
                    <th className="py-2 px-3">Reason</th>
                    <th className="py-2 px-3">Object</th>
                    <th className="py-2 px-3">Context</th>
                    <th className="py-2 px-3 text-right">Count</th>
                    <th className="py-2 px-3 text-right">Age (s)</th>
                    <th className="py-2 px-3">Client Info</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#23252f] font-mono text-[11px]">
                  {redisAclLogLoading && redisAclLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-zinc-500">
                        Loading ACL security log...
                      </td>
                    </tr>
                  ) : (() => {
                    const q = searchQuery.trim().toLowerCase();
                    const filtered = redisAclLogs.filter((e) =>
                      q
                        ? e.username.toLowerCase().includes(q) ||
                          e.reason.toLowerCase().includes(q) ||
                          e.object.toLowerCase().includes(q) ||
                          e.clientInfo.toLowerCase().includes(q)
                        : true
                    );
                    if (filtered.length === 0) {
                      return (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-zinc-500">
                            {redisAclLogs.length === 0
                              ? 'No ACL violations recorded.'
                              : `No ACL log entries matching "${searchQuery}"`}
                          </td>
                        </tr>
                      );
                    }
                    return filtered.map((entry, idx) => (
                      <tr key={idx} className="hover:bg-[#1d1f27] transition-colors">
                        <td className="py-2 px-3 text-[var(--koda-text)] font-semibold">{entry.username || '(unauth)'}</td>
                        <td className="py-2 px-3">
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px]">
                            {entry.reason || 'denied'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-amber-300 break-all">{entry.object || '-'}</td>
                        <td className="py-2 px-3 text-[var(--koda-text-muted)]">{entry.context || '-'}</td>
                        <td className="py-2 px-3 text-right text-[var(--koda-text)]">{entry.count}</td>
                        <td className="py-2 px-3 text-right text-[var(--koda-text-muted)]">{entry.ageSeconds || '-'}</td>
                        <td className="py-2 px-3 text-zinc-500 truncate max-w-[220px]" title={entry.clientInfo}>
                          {entry.clientInfo || '-'}
                        </td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
        <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-bg)] overflow-hidden shadow-sm">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--koda-border)] bg-[var(--koda-surface)] text-[var(--koda-text-muted)] font-medium">
                <th className="py-2.5 px-3.5">{isMysqlRolesTab ? 'Role' : 'User'}</th>
                {isMySQLLike(connection.driver) && (!isMysqlRolesTab || connection.driver === 'mysql') && (
                  <th className="py-2.5 px-3">Host</th>
                )}
                <th className="py-2.5 px-3">{connection.driver === 'clickhouse' ? 'Storage / Roles' : 'Roles / Status'}</th>
                {((isMySQLLike(connection.driver) && !isMysqlRolesTab) || connection.driver === 'clickhouse') && (
                  <th className="py-2.5 px-3">{isMySQLLike(connection.driver) ? 'Plugin' : 'Auth Type'}</th>
                )}
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#23252f]">
              {isMysqlRolesTab ? (
                isLoading && mysqlRoles.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-zinc-500">
                      <RefreshCw className="h-5 w-5 animate-spin mx-auto text-amber-400 mb-2" />
                      <span>Loading roles from database...</span>
                    </td>
                  </tr>
                ) : filteredRoles.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-zinc-500">
                      {searchQuery ? `No roles matching "${searchQuery}"` : 'No roles found'}
                    </td>
                  </tr>
                ) : (
                  filteredRoles.map((r) => (
                    <tr
                      key={`role:${r.username}@${r.host || ''}`}
                      className="hover:bg-[#1d1f27] transition-colors group"
                    >
                      <td className="py-2.5 px-3.5">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400 shrink-0">
                            <Shield className="h-3 w-3" />
                          </div>
                          <span className="font-semibold text-[var(--koda-text)] font-mono">{r.username}</span>
                        </div>
                      </td>
                      {connection.driver === 'mysql' && (
                        <td className="py-2.5 px-3 font-mono text-[var(--koda-text)]">
                          {r.host === '%' ? <span className="text-[var(--koda-text-muted)]">% (any host)</span> : r.host || '%'}
                        </td>
                      )}
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded bg-purple-500/15 border border-purple-500/30 text-purple-300">
                          ROLE
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenPermissionModal(r)}
                            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[var(--koda-elevated)] text-[var(--koda-text)] border border-[#2b2e3b] hover:bg-[#2c303c] hover:text-white cursor-pointer transition-colors"
                            title="Edit Role Privileges"
                          >
                            <Shield className="h-3 w-3 text-amber-400" />
                            <span>Permissions</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMySqlRole(r)}
                            className="p-1.5 rounded text-[var(--koda-text-muted)] hover:text-rose-400 hover:bg-[#2d303b] cursor-pointer transition-colors"
                            title="Drop Role"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )
              ) : isLoading && users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-zinc-500">
                    <RefreshCw className="h-5 w-5 animate-spin mx-auto text-amber-400 mb-2" />
                    <span>Loading users from database...</span>
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-zinc-500">
                    {searchQuery ? `No users matching "${searchQuery}"` : 'No users found'}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isCurrent =
                    connection.username &&
                    u.username.toLowerCase() === connection.username.toLowerCase();
                  const isClickHouseReadOnly =
                    connection.driver === 'clickhouse' && !!u.storage && u.storage.toLowerCase().includes('xml');
                  const isOracleProtected =
                    connection.driver === 'oracle' && isOracleSystemUser(u);
                  const isRedisDefault =
                    connection.driver === 'redis' && u.username === 'default';
                  const isEditProtected = isClickHouseReadOnly || isOracleProtected;
                  const isDeleteProtected = isEditProtected || isRedisDefault;

                  return (
                    <tr
                      key={`${u.username}@${u.host || 'pg'}`}
                      className="hover:bg-[#1d1f27] transition-colors group"
                    >
                      {/* Username Column */}
                      <td className="py-2.5 px-3.5">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
                            <User className="h-3 w-3" />
                          </div>
                          <span className="font-semibold text-[var(--koda-text)] font-mono">
                            {u.username}
                          </span>
                          {isCurrent && (
                            <span className="text-[9px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1 rounded">
                              Current
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Host Column (MySQL / MariaDB) */}
                      {isMySQLLike(connection.driver) && (
                        <td className="py-2.5 px-3 font-mono text-[var(--koda-text)]">
                          {u.host === '%' ? (
                            <span className="text-[var(--koda-text-muted)]" title="Any Host">% (any host)</span>
                          ) : (
                            u.host
                          )}
                        </td>
                      )}

                      {/* Roles / Status Column */}
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {isMySQLLike(connection.driver) ? (
                            u.isLocked ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300">
                                <Lock className="h-2.5 w-2.5" /> Locked
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                <Check className="h-2.5 w-2.5" /> Active
                              </span>
                            )
                          ) : connection.driver === 'clickhouse' ? (
                            <>
                              {u.storage && (
                                <span
                                  className={`inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded border ${
                                    isClickHouseReadOnly
                                      ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                      : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                  }`}
                                  title={
                                    isClickHouseReadOnly
                                      ? 'Defined in users.xml (read-only; cannot be altered or dropped via SQL)'
                                      : `Storage: ${u.storage}`
                                  }
                                >
                                  {isClickHouseReadOnly && <Lock className="h-2.5 w-2.5" />}
                                  {isClickHouseReadOnly ? `${u.storage} (read-only)` : u.storage}
                                </span>
                              )}
                              {u.defaultRolesAll && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-purple-500/15 border border-purple-500/30 text-purple-300">
                                  DEFAULT ROLES ALL
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              {isOracleProtected && (
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold"
                                  title="Protected Oracle system account"
                                >
                                  <Lock className="h-2.5 w-2.5" /> SYSTEM
                                </span>
                              )}
                              {u.isSuperuser && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-rose-500/20 border border-rose-500/30 text-rose-300 font-bold">
                                  SUPERUSER
                                </span>
                              )}
                              {u.isLocked && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-zinc-500/15 border border-zinc-500/30 text-[var(--koda-text-muted)]">
                                  LOCKED
                                </span>
                              )}
                              {u.canLogin && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[var(--koda-accent-hover)]/15 border border-[var(--koda-accent)]/30 text-[var(--koda-accent-hover)]">
                                  LOGIN
                                </span>
                              )}
                              {u.canCreateDb && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                  CREATEDB
                                </span>
                              )}
                              {u.canCreateRole && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-purple-500/15 border border-purple-500/30 text-purple-300">
                                  CREATEROLE
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </td>

                      {/* Auth Plugin / Type (MySQL / MariaDB / ClickHouse) */}
                      {(isMySQLLike(connection.driver) || connection.driver === 'clickhouse') && (
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--koda-text-muted)]">
                          {u.plugin || '-'}
                        </td>
                      )}

                      {/* Actions Column */}
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {isMySQLLike(connection.driver) && (
                            <button
                              type="button"
                              onClick={() => handleToggleLockAccount(u)}
                              className={`p-1.5 rounded transition-colors cursor-pointer ${
                                u.isLocked
                                  ? 'text-amber-400 hover:text-white hover:bg-amber-600'
                                  : 'text-[var(--koda-text-muted)] hover:text-white hover:bg-[#2d303b]'
                              }`}
                              title={u.isLocked ? 'Unlock Account' : 'Lock Account'}
                            >
                              {u.isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isEditProtected}
                            onClick={() => handleOpenPermissionModal(u)}
                            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[var(--koda-elevated)] text-[var(--koda-text)] border border-[#2b2e3b] transition-colors ${
                              isEditProtected
                                ? 'opacity-40 cursor-not-allowed'
                                : 'hover:bg-[#2c303c] hover:text-white cursor-pointer'
                            }`}
                            title={
                              isClickHouseReadOnly
                                ? 'Read-only user from users.xml cannot be modified via SQL'
                                : isOracleProtected
                                ? 'Protected Oracle system account cannot be modified'
                                : 'Edit Permissions & Roles'
                            }
                          >
                            <Shield className="h-3 w-3 text-amber-400" />
                            <span>Permissions</span>
                          </button>

                          {!(
                            connection.driver === 'mssql' &&
                            (u.plugin === 'WINDOWS_LOGIN' || u.plugin === 'WINDOWS_GROUP')
                          ) && (
                            <button
                              type="button"
                              disabled={isEditProtected}
                              onClick={() => handleOpenPasswordModal(u)}
                              className={`p-1.5 rounded text-[var(--koda-text-muted)] transition-colors ${
                                isEditProtected
                                  ? 'opacity-40 cursor-not-allowed'
                                  : 'hover:text-white hover:bg-[#2d303b] cursor-pointer'
                              }`}
                              title={
                                isClickHouseReadOnly
                                  ? 'Read-only user from users.xml cannot have password changed via SQL'
                                  : isOracleProtected
                                  ? 'Protected Oracle system account cannot have password changed'
                                  : 'Change Password'
                              }
                            >
                              <Key className="h-3.5 w-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isDeleteProtected}
                            onClick={() => handleDeleteUser(u)}
                            className={`p-1.5 rounded text-[var(--koda-text-muted)] transition-colors ${
                              isDeleteProtected
                                ? 'opacity-40 cursor-not-allowed'
                                : 'hover:text-rose-400 hover:bg-[#2d303b] cursor-pointer'
                            }`}
                            title={
                              isClickHouseReadOnly
                                ? 'Read-only user from users.xml cannot be dropped via SQL'
                                : isOracleProtected
                                ? 'Protected Oracle system account cannot be dropped'
                                : isRedisDefault
                                ? 'Built-in Redis "default" user cannot be deleted'
                                : 'Delete User'
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* CREATE NEW USER MODAL */}
      {/* ========================================================================= */}
      {createModal.isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => !createModal.isExecuting && setCreateModal((prev) => ({ ...prev, isOpen: false }))}
        >
          <div
            className="w-full max-w-md bg-[#1e1f26] border border-[#2f3241] rounded-xl shadow-2xl flex flex-col text-xs text-[var(--koda-text)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]">
              <div className="flex items-center gap-2">
                <div className="p-1 rounded bg-amber-500/20 text-amber-400">
                  <UserPlus className="h-4 w-4" />
                </div>
                <h3 className="font-semibold text-sm text-white">Create New User</h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateModal((prev) => ({ ...prev, isOpen: false }))}
                className="text-[var(--koda-text-muted)] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleConfirmCreateUser} className="p-4 space-y-3.5">
              {/* Username */}
              <div>
                <label className="block text-[var(--koda-text)] font-medium mb-1">
                  Username <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. app_user"
                  value={createModal.username}
                  onChange={(e) => setCreateModal((prev) => ({ ...prev, username: e.target.value }))}
                  required
                  autoFocus
                  className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                />
              </div>

              {/* Host (MySQL / MariaDB) */}
              {isMySQLLike(connection.driver) && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[var(--koda-text)] font-medium">Host / Hostmask</label>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setCreateModal((prev) => ({ ...prev, host: '%' }))}
                        className={`px-1.5 py-0.2 rounded border ${
                          createModal.host === '%'
                            ? 'bg-[var(--koda-accent)]/30 border-[var(--koda-accent)] text-[var(--koda-accent-hover)]'
                            : 'border-zinc-700 hover:border-zinc-500 text-[var(--koda-text-muted)]'
                        }`}
                      >
                        % (Any)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateModal((prev) => ({ ...prev, host: 'localhost' }))}
                        className={`px-1.5 py-0.2 rounded border ${
                          createModal.host === 'localhost'
                            ? 'bg-[var(--koda-accent)]/30 border-[var(--koda-accent)] text-[var(--koda-accent-hover)]'
                            : 'border-zinc-700 hover:border-zinc-500 text-[var(--koda-text-muted)]'
                        }`}
                      >
                        localhost
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={createModal.host}
                    onChange={(e) => setCreateModal((prev) => ({ ...prev, host: e.target.value }))}
                    placeholder="%"
                    className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                  />
                </div>
              )}

              {/* Password */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[var(--koda-text)] font-medium">Password</label>
                  <button
                    type="button"
                    onClick={() =>
                      setCreateModal((prev) => ({
                        ...prev,
                        password: generateSecurePassword(14),
                        showPassword: true,
                      }))
                    }
                    className="flex items-center gap-1 text-[10px] text-amber-400 hover:underline cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Generate</span>
                  </button>
                </div>
                <div className="relative flex items-center">
                  <input
                    type={createModal.showPassword ? 'text' : 'password'}
                    placeholder="Enter password"
                    value={createModal.password}
                    onChange={(e) => setCreateModal((prev) => ({ ...prev, password: e.target.value }))}
                    className="w-full bg-[#131419] px-2.5 py-1.5 pr-8 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setCreateModal((prev) => ({ ...prev, showPassword: !prev.showPassword }))}
                    className="absolute right-2 text-[var(--koda-text-muted)] hover:text-white"
                  >
                    {createModal.showPassword ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              {isMySQLLike(connection.driver) && (
                <div className="space-y-2 pt-1 border-t border-[#232530]">
                  <div>
                    <label className="block text-[var(--koda-text)] font-medium mb-1">Authentication Plugin</label>
                    <select
                      value={createModal.mysqlAuthPlugin}
                      onChange={(e) => setCreateModal((prev) => ({ ...prev, mysqlAuthPlugin: e.target.value }))}
                      className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                    >
                      <option value="">Server Default</option>
                      {connection.driver === 'mariadb' ? (
                        <>
                          <option value="mysql_native_password">mysql_native_password</option>
                          <option value="ed25519">ed25519</option>
                          <option value="unix_socket">unix_socket</option>
                        </>
                      ) : (
                        <>
                          <option value="caching_sha2_password">caching_sha2_password (MySQL 8+)</option>
                          <option value="mysql_native_password">mysql_native_password (disabled in 8.4+)</option>
                          <option value="auth_socket">auth_socket</option>
                        </>
                      )}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--koda-text)]">
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={createModal.mysqlRequireSsl}
                        onChange={(e) => setCreateModal((prev) => ({ ...prev, mysqlRequireSsl: e.target.checked }))}
                      />
                      <span>REQUIRE SSL</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={createModal.mysqlPasswordExpire}
                        onChange={(e) => setCreateModal((prev) => ({ ...prev, mysqlPasswordExpire: e.target.checked }))}
                      />
                      <span>PASSWORD EXPIRE</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={createModal.mysqlAccountLock}
                        onChange={(e) => setCreateModal((prev) => ({ ...prev, mysqlAccountLock: e.target.checked }))}
                      />
                      <span>ACCOUNT LOCK</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Privileges Presets (MySQL, PostgreSQL, Oracle, MSSQL, Redis) */}
              {(isMySQLLike(connection.driver) ||
                connection.driver === 'postgres' ||
                connection.driver === 'oracle' ||
                connection.driver === 'mssql' ||
                connection.driver === 'redis') && (
                <div>
                  <label className="block text-[var(--koda-text)] font-medium mb-1">Privilege Preset</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectCreatePreset('readonly')}
                      className={`p-2 rounded border text-left cursor-pointer transition-colors ${
                        createModal.preset === 'readonly'
                          ? 'border-[var(--koda-accent)] bg-[var(--koda-accent-hover)]/15 text-blue-200'
                          : 'border-[#2c303c] bg-[var(--koda-bg)] hover:bg-[#252733] text-[var(--koda-text-muted)]'
                      }`}
                    >
                      <div className="font-semibold text-[11px]">Read Only</div>
                      <div className="text-[10px] text-zinc-500">SELECT</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectCreatePreset('readwrite')}
                      className={`p-2 rounded border text-left cursor-pointer transition-colors ${
                        createModal.preset === 'readwrite'
                          ? 'border-[var(--koda-accent)] bg-[var(--koda-accent-hover)]/15 text-blue-200'
                          : 'border-[#2c303c] bg-[var(--koda-bg)] hover:bg-[#252733] text-[var(--koda-text-muted)]'
                      }`}
                    >
                      <div className="font-semibold text-[11px]">Read & Write</div>
                      <div className="text-[10px] text-zinc-500">CRUD</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectCreatePreset('admin')}
                      className={`p-2 rounded border text-left cursor-pointer transition-colors ${
                        createModal.preset === 'admin'
                          ? 'border-[var(--koda-accent)] bg-[var(--koda-accent-hover)]/15 text-blue-200'
                          : 'border-[#2c303c] bg-[var(--koda-bg)] hover:bg-[#252733] text-[var(--koda-text-muted)]'
                      }`}
                    >
                      <div className="font-semibold text-[11px]">All Privileges</div>
                      <div className="text-[10px] text-zinc-500">Full Admin</div>
                    </button>
                  </div>
                </div>
              )}

              {/* Oracle Options */}
              {connection.driver === 'oracle' && (
                <div className="space-y-2.5 border border-[#2c303c] p-2.5 rounded bg-[var(--koda-bg)]">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">Default Tablespace</label>
                      <input
                        type="text"
                        value={createModal.oracleTablespace}
                        onChange={(e) => setCreateModal((prev) => ({ ...prev, oracleTablespace: e.target.value }))}
                        placeholder="USERS"
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">Tablespace Quota</label>
                      <select
                        value={createModal.oracleQuota}
                        onChange={(e) => setCreateModal((prev) => ({ ...prev, oracleQuota: e.target.value }))}
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                      >
                        <option value="UNLIMITED">UNLIMITED</option>
                        <option value="100M">100M</option>
                        <option value="500M">500M</option>
                        <option value="1G">1G</option>
                        <option value="NONE">None (Read-only)</option>
                      </select>
                    </div>
                  </div>
                  <p className="text-[10px] text-[var(--koda-text-muted)]">
                    Tip: In Oracle 12c+ CDB root (<code className="font-mono text-[var(--koda-text)]">CDB$ROOT</code>), common usernames must start with <code className="font-mono text-[var(--koda-text)]">C##</code>.
                  </p>
                </div>
              )}

              {/* Postgres Options */}
              {connection.driver === 'postgres' && (
                <div className="space-y-3">
                  <div className="space-y-2 border border-[#2c303c] p-2.5 rounded bg-[var(--koda-bg)]">
                    <span className="text-[11px] font-semibold text-[var(--koda-text)] block">Role Attributes</span>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={createModal.pgCanLogin}
                          onChange={(e) => setCreateModal((prev) => ({ ...prev, pgCanLogin: e.target.checked }))}
                          className="rounded"
                        />
                        <span className="text-[var(--koda-text)] font-medium">Can Login (LOGIN)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={createModal.pgSuperuser}
                          onChange={(e) => setCreateModal((prev) => ({ ...prev, pgSuperuser: e.target.checked }))}
                          className="rounded"
                        />
                        <span className="text-[var(--koda-text)] font-medium">Superuser</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={createModal.pgCreateDb}
                          onChange={(e) => setCreateModal((prev) => ({ ...prev, pgCreateDb: e.target.checked }))}
                          className="rounded"
                        />
                        <span className="text-[var(--koda-text)] font-medium">Create DB</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={createModal.pgCreateRole}
                          onChange={(e) => setCreateModal((prev) => ({ ...prev, pgCreateRole: e.target.checked }))}
                          className="rounded"
                        />
                        <span className="text-[var(--koda-text)] font-medium">Create Roles</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[#232530]">
                      <div>
                        <label className="block text-[var(--koda-text-muted)] text-[11px] mb-1">CONNECTION LIMIT</label>
                        <input
                          type="number"
                          value={createModal.pgConnLimit}
                          onChange={(e) => setCreateModal((prev) => ({ ...prev, pgConnLimit: e.target.value }))}
                          placeholder="-1 (unlimited)"
                          className="w-full bg-[#131419] px-2 py-1 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[var(--koda-text-muted)] text-[11px] mb-1">VALID UNTIL</label>
                        <input
                          type="text"
                          value={createModal.pgValidUntil}
                          onChange={(e) => setCreateModal((prev) => ({ ...prev, pgValidUntil: e.target.value }))}
                          placeholder="e.g. 2027-12-31 or blank"
                          className="w-full bg-[#131419] px-2 py-1 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {!createModal.pgSuperuser && (
                    <div className="border border-[#2c303c] p-2.5 rounded bg-[var(--koda-bg)] space-y-2">
                      <span className="text-[11px] font-semibold text-[var(--koda-text)] block">
                        Table Privileges (public schema)
                      </span>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                        {POSTGRES_OBJECT_PRIVILEGES.map((priv) => {
                          const isChecked =
                            createModal.selectedPrivileges.includes('ALL PRIVILEGES') ||
                            createModal.selectedPrivileges.includes(priv);
                          return (
                            <label
                              key={priv}
                              className={`flex items-center gap-1.5 p-1 rounded cursor-pointer transition-colors ${
                                isChecked ? 'text-[var(--koda-text)] bg-[var(--koda-accent-hover)]/10' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {
                                  setCreateModal((prev) => {
                                    const curr = prev.selectedPrivileges;
                                    const next = curr.includes(priv)
                                      ? curr.filter((p) => p !== priv && p !== 'ALL PRIVILEGES')
                                      : [...curr.filter((p) => p !== 'ALL PRIVILEGES'), priv];
                                    return { ...prev, selectedPrivileges: next };
                                  });
                                }}
                                className="rounded"
                              />
                              <span className="truncate text-[11px] font-mono">{priv}</span>
                            </label>
                          );
                        })}
                      </div>
                      <label className="flex items-center gap-2 cursor-pointer pt-1.5 border-t border-[#232530]">
                        <input
                          type="checkbox"
                          checked={createModal.pgApplyToFutureTables}
                          onChange={(e) =>
                            setCreateModal((prev) => ({ ...prev, pgApplyToFutureTables: e.target.checked }))
                          }
                          className="rounded"
                        />
                        <span className="text-[var(--koda-text)] text-[11px]">
                          Apply to future tables (<code className="font-mono text-[var(--koda-text-muted)]">ALTER DEFAULT PRIVILEGES</code>)
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* MSSQL Options */}
              {connection.driver === 'mssql' && (
                <div className="space-y-2 border border-[#2c303c] p-2.5 rounded bg-[var(--koda-bg)]">
                  <div>
                    <label className="block text-[var(--koda-text)] font-medium mb-1">Target Database</label>
                    <select
                      value={createModal.mssqlTargetDb}
                      onChange={(e) => setCreateModal((prev) => ({ ...prev, mssqlTargetDb: e.target.value }))}
                      className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                    >
                      {(mssqlDatabases.length > 0
                        ? mssqlDatabases
                        : availableDatabases.length > 0
                        ? availableDatabases
                        : ['master']
                      ).map((db) => (
                        <option key={db} value={db}>
                          {db}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="text-[10px] text-[var(--koda-text-muted)]">
                    Login and database user will be created atomically in a transaction, with database roles applied in the selected target database.
                  </p>
                </div>
              )}

              {/* Redis ACL Options */}
              {connection.driver === 'redis' && (
                <div className="space-y-2.5 border border-[#2c303c] p-2.5 rounded bg-[var(--koda-bg)]">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">Key Patterns (~)</label>
                      <input
                        type="text"
                        value={createModal.redisKeyPatterns}
                        onChange={(e) => setCreateModal((prev) => ({ ...prev, redisKeyPatterns: e.target.value }))}
                        placeholder="~* or ~tenant1:* ~public:*"
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">Pub/Sub Channels (&amp;)</label>
                      <input
                        type="text"
                        value={createModal.redisChannels}
                        onChange={(e) => setCreateModal((prev) => ({ ...prev, redisChannels: e.target.value }))}
                        placeholder="&* or &events:*"
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={createModal.redisBlockDangerous}
                      onChange={(e) => setCreateModal((prev) => ({ ...prev, redisBlockDangerous: e.target.checked }))}
                      className="rounded"
                    />
                    <span className="text-[11px] text-[var(--koda-text)]">
                      Block <code className="font-mono text-rose-300">@dangerous</code> (
                      <code className="font-mono text-[var(--koda-text-muted)]">-@dangerous</code>: FLUSHALL, KEYS, CONFIG, SHUTDOWN)
                    </span>
                  </label>
                </div>
              )}

              {/* Modal Footer */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--koda-border)]">
                <button
                  type="button"
                  disabled={createModal.isExecuting}
                  onClick={() => setCreateModal((prev) => ({ ...prev, isOpen: false }))}
                  className="px-3 py-1.5 rounded text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-elevated)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createModal.isExecuting || !createModal.username.trim()}
                  className="px-4 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold shadow transition-colors cursor-pointer disabled:opacity-50"
                >
                  {createModal.isExecuting ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* EDIT PERMISSIONS MODAL */}
      {/* ========================================================================= */}
      {permissionModal.isOpen && permissionModal.user && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => !permissionModal.isExecuting && setPermissionModal((prev) => ({ ...prev, isOpen: false }))}
        >
          <div
            className="w-full max-w-xl bg-[#1e1f26] border border-[#2f3241] rounded-xl shadow-2xl flex flex-col text-xs text-[var(--koda-text)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-amber-400" />
                <h3 className="font-semibold text-sm text-white">
                  Permissions: <span className="font-mono text-amber-300">{permissionModal.user.username}</span>
                  {permissionModal.user.host && <span className="font-mono text-[var(--koda-text-muted)]">@{permissionModal.user.host}</span>}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPermissionModal((prev) => ({ ...prev, isOpen: false }))}
                className="text-[var(--koda-text-muted)] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleConfirmSavePermissions} className="p-4 space-y-4">
              {/* MySQL / MariaDB Section */}
              {isMySQLLike(connection.driver) ? (
                <>
                  {!permissionModal.user.isRole && mysqlServerInfo?.supportsRoles && (
                    <div className="flex items-center gap-1 border-b border-[var(--koda-border)] pb-2">
                      <button
                        type="button"
                        onClick={() => setPermissionModal((prev) => ({ ...prev, mysqlPermTab: 'privileges' }))}
                        className={`px-3 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                          permissionModal.mysqlPermTab === 'privileges'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                        }`}
                      >
                        Privileges
                      </button>
                      <button
                        type="button"
                        onClick={() => setPermissionModal((prev) => ({ ...prev, mysqlPermTab: 'roles' }))}
                        className={`px-3 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                          permissionModal.mysqlPermTab === 'roles'
                            ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                            : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                        }`}
                      >
                        Roles &amp; Default Role ({permissionModal.mysqlAssignedRoles.length})
                      </button>
                    </div>
                  )}

                  {!permissionModal.user.isRole &&
                  mysqlServerInfo?.supportsRoles &&
                  permissionModal.mysqlPermTab === 'roles' ? (
                    <div className="space-y-3">
                      <div className="border border-[#2c303c] p-3 rounded-lg bg-[var(--koda-bg)] space-y-2">
                        <span className="font-semibold text-[var(--koda-text)] block">Assigned Roles</span>
                        {permissionModal.mysqlAssignedRoles.length === 0 ? (
                          <p className="text-[11px] text-zinc-500">No roles assigned to this user.</p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {permissionModal.mysqlAssignedRoles.map((r) => (
                              <span
                                key={`${r.name}@${r.host || ''}`}
                                className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-purple-500/15 border border-purple-500/30 text-purple-200 font-mono text-[11px]"
                              >
                                <span>
                                  {r.name}
                                  {connection.driver === 'mysql' && r.host ? `@${r.host}` : ''}
                                </span>
                                {r.isDefault && (
                                  <span className="text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-300">
                                    DEFAULT
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={permissionModal.isExecuting}
                                  onClick={() => handleRevokeMySqlRole(r.name, r.host)}
                                  className="text-[var(--koda-text-muted)] hover:text-rose-400 cursor-pointer"
                                  title="Revoke Role"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center gap-2 pt-2 border-t border-[#232530]">
                          <select
                            value={permissionModal.mysqlRoleToGrant}
                            onChange={(e) =>
                              setPermissionModal((prev) => ({ ...prev, mysqlRoleToGrant: e.target.value }))
                            }
                            className="flex-1 bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:outline-none font-mono"
                          >
                            <option value="">Select role to grant...</option>
                            {mysqlRoles
                              .filter(
                                (mr) =>
                                  !permissionModal.mysqlAssignedRoles.some(
                                    (ar) => ar.name === mr.username && (ar.host || '%') === (mr.host || '%')
                                  )
                              )
                              .map((mr) => {
                                const val =
                                  connection.driver === 'mysql' && mr.host
                                    ? `${mr.username}@${mr.host}`
                                    : mr.username;
                                return (
                                  <option key={`opt:${mr.username}@${mr.host || ''}`} value={val}>
                                    {mr.username}
                                    {connection.driver === 'mysql' && mr.host ? `@${mr.host}` : ''}
                                  </option>
                                );
                              })}
                          </select>
                          <button
                            type="button"
                            disabled={!permissionModal.mysqlRoleToGrant || permissionModal.isExecuting}
                            onClick={handleGrantMySqlRole}
                            className="px-3 py-1.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium cursor-pointer disabled:opacity-40"
                          >
                            Grant Role
                          </button>
                        </div>
                      </div>

                      <div className="border border-[#2c303c] p-3 rounded-lg bg-[var(--koda-bg)] space-y-2">
                        <span className="font-semibold text-[var(--koda-text)] block">
                          Default Role ({connection.driver === 'mariadb' ? 'SET DEFAULT ROLE ... FOR' : 'SET DEFAULT ROLE ... TO'})
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          {connection.driver === 'mysql' && (
                            <button
                              type="button"
                              disabled={permissionModal.isExecuting}
                              onClick={() => handleSetMySqlDefaultRole('ALL')}
                              className="px-2.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 text-[11px] font-mono cursor-pointer disabled:opacity-40"
                            >
                              SET DEFAULT ROLE ALL
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={permissionModal.isExecuting}
                            onClick={() => handleSetMySqlDefaultRole('NONE')}
                            className="px-2.5 py-1 rounded bg-zinc-700/30 border border-zinc-600/50 text-[var(--koda-text)] hover:bg-zinc-700/50 text-[11px] font-mono cursor-pointer disabled:opacity-40"
                          >
                            SET DEFAULT ROLE NONE
                          </button>
                        </div>
                        {permissionModal.mysqlAssignedRoles.length > 0 && (
                          <div className="flex items-center gap-2 pt-1">
                            <select
                              value={permissionModal.mysqlDefaultRoleName}
                              onChange={(e) =>
                                setPermissionModal((prev) => ({ ...prev, mysqlDefaultRoleName: e.target.value }))
                              }
                              className="flex-1 bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:outline-none font-mono"
                            >
                              <option value="">Select default role...</option>
                              {permissionModal.mysqlAssignedRoles.map((r) => (
                                <option key={`def:${r.name}@${r.host || ''}`} value={r.name}>
                                  {r.name}
                                  {connection.driver === 'mysql' && r.host ? `@${r.host}` : ''}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!permissionModal.mysqlDefaultRoleName || permissionModal.isExecuting}
                              onClick={() => handleSetMySqlDefaultRole('SINGLE', permissionModal.mysqlDefaultRoleName)}
                              className="px-3 py-1.5 rounded bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-medium cursor-pointer disabled:opacity-40"
                            >
                              Set Default
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Database Scope */}
                      <div>
                        <label className="block text-[var(--koda-text)] font-medium mb-1">Database Scope</label>
                        <select
                          value={permissionModal.dbScope}
                          onChange={(e) => setPermissionModal((prev) => ({ ...prev, dbScope: e.target.value }))}
                          className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:outline-none"
                        >
                          <option value="*.*">*.* (All Databases &amp; Tables)</option>
                          {availableDatabases.map((db) => (
                            <option key={db} value={db}>
                              {db}.* (Database: {db})
                            </option>
                          ))}
                        </select>
                      </div>

                  {/* Object Privileges */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-[var(--koda-text)]">Database Object Privileges</span>
                      <div className="flex items-center gap-2 text-[10px]">
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['SELECT'],
                            }))
                          }
                          className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                        >
                          Read Only
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
                            }))
                          }
                          className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                        >
                          Read & Write
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['ALL PRIVILEGES'],
                            }))
                          }
                          className="text-amber-400 hover:underline cursor-pointer"
                        >
                          All Privileges
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: [],
                            }))
                          }
                          className="text-[var(--koda-text-muted)] hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 p-2.5 bg-[var(--koda-bg)] rounded border border-[var(--koda-border)]">
                      {MYSQL_OBJECT_PRIVILEGES.map((priv) => {
                        const isChecked =
                          permissionModal.selectedPrivileges.includes('ALL PRIVILEGES') ||
                          permissionModal.selectedPrivileges.includes(priv);
                        return (
                          <label
                            key={priv}
                            className={`flex items-center gap-1.5 p-1 rounded cursor-pointer transition-colors ${
                              isChecked ? 'text-[var(--koda-text)] bg-[var(--koda-accent-hover)]/10' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleTogglePrivilege(priv)}
                              className="rounded"
                            />
                            <span className="truncate text-[11px] font-mono">{priv}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Administrative Privileges */}
                  <div>
                    <span className="font-semibold text-[var(--koda-text)] block mb-1.5">Administrative Privileges</span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-2.5 bg-[var(--koda-bg)] rounded border border-[var(--koda-border)]">
                      {MYSQL_ADMIN_PRIVILEGES.map((priv) => {
                        const isChecked =
                          permissionModal.selectedPrivileges.includes('ALL PRIVILEGES') ||
                          permissionModal.selectedPrivileges.includes(priv);
                        return (
                          <label
                            key={priv}
                            className={`flex items-center gap-1.5 p-1 rounded cursor-pointer transition-colors ${
                              isChecked ? 'text-amber-200 bg-amber-500/10' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleTogglePrivilege(priv)}
                              className="rounded"
                            />
                            <span className="truncate text-[11px] font-mono">{priv}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Grant Option */}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permissionModal.withGrantOption}
                      onChange={(e) => setPermissionModal((prev) => ({ ...prev, withGrantOption: e.target.checked }))}
                      className="rounded"
                    />
                    <span className="text-[var(--koda-text)]">WITH GRANT OPTION (Allow user to grant permissions to others)</span>
                  </label>

                  {/* Existing Grants Output */}
                  {permissionModal.rawGrants.length > 0 && (
                    <div>
                      <span className="text-[var(--koda-text-muted)] block mb-1 font-medium">Current Grants on Server:</span>
                      <pre className="p-2 bg-[var(--koda-surface-alt)] rounded border border-[var(--koda-border)] font-mono text-[10px] text-[var(--koda-text-muted)] overflow-x-auto max-h-24">
                        {permissionModal.rawGrants.join('\n')}
                      </pre>
                    </div>
                  )}
                    </>
                  )}
                </>
              ) : connection.driver === 'clickhouse' ? (
                <>
                  {/* ClickHouse Scope Selection (*.*, <db>.*, <db>.<table>) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">Database Scope</label>
                      <select
                        value={permissionModal.dbScope}
                        onChange={(e) =>
                          setPermissionModal((prev) => ({
                            ...prev,
                            dbScope: e.target.value,
                            chTableScope: e.target.value === '*.*' ? '' : prev.chTableScope,
                          }))
                        }
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:outline-none"
                      >
                        <option value="*.*">*.* (All Databases &amp; Tables)</option>
                        {availableDatabases.map((db) => (
                          <option key={db} value={db}>
                            {db}.* (Database: {db})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">
                        Table Scope <span className="text-zinc-500 font-normal">(optional, for db.table)</span>
                      </label>
                      <input
                        type="text"
                        disabled={permissionModal.dbScope === '*.*'}
                        value={permissionModal.chTableScope}
                        onChange={(e) =>
                          setPermissionModal((prev) => ({ ...prev, chTableScope: e.target.value }))
                        }
                        placeholder={permissionModal.dbScope === '*.*' ? 'Select a database first' : 'Leave blank for *'}
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:outline-none disabled:opacity-50"
                      />
                    </div>
                  </div>

                  {/* ClickHouse Privileges */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-[var(--koda-text)]">ClickHouse Privileges</span>
                      <div className="flex items-center gap-2 text-[10px]">
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['SELECT', 'SHOW'],
                            }))
                          }
                          className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                        >
                          Read Only
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['SELECT', 'INSERT', 'ALTER', 'SHOW'],
                            }))
                          }
                          className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                        >
                          Read &amp; Write
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['ALL'],
                            }))
                          }
                          className="text-amber-400 hover:underline cursor-pointer"
                        >
                          All
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: [],
                            }))
                          }
                          className="text-[var(--koda-text-muted)] hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-2.5 bg-[var(--koda-bg)] rounded border border-[var(--koda-border)]">
                      {CLICKHOUSE_PRIVILEGES.map((priv) => {
                        const isChecked =
                          permissionModal.selectedPrivileges.includes('ALL') ||
                          permissionModal.selectedPrivileges.includes(priv);
                        return (
                          <label
                            key={priv}
                            className={`flex items-center gap-1.5 p-1 rounded cursor-pointer transition-colors ${
                              isChecked ? 'text-[var(--koda-text)] bg-[var(--koda-accent-hover)]/10' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleTogglePrivilege(priv)}
                              className="rounded"
                            />
                            <span className="truncate text-[11px] font-mono">{priv}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Grant Option */}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permissionModal.withGrantOption}
                      onChange={(e) => setPermissionModal((prev) => ({ ...prev, withGrantOption: e.target.checked }))}
                      className="rounded"
                    />
                    <span className="text-[var(--koda-text)]">WITH GRANT OPTION (Allow user to grant permissions to others)</span>
                  </label>

                  {/* Existing Grants Output */}
                  {permissionModal.isLoadingGrants ? (
                    <div className="text-[11px] text-[var(--koda-text-muted)] font-mono">Loading current grants...</div>
                  ) : (
                    permissionModal.rawGrants.length > 0 && (
                      <div>
                        <span className="text-[var(--koda-text-muted)] block mb-1 font-medium">Current Grants on Server:</span>
                        <pre className="p-2 bg-[var(--koda-surface-alt)] rounded border border-[var(--koda-border)] font-mono text-[10px] text-[var(--koda-text-muted)] overflow-x-auto max-h-24">
                          {permissionModal.rawGrants.join('\n')}
                        </pre>
                      </div>
                    )
                  )}
                </>
              ) : connection.driver === 'oracle' ? (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-[var(--koda-text)]">Oracle System Privileges &amp; Roles</span>
                      <div className="flex items-center gap-2 text-[10px]">
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['CREATE SESSION'],
                            }))
                          }
                          className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                        >
                          Read Only
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['CREATE SESSION', 'CREATE TABLE', 'CREATE VIEW', 'CREATE SEQUENCE', 'CREATE PROCEDURE'],
                            }))
                          }
                          className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                        >
                          Read &amp; Write
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissionModal((prev) => ({
                              ...prev,
                              selectedPrivileges: ['CONNECT', 'RESOURCE', 'DBA'],
                            }))
                          }
                          className="text-amber-400 hover:underline cursor-pointer"
                        >
                          DBA
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-2.5 bg-[var(--koda-bg)] rounded border border-[var(--koda-border)]">
                      {ORACLE_PRIVILEGES.map((priv) => {
                        const isChecked = permissionModal.selectedPrivileges.includes(priv);
                        return (
                          <label
                            key={priv}
                            className={`flex items-center gap-1.5 p-1 rounded cursor-pointer transition-colors ${
                              isChecked ? 'text-[var(--koda-text)] bg-[var(--koda-accent-hover)]/10' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleTogglePrivilege(priv)}
                              className="rounded"
                            />
                            <span className="truncate text-[11px] font-mono">{priv}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  {permissionModal.isLoadingGrants ? (
                    <div className="text-[11px] text-[var(--koda-text-muted)] font-mono">Loading current grants...</div>
                  ) : (
                    permissionModal.rawGrants.length > 0 && (
                      <div>
                        <span className="text-[var(--koda-text-muted)] block mb-1 font-medium">Current Privileges &amp; Roles:</span>
                        <pre className="p-2 bg-[var(--koda-surface-alt)] rounded border border-[var(--koda-border)] font-mono text-[10px] text-[var(--koda-text-muted)] overflow-x-auto max-h-24">
                          {permissionModal.rawGrants.join(', ')}
                        </pre>
                      </div>
                    )
                  )}
                </div>
              ) : connection.driver === 'redis' ? (
                <div className="space-y-3">
                  <div className="border border-[#2c303c] p-3 rounded-lg bg-[var(--koda-bg)]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={permissionModal.pgCanLogin}
                        onChange={(e) => setPermissionModal((prev) => ({ ...prev, pgCanLogin: e.target.checked }))}
                        className="rounded"
                      />
                      <div>
                        <span className="font-semibold text-[var(--koda-text)]">User Active (on / off)</span>
                        <p className="text-[10px] text-zinc-500">Enable or disable this Redis ACL user.</p>
                      </div>
                    </label>
                  </div>

                  {permissionModal.redisAclDetails && (
                    <div className="border border-[#2c303c] p-2.5 rounded-lg bg-[var(--koda-surface-alt)] space-y-1.5 text-[11px]">
                      <span className="font-semibold text-[var(--koda-text)] block">ACL GETUSER Inspection</span>
                      <div className="flex flex-wrap gap-1.5 items-center">
                        <span className="text-zinc-500">Flags:</span>
                        {permissionModal.redisAclDetails.flags.length > 0 ? (
                          permissionModal.redisAclDetails.flags.map((f) => (
                            <span key={f} className="px-1.5 py-0.5 rounded bg-[#1e2029] text-[var(--koda-text)] font-mono text-[10px]">
                              {f}
                            </span>
                          ))
                        ) : (
                          <span className="text-zinc-500 font-mono">none</span>
                        )}
                      </div>
                      {permissionModal.redisAclDetails.commands && (
                        <div className="font-mono text-[10px] text-[var(--koda-text)] break-all">
                          <span className="text-zinc-500">Commands: </span>
                          {permissionModal.redisAclDetails.commands}
                        </div>
                      )}
                      {permissionModal.redisAclDetails.selectors.length > 0 && (
                        <div className="font-mono text-[10px] text-purple-300 break-all">
                          <span className="text-zinc-500">Selectors (Redis 7+): </span>
                          {permissionModal.redisAclDetails.selectors.join(' | ')}
                        </div>
                      )}
                    </div>
                  )}

                  <div>
                    <span className="font-semibold text-[var(--koda-text)] block mb-1.5">Redis ACL Command Categories</span>
                    <div className="grid grid-cols-3 gap-2">
                      {(['+@all', '+@read', '+@write', '+@pubsub', '+@scripting', '+@connection'] as const).map((flag) => {
                        const isChecked =
                          permissionModal.selectedPrivileges.includes('+@all') ||
                          permissionModal.selectedPrivileges.includes(flag);
                        return (
                          <label
                            key={flag}
                            className={`flex items-center gap-1.5 p-2 rounded border cursor-pointer transition-colors ${
                              isChecked
                                ? 'border-[var(--koda-accent)]/40 bg-[var(--koda-accent-hover)]/10 text-[var(--koda-text)]'
                                : 'border-[var(--koda-border)] bg-[var(--koda-bg)] text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() =>
                                setPermissionModal((prev) => {
                                  if (flag === '+@all') {
                                    return {
                                      ...prev,
                                      selectedPrivileges: prev.selectedPrivileges.includes('+@all') ? [] : ['+@all'],
                                    };
                                  }
                                  const withoutAll = prev.selectedPrivileges.filter((p) => p !== '+@all');
                                  return {
                                    ...prev,
                                    selectedPrivileges: withoutAll.includes(flag)
                                      ? withoutAll.filter((p) => p !== flag)
                                      : [...withoutAll, flag],
                                  };
                                })
                              }
                              className="rounded"
                            />
                            <span className="text-[11px] font-mono">{flag}</span>
                          </label>
                        );
                      })}
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer mt-2 p-2 rounded border border-[var(--koda-border)] bg-[var(--koda-bg)]">
                      <input
                        type="checkbox"
                        checked={permissionModal.redisBlockDangerous}
                        onChange={(e) => setPermissionModal((prev) => ({ ...prev, redisBlockDangerous: e.target.checked }))}
                        className="rounded"
                      />
                      <span className="text-[11px] text-[var(--koda-text)]">
                        Block <code className="font-mono text-rose-300">@dangerous</code> (
                        <code className="font-mono text-[var(--koda-text-muted)]">-@dangerous</code>)
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">Key Patterns (~)</label>
                      <input
                        type="text"
                        value={permissionModal.redisKeyPatterns}
                        onChange={(e) => setPermissionModal((prev) => ({ ...prev, redisKeyPatterns: e.target.value }))}
                        placeholder="~* or ~app:* ~public:*"
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[var(--koda-text)] font-medium mb-1">Pub/Sub Channels (&amp;)</label>
                      <input
                        type="text"
                        value={permissionModal.redisChannels}
                        onChange={(e) => setPermissionModal((prev) => ({ ...prev, redisChannels: e.target.value }))}
                        placeholder="&* or &events:*"
                        className="w-full bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                      />
                    </div>
                  </div>

                  {permissionModal.isLoadingGrants ? (
                    <div className="text-[11px] text-[var(--koda-text-muted)] font-mono">Loading Redis ACL details...</div>
                  ) : (
                    permissionModal.rawGrants.length > 0 && (
                      <div>
                        <span className="text-[var(--koda-text-muted)] block mb-1 font-medium">Raw ACL GETUSER Output:</span>
                        <pre className="p-2 bg-[var(--koda-surface-alt)] rounded border border-[var(--koda-border)] font-mono text-[10px] text-[var(--koda-text-muted)] overflow-x-auto max-h-24">
                          {permissionModal.rawGrants.join('\n')}
                        </pre>
                      </div>
                    )
                  )}
                </div>
              ) : (
                /* PostgreSQL Section */
                <div className="space-y-3">
                  <div className="flex items-center gap-1 border-b border-[var(--koda-border)] pb-2">
                    <button
                      type="button"
                      onClick={() => setPermissionModal((prev) => ({ ...prev, pgTab: 'privileges' }))}
                      className={`px-3 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                        permissionModal.pgTab === 'privileges'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                          : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                      }`}
                    >
                      Privileges &amp; Attributes
                    </button>
                    <button
                      type="button"
                      onClick={() => setPermissionModal((prev) => ({ ...prev, pgTab: 'memberOf' }))}
                      className={`px-3 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                        permissionModal.pgTab === 'memberOf'
                          ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                          : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                      }`}
                    >
                      Member Of ({permissionModal.pgMemberOf.length})
                    </button>
                  </div>

                  {permissionModal.pgTab === 'memberOf' ? (
                    <div className="border border-[#2c303c] p-3 rounded-lg bg-[var(--koda-bg)] space-y-3">
                      <span className="font-semibold text-[var(--koda-text)] block">Role Memberships</span>
                      {permissionModal.isLoadingGrants ? (
                        <div className="text-[11px] text-[var(--koda-text-muted)] font-mono">Loading role memberships...</div>
                      ) : permissionModal.pgMemberOf.length === 0 ? (
                        <p className="text-[11px] text-zinc-500">Not a member of any roles.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {permissionModal.pgMemberOf.map((roleName) => (
                            <span
                              key={roleName}
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-purple-500/15 border border-purple-500/30 text-purple-200 font-mono text-[11px]"
                            >
                              <span>{roleName}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setPermissionModal((prev) => ({
                                    ...prev,
                                    pgMemberOf: prev.pgMemberOf.filter((r) => r !== roleName),
                                  }))
                                }
                                className="text-[var(--koda-text-muted)] hover:text-rose-400 cursor-pointer"
                                title={`Revoke ${roleName}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-2 border-t border-[#232530]">
                        <select
                          value={permissionModal.pgRoleToAdd}
                          onChange={(e) =>
                            setPermissionModal((prev) => ({ ...prev, pgRoleToAdd: e.target.value }))
                          }
                          className="flex-1 bg-[#131419] px-2.5 py-1.5 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:outline-none font-mono"
                        >
                          <option value="">Select role to grant...</option>
                          {users
                            .filter(
                              (r) =>
                                r.username !== permissionModal.user?.username &&
                                !permissionModal.pgMemberOf.includes(r.username)
                            )
                            .map((r) => (
                              <option key={r.username} value={r.username}>
                                {r.username}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!permissionModal.pgRoleToAdd}
                          onClick={() =>
                            setPermissionModal((prev) => {
                              if (!prev.pgRoleToAdd || prev.pgMemberOf.includes(prev.pgRoleToAdd)) return prev;
                              return {
                                ...prev,
                                pgMemberOf: [...prev.pgMemberOf, prev.pgRoleToAdd],
                                pgRoleToAdd: '',
                              };
                            })
                          }
                          className="px-3 py-1.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium cursor-pointer disabled:opacity-40"
                        >
                          Grant Role
                        </button>
                      </div>
                      <p className="text-[10px] text-zinc-500">
                        Changes to role memberships (<code className="font-mono">GRANT</code> / <code className="font-mono">REVOKE</code>) are applied atomically when you click Save Permissions.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="border border-[#2c303c] p-3 rounded-lg bg-[var(--koda-bg)] space-y-2.5">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={permissionModal.pgCanLogin}
                            onChange={(e) => setPermissionModal((prev) => ({ ...prev, pgCanLogin: e.target.checked }))}
                            className="rounded"
                          />
                          <div>
                            <span className="font-semibold text-[var(--koda-text)]">Can Login (LOGIN)</span>
                            <p className="text-[10px] text-zinc-500">Allows role to connect to the database directly.</p>
                          </div>
                        </label>

                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={permissionModal.pgSuperuser}
                            onChange={(e) => setPermissionModal((prev) => ({ ...prev, pgSuperuser: e.target.checked }))}
                            className="rounded"
                          />
                          <div>
                            <span className="font-semibold text-rose-300">Superuser (SUPERUSER)</span>
                            <p className="text-[10px] text-zinc-500">Full administrative powers across the entire database cluster.</p>
                          </div>
                        </label>

                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={permissionModal.pgCreateDb}
                            onChange={(e) => setPermissionModal((prev) => ({ ...prev, pgCreateDb: e.target.checked }))}
                            className="rounded"
                          />
                          <div>
                            <span className="font-semibold text-[var(--koda-text)]">Create Database (CREATEDB)</span>
                            <p className="text-[10px] text-zinc-500">Permits role to create new PostgreSQL databases.</p>
                          </div>
                        </label>

                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={permissionModal.pgCreateRole}
                            onChange={(e) => setPermissionModal((prev) => ({ ...prev, pgCreateRole: e.target.checked }))}
                            className="rounded"
                          />
                          <div>
                            <span className="font-semibold text-[var(--koda-text)]">Create Roles (CREATEROLE)</span>
                            <p className="text-[10px] text-zinc-500">Permits role to create other users and roles.</p>
                          </div>
                        </label>

                        <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[#232530]">
                          <div>
                            <label className="block text-[var(--koda-text-muted)] text-[11px] mb-1">CONNECTION LIMIT</label>
                            <input
                              type="number"
                              value={permissionModal.pgConnLimit}
                              onChange={(e) => setPermissionModal((prev) => ({ ...prev, pgConnLimit: e.target.value }))}
                              placeholder="-1 (unlimited)"
                              className="w-full bg-[#131419] px-2 py-1 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[var(--koda-text-muted)] text-[11px] mb-1">VALID UNTIL</label>
                            <input
                              type="text"
                              value={permissionModal.pgValidUntil}
                              onChange={(e) => setPermissionModal((prev) => ({ ...prev, pgValidUntil: e.target.value }))}
                              placeholder="e.g. 2027-12-31 or blank"
                              className="w-full bg-[#131419] px-2 py-1 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      {!permissionModal.pgSuperuser && (
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="font-semibold text-[var(--koda-text)]">Schema &amp; Table Privileges (public schema)</span>
                            <div className="flex items-center gap-2 text-[10px]">
                              <button
                                type="button"
                                onClick={() =>
                                  setPermissionModal((prev) => ({
                                    ...prev,
                                    selectedPrivileges: ['SELECT'],
                                  }))
                                }
                                className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                              >
                                Read Only
                              </button>
                              <span>•</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setPermissionModal((prev) => ({
                                    ...prev,
                                    selectedPrivileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
                                  }))
                                }
                                className="text-[var(--koda-accent)] hover:underline cursor-pointer"
                              >
                                Read &amp; Write
                              </button>
                              <span>•</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setPermissionModal((prev) => ({
                                    ...prev,
                                    selectedPrivileges: ['ALL PRIVILEGES'],
                                  }))
                                }
                                className="text-amber-400 hover:underline cursor-pointer"
                              >
                                All Privileges
                              </button>
                              <span>•</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setPermissionModal((prev) => ({
                                    ...prev,
                                    selectedPrivileges: [],
                                  }))
                                }
                                className="text-[var(--koda-text-muted)] hover:underline cursor-pointer"
                              >
                                Clear
                              </button>
                            </div>
                          </div>
                          <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 p-2.5 bg-[var(--koda-bg)] rounded border border-[var(--koda-border)]">
                            {POSTGRES_OBJECT_PRIVILEGES.map((priv) => {
                              const isChecked =
                                permissionModal.selectedPrivileges.includes('ALL PRIVILEGES') ||
                                permissionModal.selectedPrivileges.includes(priv);
                              return (
                                <label
                                  key={priv}
                                  className={`flex items-center gap-1.5 p-1 rounded cursor-pointer transition-colors ${
                                    isChecked ? 'text-[var(--koda-text)] bg-[var(--koda-accent-hover)]/10' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => handleTogglePrivilege(priv)}
                                    className="rounded"
                                  />
                                  <span className="truncate text-[11px] font-mono">{priv}</span>
                                </label>
                              );
                            })}
                          </div>
                          <label className="flex items-center gap-2 cursor-pointer mt-2">
                            <input
                              type="checkbox"
                              checked={permissionModal.pgApplyToFutureTables}
                              onChange={(e) =>
                                setPermissionModal((prev) => ({ ...prev, pgApplyToFutureTables: e.target.checked }))
                              }
                              className="rounded"
                            />
                            <span className="text-[var(--koda-text)] text-[11px]">
                              Apply to future tables (<code className="font-mono text-[var(--koda-text-muted)]">ALTER DEFAULT PRIVILEGES</code>)
                            </span>
                          </label>
                        </div>
                      )}

                      {/* Existing Grants Output */}
                      {permissionModal.rawGrants.length > 0 && (
                        <div>
                          <span className="text-[var(--koda-text-muted)] block mb-1 font-medium">Detected Table Grants:</span>
                          <pre className="p-2 bg-[var(--koda-surface-alt)] rounded border border-[var(--koda-border)] font-mono text-[10px] text-[var(--koda-text-muted)] overflow-x-auto max-h-24">
                            {permissionModal.rawGrants.join('\n')}
                          </pre>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Footer */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--koda-border)]">
                <button
                  type="button"
                  disabled={permissionModal.isExecuting}
                  onClick={() => setPermissionModal((prev) => ({ ...prev, isOpen: false }))}
                  className="px-3 py-1.5 rounded text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-elevated)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={permissionModal.isExecuting}
                  className="px-4 py-1.5 rounded bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-medium shadow transition-colors cursor-pointer disabled:opacity-50"
                >
                  {permissionModal.isExecuting ? 'Applying...' : 'Save Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CHANGE PASSWORD MODAL */}
      {/* ========================================================================= */}
      {passwordModal.isOpen && passwordModal.user && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => !passwordModal.isExecuting && setPasswordModal((prev) => ({ ...prev, isOpen: false }))}
        >
          <div
            className="w-full max-w-sm bg-[#1e1f26] border border-[#2f3241] rounded-xl shadow-2xl flex flex-col text-xs text-[var(--koda-text)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]">
              <div className="flex items-center gap-2">
                <Key className="h-4 w-4 text-amber-400" />
                <h3 className="font-semibold text-sm text-white">
                  Change Password: <span className="font-mono text-[var(--koda-text)]">{passwordModal.user.username}</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModal((prev) => ({ ...prev, isOpen: false }))}
                className="text-[var(--koda-text-muted)] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleConfirmChangePassword} className="p-4 space-y-3.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[var(--koda-text)] font-medium">New Password</label>
                  <button
                    type="button"
                    onClick={() =>
                      setPasswordModal((prev) => ({
                        ...prev,
                        password: generateSecurePassword(14),
                        showPassword: true,
                      }))
                    }
                    className="flex items-center gap-1 text-[10px] text-amber-400 hover:underline cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Generate</span>
                  </button>
                </div>
                <div className="relative flex items-center">
                  <input
                    type={passwordModal.showPassword ? 'text' : 'password'}
                    placeholder="Enter new password"
                    value={passwordModal.password}
                    onChange={(e) => setPasswordModal((prev) => ({ ...prev, password: e.target.value }))}
                    required
                    autoFocus
                    className="w-full bg-[#131419] px-2.5 py-1.5 pr-8 rounded text-xs text-[var(--koda-text)] border border-[#2c303c] focus:border-[var(--koda-accent)] focus:outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setPasswordModal((prev) => ({ ...prev, showPassword: !prev.showPassword }))}
                    className="absolute right-2 text-[var(--koda-text-muted)] hover:text-white"
                  >
                    {passwordModal.showPassword ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              {/* Footer */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--koda-border)]">
                <button
                  type="button"
                  disabled={passwordModal.isExecuting}
                  onClick={() => setPasswordModal((prev) => ({ ...prev, isOpen: false }))}
                  className="px-3 py-1.5 rounded text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-elevated)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={passwordModal.isExecuting || !passwordModal.password}
                  className="px-4 py-1.5 rounded bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-medium shadow transition-colors cursor-pointer disabled:opacity-50"
                >
                  {passwordModal.isExecuting ? 'Saving...' : 'Change Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MSSQL DELETE LOGIN MODAL */}
      {/* ========================================================================= */}
      {mssqlDeleteModal.isOpen && mssqlDeleteModal.user && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => !mssqlDeleteModal.isExecuting && setMssqlDeleteModal((prev) => ({ ...prev, isOpen: false }))}
        >
          <div
            className="w-full max-w-lg bg-[#1e1f26] border border-[#2f3241] rounded-xl shadow-2xl flex flex-col text-xs text-[var(--koda-text)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]">
              <div className="flex items-center gap-2">
                <Trash2 className="h-4 w-4 text-rose-400" />
                <h3 className="font-semibold text-sm text-white">
                  Delete SQL Server Login:{' '}
                  <span className="font-mono text-rose-300">{mssqlDeleteModal.user.username}</span>
                </h3>
              </div>
              <button
                type="button"
                disabled={mssqlDeleteModal.isExecuting}
                onClick={() => setMssqlDeleteModal((prev) => ({ ...prev, isOpen: false }))}
                className="text-[var(--koda-text-muted)] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleConfirmMssqlDelete} className="p-4 space-y-3 max-h-[75vh] overflow-y-auto">
              {mssqlDeleteModal.isLoading ? (
                <div className="py-6 text-center text-[var(--koda-text-muted)]">
                  Inspecting mapped database users and active sessions...
                </div>
              ) : (
                <>
                  {/* Active Sessions */}
                  <div className="border border-[#2c303c] rounded bg-[var(--koda-bg)] p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--koda-text)]">
                        Active Sessions ({mssqlDeleteModal.activeSessions.length})
                      </span>
                    </div>
                    {mssqlDeleteModal.sessionsError ? (
                      <p className="text-[11px] text-amber-400">{mssqlDeleteModal.sessionsError}</p>
                    ) : mssqlDeleteModal.activeSessions.length === 0 ? (
                      <p className="text-[11px] text-[var(--koda-text-muted)]">No active sessions found for this login.</p>
                    ) : (
                      <>
                        <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] flex items-start gap-2">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>
                            SQL Server will reject <code className="font-mono">DROP LOGIN</code> while this login has active sessions.
                          </span>
                        </div>
                        <div className="max-h-28 overflow-y-auto space-y-1">
                          {mssqlDeleteModal.activeSessions.map((s) => (
                            <div
                              key={s.sessionId}
                              className="flex items-center justify-between px-2 py-1 rounded bg-[#1a1c24] text-[11px] font-mono text-[var(--koda-text)]"
                            >
                              <span>
                                SPID {s.sessionId} ({s.status})
                              </span>
                              <span className="text-[var(--koda-text-muted)] truncate max-w-[260px]">
                                {s.dbName || '-'} · {s.hostName || '-'} · {s.programName || '-'}
                              </span>
                            </div>
                          ))}
                        </div>
                        <label className="flex items-center gap-2 cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={mssqlDeleteModal.killActiveSessions}
                            onChange={(e) =>
                              setMssqlDeleteModal((prev) => ({ ...prev, killActiveSessions: e.target.checked }))
                            }
                            className="rounded"
                          />
                          <span className="text-[var(--koda-text)]">
                            Terminate active sessions (<code className="font-mono text-rose-300">KILL</code>) before dropping login
                          </span>
                        </label>
                      </>
                    )}
                  </div>

                  {/* Mapped Databases */}
                  <div className="border border-[#2c303c] rounded bg-[var(--koda-bg)] p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--koda-text)]">
                        Mapped Database Users ({mssqlDeleteModal.mappedUsers.length})
                      </span>
                      {mssqlDeleteModal.mappedUsers.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setMssqlDeleteModal((prev) => ({
                              ...prev,
                              selectedDatabases:
                                prev.selectedDatabases.length === prev.mappedUsers.length
                                  ? []
                                  : prev.mappedUsers.map((m) => m.database),
                            }))
                          }
                          className="text-[10px] text-amber-400 hover:underline cursor-pointer"
                        >
                          {mssqlDeleteModal.selectedDatabases.length === mssqlDeleteModal.mappedUsers.length
                            ? 'Deselect All'
                            : 'Select All'}
                        </button>
                      )}
                    </div>
                    {mssqlDeleteModal.mappedUsers.length === 0 ? (
                      <p className="text-[11px] text-[var(--koda-text-muted)]">
                        No mapped database users found across online databases.
                      </p>
                    ) : (
                      <div className="max-h-36 overflow-y-auto space-y-1">
                        {mssqlDeleteModal.mappedUsers.map((m) => {
                          const checked = mssqlDeleteModal.selectedDatabases.includes(m.database);
                          return (
                            <label
                              key={`${m.database}:${m.dbUsername}`}
                              className="flex items-center justify-between px-2 py-1 rounded bg-[#1a1c24] cursor-pointer hover:bg-[#232632]"
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setMssqlDeleteModal((prev) => ({
                                      ...prev,
                                      selectedDatabases: e.target.checked
                                        ? [...prev.selectedDatabases, m.database]
                                        : prev.selectedDatabases.filter((d) => d !== m.database),
                                    }))
                                  }
                                  className="rounded"
                                />
                                <span className="font-mono text-[var(--koda-text)]">{m.database}</span>
                              </div>
                              <span className="font-mono text-[11px] text-[var(--koda-text-muted)]">
                                user: {m.dbUsername}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                    <p className="text-[10px] text-[var(--koda-text-muted)]">
                      Dropping mapped users prevents orphaned database users after <code className="font-mono">DROP LOGIN</code>.
                    </p>
                  </div>
                </>
              )}

              {/* Footer */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--koda-border)]">
                <button
                  type="button"
                  disabled={mssqlDeleteModal.isExecuting}
                  onClick={() => setMssqlDeleteModal((prev) => ({ ...prev, isOpen: false }))}
                  className="px-3 py-1.5 rounded text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-elevated)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={mssqlDeleteModal.isLoading || mssqlDeleteModal.isExecuting}
                  className="px-4 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold shadow transition-colors cursor-pointer disabled:opacity-50"
                >
                  {mssqlDeleteModal.isExecuting ? 'Deleting...' : 'Delete Login'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
