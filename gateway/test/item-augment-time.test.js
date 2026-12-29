'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { rig } = require('./helpers-bridge.js');

const AUG = 0x38c10fa5;
// ItemList.java / AbstractInventoryUpdate.java entry; mana = minutes, -1 none
function entry(w, objectId, augmentation, mana, equipped = 0) {
  w.writeH(0).writeD(objectId).writeD(2).writeD(1).writeH(0).writeH(0).writeH(equipped)
    .writeD(128).writeH(3).writeH(0).writeD(augmentation).writeD(mana);
}

test('itemList and invUpdate carry augmentation and timeLeft (seconds)', () => {
  const r = rig();
  const list = new PacketWriter().writeC(0x1b).writeH(0).writeH(2);
  entry(list, 10, AUG, -1, 1); entry(list, 11, 0, 90);
  r.game._onPacket(list.build());
  const update = new PacketWriter().writeC(0x27).writeH(1).writeH(2);
  entry(update, 11, AUG, 0);
  r.game._onPacket(update.build());
  assert.deepEqual(r.errors, []);
  const [a, b] = r.messages.find(m => m.op === 'itemList').items;
  assert.deepEqual([a.augmented, a.augmentation, a.equipped, 'timeLeft' in a], [true, AUG, 1, false]);
  assert.deepEqual([b.augmented, b.augmentation, b.timeLeft], [false, 0, 5400]);
  const [u] = r.messages.find(m => m.op === 'invUpdate').updated;
  assert.deepEqual([u.augmented, u.augmentation, u.timeLeft], [true, AUG, 0]);
});

// WarehouseWithdrawList.java: augmentation as D (low 16 bits) + D (id >> 16)
test('warehouse lists carry augmentation', () => {
  const r = rig();
  const w = new PacketWriter().writeC(0x42).writeH(1).writeD(100).writeH(2);
  for (const id of [AUG, 0]) {
    w.writeH(0).writeD(10).writeD(2).writeD(1).writeH(0).writeH(0).writeD(128).writeH(3)
      .writeH(0).writeH(0).writeD(10);
    if (id) w.writeD(id & 0xffff).writeD(id >> 16); else w.writeQ(0n);
  }
  r.game._onPacket(w.build());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.messages.find(m => m.op === 'whWithdraw').items.map(i => i.augmentation), [AUG, 0]);
});
