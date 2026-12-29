'use strict';
// manufacture store, try-on, freight and trade updates
// Contract: ./index.js

const { PacketWriter } = require('../l2io.js');
const RECIPES = require('./shop-extra-recipes.js');

const INT_MAX = 0x7fffffff;
const ADENA_ID = 57;
const FREIGHT_PRICE = 1000; // players.properties FreightPrice, per entry
const MAX_ITEMS = 100;      // PacketWriter caps one packet at 64 KB; the server takes the bag size
const MAX_STORE_RECIPES = 20;
// ShopPreviewInfo.writeImpl order
const PREVIEW_SLOTS = ['rear', 'lear', 'neck', 'rfinger', 'lfinger', 'head', 'rhand', 'lhand', 'gloves',
  'chest', 'legs', 'feet', 'cloak', 'face', 'hair', 'hairall', 'under'];

const recipeTable = new Map(RECIPES.split('|').map(row => {
  const [id, rest] = row.split(':');
  const [productId, count, mp, rate, materials] = rest.split(',');
  return [Number(id), {
    productId: Number(productId), count: Number(count), mp: Number(mp), rate: Number(rate),
    materials: materials.split(';').map(m => {
      const [itemId, n] = m.split('-').map(Number);
      return { itemId, count: n };
    }),
  }];
}));

const info = ids => Object.fromEntries(ids.filter(id => recipeTable.has(id)).map(id => [id, recipeTable.get(id)]));

function int(value, min, max) {
  return require('./index.js').int(value, min, max);
}

/** A list of 1..max entries without repeated keys. */
function list(value, max, key) {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new RangeError('bad list');
  if (new Set(value.map(key)).size !== value.length) throw new RangeError('repeated entry');
  return value;
}

function need(condition, what) {
  if (!condition) throw new RangeError(what);
}

const packet = (opcode, ...values) => {
  const w = new PacketWriter().writeC(opcode);
  for (const v of values) w.writeD(v);
  return w;
};

function times(n, read) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(read());
  return out;
}

// D recipeId, D 0, D price
const priced = r => times(r.readD(), () => {
  const recipeId = r.readD();
  r.readD();
  return { recipeId, price: r.readD() };
});

module.exports = {
  receive: {
    // TradeUpdate (H 1) and TradeItemUpdate (H n): same entry. Flag 3 = `count`
    // left in the bag, flag 2 = nothing left (TradeItemUpdate then writes 1).
    0x74: r => ({
      op: 'tradeUpdate',
      items: times(r.readH(), () => {
        const flag = r.readH();
        r.readH(); // type1
        const objectId = r.readD(), itemId = r.readD(), count = r.readD();
        r.readH(); // type2
        r.readH();
        const slot = r.readD(), enchant = r.readH();
        r.readH();
        r.readH();
        return { objectId, itemId, count: flag === 3 ? count : 0, slot, enchant };
      }),
    }),

    0xd8: (r, ctx) => {
      const id = r.readD(), adena = r.readD(), dwarven = r.readD() === 0;
      const recipes = times(r.readD(), () => ({ recipeId: r.readD(), index: r.readD() }));
      const items = priced(r);
      ctx.state.manage = new Set(recipes.map(x => x.recipeId));
      return { op: 'recipeShopManage', id, adena, dwarven, recipes, items, info: info([...ctx.state.manage]) };
    },

    0xd9: (r, ctx) => {
      const id = r.readD(), mp = r.readD(), maxMp = r.readD(), adena = r.readD();
      const items = priced(r);
      ctx.state.shop = { id, recipes: new Set(items.map(x => x.recipeId)) };
      return { op: 'recipeShopList', id, mp, maxMp, adena, items, info: info([...ctx.state.shop.recipes]) };
    },

    0xda: r => {
      const out = { op: 'recipeShopItem', id: r.readD(), recipeId: r.readD(), mp: r.readD(), maxMp: r.readD() };
      r.readD(); // always -1
      return out;
    },

    0xdb: r => ({ op: 'recipeShopTitle', id: r.readD(), title: r.readS() }),

    0xef: (r, ctx) => {
      r.readD(); // fixed c0 13 00 00
      const money = r.readD(), listId = r.readD();
      const items = times(r.readH(), () => ({ itemId: r.readD(), type2: r.readH(), slot: r.readH(), price: r.readD() }));
      ctx.state.preview = { listId, money, prices: new Map(items.map(i => [i.itemId, i.price])) };
      return { op: 'previewList', money, listId, items };
    },

    0xf0: r => {
      r.readD(); // Paperdoll.TOTAL_SLOTS
      return { op: 'previewInfo', items: Object.fromEntries(PREVIEW_SLOTS.map(slot => [slot, r.readD()])) };
    },

    0xc2: (r, ctx) => {
      const chars = times(r.readD(), () => ({ id: r.readD(), name: r.readS() }));
      ctx.state.chars = new Set(chars.map(c => c.id));
      return { op: 'packageTo', chars };
    },

    0xc3: (r, ctx) => {
      const objectId = r.readD(), adena = r.readD();
      const declared = r.readD(), items = [];
      // the server counts entries it then skips
      while (items.length < declared && r.remaining() > 0) {
        r.readH(); // type1
        const item = { objectId: r.readD(), itemId: r.readD(), count: r.readD(), type2: r.readH() };
        r.readH();
        item.slot = r.readD();
        item.enchant = r.readH();
        r.readH();
        r.readH();
        r.readD(); // objectId again
        items.push(item);
      }
      ctx.state.pack = { objectId, adena, items: new Map(items.map(i => [i.objectId, i])) };
      return { op: 'packageItems', objectId, adena, items };
    },
  },
  receiveEx: {},

  requests: {
    recipeShopMessage(msg, ctx) {
      // RequestRecipeShopMessageSet: 29 characters at most
      ctx.send(new PacketWriter().writeC(0xb1).writeS(require('./index.js').text(msg.title, 29)));
    },

    recipeShopSet(msg, ctx) {
      const items = list(msg.items, MAX_STORE_RECIPES, i => i.recipeId);
      const values = [items.length];
      for (const item of items) {
        // an unknown recipe id would throw inside the server's readImpl
        need(ctx.state.manage?.has(item.recipeId), 'recipe not in my book');
        values.push(item.recipeId, int(item.price, 0, INT_MAX));
      }
      ctx.send(packet(0xb2, ...values));
    },

    recipeShopQuit(msg, ctx) {
      ctx.send(packet(0xb3));
    },

    recipeShopPrev(msg, ctx) {
      ctx.send(packet(0xb7));
    },

    recipeShopMakeInfo(msg, ctx) {
      need(ctx.state.shop?.id === msg.id && ctx.state.shop.recipes.has(msg.recipeId), 'recipe not offered');
      ctx.send(packet(0xb5, msg.id, msg.recipeId));
    },

    recipeShopMake(msg, ctx) {
      need(ctx.state.shop?.id === msg.id && ctx.state.shop.recipes.has(msg.recipeId), 'recipe not offered');
      ctx.send(packet(0xb6, msg.id, msg.recipeId, 0));
    },

    previewItems(msg, ctx) {
      const shop = ctx.state.preview;
      need(shop && msg.listId === shop.listId, 'no such preview list');
      const items = list(msg.items, PREVIEW_SLOTS.length, id => id);
      let total = 0;
      for (const id of items) {
        need(shop.prices.has(id), 'item not in the list');
        total += shop.prices.get(id);
      }
      need(total <= shop.money, 'not enough adena');
      shop.money -= total;
      ctx.send(packet(0xc6, 0, shop.listId, items.length, ...items));
    },

    packageItems(msg, ctx) {
      need(ctx.state.chars?.has(msg.objectId), 'not my character');
      ctx.send(packet(0x9e, msg.objectId));
    },

    packageSend(msg, ctx) {
      const pack = ctx.state.pack;
      need(pack && msg.objectId === pack.objectId && ctx.state.chars?.has(msg.objectId), 'no freight list');
      const items = list(msg.items, MAX_ITEMS, i => i.objectId);
      const values = [msg.objectId, items.length];
      let adena = items.length * FREIGHT_PRICE;
      for (const item of items) {
        const owned = pack.items.get(item.objectId);
        need(owned, 'item not in the list');
        const count = int(item.count, 1, owned.count);
        if (owned.itemId === ADENA_ID) adena += count;
        values.push(item.objectId, count);
      }
      need(adena <= pack.adena, 'not enough adena for the fee');
      ctx.state.pack = null; // the bag changes: the next send needs a fresh list
      ctx.send(packet(0x9f, ...values));
    },
  },
};
