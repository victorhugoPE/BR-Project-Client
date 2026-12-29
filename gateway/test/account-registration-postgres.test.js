'use strict';

// "Create Account" against the BrProject database (PostgreSQL), chosen by
// BRPC_DB_KIND; the MariaDB cases are in account-registration.test.js.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const bcrypt = require('bcryptjs');
const { createDbConfig, createRegistrar, createRegistrarFromEnv } = require('../src/account-registration.js');

function pgPool({ rows = [], error = null } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (error) throw error;
      return { rows, rowCount: rows.length };
    },
  };
}
const allowAll = { allow: () => true };
const registrarOn = (pool, extra = {}) => createRegistrar({ pool, kind: 'postgres', limiter: allowAll, bcryptCost: 4, ...extra });
const request = { account: 'Hero01', password: 'abcd1234', email: 'Hero@Example.com' };

test('MariaDB stays the default', () => {
  assert.deepEqual(createDbConfig({ BRPC_DB_USER: 'u' }),
    { host: '127.0.0.1', port: 3306, user: 'u', password: '', database: 'l2j', connectionLimit: 2 });
});

test('BRPC_DB_KIND=postgres selects port 5432, database and schema brproject', () => {
  const config = createDbConfig({ BRPC_DB_KIND: 'postgres', BRPC_DB_USER: 'u', BRPC_DB_PASSWORD: 'p' });
  assert.equal(config.kind, 'postgres');
  assert.deepEqual([config.host, config.port, config.database, config.schema, config.max],
    ['127.0.0.1', 5432, 'brproject', 'brproject', 2]);
  const custom = createDbConfig({ BRPC_DB_KIND: 'PostgreSQL', BRPC_DB_USER: 'u', BRPC_DB_PORT: '6000', BRPC_DB_SCHEMA: 's1', BRPC_DB_NAME: 'n1' });
  assert.deepEqual([custom.port, custom.database, custom.schema], [6000, 'n1', 's1']);
});

test('an unknown kind or an unsafe schema name disables registration instead of guessing', () => {
  const logs = [];
  for (const env of [{ BRPC_DB_KIND: 'oracle' }, { BRPC_DB_KIND: 'postgres', BRPC_DB_SCHEMA: 'a"; drop' }]) {
    assert.equal(createDbConfig({ BRPC_DB_USER: 'u', ...env }), null);
    assert.equal(createRegistrarFromEnv({ BRPC_DB_USER: 'u', ...env }, (m) => logs.push(m)).enabled, false);
  }
  assert.equal(logs.length, 2);
});

test('postgres config builds a working pg pool without connecting', () => {
  assert.equal(createRegistrarFromEnv({ BRPC_DB_KIND: 'postgres', BRPC_DB_USER: 'u' }, () => {}).enabled, true);
});

test('inserts only login, password and email, with a $2a$ hash (column grants)', async () => {
  const pool = pgPool();
  assert.deepEqual(await registrarOn(pool).register('1.1.1.1', request), { ok: true, login: 'hero01' });
  assert.equal(pool.calls[0].sql,
    'INSERT INTO "brproject"."accounts" ("login", "password", "email") VALUES ($1, $2, $3)');
  const [login, hash, email] = pool.calls[0].params;
  assert.deepEqual([login, email], ['hero01', 'hero@example.com']);
  assert.ok(hash.startsWith('$2a$04$') && bcrypt.compareSync('abcd1234', hash));
});

test('duplicate login (SQLSTATE 23505), in any case, is account_taken', async () => {
  const pool = pgPool({ error: Object.assign(new Error('duplicate key'), { code: '23505' }) });
  const registrar = registrarOn(pool);
  assert.deepEqual(await registrar.register('1.1.1.1', { ...request, account: 'HERO01' }), { ok: false, reason: 'account_taken' });
  assert.equal(pool.calls[0].params[0], 'hero01');
});

test('other database errors are server_error', async () => {
  const pool = pgPool({ error: Object.assign(new Error('permission denied'), { code: '42501' }) });
  assert.deepEqual(await registrarOn(pool).register('1.1.1.1', request), { ok: false, reason: 'server_error' });
});

test('accountExists reads only the login column, in the configured schema', async () => {
  const pool = pgPool({ rows: [{ login: 'hero' }] });
  assert.equal(await registrarOn(pool, { schema: 's1' }).accountExists('Hero'), true);
  assert.equal(pool.calls[0].sql, 'SELECT "login" FROM "s1"."accounts" WHERE "login" = $1 LIMIT 1');
  assert.deepEqual(pool.calls[0].params, ['hero']);
  assert.equal(await registrarOn(pgPool()).accountExists('ghost1'), false);
  assert.equal(await registrarOn(pgPool({ error: new Error('down') })).accountExists('hero'), null);
});
