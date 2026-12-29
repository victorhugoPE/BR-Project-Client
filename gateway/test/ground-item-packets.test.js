'use strict';
// Ground items: SpawnItem 0x0b / DropItem 0x0c / GetItem 0x0d through the real
// decoder and bridge (server s2c layouts). DropItem carries the dropper,
// which the client needs for the throw arc (engine UGameEngine::OnDropItem);
// SpawnItem is a plain placement (OnSpawnItem); GetItem drives the pickup.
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

test('DropItem forwards the dropper and marks the drop as thrown', () => {
  const f = fixture();
  f.game._onPacket(new PacketWriter().writeC(0x0c).writeD(500).writeD(700).writeD(57)
    .writeLoc(-80000, 150000, -3000).writeD(1).writeD(120).writeD(1).build());
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, [{ op: 'addDrop', id: 700, itemId: 57, count: 120,
    x: -80000, y: 150000, z: -3000, dropperId: 500, thrown: true }]);
});

test('SpawnItem is a placement: no dropper, not thrown', () => {
  const f = fixture();
  f.game._onPacket(new PacketWriter().writeC(0x0b).writeD(701).writeD(8600)
    .writeLoc(10, 20, 30).writeD(0).writeD(1).writeD(0).build());
  assert.deepEqual(f.messages, [{ op: 'addDrop', id: 701, itemId: 8600, count: 1,
    x: 10, y: 20, z: 30, dropperId: null, thrown: false }]);
});

test('GetItem forwards who picked which ground item and where', () => {
  const f = fixture();
  f.game._onPacket(new PacketWriter().writeC(0x0d).writeD(268400001).writeD(700)
    .writeLoc(-80000, 150000, -3000).build());
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, [{ op: 'getItem', id: 268400001, itemObjId: 700,
    x: -80000, y: 150000, z: -3000 }]);
});
