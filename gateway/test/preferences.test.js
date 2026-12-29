'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Preferences } = require('../src/preferences.js');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');

const screen = { w: 1471, h: 770 };
function store(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-'));
  return { dir, prefs: new Preferences({ dir, delayMs: 5, ...options }) };
}
function session(preferences, account = 'Tester') {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, { preferences }, () => {}), game = new GameSession();
  bridge.game = game; bridge._wireGame(game, { account, password: 'x' }, true);
  return { bridge, game, messages };
}
const ask = (bridge, msg) => bridge._onMessage(JSON.stringify(msg));

test('what one browser saves the next one reads, per account and per profile', async () => {
  const { prefs } = store();
  prefs.save('a', 'pc', screen, { 'brpc.wndpos': '{}' });
  prefs.save('a', 'pc', screen, { 'brpc.wndpos': '{"x":1}' });
  assert.deepEqual(await prefs.load('a', 'pc'), { screen, data: { 'brpc.wndpos': '{"x":1}' } }, 'before reaching the disk');
  await prefs.flush();
  assert.deepEqual((await prefs.load('a', 'pc')).data, { 'brpc.wndpos': '{"x":1}' });
  assert.equal(await prefs.load('a', 'celular'), null);
  assert.equal(await prefs.load('b', 'pc'), null);
});

test('the account never becomes a path, and a damaged file counts as none', async () => {
  const { dir, prefs } = store();
  prefs.save('../../etc/x', 'pc', screen, { a: 'b' });
  await prefs.flush();
  const [file, ...others] = fs.readdirSync(dir);
  assert.deepEqual(others, []);
  assert.match(file, /^[0-9a-f]{64}\.pc\.json$/);
  fs.writeFileSync(path.join(dir, file), '{"data":');
  assert.equal(await prefs.load('../../etc/x', 'pc'), null);
});

test('refuses what is not small text', () => {
  const { prefs } = store();
  const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, '']));
  for (const [profile, s, data] of [['../x', screen, {}], ['pc', { w: 0, h: 5 }, {}], ['pc', null, {}], ['pc', screen, []],
    ['pc', screen, { a: 1 }], ['pc', screen, { a: 'x'.repeat(50000) }], ['pc', screen, many], ['pc', screen, { ['k'.repeat(81)]: '' }]]) {
    assert.throws(() => prefs.save('a', profile, s, data), RangeError);
  }
});

test('bridge: only a logged-in account reads and writes, always its own, and each write is confirmed', async () => {
  const { prefs } = store();
  const { bridge, game, messages } = session(prefs);
  await ask(bridge, { op: 'prefsGet', profile: 'pc' });
  await ask(bridge, { op: 'prefsSet', profile: 'pc', screen, data: { a: '1' } });
  assert.deepEqual(messages, [], 'not logged in yet');
  game.emit('charList', []);
  messages.length = 0;
  await ask(bridge, { op: 'prefsGet', profile: 'pc' });
  const id = messages[0].account;
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.deepEqual(messages, [{ op: 'prefs', profile: 'pc', screen: null, data: null, account: id }]);
  await ask(bridge, { op: 'prefsSet', profile: 'pc', screen, data: { a: '1' }, account: 'other', n: 7 });
  assert.deepEqual(messages.at(-1), { op: 'prefsSaved', profile: 'pc', n: 7 });
  assert.equal(await prefs.load('other', 'pc'), null);
  for (const state of ['SELECT_SENT', 'ENTERING', 'IN_GAME']) {
    game.state = state;
    await ask(bridge, { op: 'prefsSet', profile: 'pc', screen, data: { a: state }, n: 8 });
    assert.equal(messages.at(-1).n, 8, state);
  }
  const again = session(prefs, 'TESTER ');
  again.game.emit('charList', []);
  await ask(again.bridge, { op: 'prefsGet', profile: 'pc' });
  assert.deepEqual(again.messages.at(-1), { op: 'prefs', profile: 'pc', screen, data: { a: 'IN_GAME' }, account: id }, 'same account, as the login server reads it');
  const before = again.messages.length;
  await ask(again.bridge, { op: 'prefsSet', profile: 'pc', screen, data: { a: 5 } });
  await ask(again.bridge, { op: 'prefsGet', profile: 'x' });
  assert.equal(again.messages.length, before, 'bad requests are dropped');
});

test('a write that failed is not confirmed', async () => {
  const { dir } = store();
  const file = path.join(dir, 'not-a-folder');
  fs.writeFileSync(file, '');
  const prefs = new Preferences({ dir: file, delayMs: 1 });
  assert.equal(await prefs.save('a', 'pc', screen, {}), false);
});
