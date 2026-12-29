'use strict';
// server s2c/FlyToLocation (0xD4): D objectId, D dest x/y/z, D origin x/y/z, D FlyType.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');
const { PacketWriter, PacketReader } = require('../src/l2io.js');

test('FlyToLocation is parsed and relayed as flyTo', () => {
  const ws = new EventEmitter();
  ws.readyState = 1;
  const sent = [];
  ws.send = s => sent.push(JSON.parse(s));
  const bridge = new Bridge(ws, {}, () => {});
  const game = new GameSession();
  game.state = 'IN_GAME';
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  const w = new PacketWriter();
  for (const v of [268435457, 10, -20, 30, -40, 50, -60, 3]) w.writeD(v);
  const r = new PacketReader(w.build());
  game._dispatch(0xd4, r);
  assert.equal(r.remaining(), 0);
  assert.deepEqual(sent, [{ op: 'flyTo', id: 268435457, tx: 10, ty: -20, tz: 30, x: -40, y: 50, z: -60, flyType: 3 }]);
  assert.equal(game.packetLog.size, 0);
});
