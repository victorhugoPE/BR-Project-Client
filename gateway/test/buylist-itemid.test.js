'use strict';
// server BuyList row is H type1, D objectId (0 in a shop), D itemId,... so
// the first dword must never be taken for the item id.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GameSession } = require('../src/gameclient.js');

function buyList(money, listId, rows) {
  const b = Buffer.alloc(11 + rows.length * 38); let o = 0;
  const C = (v) => { b.writeUInt8(v, o); o += 1; };
  const H = (v) => { b.writeUInt16LE(v & 0xffff, o); o += 2; };
  const D = (v) => { b.writeInt32LE(v | 0, o); o += 4; };
  C(0x11); D(money); D(listId); H(rows.length);
  for (const r of rows) {
    H(0); D(r.objectId); D(r.itemId); D(r.count); H(0); H(0); D(0x80); H(0); D(0); D(r.price);
  }
  return b.subarray(0, o);
}
function decode(packet) {
  const game = new GameSession(); let got = null;
  game.on('buyList', (m) => { got = m; });
  game._onPacket(packet);
  return got;
}

test('buy list keeps the item id of every row when objectId is 0', () => {
  const got = decode(buyList(5000, 9264, [
    { objectId: 0, itemId: 80, count: 0, price: 0 }, { objectId: 0, itemId: 6364, count: 3, price: 1200 }]));
  assert.deepEqual(got, { money: 5000, listId: 9264, items: [
    { itemId: 80, count: 0, price: 0 }, { itemId: 6364, count: 3, price: 1200 }] });
});

test('adena above the signed dword limit stays positive', () => {
  assert.equal(decode(buyList(3000000000, 9264, [])).money, 3000000000);
});
