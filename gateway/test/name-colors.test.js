'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { rig } = require('./helpers-bridge.js');

// The server stores colors as BGR (Appearance: r + (g << 8) + (b << 16)).
const NAME_BGR = 0x3040ff;   // -> 0xff4030
const TITLE_BGR = 0xffff77;  // -> 0x77ffff

// serverpackets/CharInfo.java field order
function charInfoPacket() {
  const w = new PacketWriter().writeC(0x03);
  const d = (...v) => v.forEach(x => w.writeD(x));
  const h = n => { for (let i = 0; i < n; i++) w.writeH(0); };
  d(1, 2, 3, 0, 7); w.writeS('Other'); d(0, 0, 0);
  for (let i = 0; i < 12; i++) d(0);
  h(4); d(0); h(12); d(0); h(4);
  d(1, 500, 300, 400, 1, 500);                 // pvp, karma, mAtkSpd, pAtkSpd, pvp, karma
  for (let i = 0; i < 8; i++) d(100);
  for (let i = 0; i < 4; i++) w.writeF(1);
  d(0, 0, 0); w.writeS('Title'); d(0, 0, 0, 0, 0);
  w.writeC(1).writeC(1).writeC(0).writeC(0).writeC(0).writeC(0).writeC(0);
  w.writeH(0).writeC(0); d(0); w.writeC(0).writeH(0); d(0, 0, 0);
  w.writeC(16).writeC(2); d(0); w.writeC(0).writeC(0).writeC(0); d(0, 0, 0);
  d(NAME_BGR, 1234, 0, 0, TITLE_BGR, 0);
  return w.build();
}

test('addPlayer carries colors, karma, pvpFlag, enchant and team', () => {
  const r = rig();
  r.game._onPacket(charInfoPacket());
  assert.deepEqual(r.errors, []);
  const m = r.messages.find(x => x.op === 'addPlayer');
  assert.deepEqual(
    [m.nameColor, m.titleColor, m.karma, m.pvpFlag, m.enchant, m.team, m.heading, m.title],
    [0xff4030, 0x77ffff, 500, 1, 16, 2, 1234, 'Title']);
});

// serverpackets/UserInfo.java field order
function userInfoPacket() {
  const w = new PacketWriter().writeC(0x04);
  const d = (...v) => v.forEach(x => w.writeD(x));
  const h = n => { for (let i = 0; i < n; i++) w.writeH(0); };
  d(1, 2, 3, 0, 42); w.writeS('Me'); d(0, 0, 0, 40); w.writeQ(0n);
  d(1, 2, 3, 4, 5, 6, 100, 100, 50, 50, 0, 10, 1000, 0);
  for (let i = 0; i < 34; i++) d(0);
  h(14); d(0); h(12); d(0); h(4);
  d(1, 300, 1, 1, 1, 1, 1, 300, 300, 1);
  d(2, 700);                                   // pvp flag, karma
  for (let i = 0; i < 8; i++) d(100);
  for (let i = 0; i < 4; i++) w.writeF(1);
  d(0, 0, 0, 0); w.writeS('Lord'); d(0, 0, 0, 0, 0);
  w.writeC(0).writeC(0).writeC(0); d(0, 0); w.writeH(0).writeC(0); d(0); w.writeC(0);
  d(0); w.writeH(0).writeH(0); d(0); w.writeH(80); d(0, 0, 100, 100);
  w.writeC(7).writeC(1); d(0); w.writeC(0).writeC(0).writeC(0); d(0, 0, 0);
  d(NAME_BGR); w.writeC(1); d(0, 0, TITLE_BGR, 0);
  return w.build();
}

test('charSheet carries colors, pvpFlag and enchant next to karma and team', () => {
  const r = rig();
  r.game._onPacket(userInfoPacket());
  assert.deepEqual(r.errors, []);
  const m = r.messages.find(x => x.op === 'charSheet');
  assert.deepEqual(
    [m.nameColor, m.titleColor, m.karma, m.pvpFlag, m.enchant, m.team, m.running, m.title],
    [0xff4030, 0x77ffff, 700, 2, 7, 1, true, 'Lord']);
});
