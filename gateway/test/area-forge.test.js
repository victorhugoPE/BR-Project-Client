'use strict';
// Enchant, augmentation and skill enchant. Server bytes follow BRProject writeImpl,
// requests follow readImpl (network/{server,client}packets).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const { tables } = require('../src/areas/index.js');
const forge = require('../src/areas/forge.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [], sent = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = buf => sent.push(Buffer.from(buf));
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  return { bridge, game, messages, errors, sent };
}

// Feeds the area handler directly to check that it consumes every byte.
function read(bytes) {
  const r = new PacketReader(bytes);
  const op = r.readC();
  const entry = op === 0xfe ? tables.receiveEx.get(r.readH()) : tables.receive.get(op);
  assert.equal(entry.area, 'forge');
  const msg = entry.handler(r, {});
  assert.equal(r.remaining(), 0, 'no bytes left');
  return msg;
}

const D = (w, ...v) => { for (const x of v) w.writeD(x); return w; };
const ex = sub => new PacketWriter().writeC(0xfe).writeH(sub);

function viaGame(bytes) {
  const f = fixture();
  f.game._onPacket(bytes);
  assert.deepEqual(f.errors, []);
  return f.messages;
}

test('ChooseInventoryItem 0x6F carries what the server table says about the scroll', () => {
  const bytes = D(new PacketWriter().writeC(0x6f), 6577).build();
  const msg = { op: 'enchantChoose', scrollItemId: 6577,
    scroll: { grade: 'S', isWeapon: true, crystallize: false, returnOnFail: 2, safe: 3, max: 16 } };
  assert.deepEqual(read(bytes), msg);
  assert.deepEqual(viaGame(bytes), [msg]);
  assert.deepEqual(read(D(new PacketWriter().writeC(0x6f), 123456).build()).scroll, null);
});

test('EnchantResult 0x81', () => {
  for (const result of [0, 1, 2, 3, 4])
    assert.deepEqual(viaGame(D(new PacketWriter().writeC(0x81), result).build()), [{ op: 'enchantResult', result }]);
});

test('variation windows 0x50 and 0x51 (no payload)', () => {
  assert.deepEqual(viaGame(ex(0x50).build()), [{ op: 'variationMakeWnd' }]);
  assert.deepEqual(viaGame(ex(0x51).build()), [{ op: 'variationCancelWnd' }]);
});

test('variation confirmations 0x52, 0x53, 0x54', () => {
  assert.deepEqual(read(D(ex(0x52), 268500001, 1, 1).build()), { op: 'variationTarget', objectId: 268500001 });
  assert.deepEqual(read(D(ex(0x53), 268500002, 8761, 2131, 36, 1).build()),
    { op: 'variationStone', objectId: 268500002, itemId: 8761, gemItemId: 2131, gemCount: 36 });
  assert.deepEqual(read(D(ex(0x54), 268500003, 1, 36, 1, 1).build()),
    { op: 'variationGem', objectId: 268500003, count: 36 });
});

test('captured from the local BRProject server', () => {
  assert.deepEqual(read(Buffer.from('fe5300f93631113a220000520800001400000001000000', 'hex')),
    { op: 'variationStone', objectId: 288438009, itemId: 8762, gemItemId: 2130, gemCount: 20 });
  assert.deepEqual(read(Buffer.from('fe5200f83631110100000001000000', 'hex')), { op: 'variationTarget', objectId: 288438008 });
});

test('augment ids decode like AugmentationData.getAugStatsById', () => {
  // id 1 = colour 0, level 0, stat 0 alone (pDef); 14 = stats 0+1 combined (pDef+mDef)
  assert.deepEqual(forge.augment(1, 0), { stats: [{ stat: 'pDef', value: 15.4 }], skill: null });
  assert.deepEqual(forge.augment(14, 16341), {
    stats: [{ stat: 'pDef', value: 7.7 }, { stat: 'mDef', value: 6.1 }, { stat: 'STR', value: 1 }], skill: null });
  assert.deepEqual(forge.augment(0, 14561), { stats: [], skill: { id: 3203, level: 1 } });
});

test('ExVariationResult 0x55', () => {
  assert.deepEqual(viaGame(D(ex(0x55), 1, 14561, 1).build()), [{ op: 'variationResult', success: true,
    stats: [{ stat: 'pDef', value: 15.4 }], skill: { id: 3203, level: 1 } }]);
  assert.deepEqual(read(D(ex(0x55), 0, 0, 0).build()), { op: 'variationResult', success: false, stats: [], skill: null });
});

test('ExConfirmCancelItem 0x56 (price is a Q) and ExVariationCancelResult 0x57', () => {
  const w = D(ex(0x56), 268500004, 6364, 1, 14561).writeQ(480000);
  assert.deepEqual(read(D(w, 1).build()), { op: 'variationCancelTarget', objectId: 268500004, itemId: 6364,
    price: 480000, stats: [{ stat: 'pDef', value: 15.4 }], skill: { id: 3203, level: 1 } });
  assert.deepEqual(read(D(ex(0x57), 1, 1).build()), { op: 'variationCancelResult', success: true });
  assert.deepEqual(read(D(ex(0x57), 1, 0).build()), { op: 'variationCancelResult', success: false });
});

test('ExEnchantSkillList 0x17 and ExEnchantSkillInfo 0x18', () => {
  const list = D(ex(0x17), 2);
  D(list, 1, 101, 306000).writeQ(3060000);
  D(list, 3, 141, 307000).writeQ(5000000000);
  assert.deepEqual(read(list.build()), { op: 'enchantSkillList', skills: [
    { id: 1, level: 101, sp: 306000, exp: 3060000 }, { id: 3, level: 141, sp: 307000, exp: 5000000000 }] });
  const info = D(ex(0x18), 1, 101, 306000).writeQ(3060000);
  D(info, 82, 1, 4, 6622, 1, 0);
  assert.deepEqual(read(info.build()), { op: 'enchantSkillInfo', id: 1, level: 101, sp: 306000, exp: 3060000,
    rate: 82, requirements: [{ type: 4, itemId: 6622, count: 1 }] });
  const bad = D(ex(0x17), 100000).build();
  const r = new PacketReader(bad); r.readC(); r.readH();
  assert.throws(() => forge.receiveEx[0x17](r));
});

function request(msg) {
  const f = fixture();
  assert.ok(f.game.areas.request(msg));
  assert.equal(f.sent.length, 1);
  return f.sent[0];
}
const d0 = (sub, ...v) => D(new PacketWriter().writeC(0xd0).writeH(sub), ...v).build();

test('requests: bytes of each readImpl', () => {
  assert.deepEqual(request({ op: 'enchantItem', objectId: 268500001 }), D(new PacketWriter().writeC(0x58), 268500001).build());
  // an id that no item has: the server clears activeEnchantItem and answers CANCELLED
  assert.deepEqual(request({ op: 'enchantCancel' }), D(new PacketWriter().writeC(0x58), -1).build());
  assert.deepEqual(request({ op: 'refineTarget', objectId: 11 }), d0(0x29, 11));
  assert.deepEqual(request({ op: 'refineStone', targetId: 11, stoneId: 22 }), d0(0x2a, 11, 22));
  assert.deepEqual(request({ op: 'refineGem', targetId: 11, stoneId: 22, gemId: 33, count: 36 }), d0(0x2b, 11, 22, 33, 36));
  assert.deepEqual(request({ op: 'refine', targetId: 11, stoneId: 22, gemId: 33, count: 36 }), d0(0x2c, 11, 22, 33, 36));
  assert.deepEqual(request({ op: 'refineCancelTarget', objectId: 11 }), d0(0x2d, 11));
  assert.deepEqual(request({ op: 'refineCancel', objectId: 11 }), d0(0x2e, 11));
  assert.deepEqual(request({ op: 'enchantSkillInfo', id: 1, level: 101 }), d0(0x06, 1, 101));
  assert.deepEqual(request({ op: 'enchantSkill', id: 1, level: 141 }), d0(0x07, 1, 141));
});

test('requests: bad input never becomes a packet', () => {
  const bad = [{ op: 'enchantItem' }, { op: 'enchantItem', objectId: -1 }, { op: 'enchantItem', objectId: '5' },
    { op: 'refineTarget', objectId: 0 }, { op: 'refineStone', targetId: 11 },
    { op: 'refine', targetId: 11, stoneId: 22, gemId: 33, count: 0 },
    { op: 'refine', targetId: 11, stoneId: 22, gemId: 33, count: 1.5 },
    { op: 'refineCancel', objectId: 2 ** 31 }, { op: 'enchantSkill', id: 1, level: 0 },
    { op: 'enchantSkillInfo', id: -1, level: 101 }];
  for (const msg of bad) {
    const f = fixture();
    assert.throws(() => f.game.areas.request(msg), RangeError, JSON.stringify(msg));
    assert.equal(f.sent.length, 0);
  }
});
