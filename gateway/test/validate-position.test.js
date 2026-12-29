'use strict';
// 'validatePosition' op -> C->S ValidatePosition (0x48): server
// c2s/ValidatePosition.readImpl = D x, D y, D z, D heading, D data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

function harness() {
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.send = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  const packets = [];
  game._send = bytes => packets.push(Buffer.from(bytes));
  bridge.game = game;
  bridge.selfId = -1;
  bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  let now = 10_000;
  bridge._now = () => now;
  return { bridge, packets, advance: ms => { now += ms; },
    send: msg => bridge._onMessage(JSON.stringify({ op: 'validatePosition', ...msg })) };
}

function expected(x, y, z, heading) {
  const b = Buffer.alloc(21);
  b[0] = 0x48;
  b.writeInt32LE(x, 1); b.writeInt32LE(y, 5); b.writeInt32LE(z, 9);
  b.writeInt32LE(heading, 13); b.writeInt32LE(0, 17);
  return b;
}

test('validatePosition op sends the exact ValidatePosition bytes', async () => {
  const { packets, send } = harness();
  await send({ x: 83000, y: 148000, z: -3400, heading: 32768 });
  assert.equal(packets.length, 1);
  assert.deepEqual(packets[0], expected(83000, 148000, -3400, 32768));
});

test('validatePosition is limited to one per 500 ms per session', async () => {
  const { packets, send, advance } = harness();
  await send({ x: 1, y: 2, z: 3, heading: 0 });
  advance(499);
  await send({ x: 4, y: 5, z: 6, heading: 0 });
  assert.equal(packets.length, 1, 'second within 500 ms is dropped');
  advance(1);
  await send({ x: 7, y: 8, z: 9, heading: 0 });
  assert.equal(packets.length, 2);
  assert.deepEqual(packets[1], expected(7, 8, 9, 0));
});

test('validatePosition rejects non-finite, out-of-world and bad headings', async () => {
  const { packets, send, advance } = harness();
  for (const bad of [
    { x: 'a', y: 0, z: 0, heading: 0 }, { x: null, y: 0, z: 0, heading: 0 },
    { x: 0, y: 0, z: 0 }, { x: 300000, y: 0, z: 0, heading: 0 },
    { x: 0, y: -300000, z: 0, heading: 0 }, { x: 0, y: 0, z: 40000, heading: 0 },
    { x: 0, y: 0, z: 0, heading: 65536 }, { x: 0, y: 0, z: 0, heading: -1 },
  ]) { await send(bad); advance(1000); }
  assert.equal(packets.length, 0);
});
