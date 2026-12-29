'use strict';
// Bytes follow BRProject writeImpl/readImpl (manufacture store, try-on, freight, trade update).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const area = require('../src/areas/shop-extra.js');

function bytes(opcode, fields) {
  const w = new PacketWriter().writeC(opcode);
  for (const [type, value] of fields) w[`write${type}`](value);
  return w.build();
}
const D = (...v) => v.map(x => ['D', x]);
const H = (...v) => v.map(x => ['H', x]);

function ctx() {
  const c = { state: {}, sent: [], send: w => c.sent.push(w.build()), selfId: 9, log: () => {} };
  return c;
}

/** Runs the reader of `opcode`, requiring that not a single byte is left. */
function read(opcode, fields, c = ctx()) {
  const r = new PacketReader(bytes(opcode, fields));
  r.readC();
  const out = area.receive[opcode](r, c);
  assert.equal(r.remaining(), 0, 'bytes left');
  return out;
}

function request(op, msg, c) {
  c.sent.length = 0;
  area.requests[op]({ op, ...msg }, c);
  return c.sent;
}

const manage = () => [...D(100, 5000, 0, 2, 1, 1, 2, 2, 1, 1, 0, 750)];
const shopList = () => [...D(300, 120, 480, 9999, 2, 1, 0, 500, 2, 0, 2147483647)];

test('RecipeShopManageList (D8) carries my recipes, prices and the recipe data', () => {
  const out = read(0xd8, manage());
  assert.equal(out.op, 'recipeShopManage');
  assert.deepEqual([out.id, out.adena, out.dwarven], [100, 5000, true]);
  assert.deepEqual(out.recipes.map(r => r.recipeId), [1, 2]);
  assert.deepEqual(out.items, [{ recipeId: 1, price: 750 }]);
  assert.deepEqual(out.info[1], { productId: 17, count: 500, mp: 30, rate: 100,
    materials: [{ itemId: 1864, count: 4 }, { itemId: 1869, count: 2 }] });
});

test('RecipeShopSellList (D9) and RecipeShopItemInfo (DA)', () => {
  const out = read(0xd9, shopList());
  assert.deepEqual([out.op, out.id, out.mp, out.maxMp, out.adena], ['recipeShopList', 300, 120, 480, 9999]);
  assert.deepEqual(out.items, [{ recipeId: 1, price: 500 }, { recipeId: 2, price: 2147483647 }]);
  assert.equal(out.info[2].productId, 3);
  const info = read(0xda, D(300, 2, 110, 480, -1));
  assert.deepEqual([info.op, info.id, info.recipeId, info.mp, info.maxMp], ['recipeShopItem', 300, 2, 110, 480]);
});

test('RecipeShopMsg (DB) title with accents', () => {
  assert.deepEqual(read(0xdb, [['D', 300], ['S', 'Forja do João']]),
    { op: 'recipeShopTitle', id: 300, title: 'Forja do João' });
});

test('ShopPreviewList (EF) and ShopPreviewInfo (F0)', () => {
  assert.deepEqual(read(0xef, [['C', 0xc0], ['C', 0x13], ['C', 0], ['C', 0], ...D(8000, 45), ...H(2),
    ...D(2370), ...H(0, 0x80), ...D(10), ...D(1147), ...H(1, 0x800), ...D(10)]), {
    op: 'previewList', money: 8000, listId: 45, items: [
      { itemId: 2370, type2: 0, slot: 0x80, price: 10 }, { itemId: 1147, type2: 1, slot: 0x800, price: 10 }],
  });
  const slots = Array.from({ length: 17 }, (_, i) => 1000 + i);
  const out = read(0xf0, D(18, ...slots));
  assert.equal(out.op, 'previewInfo');
  assert.deepEqual(out.items, { rear: 1000, lear: 1001, neck: 1002, rfinger: 1003, lfinger: 1004, head: 1005,
    rhand: 1006, lhand: 1007, gloves: 1008, chest: 1009, legs: 1010, feet: 1011, cloak: 1012, face: 1013,
    hair: 1014, hairall: 1015, under: 1016 });
});

test('PackageToList (C2) and PackageSendableList (C3)', () => {
  assert.deepEqual(read(0xc2, [...D(2), ['D', 41], ['S', 'Ana Ção'], ['D', 42], ['S', 'Bru']]),
    { op: 'packageTo', chars: [{ id: 41, name: 'Ana Ção' }, { id: 42, name: 'Bru' }] });
  const entry = (objectId, itemId, count, enchant) =>
    [...H(4), ...D(objectId, itemId, count), ...H(3, 0), ...D(0x80), ...H(enchant, 0, 0), ...D(objectId)];
  assert.deepEqual(read(0xc3, [...D(41, 9000, 2), ...entry(501, 57, 9000, 0), ...entry(502, 2370, 1, 3)]), {
    op: 'packageItems', objectId: 41, adena: 9000, items: [
      { objectId: 501, itemId: 57, count: 9000, type2: 3, slot: 0x80, enchant: 0 },
      { objectId: 502, itemId: 2370, count: 1, type2: 3, slot: 0x80, enchant: 3 }],
  });
});

test('trade update (74): TradeUpdate and TradeItemUpdate share one layout; flag 2 means gone', () => {
  const entry = (flag, objectId, itemId, count) =>
    [...H(flag, 4), ...D(objectId, itemId, count), ...H(5, 0), ...D(0), ...H(0, 0, 0)];
  // TradeUpdate: H 1
  assert.deepEqual(read(0x74, [...H(1), ...entry(3, 601, 57, 250)]),
    { op: 'tradeUpdate', items: [{ objectId: 601, itemId: 57, count: 250, slot: 0, enchant: 0 }] });
  // TradeItemUpdate: H n, a used-up item goes as flag 2 with count 1
  assert.deepEqual(read(0x74, [...H(2), ...entry(2, 602, 2370, 1), ...entry(3, 603, 57, 7)]).items.map(i => i.count), [0, 7]);
});

test('manufacture store requests', () => {
  const c = ctx();
  read(0xd8, manage(), c);
  assert.deepEqual(request('recipeShopMessage', { title: 'Forja' }, c), [bytes(0xb1, [['S', 'Forja']])]);
  assert.deepEqual(request('recipeShopSet', { items: [{ recipeId: 1, price: 750 }, { recipeId: 2, price: 0 }] }, c),
    [bytes(0xb2, D(2, 1, 750, 2, 0))]);
  assert.deepEqual(request('recipeShopQuit', {}, c), [bytes(0xb3, [])]);
  assert.deepEqual(request('recipeShopPrev', {}, c), [bytes(0xb7, [])]);
  for (const bad of [{ items: [] }, { items: [{ recipeId: 99, price: 1 }] }, { items: [{ recipeId: 1, price: -1 }] },
    { items: [{ recipeId: 1, price: 2147483648 }] }, { items: [{ recipeId: 1, price: 1 }, { recipeId: 1, price: 2 }] },
    { items: Array(21).fill({ recipeId: 1, price: 1 }) }, {}]) {
    assert.throws(() => request('recipeShopSet', bad, c), undefined, JSON.stringify(bad));
  }
  assert.throws(() => request('recipeShopMessage', { title: 'x'.repeat(30) }, c));
  assert.deepEqual(c.sent, []);
});

test('manufacture customer requests only for what the shop listed', () => {
  const c = ctx();
  assert.throws(() => request('recipeShopMake', { id: 300, recipeId: 1 }, c));
  read(0xd9, shopList(), c);
  assert.deepEqual(request('recipeShopMakeInfo', { id: 300, recipeId: 2 }, c), [bytes(0xb5, D(300, 2))]);
  assert.deepEqual(request('recipeShopMake', { id: 300, recipeId: 1 }, c), [bytes(0xb6, D(300, 1, 0))]);
  assert.throws(() => request('recipeShopMake', { id: 301, recipeId: 1 }, c));
  assert.throws(() => request('recipeShopMake', { id: 300, recipeId: 5 }, c));
});

test('try-on request: listed items, one of each, affordable', () => {
  const c = ctx();
  assert.throws(() => request('previewItems', { listId: 45, items: [2370] }, c));
  read(0xef, [['C', 0xc0], ['C', 0x13], ['C', 0], ['C', 0], ...D(15, 45), ...H(2),
    ...D(2370), ...H(0, 0x80), ...D(10), ...D(1147), ...H(1, 0x800), ...D(10)], c);
  assert.deepEqual(request('previewItems', { listId: 45, items: [2370] }, c), [bytes(0xc6, D(0, 45, 1, 2370))]);
  for (const bad of [{ listId: 45, items: [] }, { listId: 45, items: [2370, 2370] }, { listId: 45, items: [1] },
    { listId: 46, items: [2370] }, { listId: 45, items: [2370, 1147] } /* 20 > 15 adena */]) {
    assert.throws(() => request('previewItems', bad, c), undefined, JSON.stringify(bad));
  }
});

test('freight requests: my other characters, my items, the fee included in the adena', () => {
  const c = ctx();
  assert.throws(() => request('packageItems', { objectId: 41 }, c));
  read(0xc2, [...D(1), ['D', 41], ['S', 'Ana']], c);
  assert.deepEqual(request('packageItems', { objectId: 41 }, c), [bytes(0x9e, D(41))]);
  const entry = (objectId, itemId, count) =>
    [...H(4), ...D(objectId, itemId, count), ...H(3, 0), ...D(0), ...H(0, 0, 0), ...D(objectId)];
  read(0xc3, [...D(41, 5000, 2), ...entry(501, 57, 5000), ...entry(502, 1864, 30)], c);
  assert.deepEqual(request('packageSend', { objectId: 41, items: [{ objectId: 501, count: 3000 }, { objectId: 502, count: 30 }] }, c),
    [bytes(0x9f, D(41, 2, 501, 3000, 502, 30))]);
  for (const items of [[], [{ objectId: 999, count: 1 }], [{ objectId: 502, count: 31 }], [{ objectId: 502, count: 0 }],
    [{ objectId: 502, count: 1 }, { objectId: 502, count: 1 }],
    [{ objectId: 501, count: 3001 }, { objectId: 502, count: 1 }] /* fee 2000 */]) {
    assert.throws(() => request('packageSend', { objectId: 41, items }, c), undefined, JSON.stringify(items));
  }
  assert.throws(() => request('packageSend', { objectId: 42, items: [{ objectId: 502, count: 1 }] }, c));
});

test('captured from the BRProject server: TradeItemUpdate and PackageSendableList', () => {
  const real = hex => {
    const buf = Buffer.from(hex, 'hex');
    return read(buf[0], [...buf.subarray(1)].map(b => ['C', b]));
  };
  assert.deepEqual(real('74020003000400f33531114807000019000000050000000000000000000000000002000000f435311101000000010000000000000080000000000000000000')
    .items.map(i => [i.itemId, i.count]), [[1864, 25], [1, 0]]);
  const freight = real('c3a6e4001000e1f505030000000000f835311101000000010000000000000080000000030000000000f83531110400'
    + 'f7353111480700001e0000000500000000000000000000000000f73531110400f63531113900000000e1f5050400000000000000000000000000f6353111');
  assert.deepEqual(freight.items.map(i => [i.itemId, i.count, i.enchant]), [[1, 1, 3], [1864, 30, 0], [57, 100000000, 0]]);
});
