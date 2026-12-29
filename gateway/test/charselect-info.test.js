'use strict';
// parseCharSelectInfo: synthetic CharSelectionInfo body (opcode stripped).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { parseCharSelectInfo } = require('../src/gameclient.js');

test('parseCharSelectInfo exposes vitals, sp/exp/karma and paperdoll item ids', () => {
  const w = new PacketWriter();
  w.writeD(1).writeS('Hero').writeD(268480001).writeS('acc').writeD(1).writeD(0).writeD(0);
  w.writeD(1).writeD(2).writeD(18).writeD(1);          // sex, race, base class, active
  w.writeD(10).writeD(20).writeD(30);                  // x y z
  w.writeF(123.6).writeF(45.2);                        // cur hp/mp
  w.writeD(777).writeQ(5000000000);                    // sp, exp
  w.writeD(40).writeD(-5).writeD(1).writeD(2);         // level, karma, pk, pvp
  for (let i = 0; i < 7; i++) w.writeD(0);
  for (let i = 0; i < 17; i++) w.writeD(9000 + i);     // object ids
  for (let i = 0; i < 17; i++) w.writeD(i === 14 ? 0 : 100 + i); // item ids
  w.writeD(2).writeD(1).writeD(3);                     // hair style/color, face
  w.writeF(999.4).writeF(500.5);                       // max hp/mp
  w.writeD(0).writeD(19).writeD(1).writeC(0).writeD(0);
  const [c] = parseCharSelectInfo(new PacketReader(w.toBuffer ? w.toBuffer() : w.buf.subarray(0, w.pos)));
  assert.equal(c.name, 'Hero');
  assert.equal(c.classId, 19);
  assert.equal(c.level, 40);
  assert.deepEqual([c.curHp, c.curMp, c.maxHp, c.maxMp], [124, 45, 999, 501]);
  assert.equal(c.sp, 777);
  assert.equal(c.exp, 5000000000);
  assert.equal(typeof c.exp, 'number');
  assert.equal(c.karma, -5);
  assert.deepEqual(c.paperdoll, {
    head: 106, rhand: 107, lhand: 108, gloves: 109, chest: 110,
    legs: 111, feet: 112, lrhand: 0, hair: 115, face: 116,
  });
});

function oneChar(deleteTimer) {
  const w = new PacketWriter();
  w.writeD(1).writeS('Del').writeD(1).writeS('acc').writeD(1).writeD(0).writeD(0);
  w.writeD(0).writeD(0).writeD(0).writeD(1).writeD(0).writeD(0).writeD(0);
  w.writeF(1).writeF(1).writeD(0).writeQ(0).writeD(1).writeD(0).writeD(0).writeD(0);
  for (let i = 0; i < 7; i++) w.writeD(0);
  for (let i = 0; i < 34; i++) w.writeD(0);
  w.writeD(0).writeD(0).writeD(0).writeF(1).writeF(1);
  w.writeD(deleteTimer).writeD(0).writeD(1).writeC(0).writeD(0);
  return parseCharSelectInfo(new PacketReader(w.toBuffer ? w.toBuffer() : w.buf.subarray(0, w.pos)))[0];
}

test('deleteSeconds is the remaining seconds, 0 when not pending, clamped for banned (-1)', () => {
  assert.equal(oneChar(0).deleteSeconds, 0);
  assert.equal(oneChar(86400 * 6 + 120).deleteSeconds, 86400 * 6 + 120);
  assert.equal(oneChar(-1).deleteSeconds, 0);
});
