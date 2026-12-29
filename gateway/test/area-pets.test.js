'use strict';
// Pet and summon packets, bytes in the order of each BRProject writeImpl/readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const { Areas, tables } = require('../src/areas/index.js');
const pets = require('../src/areas/pets.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], sent = [], errors = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = bytes => sent.push(Buffer.from(bytes));
  game.areas = new Areas(bridge, game);
  bridge.game = game; bridge.entered = true; bridge.selfId = 100; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  return { bridge, game, messages, sent, errors };
}

// Reads the whole packet through the area and requires no byte left over.
function read(bytes, f = fixture()) {
  const r = new PacketReader(bytes);
  const op = r.readC();
  const messages = [];
  f.game.areas.emit = m => messages.push(m);
  for (const context of f.game.areas.contexts.values()) context.emit = m => messages.push(m);
  assert.equal(f.game.areas.receive('receive', op, r), true);
  assert.equal(r.remaining(), 0, 'bytes left over');
  return { messages, f };
}

const w = op => new PacketWriter().writeC(op);
const d = (p, ...v) => { for (const x of v) p.writeD(x); return p; };
const h = (p, ...v) => { for (const x of v) p.writeH(x); return p; };

function petInfo({ type = 2, id = 268500001, name = 'Totó', title = 'Dono Ágil' } = {}) {
  const p = d(w(0xb1), type, id, 1012077, 0, -84000, 244000, -3700, 16000, 0, 333, 278);
  d(p, 180, 60, 181, 61, 182, 62, 183, 63);
  p.writeF(1.1).writeF(1.2).writeF(9.5).writeF(18);
  d(p, 1400, 1401, 0);
  p.writeC(1).writeC(1).writeC(1).writeC(0).writeC(2);
  p.writeS(name).writeS(title);
  d(p, 1, 0, 5, 300, 400, 901, 1000, 201, 250, 7, 44);
  p.writeQ(123456789012n).writeQ(100n).writeQ(200n);
  d(p, 1200, 54000, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 0x20);
  h(p, 1); p.writeC(0); h(p, 0); p.writeC(2); d(p, 3, 4);
  return p.build();
}

test('PetInfo: body as addNpc and the status as petInfo, nothing left over', () => {
  const { messages: [body, info], f } = read(petInfo());
  assert.equal(body.op, 'addNpc');
  assert.deepEqual([body.id, body.npcId, body.isAttackable, body.name, body.level], [268500001, 12077, 0, 'Totó', 44]);
  assert.deepEqual([body.npcTitle, body.summon], ['Dono Ágil', true]);
  assert.deepEqual([body.x, body.y, body.z, body.heading], [-84000, 244000, -3700, 16000]);
  assert.deepEqual([body.mAtkSpd, body.pAtkSpd, body.runSpeed, body.walkSpeed], [333, 278, 180, 60]);
  assert.deepEqual([body.speedMul, body.atkSpdMul, body.collisionRadius, body.collisionHeight], [1.1, 1.2, 9.5, 18]);
  assert.deepEqual([body.rhand, body.chest, body.lhand, body.running, body.combat, body.dead, body.summonAnimationRaw, body.abnormal],
    [1400, 1401, 0, 1, 1, false, 2, 0x20]);
  assert.deepEqual(info, {
    op: 'petInfo', id: 268500001, summonType: 2, npcId: 12077, name: 'Totó', title: 'Dono Ágil',
    pvpFlag: 0, karma: 5, fed: 300, maxFed: 400, hp: 901, maxHp: 1000, mp: 201, maxMp: 250, sp: 7, level: 44,
    exp: 123456789012, expThisLevel: 100, expNextLevel: 200, weight: 1200, maxWeight: 54000,
    pAtk: 51, pDef: 52, mAtk: 53, mDef: 54, accuracy: 55, evasion: 56, critical: 57, speed: 58,
    pAtkSpd: 59, mAtkSpd: 60, mountable: true, ssPerHit: 3, spsPerHit: 4, dead: false,
  });
  assert.ok(f.bridge.knownObjects.has(268500001), 'the pet must not look like an unknown target');
  assert.equal(f.bridge.atkById.get(268500001).pAtkSpd, 278);
});

test('PetInfo before the pet is placed (0, 0) does not build a body at the map origin', () => {
  const bytes = Buffer.from(REAL_PET_INFO, 'hex');
  bytes.fill(0, 17, 25);   // after C, type, id, npc and the zero: x, y
  assert.deepEqual(read(bytes).messages ?? read(bytes), []);
});

test('PetInfo of an unnamed pet keeps the template name on the body', () => {
  const [body, info] = read(petInfo({ name: '' })).messages;
  assert.equal(body.name, require('../src/npcnames.js').npcName(12077));
  assert.equal(info.name, '');
});

function item(p, state) {
  if (state != null) h(p, state);
  h(p, 0); d(p, 268600002, 2375, 3); h(p, 1, 0, 1); d(p, 0x100); h(p, 4, 0);
  return p;
}
const ITEM = { objectId: 268600002, itemId: 2375, count: 3, type2: 1, equipped: true, slot: 0x100, enchant: 4 };

test('PetItemList', () => {
  assert.deepEqual(read(item(h(w(0xb2), 1), null).build()).messages, [{ op: 'petItems', items: [ITEM] }]);
});

test('PetInventoryUpdate has a state per item and no augmentation', () => {
  const p = h(w(0xb3), 2); item(p, 1); item(p, 3);
  assert.deepEqual(read(p.build()).messages,
    [{ op: 'petItemsUpdate', changes: [{ state: 1, ...ITEM }, { state: 3, ...ITEM }] }]);
});

test('PetStatusUpdate', () => {
  const p = d(w(0xb5), 1, 268500001, 10, 20, 30);
  p.writeS('Dono Ágil');
  d(p, 100, 200, 301, 302, 303, 304, 45);
  p.writeQ(9n).writeQ(8n).writeQ(10n);
  assert.deepEqual(read(p.build()).messages, [{
    op: 'petStatus', id: 268500001, summonType: 1, fed: 100, maxFed: 200, hp: 301, maxHp: 302,
    mp: 303, maxMp: 304, level: 45, exp: 9, expThisLevel: 8, expNextLevel: 10,
  }]);
});

test('PetDelete removes the status and the body', () => {
  const f = fixture();
  f.bridge.knownObjects.add(268500001);
  assert.deepEqual(read(d(w(0xb6), 2, 268500001).build(), f).messages,
    [{ op: 'petDelete', id: 268500001, summonType: 2 }, { op: 'remove', id: 268500001 }]);
  assert.equal(f.bridge.knownObjects.has(268500001), false);
});

test('SetSummonRemainTime and PetStatusShow', () => {
  assert.deepEqual(read(d(w(0xd1), 1200000, 900000).build()).messages,
    [{ op: 'petTime', maxTime: 1200000, remaining: 900000 }]);
  assert.deepEqual(read(d(w(0xb0), 2).build()).messages, [{ op: 'petStatusShow', summonType: 2 }]);
});

test('PartySpelled: D skill, H level, D seconds', () => {
  const p = d(w(0xee), 1, 268500001, 2);
  d(p, 1204); h(p, 2); d(p, 1200); d(p, 1040); h(p, 3); d(p, -1);
  assert.deepEqual(read(p.build()).messages, [{ op: 'spelled', type: 1, id: 268500001,
    effects: [{ skillId: 1204, level: 2, duration: 1200 }, { skillId: 1040, level: 3, duration: -1 }] }]);
});

test('messages sent before enterWorld wait and arrive in order', () => {
  const f = fixture();
  f.bridge.entered = false;
  f.game._onPacket(petInfo());
  assert.equal(f.messages.length, 0);
  f.bridge.entered = true;
  f.game.areas.flush();
  assert.deepEqual(f.messages.map(m => m.op), ['addNpc', 'petInfo']);
});

function request(msg) {
  const f = fixture();
  assert.equal(f.game.areas.request(msg), true);
  return f.sent;
}

test('requests: exact readImpl bytes', () => {
  assert.deepEqual(request({ op: 'petName', name: 'Totó' }), [w(0x89).writeS('Totó').build()]);
  assert.deepEqual(request({ op: 'petUseItem', objectId: 77 }), [d(w(0x8a), 77).build()]);
  assert.deepEqual(request({ op: 'petGiveItem', objectId: 77, count: 5 }), [d(w(0x8b), 77, 5).build()]);
  assert.deepEqual(request({ op: 'petTakeItem', objectId: 77, count: 5 }), [d(w(0x8c), 77, 5, 0).build()]);
});

test('requests: bad input never becomes a packet', () => {
  for (const msg of [
    { op: 'petName', name: '' }, { op: 'petName', name: 'a'.repeat(17) }, { op: 'petName', name: 'a\0b' },
    { op: 'petName', name: 5 }, { op: 'petUseItem', objectId: 0 }, { op: 'petUseItem', objectId: '7' },
    { op: 'petGiveItem', objectId: 1, count: 0 }, { op: 'petGiveItem', objectId: 1, count: 2 ** 31 },
    { op: 'petTakeItem', objectId: 1.5, count: 1 }, { op: 'petTakeItem', objectId: 1 },
  ]) {
    const f = fixture();
    assert.throws(() => f.game.areas.request(msg), RangeError, JSON.stringify(msg));
    assert.equal(f.sent.length, 0);
  }
});

test('every pet packet and request is registered', () => {
  for (const op of [0xb0, 0xb1, 0xb2, 0xb3, 0xb5, 0xb6, 0xd1, 0xee]) assert.ok(tables.receive.has(op), op.toString(16));
  assert.deepEqual(Object.keys(pets.requests), ['petName', 'petUseItem', 'petGiveItem', 'petTakeItem']);
});

// Captured from the local BRProject server (Feline Queen of a level 76 summoner).
const REAL_PET_INFO = 'b1010000004fe60010f4790f00000000000c4301003244020078f2ffff00400000000000004d01000016010000aa0000001a000000aa0000001a000000aa0000001a000000aa0000001a000000000000a09999f13f00000040d156f33f00000000000020400000000000002e400000000000000000000000000101000002460065006c0069006e006500200051007500650065006e000000500065007400530075006d0047004d000000010000000000000000000000804f1200804f1200c9100000c9100000b4070000b4070000000000004c00000000000000000000000000000000000000000000000000000000000000000000004e06000016020000e2030000f4010000710000006c00000028000000bb000000160100004d010000000000000000000000000300000002000000';
const REAL_SPELLED = 'ee020000004fe6001004000000730400000200a3040000740400000300a7040000750400000200ab040000780400000200af040000';

test('real packets: PetInfo of a servitor and its buffs close with nothing left over', () => {
  const [body, info] = read(Buffer.from(REAL_PET_INFO, 'hex')).messages;
  assert.deepEqual([body.npcId, info.name, info.summonType, info.level, info.maxHp, info.maxFed],
    [14260, 'Feline Queen', 1, 76, 4297, 1200000]);
  const [spelled] = read(Buffer.from(REAL_SPELLED, 'hex')).messages;
  assert.deepEqual([spelled.type, spelled.id, spelled.effects.map(e => e.skillId)], [2, info.id, [1139, 1140, 1141, 1144]]);
});
