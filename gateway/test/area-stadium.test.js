'use strict';
// Observer, olympiad, heroes, seven signs, race, boss record and cursed weapons.
// Bytes follow BRProject's writeImpl / readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const stadium = require('../src/areas/stadium.js');

const W = () => new PacketWriter();
/** Runs a handler over the body and requires every byte to be read. */
function read(table, id, writer) {
  const r = new PacketReader(Buffer.from(writer.build()));
  const out = stadium[table][id](r, {});
  assert.equal(r.remaining(), 0, 'bytes left over');
  return out;
}
function sent(op, msg = {}) {
  const out = [];
  stadium.requests[op](msg, { send: w => out.push(Buffer.from(w.build())) });
  return out[0];
}

test('ObserverStart / ObserverEnd', () => {
  assert.deepEqual(read('receive', 0xdf, W().writeD(10).writeD(-20).writeD(30).writeD(40).writeD(50)),
    { op: 'observerStart', x: 10, y: -20, z: 30, yaw: 40, pitch: 50 });
  assert.deepEqual(read('receive', 0xe0, W().writeD(-1).writeD(2).writeD(-3)), { op: 'observerEnd', x: -1, y: 2, z: -3 });
});

test('olympiad: user, buffs, mode and match end', () => {
  assert.deepEqual(read('receiveEx', 0x29, W().writeC(2).writeD(700).writeS('José').writeD(92).writeD(1500).writeD(3000).writeD(400).writeD(900)),
    { op: 'olyUser', side: 2, id: 700, name: 'José', classId: 92, hp: 1500, maxHp: 3000, cp: 400, maxCp: 900 });
  assert.deepEqual(read('receiveEx', 0x2a, W().writeD(700).writeD(2).writeD(1204).writeH(2).writeD(1200).writeD(226).writeH(1).writeD(-1)),
    { op: 'olyBuffs', id: 700, effects: [{ skillId: 1204, level: 2, duration: 1200 }, { skillId: 226, level: 1, duration: -1 }] });
  assert.deepEqual(read('receiveEx', 0x2b, W().writeC(3)), { op: 'olyMode', mode: 3 });
  assert.deepEqual(read('receiveEx', 0x2c, W()), { op: 'olyEnd' });
});

test('hero list', () => {
  const w = W().writeD(1).writeS('Ágata').writeD(93).writeS('Clã Um').writeD(11).writeS('Aliança').writeD(22).writeD(3);
  assert.deepEqual(read('receiveEx', 0x23, w), { op: 'heroList', heroes: [{ name: 'Ágata', classId: 93, clan: 'Clã Um', clanCrest: 11, ally: 'Aliança', allyCrest: 22, count: 3 }] });
});

test('SSQStatus page 1', () => {
  const w = W().writeC(1).writeC(1).writeD(7).writeD(1210).writeD(1287).writeC(2).writeC(3).writeD(111).writeD(222)
    .writeD(100).writeD(200).writeD(300).writeC(40).writeD(400).writeD(500).writeD(900).writeC(60);
  assert.deepEqual(read('receive', 0xf5, w), {
    op: 'ssqStatus', page: 1, period: 1, cycle: 7, cabal: 2, seal: 3, stones: 111, adena: 222,
    dusk: { stone: 100, festival: 200, total: 300, percent: 40 },
    dawn: { stone: 400, festival: 500, total: 900, percent: 60 },
  });
});

test('SSQStatus page 2: festival scores and parties', () => {
  const w = W().writeC(2).writeC(3).writeH(1).writeC(1)
    .writeC(1).writeD(60).writeD(50).writeC(2).writeS('Zé').writeS('Ana').writeD(70).writeC(1).writeS('');
  assert.deepEqual(read('receive', 0xf5, w), { op: 'ssqStatus', page: 2, period: 3,
    festivals: [{ id: 1, maxScore: 60, dusk: { score: 50, members: ['Zé', 'Ana'] }, dawn: { score: 70, members: [] } }] });
});

test('SSQStatus page 3: seal owners and votes', () => {
  const w = W().writeC(3).writeC(0).writeC(10).writeC(35).writeC(2).writeC(1).writeC(2).writeC(12).writeC(34).writeC(2).writeC(0).writeC(0).writeC(0);
  assert.deepEqual(read('receive', 0xf5, w), { op: 'ssqStatus', page: 3, period: 0, keepPercent: 10, claimPercent: 35,
    seals: [{ seal: 1, owner: 2, dusk: 12, dawn: 34 }, { seal: 2, owner: 0, dusk: 0, dawn: 0 }] });
});

test('SSQStatus page 4: prediction', () => {
  const w = W().writeC(4).writeC(1).writeC(2).writeC(2).writeC(1).writeC(2).writeH(1290).writeH(0).writeC(0).writeC(0).writeH(1294).writeH(0);
  assert.deepEqual(read('receive', 0xf5, w), { op: 'ssqStatus', page: 4, period: 1, winner: 2,
    seals: [{ owner: 1, predicted: 2, msgId: 1290 }, { owner: 0, predicted: 0, msgId: 1294 }] });
});

test('MonRaceInfo', () => {
  const w = W().writeD(0).writeD(15322).writeD(8);
  for (let i = 0; i < 8; i++) {
    w.writeD(500 + i).writeD(1000000 + 31003 + i).writeD(14107).writeD(181875 + 58 * (7 - i)).writeD(-3566)
      .writeD(12080).writeD(181875 + 58 * (7 - i)).writeD(-3566).writeF(12.5).writeF(8.5).writeD(120);
    for (let j = 0; j < 20; j++) w.writeC(j === 19 ? 100 : 65 + i);
    w.writeD(0);
  }
  const m = read('receive', 0xdd, w);
  assert.equal(m.op, 'monRace');
  assert.deepEqual([m.code1, m.code2, m.runners.length], [0, 15322, 8]);
  assert.deepEqual(m.runners[2], { id: 502, npcId: 31005, speeds: [...Array(19).fill(67), 100] });
});

test('boss record: with bosses, empty list and no list at all', () => {
  assert.deepEqual(read('receiveEx', 0x33, W().writeD(4).writeD(30).writeD(2).writeD(25001).writeD(10).writeD(0).writeD(25010).writeD(20).writeD(0)),
    { op: 'bossRecord', rank: 4, points: 30, bosses: [{ npcId: 25001, points: 10 }, { npcId: 25010, points: 20 }] });
  const empty = { op: 'bossRecord', rank: 0, points: 0, bosses: [] };
  assert.deepEqual(read('receiveEx', 0x33, W().writeD(0).writeD(0).writeD(0)), empty);
  assert.deepEqual(read('receiveEx', 0x33, W().writeD(0).writeD(0).writeD(0).writeD(0).writeD(0).writeD(0)), empty);
});

test('cursed weapons: list and location', () => {
  assert.deepEqual(read('receiveEx', 0x45, W().writeD(2).writeD(8190).writeD(8689)), { op: 'cursedList', ids: [8190, 8689] });
  assert.deepEqual(read('receiveEx', 0x46, W().writeD(1).writeD(8190).writeD(1).writeD(10).writeD(-20).writeD(30)),
    { op: 'cursedLoc', weapons: [{ id: 8190, active: true, x: 10, y: -20, z: 30 }] });
  assert.deepEqual(read('receiveEx', 0x46, W().writeD(0).writeD(0)), { op: 'cursedLoc', weapons: [] });
});

test('requests: exact bytes', () => {
  assert.deepEqual(sent('observerReturn'), Buffer.from([0xb8]));
  assert.deepEqual(sent('olyObserverEnd'), Buffer.from([0xd0, 0x12, 0]));
  assert.deepEqual(sent('olyMatchList'), Buffer.from([0xd0, 0x13, 0]));
  assert.deepEqual(sent('heroWords', { text: 'Glória' }), Buffer.from(W().writeC(0xd0).writeH(0x0c).writeS('Glória').build()));
  assert.deepEqual(sent('ssqStatus', { page: 3 }), Buffer.from([0xc7, 3]));
  assert.deepEqual(sent('bossRecord'), Buffer.from([0xd0, 0x18, 0, 0, 0, 0, 0]));
  assert.deepEqual(sent('cursedList'), Buffer.from([0xd0, 0x22, 0]));
  assert.deepEqual(sent('cursedLoc'), Buffer.from([0xd0, 0x23, 0]));
});

test('requests: bad input is refused', () => {
  for (const page of [0, 5, 1.5, '1', undefined]) assert.throws(() => sent('ssqStatus', { page }), RangeError);
  for (const text of ['x'.repeat(301), 'a\0b', 5, undefined]) assert.throws(() => sent('heroWords', { text }), RangeError);
});

test('real packets captured from the local BRProject server', () => {
  const real = hex => {
    const b = Buffer.from(hex, 'hex');
    const [table, id, at] = b[0] === 0xfe ? ['receiveEx', b.readUInt16LE(1), 3] : ['receive', b[0], 1];
    const r = new PacketReader(b.subarray(at));
    const out = stadium[table][id](r, {});
    assert.equal(r.remaining(), 0, hex);
    return out;
  };
  assert.deepEqual(real('df6033000012c9020079f3ffff00c0000000000000'), { op: 'observerStart', x: 13152, y: 182546, z: -3207, yaw: 49152, pitch: 0 });
  assert.deepEqual(real('fe460001000000fe1f000001000000a4b50000d4c6000048f4ffff'),
    { op: 'cursedLoc', weapons: [{ id: 8190, active: true, x: 46500, y: 50900, z: -3000 }] });
  assert.deepEqual(real('fe230000000000'), { op: 'heroList', heroes: [] });
  assert.equal(real('fe3300000000000000000000000000000000000000000000000000').bosses.length, 0);
  assert.equal(real('f50401000300000e05000000000e05000000000e050000').seals[0].msgId, 1294);
});
