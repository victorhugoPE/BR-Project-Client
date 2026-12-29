'use strict';
// siege, clan hall and manor
// Contract: ./index.js
// Layouts: BRProject serverpackets (writeImpl) and clientpackets (readImpl).
const { PacketWriter } = require('../l2io.js');

const MAX_D = 2147483647;
// RequestBuySeed & co. refuse more than MAX_ITEM_IN_PACKET rows (never below 100).
const MAX_ROWS = 100;
// Castles are 1..9, siegable clan halls start at 21.
const LAST_CASTLE_ID = 9;

// required here, not at the top: index.js requires this file
const int = (value, min, max = MAX_D) => require('./index.js').int(value, min, max);
function bool(value) {
  if (typeof value !== 'boolean') throw new RangeError('bad flag');
  return value ? 1 : 0;
}
function rows(items, map) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_ROWS) throw new RangeError('bad item list');
  return items.map(map);
}
const list = (count, one) => Array.from({ length: count }, one);

// C 1, D reward1, C 1, D reward2
function rewards(r) {
  r.readC();
  const reward1 = r.readD();
  r.readC();
  return { reward1, reward2: r.readD() };
}

function siegeClan(r, withSide) {
  const clanId = r.readD(), name = r.readS(), leaderName = r.readS(), crestId = r.readD();
  r.readD();
  const side = withSide ? { side: r.readD() } : {};
  const allyId = r.readD(), allyName = r.readS();
  r.readS();
  return { clanId, name, leaderName, crestId, ...side, allyId, allyName, allyCrestId: r.readD() };
}

function siegeList(op, withSide) {
  return r => {
    const id = r.readD();
    r.readD(); r.readD(); r.readD();
    const count = r.readD();
    r.readD();
    return { op, id, clans: list(count, () => siegeClan(r, withSide)) };
  };
}

// ExShowSeedInfo / ExShowCropInfo: C hideButtons, D manorId, D 0, D count, rows
function manorInfo(op, row) {
  return r => {
    const hideButtons = !!r.readC();
    const manorId = r.readD();
    r.readD();
    return { op, manorId, hideButtons, items: list(r.readD(), () => row(r)) };
  };
}

function setting(op, row) {
  return r => {
    const manorId = r.readD();
    return { op, manorId, items: list(r.readD(), () => row(r)) };
  };
}

function send(ctx, opcode, sub, fields) {
  const w = new PacketWriter().writeC(opcode);
  if (sub != null) w.writeH(sub);
  for (const value of fields) w.writeD(value);
  ctx.send(w);
}

module.exports = {
  receive: {
    0xc9: r => {
      const id = r.readD(), ownerLeader = !!r.readD(), ownerClanId = r.readD();
      const message = {
        op: 'siegeInfo', id, kind: id <= LAST_CASTLE_ID ? 'castle' : 'hall', ownerLeader, ownerClanId,
        ownerName: r.readS(), ownerLeaderName: r.readS(), allyId: r.readD(), allyName: r.readS(),
        now: r.readD(), siegeDate: r.readD(),
      };
      r.readD();
      return message;
    },
    0xca: siegeList('siegeAttackers', false),
    0xcb: siegeList('siegeDefenders', true),
    0xf7: r => {
      const id = r.readD();
      const b = list(12, () => r.readC());
      r.readD(); r.readD();
      // 0 none, 1 simple, 2 improved; the repeated bytes carry the same level
      return {
        op: 'clanHallDecoration', id, hp: b[0], mp: b[1], exp: b[3], teleport: b[4], curtains: b[6],
        itemCreate: b[7], support: b[8], frontPlatform: b[10],
      };
    },
    0xe8: r => {
      const money = r.readD(), manorId = r.readD();
      // the count is not written at all when the castle has nothing to sell
      const count = r.remaining() >= 2 ? r.readH() : 0;
      return {
        op: 'buyListSeed', money, manorId, items: list(count, () => {
          r.readH();
          const itemId = r.readD();
          r.readD();
          const amount = r.readD();
          r.readH(); r.readH();
          return { itemId, count: amount, price: r.readD() };
        }),
      };
    },
  },
  receiveEx: {
    0x1b: r => ({ op: 'manorList', manors: list(r.readD(), () => ({ id: r.readD(), name: r.readS() })) }),
    0x1c: manorInfo('seedInfo', r => ({
      seedId: r.readD(), amount: r.readD(), startAmount: r.readD(), price: r.readD(), level: r.readD(), ...rewards(r),
    })),
    0x1d: manorInfo('cropInfo', r => ({
      cropId: r.readD(), amount: r.readD(), startAmount: r.readD(), price: r.readD(), reward: r.readC(),
      level: r.readD(), ...rewards(r),
    })),
    0x1e: r => {
      const hideButtons = !!r.readC();
      return {
        op: 'manorDefault', hideButtons, items: list(r.readD(), () => ({
          cropId: r.readD(), level: r.readD(), seedPrice: r.readD(), cropPrice: r.readD(), ...rewards(r),
        })),
      };
    },
    0x1f: setting('seedSetting', r => ({
      seedId: r.readD(), level: r.readD(), ...rewards(r),
      limit: r.readD(), refPrice: r.readD(), minPrice: r.readD(), maxPrice: r.readD(),
      current: { amount: r.readD(), price: r.readD() }, next: { amount: r.readD(), price: r.readD() },
    })),
    0x20: setting('cropSetting', r => {
      const row = { cropId: r.readD(), level: r.readD(), ...rewards(r), limit: r.readD() };
      r.readD();
      return {
        ...row, minPrice: r.readD(), maxPrice: r.readD(),
        current: { amount: r.readD(), price: r.readD(), reward: r.readC() },
        next: { amount: r.readD(), price: r.readD(), reward: r.readC() },
      };
    }),
    0x21: setting('sellCropList', r => {
      const row = { objectId: r.readD(), itemId: r.readD(), level: r.readD(), ...rewards(r) };
      const manorId = r.readD(), amount = r.readD(), price = r.readD(), reward = r.readC();
      return { ...row, castle: manorId < 0 ? null : { manorId, amount, price, reward }, count: r.readD() };
    }),
    0x22: r => {
      const cropId = r.readD();
      return {
        op: 'procureCropDetail', cropId,
        castles: list(r.readD(), () => ({ manorId: r.readD(), amount: r.readD(), price: r.readD(), reward: r.readC() })),
      };
    },
  },
  requests: {
    siegeAttackers: (msg, ctx) => send(ctx, 0xa2, null, [int(msg.id, 1)]),
    siegeDefenders: (msg, ctx) => send(ctx, 0xa3, null, [int(msg.id, 1)]),
    siegeJoin: (msg, ctx) => send(ctx, 0xa4, null, [int(msg.id, 1), bool(msg.attacker), bool(msg.join)]),
    siegeConfirm: (msg, ctx) => send(ctx, 0xa5, null, [int(msg.id, 1, LAST_CASTLE_ID), int(msg.clanId, 1), bool(msg.approve)]),
    manorList: (msg, ctx) => send(ctx, 0xd0, 0x08, []),
    seedBuy: (msg, ctx) => {
      const manorId = int(msg.manorId, 1, LAST_CASTLE_ID);
      const items = rows(msg.items, i => [int(i.itemId, 1), int(i.count, 1)]);
      send(ctx, 0xc4, null, [manorId, items.length, ...items.flat()]);
    },
    cropSell: (msg, ctx) => {
      const items = rows(msg.items, i => [int(i.objectId, 1), int(i.itemId, 1), int(i.manorId, 1, LAST_CASTLE_ID), int(i.count, 1)]);
      send(ctx, 0xd0, 0x09, [items.length, ...items.flat()]);
    },
    seedSet: (msg, ctx) => {
      const manorId = int(msg.manorId, 1, LAST_CASTLE_ID);
      const items = rows(msg.items, i => [int(i.itemId, 1), int(i.sales, 0), int(i.price, 0)]);
      send(ctx, 0xd0, 0x0a, [manorId, items.length, ...items.flat()]);
    },
    // the only row ending in a C (reward type)
    cropSet: (msg, ctx) => {
      const manorId = int(msg.manorId, 1, LAST_CASTLE_ID);
      const items = rows(msg.items, i => [int(i.itemId, 1), int(i.sales, 0), int(i.price, 0), int(i.reward, 1, 2)]);
      const w = new PacketWriter().writeC(0xd0).writeH(0x0b).writeD(manorId).writeD(items.length);
      for (const [itemId, sales, price, reward] of items) w.writeD(itemId).writeD(sales).writeD(price).writeC(reward);
      ctx.send(w);
    },
  },
};
