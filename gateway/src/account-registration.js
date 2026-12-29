'use strict';

// Account creation for the login screen's "Create Account" window.
//
// Writes straight into the auth database (`accounts`) of the game server, with
// the same rules the authserver enforces at login time. BRPC_DB_KIND picks it:
// mariadb (default, server: e-mail in l2email) or postgres (BrProject: schema
// BRPC_DB_SCHEMA, e-mail in email).
//   - login: the RequestAuthLogin packet carries 14 bytes and the server
//     lower-cases it, so 4..14 letters/digits (AccountTemplate), stored lower-case;
//   - e-mail: stored in `accounts.l2email` (varchar 45), lower-cased;
//   - password: 16 bytes in the packet; 8..16 letters/digits (owner decision,
// inside server PasswordTemplate [A-Za-z0-9]{4,16});
// - hash: bcrypt, as PasswordVerifier.hash writes new accounts. server
//     jBCrypt 0.4 only reads the "$2a$" revision, so bcryptjs' "$2b$" prefix is
//     rewritten (same algorithm for passwords under 72 bytes).
//
// Disabled unless BRPC_DB_USER is set: the gateway must run next to the
// database it writes to.

const bcrypt = require('bcryptjs');
const { ConnectionRateLimiter } = require('./gateway-security.js');

const LOGIN_PATTERN = /^[A-Za-z0-9]{4,14}$/;
const PASSWORD_PATTERN = /^[A-Za-z0-9]{8,16}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_MAX = 45; // accounts.l2email varchar(45)
const DEFAULT_BCRYPT_COST = 10;
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 10 * 60_000;
const DEFAULT_PG_NAME = 'brproject';
const SCHEMA_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const KINDS = { '': 'mariadb', mariadb: 'mariadb', mysql: 'mariadb', postgres: 'postgres', postgresql: 'postgres' };

// Both statements need only column grants: INSERT on the three columns written
// and SELECT on login.
function sqlFor(kind, pool, schema = DEFAULT_PG_NAME) {
  if (kind === 'postgres') {
    const table = `"${schema}"."accounts"`;
    return {
      duplicate: '23505',
      insert: (params) => pool.query(`INSERT INTO ${table} ("login", "password", "email") VALUES ($1, $2, $3)`, params),
      select: async (params) => (await pool.query(`SELECT "login" FROM ${table} WHERE "login" = $1 LIMIT 1`, params)).rows,
    };
  }
  return {
    duplicate: 'ER_DUP_ENTRY',
    insert: (params) => pool.execute('INSERT INTO `accounts` (`login`, `password`, `l2email`) VALUES (?, ?, ?)', params),
    select: async (params) => (await pool.execute('SELECT `login` FROM `accounts` WHERE `login` = ? LIMIT 1', params))[0],
  };
}

function validateRegistration(msg) {
  const account = typeof msg?.account === 'string' ? msg.account.trim() : '';
  const password = typeof msg?.password === 'string' ? msg.password : '';
  const email = typeof msg?.email === 'string' ? msg.email.trim().toLowerCase() : '';
  if (!LOGIN_PATTERN.test(account)) return { ok: false, reason: 'invalid_login' };
  if (!PASSWORD_PATTERN.test(password)) return { ok: false, reason: 'invalid_password' };
  if (email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) return { ok: false, reason: 'invalid_email' };
  return { ok: true, login: account.toLowerCase(), password, email };
}

async function hashPassword(password, cost = DEFAULT_BCRYPT_COST) {
  const hash = await bcrypt.hash(password, cost);
  return hash.replace(/^\$2[by]\$/, '$2a$');
}

function createDbConfig(env = process.env) {
  if (!env.BRPC_DB_USER) return null;
  const kind = KINDS[String(env.BRPC_DB_KIND || '').trim().toLowerCase()];
  if (!kind) return null; // never guess which database to write to
  if (kind === 'postgres') {
    const schema = env.BRPC_DB_SCHEMA || DEFAULT_PG_NAME;
    if (!SCHEMA_PATTERN.test(schema)) return null;
    return {
      kind,
      schema,
      host: env.BRPC_DB_HOST || '127.0.0.1',
      port: Number(env.BRPC_DB_PORT) || 5432,
      user: env.BRPC_DB_USER,
      password: env.BRPC_DB_PASSWORD || '',
      database: env.BRPC_DB_NAME || DEFAULT_PG_NAME,
      max: 2,
      connectionTimeoutMillis: 5000,
    };
  }
  return {
    host: env.BRPC_DB_HOST || '127.0.0.1',
    port: Number(env.BRPC_DB_PORT) || 3306,
    user: env.BRPC_DB_USER,
    password: env.BRPC_DB_PASSWORD || '',
    database: env.BRPC_DB_NAME || 'l2j',
    connectionLimit: 2,
  };
}

function createRegistrar(options = {}) {
  const pool = options.pool || null;
  const log = options.log || (() => {});
  const cost = options.bcryptCost || DEFAULT_BCRYPT_COST;
  const limiter = options.limiter || new ConnectionRateLimiter({
    maxAttempts: DEFAULT_MAX_ATTEMPTS, windowMs: DEFAULT_WINDOW_MS,
  });

  const db = pool && sqlFor(options.kind, pool, options.schema);

  return {
    enabled: !!pool,
    async register(ip, msg) {
      if (!pool) return { ok: false, reason: 'registration_disabled' };
      if (!limiter.allow(ip)) return { ok: false, reason: 'too_many_attempts' };
      const input = validateRegistration(msg);
      if (!input.ok) return input;
      try {
        const hash = await hashPassword(input.password, cost);
        await db.insert([input.login, hash, input.email]);
        log(`account created login=${input.login} ip=${ip}`);
        return { ok: true, login: input.login };
      } catch (error) {
        if (error && error.code === db.duplicate) return { ok: false, reason: 'account_taken' };
        log(`account creation failed login=${input.login} ip=${ip}: ${error && error.message}`);
        return { ok: false, reason: 'server_error' };
      }
    },
    // true / false, or null when unknown (no database, invalid name, query
    // error). Used to tell "account does not exist" from "wrong password",
    // which the login server reports with the same LoginFail reason.
    async accountExists(account) {
      const login = typeof account === 'string' ? account.trim().toLowerCase() : '';
      if (!pool || !LOGIN_PATTERN.test(login)) return null;
      try {
        const rows = await db.select([login]);
        return Array.isArray(rows) && rows.length > 0;
      } catch (error) {
        log(`account lookup failed login=${login}: ${error && error.message}`);
        return null;
      }
    },
  };
}

function createRegistrarFromEnv(env = process.env, log) {
  const dbConfig = createDbConfig(env);
  if (!dbConfig) {
    if (env.BRPC_DB_USER) log?.('Create Account: BRPC_DB_KIND ou BRPC_DB_SCHEMA inválido');
    return createRegistrar({ log });
  }
  if (dbConfig.kind === 'postgres') {
    const { kind, schema, ...connection } = dbConfig;
    const { Pool } = require('pg');
    const pool = new Pool(connection);
    // Without a listener, a dropped idle connection would end the process.
    pool.on('error', (error) => log?.(`account database connection lost: ${error.message}`));
    return createRegistrar({ pool, kind, schema, log });
  }
  const mysql = require('mysql2/promise');
  return createRegistrar({ pool: mysql.createPool(dbConfig), log });
}

module.exports = {
  LOGIN_PATTERN,
  PASSWORD_PATTERN,
  EMAIL_PATTERN,
  EMAIL_MAX,
  validateRegistration,
  hashPassword,
  createDbConfig,
  createRegistrar,
  createRegistrarFromEnv,
};
