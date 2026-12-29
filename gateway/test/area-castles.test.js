'use strict';
// Siege, clan hall and manor. Bytes follow each BRProject writeImpl / readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { PacketReader } = require('../src/l2io.js');
const castles = require('../src/areas/castles.js');

// [['D', 1], ['S', 'x'], ...] -> bytes after the opcode
function body(fields) {
  const w = new PacketWriter();
  for (const [type, value] of fields) w[`write${type}`](value);
  return w.build();
}
const d = (...values) => values.map(v => ['D', v]);
const c = (...values) => values.map(v => ['C', v]);
const s = value => ['S', value];
function read(table, id, fields) {
  const r = new PacketReader(body(fields));
  const state = {};
  const out = castles[table][id](r, { state });
  assert.equal(r.remaining(), 0, 'bytes left over');
  return out;
}

test('SiegeInfo (0xC9): castle', () => {
  assert.deepEqual(read('receive', 0xc9, [...d(3, 1, 268439000), s('Leões'), s('João'), ...d(900), s('Aliança'), ...d(1760000000, 1760600000, 0)]), {
    op: 'siegeInfo', id: 3, kind: 'castle', ownerLeader: true, ownerClanId: 268439000, ownerName: 'Leões',
    ownerLeaderName: 'João', allyId: 900, allyName: 'Aliança', now: 1760000000, siegeDate: 1760600000,
  });
});

test('SiegeInfo (0xC9): clan hall without owner', () => {
  const out = read('receive', 0xc9, [...d(34, 0, 0), s('NPC'), s(''), ...d(0), s(''), ...d(1760000001, 1760600002, 0)]);
  assert.equal(out.kind, 'hall');
  assert.equal(out.ownerLeader, false);
  assert.equal(out.ownerName, 'NPC');
  assert.equal(out.siegeDate, 1760600002);
});

test('SiegeAttackerList (0xCA)', () => {
  assert.deepEqual(read('receive', 0xca, [...d(3, 0, 1, 0, 1, 1), ...d(11), s('Ça'), s('Zé'), ...d(12, 0, 13), s('União'), s(''), ...d(14)]), {
    op: 'siegeAttackers', id: 3,
    clans: [{ clanId: 11, name: 'Ça', leaderName: 'Zé', crestId: 12, allyId: 13, allyName: 'União', allyCrestId: 14 }],
  });
  assert.deepEqual(read('receive', 0xca, d(3, 0, 1, 0, 0, 0)).clans, []);
});

test('SiegeDefenderList (0xCB)', () => {
  const one = (id, side) => [...d(id), s(`Clã${id}`), s('Líder'), ...d(id + 1, 0, side, id + 2), s('Ali'), s(''), ...d(id + 3)];
  const out = read('receive', 0xcb, [...d(5, 0, 1, 0, 2, 2), ...one(10, 1), ...one(20, 2)]);
  assert.equal(out.id, 5);
  assert.deepEqual(out.clans.map(k => [k.clanId, k.name, k.crestId, k.side, k.allyId, k.allyCrestId]),
    [[10, 'Clã10', 11, 1, 12, 13], [20, 'Clã20', 21, 2, 22, 23]]);
  assert.deepEqual(read('receive', 0xcb, d(5, 0, 1, 0, 0, 0)).clans, []);
});

test('ClanHallDecoration (0xF7)', () => {
  assert.deepEqual(read('receive', 0xf7, [...d(22), ...c(1, 2, 2, 1, 2, 0, 1, 2, 1, 1, 2, 1), ...d(0, 0)]), {
    op: 'clanHallDecoration', id: 22, hp: 1, mp: 2, exp: 1, teleport: 2, curtains: 1, itemCreate: 2, support: 1, frontPlatform: 2,
  });
});

test('BuyListSeed (0xE8): with seeds and empty', () => {
  const seed = [['H', 4], ...d(5016, 5016, 700), ['H', 4], ['H', 0], ...d(33)];
  assert.deepEqual(read('receive', 0xe8, [...d(2000000000, 3), ['H', 1], ...seed]),
    { op: 'buyListSeed', money: 2000000000, manorId: 3, items: [{ itemId: 5016, count: 700, price: 33 }] });
  assert.deepEqual(read('receive', 0xe8, d(5, 3)).items, []);
});

test('ExSendManorList (FE:1B)', () => {
  assert.deepEqual(read('receiveEx', 0x1b, [...d(2, 1), s('gludio'), ...d(2), s('dion')]),
    { op: 'manorList', manors: [{ id: 1, name: 'gludio' }, { id: 2, name: 'dion' }] });
});

test('ExShowSeedInfo (FE:1C)', () => {
  assert.deepEqual(read('receiveEx', 0x1c, [...c(1), ...d(3, 0, 1, 5016, 700, 900, 33, 10), ...c(1), ...d(1864), ...c(1), ...d(1878)]), {
    op: 'seedInfo', manorId: 3, hideButtons: true,
    items: [{ seedId: 5016, amount: 700, startAmount: 900, price: 33, level: 10, reward1: 1864, reward2: 1878 }],
  });
  assert.deepEqual(read('receiveEx', 0x1c, [...c(0), ...d(3, 0, 0)]).items, []);
});

test('ExShowCropInfo (FE:1D)', () => {
  assert.deepEqual(read('receiveEx', 0x1d, [...c(0), ...d(3, 0, 1, 5073, 700, 900, 44), ...c(2), ...d(10), ...c(1), ...d(1864), ...c(1), ...d(1878)]).items,
    [{ cropId: 5073, amount: 700, startAmount: 900, price: 44, reward: 2, level: 10, reward1: 1864, reward2: 1878 }]);
});

test('ExShowManorDefaultInfo (FE:1E)', () => {
  assert.deepEqual(read('receiveEx', 0x1e, [...c(1), ...d(1, 5073, 10, 100, 200), ...c(1), ...d(1864), ...c(1), ...d(1878)]), {
    op: 'manorDefault', hideButtons: true,
    items: [{ cropId: 5073, level: 10, seedPrice: 100, cropPrice: 200, reward1: 1864, reward2: 1878 }],
  });
});

test('ExShowSeedSetting (FE:1F)', () => {
  assert.deepEqual(read('receiveEx', 0x1f, [...d(3, 1, 5016, 10), ...c(1), ...d(1864), ...c(1), ...d(1878, 5000, 100, 60, 1000, 400, 70, 500, 80)]).items, [{
    seedId: 5016, level: 10, reward1: 1864, reward2: 1878, limit: 5000, refPrice: 100, minPrice: 60, maxPrice: 1000,
    current: { amount: 400, price: 70 }, next: { amount: 500, price: 80 },
  }]);
});

test('ExShowCropSetting (FE:20)', () => {
  assert.deepEqual(read('receiveEx', 0x20, [...d(3, 1, 5073, 10), ...c(1), ...d(1864), ...c(1), ...d(1878, 5000, 0, 60, 1000, 400, 70), ...c(1), ...d(500, 80), ...c(2)]), {
    op: 'cropSetting', manorId: 3, items: [{
      cropId: 5073, level: 10, reward1: 1864, reward2: 1878, limit: 5000, minPrice: 60, maxPrice: 1000,
      current: { amount: 400, price: 70, reward: 1 }, next: { amount: 500, price: 80, reward: 2 },
    }],
  });
});

test('ExShowSellCropList (FE:21): castle that buys and one that does not', () => {
  const head = (objectId, itemId) => [...d(objectId, itemId, 10), ...c(1), ...d(1864), ...c(1), ...d(1878)];
  const out = read('receiveEx', 0x21, [...d(3, 2),
    ...head(77, 5073), ...d(3, 250, 44), ...c(1), ...d(2000000000),
    ...head(78, 5068), ...d(-1, 0, 0), ...c(0), ...d(5)]);
  assert.deepEqual(out.items, [
    { objectId: 77, itemId: 5073, level: 10, reward1: 1864, reward2: 1878, castle: { manorId: 3, amount: 250, price: 44, reward: 1 }, count: 2000000000 },
    { objectId: 78, itemId: 5068, level: 10, reward1: 1864, reward2: 1878, castle: null, count: 5 },
  ]);
  assert.equal(out.manorId, 3);
});

test('ExShowProcureCropDetail (FE:22)', () => {
  assert.deepEqual(read('receiveEx', 0x22, [...d(5073, 2, 1, 250, 44), ...c(1), ...d(5, 300, 55), ...c(2)]), {
    op: 'procureCropDetail', cropId: 5073,
    castles: [{ manorId: 1, amount: 250, price: 44, reward: 1 }, { manorId: 5, amount: 300, price: 55, reward: 2 }],
  });
});

test('captures from the local BRProject server', () => {
  const capture = (id, hex) => {
    const r = new PacketReader(Buffer.from(hex, 'hex'));
    const out = castles.receive[id](r, { state: {} });
    assert.equal(r.remaining(), 0);
    return out;
  };
  const info = capture(0xc9, '0300000000000000000000004e00500043000000000000000000000009782d6bd0b63a6b00000000');
  assert.deepEqual([info.id, info.ownerName, info.now, info.siegeDate], [3, 'NPC', 1798141961, 1799010000]);
  const list = capture(0xca, '030000000000000001000000000000000100000001000000fee4001043007300740043006c0061006e0000004300730074004c006f007200640000000000000000000000000000000000000000000000');
  assert.deepEqual(list.clans.map(k => [k.name, k.leaderName, k.clanId]), [['CstClan', 'CstLord', 268494078]]);
});

// ---- requests ----

function sent(msg) {
  const out = [];
  castles.requests[msg.op](msg, { state: {}, send: w => out.push(w.build()) });
  assert.equal(out.length, 1);
  return out[0];
}
const wire = (opcode, fields) => new PacketWriter().writeC(opcode).writeB(body(fields)).build();
const ex = (sub, fields) => new PacketWriter().writeC(0xd0).writeH(sub).writeB(body(fields)).build();

test('requests: siege', () => {
  assert.deepEqual(sent({ op: 'siegeAttackers', id: 3 }), wire(0xa2, d(3)));
  assert.deepEqual(sent({ op: 'siegeDefenders', id: 3 }), wire(0xa3, d(3)));
  assert.deepEqual(sent({ op: 'siegeJoin', id: 3, attacker: true, join: true }), wire(0xa4, d(3, 1, 1)));
  assert.deepEqual(sent({ op: 'siegeJoin', id: 34, attacker: false, join: false }), wire(0xa4, d(34, 0, 0)));
  assert.deepEqual(sent({ op: 'siegeConfirm', id: 3, clanId: 268439000, approve: true }), wire(0xa5, d(3, 268439000, 1)));
});

test('requests: manor', () => {
  assert.deepEqual(sent({ op: 'manorList' }), ex(0x08, []));
  assert.deepEqual(sent({ op: 'seedBuy', manorId: 3, items: [{ itemId: 5016, count: 10 }] }), wire(0xc4, d(3, 1, 5016, 10)));
  assert.deepEqual(sent({ op: 'cropSell', items: [{ objectId: 77, itemId: 5073, manorId: 1, count: 4 }] }), ex(0x09, d(1, 77, 5073, 1, 4)));
  assert.deepEqual(sent({ op: 'seedSet', manorId: 3, items: [{ itemId: 5016, sales: 0, price: 0 }, { itemId: 5017, sales: 9, price: 70 }] }),
    ex(0x0a, d(3, 2, 5016, 0, 0, 5017, 9, 70)));
  assert.deepEqual(sent({ op: 'cropSet', manorId: 3, items: [{ itemId: 5073, sales: 9, price: 70, reward: 2 }] }),
    ex(0x0b, [...d(3, 1, 5073, 9, 70), ...c(2)]));
});

test('requests: bad input is refused', () => {
  const bad = [
    { op: 'siegeAttackers', id: 0 }, { op: 'siegeDefenders', id: '3' }, { op: 'siegeJoin', id: 3, attacker: 1, join: true },
    { op: 'siegeConfirm', id: 3, clanId: -1, approve: true },
    { op: 'seedBuy', manorId: 3, items: [] }, { op: 'seedBuy', manorId: 3, items: [{ itemId: 5016, count: 2147483648 }] },
    { op: 'seedBuy', manorId: 3, items: [{ itemId: 5016, count: 0 }] }, { op: 'seedBuy', manorId: 10, items: [{ itemId: 5016, count: 1 }] },
    { op: 'seedBuy', manorId: 3, items: Array(101).fill({ itemId: 5016, count: 1 }) },
    { op: 'cropSell', items: [{ objectId: 77, itemId: 5073, manorId: 1, count: 1.5 }] }, { op: 'cropSell' },
    { op: 'seedSet', manorId: 3, items: [{ itemId: 5016, sales: -1, price: 1 }] },
    { op: 'cropSet', manorId: 3, items: [{ itemId: 5073, sales: 1, price: 1, reward: 3 }] },
  ];
  for (const msg of bad) {
    assert.throws(() => castles.requests[msg.op](msg, { send: () => assert.fail('sent') }), RangeError, JSON.stringify(msg));
  }
});
