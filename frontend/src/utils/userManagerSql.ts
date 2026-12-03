import { mssqlString, quoteMySqlAccount, quoteSqlIdentifier } from './sqlIdentifier.ts';

export interface PgPermissionSqlOptions {
  username: string;
  schema: string;
  superuser: boolean;
  createDb: boolean;
  createRole: boolean;
  canLogin: boolean;
  selectedPrivileges: string[];
  applyToFutureTables?: boolean;
  connLimit?: number | null;
  validUntil?: string | null;
  grantRoles?: string[];
  revokeRoles?: string[];
}

/**
 * Builds an atomic PostgreSQL role, attribute, membership & schema privilege update script wrapped in BEGIN/COMMIT.
 */
export function buildPgPermissionSql(opts: PgPermissionSqlOptions): string {
  const pgUser = quoteSqlIdentifier('postgres', opts.username);
  const pgSchema = quoteSqlIdentifier('postgres', opts.schema);
  const superClause = opts.superuser ? ' SUPERUSER' : ' NOSUPERUSER';
  const dbClause = opts.createDb ? ' CREATEDB' : ' NOCREATEDB';
  const roleClause = opts.createRole ? ' CREATEROLE' : ' NOCREATEROLE';
  const loginClause = opts.canLogin ? ' LOGIN' : ' NOLOGIN';
  const connLimitClause =
    opts.connLimit !== undefined && opts.connLimit !== null && Number.isFinite(opts.connLimit)
      ? ` CONNECTION LIMIT ${Math.trunc(opts.connLimit)}`
      : '';
  let validUntilClause = '';
  if (opts.validUntil !== undefined) {
    const trimmedValid = opts.validUntil ? opts.validUntil.trim() : '';
    validUntilClause = trimmedValid
      ? ` VALID UNTIL '${trimmedValid.replace(/'/g, "''")}'`
      : ` VALID UNTIL 'infinity'`;
  }

  const statements: string[] = [
    `ALTER ROLE ${pgUser} WITH${superClause}${dbClause}${roleClause}${loginClause}${connLimitClause}${validUntilClause};`,
  ];

  if (!opts.superuser) {
    statements.push(
      `REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA ${pgSchema} FROM ${pgUser};`,
      `REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA ${pgSchema} FROM ${pgUser};`
    );
    if (opts.selectedPrivileges.length > 0) {
      const privsStr = opts.selectedPrivileges.includes('ALL PRIVILEGES')
        ? 'ALL PRIVILEGES'
        : opts.selectedPrivileges.join(', ');
      statements.push(
        `GRANT USAGE ON SCHEMA ${pgSchema} TO ${pgUser};`,
        `GRANT ${privsStr} ON ALL TABLES IN SCHEMA ${pgSchema} TO ${pgUser};`
      );
      if (opts.selectedPrivileges.some((p) => ['INSERT', 'UPDATE', 'ALL PRIVILEGES'].includes(p))) {
        statements.push(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${pgSchema} TO ${pgUser};`);
      }
      if (opts.applyToFutureTables) {
        statements.push(
          `ALTER DEFAULT PRIVILEGES IN SCHEMA ${pgSchema} GRANT ${privsStr} ON TABLES TO ${pgUser};`
        );
        if (opts.selectedPrivileges.some((p) => ['INSERT', 'UPDATE', 'ALL PRIVILEGES'].includes(p))) {
          statements.push(
            `ALTER DEFAULT PRIVILEGES IN SCHEMA ${pgSchema} GRANT USAGE, SELECT ON SEQUENCES TO ${pgUser};`
          );
        }
      }
    }
  }

  for (const role of opts.revokeRoles || []) {
    const trimmed = role.trim();
    if (trimmed) {
      statements.push(`REVOKE ${quoteSqlIdentifier('postgres', trimmed)} FROM ${pgUser};`);
    }
  }

  for (const role of opts.grantRoles || []) {
    const trimmed = role.trim();
    if (trimmed) {
      statements.push(`GRANT ${quoteSqlIdentifier('postgres', trimmed)} TO ${pgUser};`);
    }
  }

  return `BEGIN; ${statements.join(' ')} COMMIT;`;
}

export interface PgCreateRoleSqlOptions {
  username: string;
  schema: string;
  passwordClause?: string;
  canLogin: boolean;
  superuser: boolean;
  createDb: boolean;
  createRole: boolean;
  connLimit?: number | null;
  validUntil?: string | null;
  selectedPrivileges: string[];
  applyToFutureTables?: boolean;
}

/**
 * Builds an atomic PostgreSQL CREATE ROLE + optional schema & default privileges script wrapped in BEGIN/COMMIT.
 */
export function buildPgCreateRoleSql(opts: PgCreateRoleSqlOptions): string {
  const pgUser = quoteSqlIdentifier('postgres', opts.username);
  const pgSchema = quoteSqlIdentifier('postgres', opts.schema);
  const loginClause = opts.canLogin ? ' LOGIN' : ' NOLOGIN';
  const superClause = opts.superuser ? ' SUPERUSER' : ' NOSUPERUSER';
  const dbClause = opts.createDb ? ' CREATEDB' : ' NOCREATEDB';
  const roleClause = opts.createRole ? ' CREATEROLE' : ' NOCREATEROLE';
  const connLimitClause =
    opts.connLimit !== undefined && opts.connLimit !== null && Number.isFinite(opts.connLimit)
      ? ` CONNECTION LIMIT ${Math.trunc(opts.connLimit)}`
      : '';
  const trimmedValid = opts.validUntil ? opts.validUntil.trim() : '';
  const validUntilClause = trimmedValid ? ` VALID UNTIL '${trimmedValid.replace(/'/g, "''")}'` : '';
  const passClause = opts.passwordClause || '';

  const statements: string[] = [
    `CREATE ROLE ${pgUser} WITH${loginClause}${superClause}${dbClause}${roleClause}${connLimitClause}${validUntilClause}${passClause};`,
  ];

  if (opts.selectedPrivileges.length > 0 && !opts.superuser) {
    const privsStr = opts.selectedPrivileges.includes('ALL PRIVILEGES')
      ? 'ALL PRIVILEGES'
      : opts.selectedPrivileges.join(', ');
    statements.push(
      `GRANT USAGE ON SCHEMA ${pgSchema} TO ${pgUser};`,
      `GRANT ${privsStr} ON ALL TABLES IN SCHEMA ${pgSchema} TO ${pgUser};`
    );
    if (opts.selectedPrivileges.some((p) => ['INSERT', 'UPDATE', 'ALL PRIVILEGES'].includes(p))) {
      statements.push(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${pgSchema} TO ${pgUser};`);
    }
    if (opts.applyToFutureTables) {
      statements.push(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA ${pgSchema} GRANT ${privsStr} ON TABLES TO ${pgUser};`
      );
      if (opts.selectedPrivileges.some((p) => ['INSERT', 'UPDATE', 'ALL PRIVILEGES'].includes(p))) {
        statements.push(
          `ALTER DEFAULT PRIVILEGES IN SCHEMA ${pgSchema} GRANT USAGE, SELECT ON SEQUENCES TO ${pgUser};`
        );
      }
    }
  }

  return `BEGIN; ${statements.join(' ')} COMMIT;`;
}

export type MySqlLikeDriver = 'mysql' | 'mariadb';

export function formatMySqlRoleRef(driver: MySqlLikeDriver, roleName: string, roleHost?: string): string {
  if (driver === 'mariadb') {
    return quoteSqlIdentifier('mariadb', roleName);
  }
  const host = roleHost?.trim();
  return host ? quoteMySqlAccount(roleName, host) : quoteSqlIdentifier('mysql', roleName);
}

export function buildMySqlCreateRoleSql(driver: MySqlLikeDriver, roleName: string, roleHost?: string): string {
  return `CREATE ROLE ${formatMySqlRoleRef(driver, roleName, roleHost)};`;
}

export function buildMySqlDropRoleSql(driver: MySqlLikeDriver, roleName: string, roleHost?: string): string {
  return `DROP ROLE ${formatMySqlRoleRef(driver, roleName, roleHost)};`;
}

export function buildMySqlGrantRoleSql(
  driver: MySqlLikeDriver,
  roleName: string,
  targetUser: string,
  targetHost: string,
  roleHost?: string
): string {
  return `GRANT ${formatMySqlRoleRef(driver, roleName, roleHost)} TO ${quoteMySqlAccount(targetUser, targetHost)};`;
}

export function buildMySqlRevokeRoleSql(
  driver: MySqlLikeDriver,
  roleName: string,
  targetUser: string,
  targetHost: string,
  roleHost?: string
): string {
  return `REVOKE ${formatMySqlRoleRef(driver, roleName, roleHost)} FROM ${quoteMySqlAccount(targetUser, targetHost)};`;
}

export function buildMySqlSetDefaultRoleSql(
  driver: MySqlLikeDriver,
  targetUser: string,
  targetHost: string,
  mode: 'ALL' | 'NONE' | 'LIST',
  roles?: { name: string; host?: string }[]
): string {
  const account = quoteMySqlAccount(targetUser, targetHost);
  if (driver === 'mariadb') {
    if (mode === 'NONE' || !roles || roles.length === 0) {
      return `SET DEFAULT ROLE NONE FOR ${account};`;
    }
    return `SET DEFAULT ROLE ${quoteSqlIdentifier('mariadb', roles[0].name)} FOR ${account};`;
  }
  if (mode === 'ALL') {
    return `SET DEFAULT ROLE ALL TO ${account};`;
  }
  if (mode === 'NONE' || !roles || roles.length === 0) {
    return `SET DEFAULT ROLE NONE TO ${account};`;
  }
  const roleList = roles.map((r) => formatMySqlRoleRef('mysql', r.name, r.host)).join(', ');
  return `SET DEFAULT ROLE ${roleList} TO ${account};`;
}

export type MssqlUserPreset = 'readonly' | 'readwrite' | 'admin' | 'custom';

/**
 * Builds an atomic MSSQL login + target-database user creation script wrapped in XACT_ABORT + TRAN.
 */
export function buildMssqlCreateUserSql(
  user: string,
  pass: string,
  db: string,
  preset: MssqlUserPreset
): string {
  const mssqlUser = quoteSqlIdentifier('mssql', user);
  const targetDb = db.trim() || 'master';
  const mssqlDb = quoteSqlIdentifier('mssql', targetDb);
  const passLit = mssqlString(pass);

  const lines: string[] = [
    'SET XACT_ABORT ON;',
    'BEGIN TRAN;',
    `CREATE LOGIN ${mssqlUser} WITH PASSWORD = ${passLit}, CHECK_POLICY = ON;`,
  ];

  if (preset === 'admin') {
    lines.push(`ALTER SERVER ROLE [sysadmin] ADD MEMBER ${mssqlUser};`);
    if (db.trim()) {
      const inner = `USE ${mssqlDb}; CREATE USER ${mssqlUser} FOR LOGIN ${mssqlUser};`;
      lines.push(`EXEC(${mssqlString(inner)});`);
    }
  } else if (preset === 'readonly') {
    const inner = `USE ${mssqlDb}; CREATE USER ${mssqlUser} FOR LOGIN ${mssqlUser}; ALTER ROLE [db_datareader] ADD MEMBER ${mssqlUser};`;
    lines.push(`EXEC(${mssqlString(inner)});`);
  } else {
    const inner = `USE ${mssqlDb}; CREATE USER ${mssqlUser} FOR LOGIN ${mssqlUser}; ALTER ROLE [db_datareader] ADD MEMBER ${mssqlUser}; ALTER ROLE [db_datawriter] ADD MEMBER ${mssqlUser};`;
    lines.push(`EXEC(${mssqlString(inner)});`);
  }

  lines.push('COMMIT;');
  return lines.join(' ');
}

export interface MssqlMappedDatabaseUser {
  database: string;
  dbUsername: string;
}

export interface MssqlDropLoginSqlOptions {
  loginName: string;
  mappedUsers: MssqlMappedDatabaseUser[];
  killSessionIds?: number[];
}

/**
 * Builds an MSSQL script that optionally terminates active sessions, drops mapped database users
 * across all selected databases, and then drops the server login.
 */
export function buildMssqlDropLoginSql(opts: MssqlDropLoginSqlOptions): string {
  const statements: string[] = [];

  for (const sid of opts.killSessionIds || []) {
    if (Number.isInteger(sid) && sid > 0) {
      statements.push(`KILL ${sid};`);
    }
  }

  for (const mapped of opts.mappedUsers) {
    const qDb = quoteSqlIdentifier('mssql', mapped.database);
    const qDbUser = quoteSqlIdentifier('mssql', mapped.dbUsername);
    statements.push(`USE ${qDb}; DROP USER IF EXISTS ${qDbUser};`);
  }

  const qLogin = quoteSqlIdentifier('mssql', opts.loginName);
  statements.push(`USE [master]; DROP LOGIN ${qLogin};`);

  return statements.join(' ');
}
