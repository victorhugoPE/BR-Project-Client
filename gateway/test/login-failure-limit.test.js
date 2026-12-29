'use strict';

// Wrong-password limit (account + real IP, and IP alone). The Bridge runs for
// real; only the login server is replaced, and each call to it is recorded.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { LoginFailureLimiter } = require('../src/gateway-security.js');
const { ResumeSessions } = require('../src/resume-sessions.js');

const MIN = 60_000;

// outcome(account, password) -> LoginFail code, or an Error, or null (accepted).
function loadBridge(outcome) {
  const calls = [];
  const full = path.join(__dirname, '..', 'src', 'bridge.js');
  const requireLocal = createRequire(full);
  class GameSession extends EventEmitter {
    _setBridge() {}
    connect() { queueMicrotask(() => this.emit('charList', [])); }
    close() {}
  }
  const overrides = {
    './gameclient.js': { GameSession },
    './npcnames.js': {}, './questnames.js': {}, './weapontypes.js': {},
    './loginclient.js': {
      async login(host, port, account, password) {
        calls.push(account);
        const result = outcome(account, password);
        if (result instanceof Error) throw result;
        if (result != null) throw Object.assign(new Error(`LoginFail reason=${result}`), { loginFailCode: result });
        return { sessionKey: {}, server: { id: 1, host: 'fixture', port: 1 } };
      },
    },
  };
  const context = {
    module: { exports: {} }, Buffer, process: { env: { GATEWAY_AUTOCREATE: '0' } },
    setTimeout: (fn, ms) => (ms === 4000 ? setImmediate(fn) : setTimeout(fn, ms)), clearTimeout,
    require: (name) => (Object.hasOwn(overrides, name) ? overrides[name] : requireLocal(name)),
  };
  vm.runInNewContext(fs.readFileSync(full, 'utf8'), context, { filename: full });
  return { Bridge: context.module.exports.Bridge, calls };
}

function setup(outcome = (a, p) => (p === 'right-pass' ? null : 2), options = {}) {
  const { Bridge, calls } = loadBridge(outcome);
  const clock = { t: 1000 };
  const limiter = new LoginFailureLimiter({ now: () => clock.t, ...options });
  const resumeSessions = new ResumeSessions();
  async function send(ip, message) {
    const ws = new EventEmitter();
    ws.readyState = 1;
    ws.messages = [];
    ws.send = (text) => ws.messages.push(JSON.parse(text));
    ws.close = () => { ws.readyState = 3; };
    const bridge = new Bridge(ws, { loginFailures: limiter, rateKey: ip, resumeSessions }, () => {});
    await bridge._onMessage(JSON.stringify(message));
    bridge._shutdown();
    return ws.messages.find((m) => m.op === 'login_fail')?.reason
      ?? (ws.messages.some((m) => m.op === 'auth_ok') ? 'ok' : null);
  }
  const login = (ip, account, password = 'bad-pass') => send(ip,
    { op: 'login', account, password, deviceId: 'd', noAutoCreate: true });
  return { calls, clock, limiter, resumeSessions, send, login };
}

async function times(n, fn) { for (let i = 0; i < n; i++) await fn(i); }

test('5 wrong passwords block that account+IP without touching the login server', async () => {
  const f = setup();
  await times(5, async () => assert.equal(await f.login('1.1.1.1', 'hero'), 'wrong_password'));
  assert.equal(await f.login('1.1.1.1', 'hero', 'right-pass'), 'too_many_attempts');
  assert.equal(f.calls.length, 5);
});

test('one player cannot lock another: other IP, and other account on the same IP, still enter', async () => {
  const f = setup();
  await times(5, () => f.login('1.1.1.1', 'hero'));
  assert.equal(await f.login('2.2.2.2', 'hero', 'right-pass'), 'ok');
  assert.equal(await f.login('1.1.1.1', 'other', 'right-pass'), 'ok');
});

test('15 wrong passwords from one IP across accounts block that IP only', async () => {
  const f = setup();
  await times(15, (i) => f.login('1.1.1.1', `acc${i}xx`));
  assert.equal(await f.login('1.1.1.1', 'fresh', 'right-pass'), 'too_many_attempts');
  assert.equal(await f.login('2.2.2.2', 'fresh', 'right-pass'), 'ok');
});

test('case, spaces, extra bytes and non-ASCII look-alikes count as the same account', async () => {
  const f = setup();
  const same = ['abcdefghijklmn', 'ABCDEFGHIJKLMN', 'abcdefghijklmnOPQ', 'abcdefghijklmn\u0000', 'abcdefghijklm\u016e'];
  for (const account of same) await f.login('1.1.1.1', account);
  assert.equal(await f.login('1.1.1.1', 'abcdefghijklmn'), 'too_many_attempts');
});

test('a correct login clears the account+IP count', async () => {
  const f = setup();
  await times(4, () => f.login('1.1.1.1', 'hero'));
  assert.equal(await f.login('1.1.1.1', 'hero', 'right-pass'), 'ok');
  await times(5, async () => assert.equal(await f.login('1.1.1.1', 'hero'), 'wrong_password'));
});

test('the block ends after 10 minutes', async () => {
  const f = setup();
  await times(5, () => f.login('1.1.1.1', 'hero'));
  f.clock.t += 9 * MIN;
  assert.equal(await f.login('1.1.1.1', 'hero', 'right-pass'), 'too_many_attempts');
  f.clock.t += MIN;
  assert.equal(await f.login('1.1.1.1', 'hero', 'right-pass'), 'ok');
});

test('only credential errors count (in use, blocked, server full, server down)', async () => {
  for (const result of [7, 4, 15, 1, new Error('login socket closed unexpectedly')]) {
    const f = setup(() => result);
    await times(8, () => f.login('1.1.1.1', 'hero'));
    assert.notEqual(await f.login('1.1.1.1', 'hero'), 'too_many_attempts', String(result));
  }
});

test('LoginFail 3 (account/password) counts like 2', async () => {
  const f = setup(() => 3);
  await times(5, () => f.login('1.1.1.1', 'hero'));
  assert.equal(await f.login('1.1.1.1', 'hero'), 'too_many_attempts');
});

test('F5 resume works while the account and the IP are blocked', async () => {
  const f = setup();
  await times(15, (i) => f.login('1.1.1.1', i < 5 ? 'hero' : `acc${i}xx`));
  const token = f.resumeSessions.issue({ account: 'hero', password: 'right-pass' }, 0);
  assert.equal(await f.send('1.1.1.1', { op: 'resume', token }), 'ok');
});

test('parallel attempts cannot pass the limit before the first answer', async () => {
  const f = setup();
  const reasons = await Promise.all(Array.from({ length: 12 }, () => f.login('1.1.1.1', 'hero')));
  assert.equal(f.calls.length, 5);
  assert.equal(reasons.filter((r) => r === 'too_many_attempts').length, 7);
});

test('memory is bounded', () => {
  const limiter = new LoginFailureLimiter({ maxKeys: 50 });
  for (let i = 0; i < 500; i++) limiter.start(`ip${i}`, `acc${i}`).failed();
  assert.ok(limiter.size <= 100, `size=${limiter.size}`);
});

test('the server hands every bridge the real IP and one shared limiter', async () => {
  const { createGatewayServer } = require('../src/server.js');
  const WebSocket = require('ws');
  const configs = [];
  const gateway = createGatewayServer({
    config: { host: '127.0.0.1', port: 0, allowNoOrigin: true }, npcCount: 0, log: () => {},
    registrar: { enabled: false },
    BridgeClass: class { constructor(ws, config) { configs.push(config); } _shutdown() {} },
  });
  await new Promise((resolve) => gateway.listen(resolve));
  const url = `ws://127.0.0.1:${gateway.server.address().port}`;
  const open = (ip) => new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { 'cf-connecting-ip': ip } });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
  const clients = [await open('9.9.9.9'), await open('8.8.8.8')];
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(configs.map((c) => c.rateKey), ['9.9.9.9', '8.8.8.8']);
  assert.ok(configs[0].loginFailures instanceof LoginFailureLimiter);
  assert.equal(configs[0].loginFailures, configs[1].loginFailures);
  clients.forEach((ws) => ws.close());
  await new Promise((resolve) => gateway.close(resolve));
});
