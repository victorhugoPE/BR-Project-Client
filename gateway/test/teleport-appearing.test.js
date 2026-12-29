'use strict';
// F3-G1 (PLANO streaming-por-zona 4.4 / D4): a self TeleportToLocation to
// ANOTHER L2 tile holds Appearing (0x30) until the browser sends
// {op:'sceneReady'} (destination loaded), or until an 8 s timeout. A teleport
// inside the same tile answers Appearing immediately, as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

const APPEARING = Buffer.from([0x30]);
const TIMEOUT_MS = 8_000;
// Dion (tile 20_22) and Giran (tile 22_22) centres.
const DION = { x: 15000, y: 143000, z: -2700 };
const GIRAN = { x: 83000, y: 148000, z: -3400 };

function harness(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {});
  const wire = () => {
    const game = new GameSession(), packets = [];
    game._send = bytes => { packets.push(Buffer.from(bytes)); return true; };
    bridge.game = game; bridge._wireGame(game, {}, true);
    game.state = 'IN_GAME'; game.pos = { ...DION, heading: 0 };
    return { game, packets };
  };
  const first = wire();
  bridge.selfId = 42;
  return { bridge, messages, ...first, wire,
    teleport: (to, game = first.game, id = 42) => game.emit('teleport', { id, ...to }),
    sceneReady: () => bridge._onMessage(JSON.stringify({ op: 'sceneReady' })),
    tick: ms => t.mock.timers.tick(ms) };
}
const appearings = packets => packets.filter(p => p.equals(APPEARING)).length;

test('cross-tile teleport forwards {op:teleport} now but holds Appearing until sceneReady', async t => {
  const h = harness(t);
  h.teleport(GIRAN);
  assert.deepEqual(h.messages, [{ op: 'teleport', id: 42, ...GIRAN }]);
  assert.equal(appearings(h.packets), 0);
  assert.deepEqual(h.game.pos, { ...GIRAN, heading: 0 });
  await h.sceneReady();
  assert.equal(appearings(h.packets), 1);
  h.tick(TIMEOUT_MS);
  assert.equal(appearings(h.packets), 1, 'timer cleared after sceneReady');
});

test('same-tile teleport sends Appearing immediately', async t => {
  const h = harness(t);
  h.teleport({ x: DION.x + 2000, y: DION.y - 1000, z: DION.z });
  assert.equal(appearings(h.packets), 1);
  await h.sceneReady();
  h.tick(TIMEOUT_MS);
  assert.equal(appearings(h.packets), 1, 'late sceneReady and no timer add nothing');
});

test('tile boundary uses floor(x/32768)+20, floor(y/32768)+18', async t => {
  const h = harness(t);
  h.game.pos = { x: -1, y: 0, z: 0, heading: 0 }; // tile 19_18
  h.teleport({ x: 0, y: 0, z: 0 });               // tile 20_18
  assert.equal(appearings(h.packets), 0);
  await h.sceneReady();
  assert.equal(appearings(h.packets), 1);
});

test('without sceneReady the 8 s timeout sends Appearing exactly once', async t => {
  const h = harness(t);
  h.teleport(GIRAN);
  h.tick(TIMEOUT_MS - 1);
  assert.equal(appearings(h.packets), 0);
  h.tick(1);
  assert.equal(appearings(h.packets), 1);
  await h.sceneReady();
  assert.equal(appearings(h.packets), 1, 'sceneReady after the timeout is ignored');
});

test('duplicate or unsolicited sceneReady is ignored', async t => {
  const h = harness(t);
  await h.sceneReady();
  assert.equal(appearings(h.packets), 0);
  h.teleport(GIRAN);
  await h.sceneReady(); await h.sceneReady();
  assert.equal(appearings(h.packets), 1);
});

test('another character teleporting never holds or sends Appearing', async t => {
  const h = harness(t);
  h.teleport(GIRAN, h.game, 777);
  assert.deepEqual(h.messages, [{ op: 'teleport', id: 777, ...GIRAN }]);
  await h.sceneReady(); h.tick(TIMEOUT_MS);
  assert.equal(appearings(h.packets), 0);
});

test('a second teleport while one is pending keeps a single pending Appearing', async t => {
  const h = harness(t);
  h.teleport(GIRAN);
  h.tick(TIMEOUT_MS - 1000);
  h.teleport(DION);
  h.tick(1000);
  assert.equal(appearings(h.packets), 0, 'timeout restarts on the new teleport');
  await h.sceneReady();
  h.tick(TIMEOUT_MS);
  assert.equal(appearings(h.packets), 1);
});

test('shutdown clears the pending timer', t => {
  const h = harness(t);
  h.teleport(GIRAN);
  h.bridge._shutdown();
  h.tick(TIMEOUT_MS);
  assert.equal(appearings(h.packets), 0);
});

test('a retired session cannot receive the pending Appearing', async t => {
  const h = harness(t);
  h.teleport(GIRAN);
  const next = h.wire();
  await h.sceneReady(); h.tick(TIMEOUT_MS);
  assert.equal(appearings(h.packets), 0);
  assert.equal(appearings(next.packets), 0);
});

test('BRPC_TELEPORT_IMMEDIATE_APPEARING=1 restores the immediate answer (rollback)', t => {
  const h = harness(t);
  process.env.BRPC_TELEPORT_IMMEDIATE_APPEARING = '1';
  t.after(() => { delete process.env.BRPC_TELEPORT_IMMEDIATE_APPEARING; });
  h.teleport(GIRAN);
  assert.equal(appearings(h.packets), 1);
});
