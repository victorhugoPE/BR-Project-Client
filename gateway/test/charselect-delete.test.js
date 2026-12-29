'use strict';
// RequestCharacterDelete(0x0c)/Restore(0x62) encoding and CharDeleteFail(0x24) parse.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');

function session() {
  const g = Object.create(GameSession.prototype);
  g.sent = [];
  g._send = (p) => { g.sent.push(Buffer.from(p)); return true; };
  return g;
}

test('delete and restore encode opcode + D slot', () => {
  const g = session();
  g.requestCharacterDelete(2);
  g.requestCharacterRestore(1);
  assert.deepEqual([...g.sent[0]], [0x0c, 2, 0, 0, 0]);
  assert.deepEqual([...g.sent[1]], [0x62, 1, 0, 0, 0]);
});

test('CharDeleteOk(0x23) and CharDeleteFail(0x24) are dispatched', () => {
  const g = session();
  const { PacketReader } = require('../src/l2io.js');
  const events = [];
  g.on = GameSession.prototype.on;
  g.emit = (name, ...a) => events.push([name, ...a]);
  g._dispatch(0x23, new PacketReader(Buffer.alloc(0)));
  const fail = new PacketWriter().writeD(3);
  g._dispatch(0x24, new PacketReader(fail.toBuffer ? fail.toBuffer() : fail.buf.subarray(0, fail.pos)));
  assert.deepEqual(events, [['charDeleteOk'], ['charDeleteFail', 3]]);
});
