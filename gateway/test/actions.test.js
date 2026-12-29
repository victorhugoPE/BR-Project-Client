'use strict';
// Action ops: wire bytes are written out by hand (not via the send methods).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');
const { ACTION_USE_IDS } = require('../src/actions.js');
const { buildPacket } = require('../src/request-registry.js');

function fixture({ inGame = true } = {}) {
  const ws = new EventEmitter();
  ws.readyState = 1;
  const messages = [], packets = [], logs = [];
  ws.send = d => messages.push(JSON.parse(d));
  const bridge = new Bridge(ws, {}, l => logs.push(l));
  const game = new GameSession();
  game._send = b => packets.push(Buffer.from(b));
  if (inGame) { game.state = 'IN_GAME'; bridge.entered = true; }
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  return { messages, packets, logs, game, send: v => bridge._onMessage(JSON.stringify(v)) };
}
const d = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const s = t => Buffer.concat([Buffer.from(t, 'utf16le'), Buffer.from([0, 0])]);

test('ids server implements go to 0x45 with ctrl/shift', async () => {
  const f = fixture();
  await f.send({ op: 'action', actionId: 0 });
  await f.send({ op: 'action', actionId: 16, ctrl: true, shift: true });
  await f.send({ op: 'action', actionId: 1040 });
  assert.deepEqual(f.packets, [
    Buffer.concat([Buffer.from([0x45]), d(0), d(0), Buffer.from([0])]),
    Buffer.concat([Buffer.from([0x45]), d(16), d(1), Buffer.from([1])]),
    Buffer.concat([Buffer.from([0x45]), d(1040), d(0), Buffer.from([0])]),
  ]);
  assert.match(f.logs.join('\n'), /action: id=16 ctrl=1 shift=1 -> 0x45/);
});

test('accepted id set matches the BRProject switch', () => {
  for (const id of [0, 1, 10, 28, 37, 38, 51, 61, 15, 16, 17, 19, 21, 22, 23, 52, 53, 54,
    32, 36, 39, 41, 48, 1000, 1001, 1003, 1017, 1031, 1040]) assert.ok(ACTION_USE_IDS.has(id), id);
  for (const id of [2, 7, 12, 20, 27, 40, 49, 1002, 1018, 1030, 1041, 1085, 1098, 5000, -1])
    assert.ok(!ACTION_USE_IDS.has(id), id);
});

test('unsupported ids are rejected and nothing is sent', async () => {
  const f = fixture();
  for (const actionId of [20, 40, 1002, 1020]) await f.send({ op: 'action', actionId });
  assert.equal(f.packets.length, 0);
  assert.deepEqual(f.messages.at(-1), { op: 'actionRejected', actionId: 1020, reason: 'unsupported' });
  assert.match(f.logs.join('\n'), /action: id=20 -> rejected\(unsupported\)/);
});

test('socials keep the RequestSocialAction mapping', async () => {
  const f = fixture();
  await f.send({ op: 'action', actionId: 12 });
  await f.send({ op: 'action', actionId: 35 });
  assert.deepEqual(f.packets, [Buffer.concat([Buffer.from([0x1b]), d(2)]), Buffer.concat([Buffer.from([0x1b]), d(13)])]);
});

test('petAction is an alias of action', async () => {
  const f = fixture();
  await f.send({ op: 'petAction', actionId: 15 });
  await f.send({ op: 'petAction', actionId: 20 });
  assert.deepEqual(f.packets, [Buffer.concat([Buffer.from([0x45]), d(15), d(0), Buffer.from([0])])]);
  assert.equal(f.messages.at(-1).op, 'actionRejected');
});

test('new ops encode the server packets', async () => {
  const f = fixture();
  await f.send({ op: 'recommend', targetId: 268480001 });
  await f.send({ op: 'partyLeader', name: 'Bob1' });
  await f.send({ op: 'ccInvite', name: 'Bob1' });
  await f.send({ op: 'duelStart', name: 'Bob1', party: true });
  await f.send({ op: 'duelStart', name: 'Bob1' });
  await f.send({ op: 'duelSurrender' });
  await f.send({ op: 'petPickup', itemId: 777 });
  assert.deepEqual(f.packets, [
    Buffer.concat([Buffer.from([0xb9]), d(268480001)]),
    Buffer.concat([Buffer.from([0xd0, 0x04, 0]), s('Bob1')]),
    Buffer.concat([Buffer.from([0xd0, 0x0d, 0]), s('Bob1')]),
    Buffer.concat([Buffer.from([0xd0, 0x27, 0]), s('Bob1'), d(1)]),
    Buffer.concat([Buffer.from([0xd0, 0x27, 0]), s('Bob1'), d(0)]),
    Buffer.from([0xd0, 0x30, 0]),
    Buffer.concat([Buffer.from([0x8f]), d(777)]),
  ]);
});

test('invalid inputs and not-in-game are dropped', async () => {
  const f = fixture();
  await f.send({ op: 'recommend', targetId: 'x' });
  await f.send({ op: 'recommend', targetId: 0 });
  await f.send({ op: 'partyLeader', name: '' });
  await f.send({ op: 'ccInvite', name: 'a'.repeat(17) });
  await f.send({ op: 'duelStart', name: 'bad name!' });
  await f.send({ op: 'petPickup', itemId: 1.5 });
  assert.equal(f.packets.length, 0);
  const g = fixture({ inGame: false });
  await g.send({ op: 'action', actionId: 0 });
  await g.send({ op: 'duelSurrender' });
  assert.equal(g.packets.length, 0);
});

test('registry packets match (duel start has partyDuel, MPCC ask has name)', () => {
  assert.deepEqual(buildPacket('RequestDuelStart', { _targetName: 'Bob1', _partyDuel: 1 }),
    Buffer.concat([Buffer.from([0xd0, 0x27, 0]), s('Bob1'), d(1)]));
  assert.deepEqual(buildPacket('RequestExAskJoinMPCC', { _name: 'Bob1' }),
    Buffer.concat([Buffer.from([0xd0, 0x0d, 0]), s('Bob1')]));
});

test('ActionFailed right after an action is logged', async () => {
  const f = fixture();
  await f.send({ op: 'action', actionId: 0 });
  f.game.emit('actionFailed');
  assert.match(f.logs.join('\n'), /action: server ActionFailed/);
  assert.equal(f.messages.at(-1).op, 'actionFailed');
});
