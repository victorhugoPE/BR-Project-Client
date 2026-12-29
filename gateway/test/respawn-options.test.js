'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { rig } = require('./helpers-bridge.js');

// Die.java: objectId, toVillage, toClanHall, toCastle, toSiegeHQ, sweep, fixedRes
const die = (...v) => v.reduce((w, x) => w.writeD(x), new PacketWriter().writeC(0x06)).build();

test('own die carries respawnOptions; others do not', () => {
  const r = rig();
  r.game._onPacket(die(42, 1, 1, 0, 1, 0, 0));
  assert.deepEqual(r.messages.at(-1).respawnOptions,
    { village: true, clanHall: true, castle: false, siegeFlag: true });
  assert.equal(r.messages.at(-1).canRespawn, true);
  r.game._onPacket(die(7, 1, 1, 1, 1, 0, 0));
  assert.equal(r.messages.at(-1).respawnOptions, undefined);
});

test('respawn forwards type 0..3, anything else becomes 0', async () => {
  const r = rig();
  r.bridge.dead = true;
  const cases = [[undefined, 0], [0, 0], [1, 1], [2, 2], [3, 3], [4, 0], [27, 0],
    [-1, 0], ['1', 0], [1.5, 0], [null, 0], [{}, 0]];
  for (const [type, want] of cases) {
    r.sent.length = 0;
    await r.op({ op: 'respawn', type });
    assert.deepEqual([r.sent[0][0], r.sent[0].readInt32LE(1)], [0x6d, want], `type ${JSON.stringify(type)}`);
  }
});

test('respawn while alive sends nothing', async () => {
  const r = rig();
  await r.op({ op: 'respawn', type: 1 });
  assert.equal(r.sent.length, 0);
});
