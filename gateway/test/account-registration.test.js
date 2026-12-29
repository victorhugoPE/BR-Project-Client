'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const bcrypt = require('bcryptjs');
const {
  validateRegistration, hashPassword, createDbConfig, createRegistrar,
} = require('../src/account-registration.js');

function fakePool(error = null) {
  const calls = [];
  return {
    calls,
    async execute(sql, params) {
      calls.push({ sql, params });
      if (error) throw error;
      return [{ affectedRows: 1 }];
    },
  };
}

const allowAll = { allow: () => true };

test('accepts 4-14 alphanumeric login and lower-cases it', () => {
  assert.deepEqual(validateRegistration({ account: ' Hero01 ', password: 'abcd1234', email: 'hero@example.com' }), { ok: true, login: 'hero01', password: 'abcd1234', email: 'hero@example.com' });
});

test('rejects logins the L2 login packet cannot carry', () => {
  for (const account of ['abc', 'a'.repeat(15), 'he_ro', 'he-ro', 'héro', '', null]) {
    assert.equal(validateRegistration({ account, password: 'abcd1234', email: 'hero@example.com' }).reason, 'invalid_login');
  }
});

test('rejects passwords outside 8-16 alphanumeric', () => {
  for (const password of ['abc1234', 'a'.repeat(17), 'abcd 1234', 'abcd#1234', undefined]) {
    assert.equal(validateRegistration({ account: 'hero01', password, email: 'hero@example.com' }).reason, 'invalid_password');
  }
});

test('hash uses the $2a$ revision server jBCrypt 0.4 reads, and verifies', async () => {
  const hash = await hashPassword('abcd1234', 4);
  assert.equal(hash.startsWith('$2a$04$'), true);
  assert.equal(bcrypt.compareSync('abcd1234', hash), true);
});

test('registration is disabled without database config', async () => {
  assert.equal(createDbConfig({}), null);
  const registrar = createRegistrar({});
  assert.equal(registrar.enabled, false);
  assert.deepEqual(await registrar.register('1.2.3.4', { account: 'hero01', password: 'abcd1234', email: 'hero@example.com' }), { ok: false, reason: 'registration_disabled' });
});

test('inserts lower-case login with a bcrypt hash, never the plain password', async () => {
  const pool = fakePool();
  const registrar = createRegistrar({ pool, limiter: allowAll, bcryptCost: 4 });
  assert.deepEqual(await registrar.register('1.2.3.4', { account: 'Hero01', password: 'abcd1234', email: 'hero@example.com' }), { ok: true, login: 'hero01' });
  assert.equal(pool.calls.length, 1);
  const [login, hash] = pool.calls[0].params;
  assert.equal(login, 'hero01');
  assert.ok(!hash.includes('abcd1234'));
  assert.equal(bcrypt.compareSync('abcd1234', hash), true);
});

test('existing login reports account_taken', async () => {
  const pool = fakePool(Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }));
  const registrar = createRegistrar({ pool, limiter: allowAll, bcryptCost: 4 });
  assert.deepEqual(await registrar.register('1.2.3.4', { account: 'hero01', password: 'abcd1234', email: 'hero@example.com' }), { ok: false, reason: 'account_taken' });
});

test('database failure reports server_error without leaking details', async () => {
  const pool = fakePool(new Error('connection refused'));
  const registrar = createRegistrar({ pool, limiter: allowAll, bcryptCost: 4 });
  assert.deepEqual(await registrar.register('1.2.3.4', { account: 'hero01', password: 'abcd1234', email: 'hero@example.com' }), { ok: false, reason: 'server_error' });
});

test('invalid input never reaches the database', async () => {
  const pool = fakePool();
  const registrar = createRegistrar({ pool, limiter: allowAll });
  await registrar.register('1.2.3.4', { account: 'x', password: 'abcd1234', email: 'hero@example.com' });
  assert.equal(pool.calls.length, 0);
});

test('rate limit blocks repeated attempts from one IP', async () => {
  const pool = fakePool();
  const registrar = createRegistrar({ pool, bcryptCost: 4 });
  for (let i = 0; i < 5; i++) await registrar.register('9.9.9.9', { account: 'x', password: 'y' });
  assert.deepEqual(await registrar.register('9.9.9.9', { account: 'hero01', password: 'abcd1234', email: 'hero@example.com' }), { ok: false, reason: 'too_many_attempts' });
  assert.equal(pool.calls.length, 0);
});

test('requires a valid e-mail that fits accounts.l2email (varchar 45)', () => {
  const base = { account: 'hero01', password: 'abcd1234' };
  for (const email of [undefined, '', 'hero', 'hero@', '@example.com', 'he ro@example.com', 'hero@example',
    `${'a'.repeat(34)}@example.com`]) {
    assert.equal(validateRegistration({ ...base, email }).reason, 'invalid_email', String(email));
  }
  assert.equal(validateRegistration({ ...base, email: ' Hero@Example.COM ' }).email, 'hero@example.com');
});

test('stores the e-mail in accounts.l2email', async () => {
  const pool = fakePool();
  const registrar = createRegistrar({ pool, limiter: allowAll, bcryptCost: 4 });
  await registrar.register('1.2.3.4', { account: 'hero01', password: 'abcd1234', email: 'hero@example.com' });
  assert.match(pool.calls[0].sql, /`l2email`/);
  assert.equal(pool.calls[0].params[2], 'hero@example.com');
});

function rowsPool(rows, error = null) {
  const calls = [];
  return { calls, async execute(sql, params) { calls.push({ sql, params }); if (error) throw error; return [rows]; } };
}

test('accountExists looks up the lower-case login', async () => {
  const pool = rowsPool([{ login: 'hero' }]);
  const registrar = createRegistrar({ pool, limiter: allowAll });
  assert.equal(await registrar.accountExists('Hero'), true);
  assert.deepEqual(pool.calls[0].params, ['hero']);
  assert.equal(await createRegistrar({ pool: rowsPool([]), limiter: allowAll }).accountExists('ghost1'), false);
});

test('accountExists is unknown (null) without database, on invalid names, or on errors', async () => {
  assert.equal(await createRegistrar({}).accountExists('hero'), null);
  const pool = rowsPool([]);
  assert.equal(await createRegistrar({ pool, limiter: allowAll }).accountExists("x' OR 1=1"), null);
  assert.equal(pool.calls.length, 0, 'invalid names never reach the database');
  assert.equal(await createRegistrar({ pool: rowsPool([], new Error('denied')), limiter: allowAll }).accountExists('hero'), null);
});
