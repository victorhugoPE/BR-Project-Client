'use strict';
// ShortCutInit: one bad row must not drop the whole bar.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { rig } = require('./helpers-bridge.js');

// serverpackets/ShortCutInit.java: type ordinal, slot + page * 12, then by type
function init(...rows) {
  const w = new PacketWriter().writeC(0x45).writeD(rows.length);
  for (const [type, position, id = 5] of rows) {
    w.writeD(type).writeD(position).writeD(id);
    if (type === 2) w.writeD(1).writeC(0);
    w.writeD(1);                                       // character type
    if (type === 1) for (let i = 0; i < 4; i++) w.writeD(0);
  }
  return w.build();
}

test('bad rows are skipped, the rest of the bar arrives', () => {
  const r = rig(), logs = [];
  r.bridge.log = line => logs.push(line);
  r.game._onPacket(init(
    [3, 0, 2], [0, 1, 9], [1, 120, 999], [2, 2, 0], [1, 3, 0], [2, 4, 1001], [1, 5, 777],
    [0, 200, 0], [4, 6, 8]));
  assert.deepEqual(r.errors, []);
  const m = r.messages.find(x => x.op === 'shortcutInit');
  assert.deepEqual(m.shortcuts.map(s => [s.slot, s.type, s.id]),
    [[0, 'action', 2], [4, 'skill', 1001], [5, 'item', 777], [6, 'macro', 8]]);
  assert.deepEqual(logs, ['shortcutInit: 5 linha(s) invalida(s) ignorada(s)']);
});

test('a truncated bar is still rejected whole', () => {
  const r = rig();
  r.game._onPacket(init([3, 0, 2], [1, 1, 9]).subarray(0, -1));
  assert.equal(r.errors.length, 1);
  assert.deepEqual(r.messages, []);
});
