'use strict';
// GM inspection (BRProject serverpackets/GMView*.java, GMHennaInfo.java,
// clientpackets/RequestGMCommand.java). Bytes follow each writeImpl/readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const { tables } = require('../src/areas/index.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [], sent = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game._send = buf => sent.push(Buffer.from(buf));
  game.on('parseError', e => errors.push(e));
  return { bridge, game, messages, errors, sent };
}

/** Runs one server packet through the area handler; every byte must be consumed. */
function read(bytes, f = fixture()) {
  const entry = tables.receive.get(bytes[0]);
  assert.ok(entry, `0x${bytes[0].toString(16)} has a handler`);
  const r = new PacketReader(bytes.subarray(1));
  const out = entry.handler(r, f.game.areas.contexts.get(entry.area));
  assert.equal(r.remaining(), 0, 'no byte left over');
  return JSON.parse(JSON.stringify(out));
}

const W = op => new PacketWriter().writeC(op);
const d = (w, ...v) => { for (const x of v) w.writeD(x); return w; };
const h = (w, ...v) => { for (const x of v) w.writeH(x); return w; };
const c = (w, ...v) => { for (const x of v) w.writeC(x); return w; };

test('GMViewCharacterInfo (0x8F)', () => {
  const w = d(W(0x8f), 1001, -2002, 303, 404, 505).writeS('Ção');
  d(w, 1, 1, 93, 76).writeQ(5000000000n);
  d(w, 11, 12, 13, 14, 15, 16, 2000, 1900, 900, 800, 700, 600, 6900, 0x28);
  for (let i = 0; i < 17; i++) d(w, 9000 + i);
  for (let i = 0; i < 17; i++) d(w, i === 7 ? 6660 : 0);
  for (let i = 0; i < 34; i++) h(w, 0);
  d(w, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 1, 240);
  d(w, 120, 80, 50, 51, 0, 0, 0, 0);
  w.writeF(1.25).writeF(1.5).writeF(9).writeF(23);
  d(w, 2, 3, 4, 1).writeS('Mestre é GM');
  d(w, 7001, 7002, 7003);
  c(w, 1, 3, 1); d(w, 21, 22);
  h(w, 5, 200);
  d(w, 93, 0, 1500, 1400);
  c(w, 1, 321 & 0xff); d(w, 6); c(w, 1, 0); d(w, 0x00ffcc, 0x112233);
  const m = read(w.build());
  assert.equal(m.op, 'gmChar');
  assert.deepEqual([m.name, m.classId, m.level, m.exp, m.race, m.sex], ['Ção', 93, 76, 5000000000, 1, 1]);
  assert.deepEqual([m.str, m.dex, m.con, m.int, m.wit, m.men], [11, 12, 13, 14, 15, 16]);
  assert.deepEqual([m.maxHp, m.hp, m.maxMp, m.mp, m.sp, m.weight, m.maxWeight], [2000, 1900, 900, 800, 700, 600, 6900]);
  assert.deepEqual([m.pAtk, m.pAtkSpd, m.pDef, m.evasion, m.accuracy, m.critical, m.mAtk, m.mAtkSpd, m.mDef, m.pvpFlag, m.karma],
    [101, 102, 103, 104, 105, 106, 107, 108, 110, 1, 240]);
  assert.equal(m.equipped.length, 1);
  assert.deepEqual(m.equipped[0], { slot: 7, objectId: 9007, itemId: 6660 });
  assert.deepEqual([m.runSpeed, m.walkSpeed, m.isGM, m.title, m.clanId, m.allyId], [150, 100, true, 'Mestre é GM', 7001, 7003]);
  assert.deepEqual([m.pkKills, m.pvpKills, m.recomLeft, m.recomHave, m.maxCp, m.cp, m.noble, m.hero], [21, 22, 5, 200, 1500, 1400, true, false]);
  assert.deepEqual([m.x, m.y, m.z], [1001, -2002, 303]);
});

test('GMViewPledgeInfo (0x90)', () => {
  const w = W(0x90).writeS('Zé');
  d(w, 77, 0).writeS('Águias').writeS('Líder');
  d(w, 5, 6, 3, 21, 2, 1500, 3, 0, 88).writeS('Aliança');
  d(w, 9, 1, 1).writeS('Zé');
  d(w, 78, 93, 0, 0, 4242, 1);
  assert.deepEqual(read(w.build()), {
    op: 'gmPledge', player: 'Zé', clanId: 77, name: 'Águias', leader: 'Líder', crestId: 5, level: 6,
    castleId: 3, clanHallId: 21, rank: 2, reputation: 1500, dissolving: true, allyId: 88, allyName: 'Aliança',
    allyCrestId: 9, atWar: true,
    members: [{ name: 'Zé', level: 78, classId: 93, sex: 0, race: 0, online: true, sponsor: true }],
  });
});

test('GMViewSkillInfo (0x91)', () => {
  const w = d(W(0x91).writeS('Zé'), 2);
  d(w, 1, 3, 141); c(w, 0);
  d(w, 0, 37, 1177); c(w, 1);
  assert.deepEqual(read(w.build()), { op: 'gmSkills', name: 'Zé', skills: [
    { id: 141, level: 3, passive: true, disabled: false },
    { id: 1177, level: 37, passive: false, disabled: true },
  ] });
});

test('GMViewQuestList (0x93)', () => {
  const w = h(W(0x93).writeS('Zé'), 2);
  d(w, 255, 3, 401, -2147483643);
  assert.deepEqual(read(w.build()), { op: 'gmQuests', name: 'Zé', quests: [
    { id: 255, flags: 3 }, { id: 401, flags: -2147483643 }] });
});

test('GMViewItemList (0x94)', () => {
  const w = d(W(0x94).writeS('Zé'), 80);
  h(w, 1, 1);
  h(w, 0); d(w, 9001, 6660, 1); h(w, 0, 7, 1); d(w, 128); h(w, 16, 2); d(w, 555, -1);
  assert.deepEqual(read(w.build()), { op: 'gmItems', name: 'Zé', limit: 80, items: [
    { objectId: 9001, itemId: 6660, count: 1, type2: 0, equipped: true, bodyPart: 128, enchant: 16, augment: 555 }] });
});

test('GMViewWarehouseWithdrawList (0x95): equipable and stackable rows differ in size', () => {
  const w = d(W(0x95).writeS('Zé'), 12345);
  h(w, 2);
  h(w, 0); d(w, 1, 6660, 1); h(w, 0, 0); d(w, 128); h(w, 5, 1, 2); d(w, 0x1234, 0x0005); d(w, 0);
  h(w, 4); d(w, 2, 57, 900000); h(w, 4, 0); d(w, 0);
  assert.deepEqual(read(w.build()), { op: 'gmWarehouse', name: 'Zé', adena: 12345, items: [
    { objectId: 1, itemId: 6660, count: 1, type2: 0, enchant: 5, augment: 0x51234 },
    { objectId: 2, itemId: 57, count: 900000, type2: 4, enchant: 0, augment: 0 }] });
});

test('GMHennaInfo (0xEA) carries the name of the last inspected target', () => {
  const f = fixture();
  f.game.areas.request({ op: 'gmView', name: 'Zé', tab: 'sheet' });
  const w = c(W(0xea), 2, 0xfd, 0, 0, 1, 0);
  d(w, 3, 2, 1, 1, 7, 0);
  assert.deepEqual(read(w.build(), f), { op: 'gmHenna', name: 'Zé', maxSlots: 3,
    stats: { INT: 2, STR: -3, CON: 0, MEN: 0, DEX: 1, WIT: 0 },
    symbols: [{ symbolId: 1, usable: true }, { symbolId: 7, usable: false }] });
});

test('gmView -> RequestGMCommand (0x6E S name, D command)', () => {
  const f = fixture();
  const commands = { sheet: 1, clan: 2, skills: 3, quests: 4, items: 5, warehouse: 6 };
  for (const [tab, id] of Object.entries(commands)) {
    f.sent.length = 0;
    f.game.areas.request({ op: 'gmView', name: 'João', tab });
    assert.deepEqual(f.sent[0], d(W(0x6e).writeS('João'), id).build(), tab);
  }
});

test('gmView refuses bad input', () => {
  const f = fixture();
  for (const bad of [{ name: '', tab: 'sheet' }, { name: 'a'.repeat(36), tab: 'sheet' }, { name: 'a\0b', tab: 'sheet' },
    { name: 5, tab: 'sheet' }, { name: 'ok', tab: 'all' }, { name: 'ok', tab: 1 }, { name: 'ok' },
    { name: 'ok', tab: 'constructor' }]) {
    assert.throws(() => f.game.areas.request({ op: 'gmView', ...bad }), RangeError, JSON.stringify(bad));
  }
  assert.equal(f.sent.length, 0);
});

test('enterWorld tells the page whether the character is a GM', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  f.bridge._reloadWithCheck = () => {};
  f.game.appearing = () => {};
  const enter = isGM => {
    f.messages.length = 0;
    f.bridge.entered = false;
    f.game.emit('userInfo', { id: 1, name: 'x', isGM, paperdoll: {}, operateType: 0 });
    return f.messages.filter(m => m.op === 'gmAccess').map(m => m.gm);
  };
  assert.deepEqual(enter(false), [], 'a player hears nothing');
  assert.deepEqual(enter(true), [true]);
  assert.deepEqual(enter(false), [false], 'the next character on the same page is not a GM');
});

test('packets captured from the local BRProject server', () => {
  const hex = s => Buffer.from(s, 'hex');
  const clan = read(hex('9047006d00740041006c0076006f00000035e500100000000047006d00740043006c006100000047006d00740041006c0076006f000000'
    + '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000100000047006d0074004100'
    + '6c0076006f0000004c00000058000000000000000000000010e5001000000000'));
  assert.deepEqual([clan.player, clan.name, clan.leader, clan.members.length, clan.members[0].classId, clan.members[0].online],
    ['GmtAlvo', 'GmtCla', 'GmtAlvo', 1, 88, true]);
  const henna = read(hex('ea00000000000003000000010000000100000000000000'));
  assert.deepEqual([henna.maxSlots, henna.symbols], [3, [{ symbolId: 1, usable: false }]]);
});
