'use strict';
// F5 / reattach: server reuses the retained Player and EnterWorld skips
// spawnMe(), so the gateway asks RequestReload (0xCF) once after entering.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');

function fixture() {
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.send = () => {};
  const bridge = new Bridge(ws, {}, () => {});
  const game = new GameSession();
  const packets = [];
  game._send = b => packets.push(Buffer.from(b));
  game.state = 'IN_GAME';
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  return { bridge, game, packets };
}

test('requestReload encodes the empty 0xCF packet', () => {
  const { game, packets } = fixture();
  game.requestReload();
  assert.deepEqual(packets, [Buffer.from([0xcf])]);
});

test('first UserInfo schedules exactly one RequestReload; later ones do not', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { game, packets } = fixture();
  const info = { id: 7, name: 'x', classId: 0, level: 1, race: 0, hp: 1, maxHp: 1, mp: 1, maxMp: 1, cp: 0, maxCp: 0, exp: 0, sp: 0 };
  game.emit('userInfo', info);
  game.emit('userInfo', info);
  t.mock.timers.tick(1000);
  const reloads = packets.filter(p => p.length === 1 && p[0] === 0xcf);
  assert.equal(reloads.length, 1);
});

test('no RequestReload when the session closed before the delay', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { bridge, game, packets } = fixture();
  game.emit('userInfo', { id: 7, name: 'x', classId: 0, level: 1, race: 0 });
  bridge.closed = true;
  t.mock.timers.tick(1000);
  assert.equal(packets.filter(p => p.length === 1 && p[0] === 0xcf).length, 0);
});

test('NetPing probe (0xD3) is answered with 0xA8 echoing the id', () => {
  const { game, packets } = fixture();
  const body = Buffer.concat([Buffer.from([0xd3]), Buffer.from(Int32Array.of(123456).buffer)]);
  const { PacketReader } = require('../src/l2io.js');
  const r = new PacketReader(body);
  game._dispatch(r.readC(), r);
  const d = n => Buffer.from(Int32Array.of(n).buffer);
  assert.deepEqual(packets, [Buffer.concat([Buffer.from([0xa8]), d(123456), d(0), d(1460)])]);
});

// 2026-12-16: entry after a teleport + F5 got 0 NpcInfo (player still out of
// the world). Zero after the check window -> one Appearing + one more reload.
const INFO = { id: 7, name: 'x', classId: 0, level: 1, race: 0, hp: 1, maxHp: 1, mp: 1, maxMp: 1, cp: 0, maxCp: 0, exp: 0, sp: 0 };
const count = (packets, op) => packets.filter(p => p.length === 1 && p[0] === op).length;

test('0 NpcInfo after the entry reload retries once with Appearing + RequestReload', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { game, packets } = fixture();
  game.emit('userInfo', INFO);
  assert.equal(count(packets, 0x30), 1, 'entry Appearing');
  t.mock.timers.tick(1000);                 // RELOAD_AFTER_ENTER_MS
  assert.equal(count(packets, 0xcf), 1);
  t.mock.timers.tick(5000);                 // check window: nothing came back
  assert.equal(count(packets, 0x30), 2, 'retry Appearing');
  t.mock.timers.tick(1100);
  assert.equal(count(packets, 0xcf), 2, 'retry RequestReload');
  t.mock.timers.tick(10000);                // second zero: no third attempt
  assert.equal(count(packets, 0xcf), 2);
  assert.equal(count(packets, 0x30), 2);
});

test('NpcInfo received after the entry reload: no retry', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { bridge, game, packets } = fixture();
  game.emit('userInfo', INFO);
  t.mock.timers.tick(1000);
  bridge._npcAfterReload = 12;              // what the NpcInfo handler counts
  t.mock.timers.tick(10000);
  assert.equal(count(packets, 0xcf), 1);
  assert.equal(count(packets, 0x30), 1);
});
