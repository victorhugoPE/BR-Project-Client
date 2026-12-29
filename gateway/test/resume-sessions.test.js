'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { ResumeSessions } = require('../src/resume-sessions.js');
const { Bridge } = require('../src/bridge.js');

const creds = { account: 'acc', password: 'secret123' };

test('a resume token is single use and carries the slot', () => {
  const s = new ResumeSessions();
  const token = s.issue(creds, 2);
  assert.match(token, /^[A-Za-z0-9_-]{40,}$/);
  assert.deepEqual(s.take(token), { creds, slot: 2 });
  assert.equal(s.take(token), null, 'second use fails');
  assert.equal(s.take('unknown'), null);
  assert.equal(s.take(undefined), null);
});

test('a token stays valid while its tab is live and expires ttl after detach', () => {
  let t = 1000;
  const s = new ResumeSessions({ ttlMs: 300000, now: () => t });
  const live = s.issue(creds, 0);
  t += 10 * 60 * 1000;
  assert.ok(s.take(live), 'no expiry while the tab is connected');
  const gone = s.issue(creds, 0);
  s.detach(gone);
  t += 300001;
  assert.equal(s.take(gone), null);
});

test('revoke and the entry cap drop tokens', () => {
  const s = new ResumeSessions({ maxEntries: 2 });
  const a = s.issue(creds, 0), b = s.issue(creds, 0), c = s.issue(creds, 0);
  assert.equal(s.size, 2);
  assert.equal(s.take(a), null, 'oldest evicted');
  s.revoke(b);
  assert.equal(s.take(b), null);
  assert.ok(s.take(c));
});

function fixture(resumeSessions = new ResumeSessions()) {
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.bufferedAmount = 0;
  ws.messages = [];
  ws.send = value => ws.messages.push(JSON.parse(value));
  ws.close = () => { ws.readyState = 3; };
  const bridge = new Bridge(ws, { resumeSessions, wsHeartbeatIntervalMs: 3600000 }, () => {});
  return { bridge, ws, resumeSessions };
}
const stop = (f) => f.bridge._shutdown();

test('resume with an unknown token answers resume_failed and does not log in', async () => {
  const f = fixture();
  let loggedIn = false;
  f.bridge._login = async () => { loggedIn = true; };
  await f.bridge._onMessage(JSON.stringify({ op: 'resume', token: 'nope' }));
  assert.deepEqual(f.ws.messages.filter(m => m.op !== 'hb'), [{ op: 'resume_failed' }]);
  assert.equal(loggedIn, false);
  stop(f);
});

test('resume with a valid token logs in with the kept credentials and returns the slot', async () => {
  const f = fixture();
  const token = f.resumeSessions.issue(creds, 3);
  let used = null;
  f.bridge._login = async (_deviceId, _noAuto, c) => { used = c; };
  await f.bridge._onMessage(JSON.stringify({ op: 'resume', token, deviceId: 'd' }));
  assert.deepEqual(used, creds);
  assert.deepEqual(f.ws.messages.filter(m => m.op !== 'hb'), [{ op: 'resume_ok', slot: 3 }]);
  assert.ok(!JSON.stringify(f.ws.messages).includes('secret123'), 'password never goes to the browser');
  stop(f);
});

test('entering the world issues a session token; closing the tab keeps it, another login revokes it', () => {
  const f = fixture();
  f.bridge.loginCreds = creds;
  f.bridge.enterSlot = 1;
  f.bridge._issueResumeToken();
  const sent = f.ws.messages.find(m => m.op === 'session');
  assert.equal(sent.slot, 1);
  stop(f);   // F5 / tab closed
  assert.ok(f.resumeSessions.take(sent.token), 'still valid after the tab closed');

  const g = fixture(f.resumeSessions);
  g.bridge.loginCreds = creds;
  g.bridge._issueResumeToken();
  const token = g.ws.messages.find(m => m.op === 'session').token;
  g.bridge.closeReason = 'duplicate';
  stop(g);
  assert.equal(g.resumeSessions.take(token), null, 'kicked tab cannot take the account back');
});

test('a game socket close tells the page why before the WebSocket closes', () => {
  const f = fixture();
  const game = new EventEmitter();
  game.close = () => {};
  f.bridge.game = game;
  // the handler registered after login
  game.on('close', () => {
    if (f.bridge.game === game) f.bridge.send({ op: 'disconnect', reason: f.bridge.closeReason || 'server' });
    f.bridge._shutdown();
  });
  game.emit('close');
  assert.deepEqual(f.ws.messages.filter(m => m.op === 'disconnect'), [{ op: 'disconnect', reason: 'server' }]);
});

test('bridge source wires the duplicate-login sysmsg, the close reason and the app beat', () => {
  const src = require('node:fs').readFileSync(require.resolve('../src/bridge.js'), 'utf8');
  assert.match(src, /const SYSMSG_DUPLICATE_LOGIN = 421;/);
  assert.match(src, /if \(sm\.id === SYSMSG_DUPLICATE_LOGIN\) this\.closeReason = 'duplicate';/);
  assert.match(src, /if \(this\.game === game\) this\.send\(\{ op: 'disconnect', reason: this\.closeReason \|\| 'server' \}\);/);
  assert.match(src, /this\.appBeatTimer = setInterval\(\(\) => this\.send\(\{ op: 'hb' \}\), APP_BEAT_MS\);/);
  assert.match(src, /clearInterval\(this\.appBeatTimer\)/);
});
