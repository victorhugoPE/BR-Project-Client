'use strict';
// ExSetCompassZoneCode (0xFE:0x32, D zone) reaches the client as {op:'zone'};
// the cliente town-services window is enabled only in peace zones (12).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

function rig(entered = true) {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = entered; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  return { bridge, game, messages };
}
const compass = (code) => { const b = Buffer.alloc(7); b[0] = 0xfe; b.writeUInt16LE(0x32, 1); b.writeInt32LE(code, 3); return b; };

test('peace zone code 12 is sent as zone{peace:true}', () => {
  const { game, messages } = rig();
  game._onPacket(compass(12));
  assert.deepEqual(messages.find(m => m.op === 'zone'), { op: 'zone', code: 12, peace: true });
});

test('field zone is not peace', () => {
  const { game, messages } = rig();
  game._onPacket(compass(15));
  assert.equal(messages.find(m => m.op === 'zone').peace, false);
});

test('zone received before entering the world is remembered for later', () => {
  const { bridge, game, messages } = rig(false);
  game._onPacket(compass(12));
  assert.equal(messages.some(m => m.op === 'zone'), false);
  assert.equal(bridge.zoneCode, 12);
});
