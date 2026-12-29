'use strict';
// Browser op 'netStats' (?perf=1 capture): gateway-side silence of the L2 server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');

function fixture({ withGame = true } = {}) {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1; ws.send = d => messages.push(JSON.parse(d)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {});
  const game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = () => true;
  game.state = 'IN_GAME';
  if (withGame) { bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true); }
  return { bridge, game, messages, send: v => bridge._onMessage(JSON.stringify(v)) };
}

const feed = (game, at, realNow = Date.now) => {
  Date.now = () => at;
  try { game._onPacket(Buffer.from([0xff])); } catch { /* unknown opcode is fine */ } finally { Date.now = realNow; }
};

test('netStats counts inbound gaps over 500 ms and resets per request', async () => {
  const realNow = Date.now;
  const f = fixture();
  f.game.on('error', () => {});
  feed(f.game, 10000, realNow);
  feed(f.game, 10100, realNow);   // 100 ms
  feed(f.game, 10900, realNow);   // 800 ms
  feed(f.game, 12500, realNow);   // 1600 ms
  await f.send({ op: 'netStats' });
  assert.deepEqual(f.messages.pop(), { op: 'netStats', gaps500: 2, gapMax: 1600, inPkts: 4, outPkts: 0 });
  await f.send({ op: 'netStats' });
  assert.deepEqual(f.messages.pop(), { op: 'netStats', gaps500: 0, gapMax: 0, inPkts: 0, outPkts: 0 });
});

test('gaps are not counted before IN_GAME', async () => {
  const realNow = Date.now;
  const f = fixture();
  f.game.state = 'KEYED';
  feed(f.game, 1000, realNow);
  feed(f.game, 9000, realNow);
  await f.send({ op: 'netStats' });
  assert.equal(f.messages.pop().gaps500, 0);
});

test('netStats without a game session is ignored, and unknown ops still do nothing', async () => {
  const f = fixture({ withGame: false });
  await f.send({ op: 'netStats' });
  await f.send({ op: 'totallyUnknown' });
  assert.equal(f.messages.length, 0);
});
