'use strict';
// 0xEC ClientSetTime and 0xF8 SSQInfo through the real decoder and bridge.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw));
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', error => errors.push(error));
  return { game, messages, errors };
}

const clientSetTime = (minutes, ratio) => new PacketWriter().writeC(0xec).writeD(minutes).writeD(ratio).build();
const ssqInfo = (value) => new PacketWriter().writeC(0xf8).writeH(value).build();

test('ClientSetTime forwards game minutes and ratio', () => {
  const f = fixture();
  f.game._onPacket(clientSetTime(1080, 6));
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, [{ op: 'clientSetTime', minutes: 1080, ratio: 6 }]);
});

test('SSQInfo forwards the sky value (256 normal, 257 dusk, 258 dawn)', () => {
  const f = fixture();
  for (const v of [256, 257, 258]) f.game._onPacket(ssqInfo(v));
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages.map(m => [m.op, m.value]), [['ssqSky', 256], ['ssqSky', 257], ['ssqSky', 258]]);
});

test('truncated or oversized packets are rejected before publishing', () => {
  const bytes = clientSetTime(600, 6);
  for (let length = 1; length < bytes.length; length++) {
    const f = fixture(); f.game._onPacket(bytes.subarray(0, length));
    assert.equal(f.errors.length, 1, `truncation ${length}`);
    assert.deepEqual(f.messages, []);
  }
  const f = fixture(); f.game._onPacket(Buffer.concat([ssqInfo(256), Buffer.from([0])]));
  assert.equal(f.errors.length, 1); assert.deepEqual(f.messages, []);
});
