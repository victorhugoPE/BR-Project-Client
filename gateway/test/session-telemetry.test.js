'use strict';
// One line per 60 s in game, only when something is non-zero.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.bufferedAmount = 0;
  ws.send = () => {};
  ws.ping = () => setImmediate(() => {});
  const logs = [];
  const bridge = new Bridge(ws, { wsHeartbeatIntervalMs: 1e9 }, () => {});
  bridge.log = m => logs.push(String(m));
  const game = new GameSession();
  game._send = () => {};
  game.state = 'IN_GAME';
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  bridge.entered = true;
  bridge.selfId = 1;
  const lines = () => logs.filter(l => l.startsWith('telemetria'));
  const minute = () => { for (let i = 0; i < 60; i++) t.mock.timers.tick(1000); };
  return { bridge, game, ws, lines, minute };
}

const move = id => ({ id, x: 0, y: 0, z: 0, tx: 1, ty: 1, tz: 1 });

test('a quiet minute logs nothing', (t) => {
  const { game, lines, minute } = fixture(t);
  game.emit('npcInfo', { id: 5, npcId: 20001 });
  game.emit('move', move(5));
  game.emit('move', move(1));
  minute();
  assert.deepEqual(lines(), []);
});

test('unknown ids, fast remove, unhandled opcodes and buffered peak go in one line, then reset', (t) => {
  const { game, ws, lines, minute } = fixture(t);
  game.emit('move', move(50));
  game.emit('move', move(51));
  game.emit('moveToPawn', { id: 52, targetId: 1, distance: 40, x: 0, y: 0, z: 0 });
  game.emit('attack', { attackerId: 53, hits: [{ targetId: 1, damage: 1, flags: 0 }], x: 0, y: 0, z: 0 });
  game.emit('npcInfo', { id: 6, npcId: 20001 });
  t.mock.timers.tick(50);
  game.emit('delete', 6);
  game.packetLog.set(0x08, 4);
  game.packetLog.set('fe:190', 1);
  ws.bufferedAmount = 1234;
  game.emit('autoAttack', { id: 1, on: true });
  ws.bufferedAmount = 0;
  minute();
  assert.equal(lines().length, 1);
  const line = lines()[0];
  for (const part of ['move=2', 'moveToPawn=1', 'attack=1', 'removeRapido=1', '0x08=4', 'fe:190=1', 'bufferedMax=1234'])
    assert.ok(line.includes(part), `${part} missing in: ${line}`);
  minute();
  assert.equal(lines().length, 1);
});

test('event loop delay is reported', () => {
  const { SessionTelemetry } = require('../src/telemetry.js');
  const tm = new SessionTelemetry(0);
  tm.tick(1000);
  tm.tick(2300);
  assert.match(tm.report(new Map()), /loopMax=300ms/);
  assert.equal(tm.report(new Map()), null);
});
