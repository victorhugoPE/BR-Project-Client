'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { rig } = require('./helpers-bridge.js');

test('partyInvite sends loot 0..4, anything else 0', async () => {
  const r = rig();
  const cases = [[undefined, 0], [0, 0], [1, 1], [4, 4], [5, 0], [-1, 0], ['2', 0], [1.5, 0], [null, 0]];
  for (const [loot, want] of cases) {
    r.sent.length = 0;
    await r.op({ op: 'partyInvite', name: 'Bob', loot });
    const p = r.sent[0];
    assert.deepEqual([p[0], p.readInt32LE(p.length - 4)], [0x29, want], `loot ${JSON.stringify(loot)}`);
  }
});

test('partyAsk carries the loot rule', () => {
  const r = rig();
  r.game._onPacket(new PacketWriter().writeC(0x39).writeS('Bob').writeD(3).build());
  assert.deepEqual(r.messages.at(-1), { op: 'partyAsk', from: 'Bob', loot: 3 });
});
