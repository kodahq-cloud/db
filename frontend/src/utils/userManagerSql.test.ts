// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPgPermissionSql,
  buildPgCreateRoleSql,
  buildMssqlCreateUserSql,
  buildMssqlDropLoginSql,
  buildMySqlCreateRoleSql,
  buildMySqlDropRoleSql,
  buildMySqlGrantRoleSql,
  buildMySqlRevokeRoleSql,
  buildMySqlSetDefaultRoleSql,
} from './userManagerSql.ts';
import { mssqlString } from './sqlIdentifier.ts';

test('buildPgPermissionSql wraps REVOKE and GRANT in BEGIN and COMMIT', () => {
  const sql = buildPgPermissionSql({
    username: 'app_user',
    schema: 'public',
    superuser: false,
    createDb: false,
    createRole: false,
    canLogin: true,
    selectedPrivileges: ['SELECT', 'INSERT'],
  });

  assert.ok(sql.startsWith('BEGIN; '), `Expected BEGIN; prefix, got: ${sql}`);
  assert.ok(sql.endsWith(' COMMIT;'), `Expected COMMIT; suffix, got: ${sql}`);
  assert.ok(sql.includes('REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA "public" FROM "app_user";'));
  assert.ok(sql.includes('GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA "public" TO "app_user";'));
  assert.ok(sql.includes('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "public" TO "app_user";'));
});

test('buildPgPermissionSql wraps superuser ALTER ROLE in BEGIN and COMMIT', () => {
  const sql = buildPgPermissionSql({
    username: 'admin"1',
    schema: 'public',
    superuser: true,
    createDb: true,
    createRole: true,
    canLogin: true,
    selectedPrivileges: [],
  });

  assert.ok(sql.startsWith('BEGIN; '));
  assert.ok(sql.endsWith(' COMMIT;'));
  assert.ok(sql.includes('ALTER ROLE "admin""1" WITH SUPERUSER CREATEDB CREATEROLE LOGIN;'));
  assert.ok(!sql.includes('REVOKE ALL PRIVILEGES'));
});

test('mssqlString escapes single quotes with N prefix', () => {
  assert.equal(mssqlString("a'b"), "N'a''b'");
});

test('buildMssqlCreateUserSql uses transaction, N-prefixed password, and target db for readonly', () => {
  const sql = buildMssqlCreateUserSql('app_ro', "a'b", 'app_db', 'readonly');

  assert.ok(sql.includes('SET XACT_ABORT ON;'));
  assert.ok(sql.includes('BEGIN TRAN;'));
  assert.ok(sql.includes("CREATE LOGIN [app_ro] WITH PASSWORD = N'a''b', CHECK_POLICY = ON;"));
  assert.ok(sql.includes('USE [app_db]'));
  assert.ok(sql.includes('db_datareader'));
  assert.ok(!sql.includes('db_datawriter'));
  assert.ok(sql.endsWith('COMMIT;'));
});

test('buildMssqlCreateUserSql escapes brackets and quotes in identifiers', () => {
  const sql = buildMssqlCreateUserSql("u]name'1", "p'1", 'db]1', 'readwrite');

  assert.ok(sql.includes('CREATE LOGIN [u]]name\'1] WITH PASSWORD = N\'p\'\'1\', CHECK_POLICY = ON;'));
  assert.ok(sql.includes("N'USE [db]]1]; CREATE USER [u]]name''1] FOR LOGIN [u]]name''1];"));
  assert.ok(sql.includes('db_datawriter'));
});

test('buildMssqlDropLoginSql drops mapped database users before dropping login', () => {
  const sql = buildMssqlDropLoginSql({
    loginName: 'app_user',
    mappedUsers: [
      { database: 'sales_db', dbUsername: 'app_user' },
      { database: 'hr]db', dbUsername: 'hr_user' },
    ],
    killSessionIds: [55],
  });

  assert.equal(
    sql,
    'KILL 55; USE [sales_db]; DROP USER IF EXISTS [app_user]; USE [hr]]db]; DROP USER IF EXISTS [hr_user]; USE [master]; DROP LOGIN [app_user];'
  );
});

test('buildPgPermissionSql supports ALTER DEFAULT PRIVILEGES, CONNECTION LIMIT, VALID UNTIL, and role membership', () => {
  const sql = buildPgPermissionSql({
    username: 'app_user',
    schema: 'public',
    superuser: false,
    createDb: false,
    createRole: false,
    canLogin: true,
    selectedPrivileges: ['SELECT', 'INSERT'],
    applyToFutureTables: true,
    connLimit: 10,
    validUntil: '2027-01-01',
    grantRoles: ['read_only', 'role"q'],
    revokeRoles: ['legacy_role'],
  });

  assert.ok(sql.startsWith('BEGIN; '));
  assert.ok(sql.endsWith(' COMMIT;'));
  assert.ok(
    sql.includes(
      'ALTER ROLE "app_user" WITH NOSUPERUSER NOCREATEDB NOCREATEROLE LOGIN CONNECTION LIMIT 10 VALID UNTIL \'2027-01-01\';'
    )
  );
  assert.ok(
    sql.includes('ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT SELECT, INSERT ON TABLES TO "app_user";')
  );
  assert.ok(
    sql.includes('ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT USAGE, SELECT ON SEQUENCES TO "app_user";')
  );
  assert.ok(sql.includes('REVOKE "legacy_role" FROM "app_user";'));
  assert.ok(sql.includes('GRANT "read_only" TO "app_user";'));
  assert.ok(sql.includes('GRANT "role""q" TO "app_user";'));
});

test('buildPgPermissionSql clears VALID UNTIL to infinity when empty string is passed', () => {
  const sql = buildPgPermissionSql({
    username: 'app_user',
    schema: 'public',
    superuser: true,
    createDb: false,
    createRole: false,
    canLogin: true,
    selectedPrivileges: [],
    validUntil: '',
  });

  assert.ok(sql.includes("VALID UNTIL 'infinity';"));
});

test('buildPgCreateRoleSql emits CREATE ROLE with attributes, default privileges, and BEGIN/COMMIT', () => {
  const sql = buildPgCreateRoleSql({
    username: 'svc_user',
    schema: 'app_schema',
    passwordClause: " PASSWORD 'secret'",
    canLogin: true,
    superuser: false,
    createDb: false,
    createRole: false,
    connLimit: 5,
    validUntil: '2027-12-31',
    selectedPrivileges: ['SELECT'],
    applyToFutureTables: true,
  });

  assert.ok(sql.startsWith('BEGIN; '));
  assert.ok(sql.endsWith(' COMMIT;'));
  assert.ok(
    sql.includes(
      'CREATE ROLE "svc_user" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 5 VALID UNTIL \'2027-12-31\' PASSWORD \'secret\';'
    )
  );
  assert.ok(
    sql.includes('ALTER DEFAULT PRIVILEGES IN SCHEMA "app_schema" GRANT SELECT ON TABLES TO "svc_user";')
  );
});

test('MY-24: MySQL 8 and MariaDB role CREATE/DROP/GRANT/REVOKE SQL formatting', () => {
  assert.equal(buildMySqlCreateRoleSql('mysql', 'app_read', '%'), 'CREATE ROLE `app_read`@`%`;');
  assert.equal(buildMySqlCreateRoleSql('mysql', 'app`read'), 'CREATE ROLE `app``read`;');
  assert.equal(buildMySqlCreateRoleSql('mariadb', 'app_read', '%'), 'CREATE ROLE `app_read`;');

  assert.equal(buildMySqlDropRoleSql('mysql', 'app_read', '%'), 'DROP ROLE `app_read`@`%`;');
  assert.equal(buildMySqlDropRoleSql('mariadb', 'app_read'), 'DROP ROLE `app_read`;');

  assert.equal(
    buildMySqlGrantRoleSql('mysql', 'app_read', 'alice', 'localhost', '%'),
    'GRANT `app_read`@`%` TO `alice`@`localhost`;'
  );
  assert.equal(
    buildMySqlRevokeRoleSql('mariadb', 'app_read', 'alice', '%'),
    'REVOKE `app_read` FROM `alice`@`%`;'
  );
});

test('MY-24: SET DEFAULT ROLE uses TO on MySQL 8 and FOR on MariaDB', () => {
  assert.equal(
    buildMySqlSetDefaultRoleSql('mysql', 'alice', '%', 'ALL'),
    'SET DEFAULT ROLE ALL TO `alice`@`%`;'
  );
  assert.equal(
    buildMySqlSetDefaultRoleSql('mysql', 'alice', '%', 'NONE'),
    'SET DEFAULT ROLE NONE TO `alice`@`%`;'
  );
  assert.equal(
    buildMySqlSetDefaultRoleSql('mysql', 'alice', '%', 'LIST', [
      { name: 'app_read', host: '%' },
      { name: 'app_write', host: 'localhost' },
    ]),
    'SET DEFAULT ROLE `app_read`@`%`, `app_write`@`localhost` TO `alice`@`%`;'
  );

  assert.equal(
    buildMySqlSetDefaultRoleSql('mariadb', 'alice', '%', 'LIST', [{ name: 'app_read' }]),
    'SET DEFAULT ROLE `app_read` FOR `alice`@`%`;'
  );
  assert.equal(
    buildMySqlSetDefaultRoleSql('mariadb', 'alice', '%', 'NONE'),
    'SET DEFAULT ROLE NONE FOR `alice`@`%`;'
  );
});
