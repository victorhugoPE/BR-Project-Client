'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { rig } = require('./helpers-bridge.js');

const status = (id, ...attrs) => attrs.reduce((w, [t, v]) => w.writeD(t).writeD(v),
  new PacketWriter().writeC(0x0e).writeD(id).writeD(attrs.length)).build();

test('partner confirming the trade reaches the browser; own confirm does not', () => {
  const r = rig();
  r.game._onPacket(new PacketWriter().writeC(0x75).build());
  assert.deepEqual(r.messages, []);
  r.game._onPacket(new PacketWriter().writeC(0x7c).build());
  assert.deepEqual(r.messages, [{ op: 'tradeOtherConfirmed' }]);
});

test('own CUR_LOAD StatusUpdate re-sends the charSheet with the new weight', () => {
  const r = rig();
  r.game._onPacket(status(42, [14, 1500]));
  assert.deepEqual(r.messages, [], 'no sheet yet: nothing to update');
  r.game.emit('userInfo', { id: 42, name: 'Me', currentWeight: 100, maxLoad: 9000,
    title: 'Lord', running: true, pAtkSpd: 300, paperdoll: { rhand: 0 }, cubics: [] });
  const first = r.messages.find(m => m.op === 'charSheet');
  r.messages.length = 0;
  r.game._onPacket(status(42, [14, 1600], [15, 90000]));
  // running is left out: the stance may have changed since that UserInfo
  const { running, ...rest } = first;
  assert.deepEqual(r.messages, [{ ...rest, curLoad: 1600, maxLoad: 90000 }]);
});

test('another creature\'s load is ignored', () => {
  const r = rig();
  r.game._onPacket(status(7, [14, 1500]));
  assert.deepEqual(r.messages, []);
});
