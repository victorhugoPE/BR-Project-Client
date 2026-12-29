'use strict';
// Alliance, wars, crests, titles, ranks and clan skills: bytes in the exact order of
// BRProject's writeImpl/readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const area = require('../src/areas/clan-extra.js');

const W = (op, sub) => { const w = new PacketWriter().writeC(op); if (sub !== undefined) w.writeH(sub); return w; };

function read(w, ex) {
  const buf = w.build();
  const r = new PacketReader(buf);
  const op = r.readC();
  const handler = ex ? area.receiveEx[r.readH()] : area.receive[op];
  const out = handler(r, {});
  assert.equal(r.remaining(), 0, 'bytes left over');
  return out;
}

test('AskJoinAlly', () => {
  const w = W(0xa8).writeD(268450001).writeS('Aliança Ômega').writeS('').writeS('Líder Zé');
  assert.deepEqual(read(w), { op: 'allyAsk', fromId: 268450001, allyName: 'Aliança Ômega', from: 'Líder Zé' });
});

test('AllyCrest and ExPledgeCrestLarge carry the raw bytes', () => {
  const data = Buffer.from([1, 2, 3, 250]);
  assert.deepEqual(read(W(0xae).writeD(77).writeD(4).writeB(data)), { op: 'allyCrest', id: 77, data: data.toString('base64') });
  assert.deepEqual(read(W(0xfe, 0x28).writeD(0).writeD(88).writeD(4).writeB(data), true), { op: 'largeCrest', id: 88, data: data.toString('base64') });
  assert.deepEqual(read(W(0xfe, 0x28).writeD(0).writeD(89).writeD(0), true), { op: 'largeCrest', id: 89, data: null });
});

test('AllianceInfo', () => {
  const w = W(0xb4).writeS('União').writeD(40).writeD(7).writeS('Cabeça').writeS('Chefão').writeD(2)
    .writeS('Cabeça').writeD(0).writeD(5).writeS('Chefão').writeD(30).writeD(6)
    .writeS('Braço').writeD(0).writeD(3).writeS('José').writeD(10).writeD(1);
  assert.deepEqual(read(w), { op: 'allianceInfo', name: 'União', total: 40, online: 7, leaderClan: 'Cabeça', leader: 'Chefão', clans: [
    { name: 'Cabeça', level: 5, leader: 'Chefão', total: 30, online: 6 },
    { name: 'Braço', level: 3, leader: 'José', total: 10, online: 1 }] });
});

test('ManagePledgePower and TitleUpdate', () => {
  assert.deepEqual(read(W(0x30).writeD(4).writeD(1).writeD(98)), { op: 'clanRankPrivs', rank: 4, action: 1, privs: 98 });
  assert.deepEqual(read(W(0xcc).writeD(1234).writeS('Guardião')), { op: 'titleUpdate', id: 1234, title: 'Guardião' });
});

test('clan skills', () => {
  assert.deepEqual(read(W(0xfe, 0x39).writeD(2).writeD(370).writeD(3).writeD(371).writeD(1), true),
    { op: 'clanSkills', skills: [{ id: 370, level: 3 }, { id: 371, level: 1 }] });
  assert.deepEqual(read(W(0xfe, 0x3a).writeD(373).writeD(2), true), { op: 'clanSkillAdd', id: 373, level: 2 });
});

test('ranks, member power and member info', () => {
  const w = W(0xfe, 0x3b).writeD(9);
  for (let i = 1; i < 10; i++) w.writeD(i).writeD(i * 2);
  const out = read(w, true);
  assert.equal(out.op, 'clanRanks');
  assert.deepEqual(out.ranks[0], { grade: 1, count: 2 });
  assert.deepEqual(out.ranks[8], { grade: 9, count: 18 });
  assert.deepEqual(read(W(0xfe, 0x3c).writeD(3).writeS('Márcio').writeD(66), true),
    { op: 'clanMemberPower', grade: 3, name: 'Márcio', privs: 66 });
  assert.deepEqual(read(W(0xfe, 0x3d).writeD(100).writeS('Márcio').writeS('Capitão').writeD(5).writeS('Guarda Áurea').writeS('Ana'), true),
    { op: 'clanMemberInfo', unit: 100, name: 'Márcio', title: 'Capitão', grade: 5, unitName: 'Guarda Áurea', sponsor: 'Ana' });
});

test('war list: reads every entry even when the count is wrong, as on the last attacker page', () => {
  const w = W(0xfe, 0x3e).writeD(1).writeD(1).writeD(0)
    .writeS('Inimigos Já').writeD(1).writeD(1).writeS('Outro').writeD(1).writeD(1);
  assert.deepEqual(read(w, true), { op: 'clanWars', tab: 1, page: 1, names: ['Inimigos Já', 'Outro'] });
  assert.deepEqual(read(W(0xfe, 0x3e).writeD(0).writeD(0).writeD(0), true), { op: 'clanWars', tab: 0, page: 0, names: [] });
});

test('sub-pledge created', () => {
  assert.deepEqual(read(W(0xfe, 0x3f).writeD(1).writeD(1001).writeS('Cavaleiros Ímpares').writeS('Zé'), true),
    { op: 'clanUnitCreated', id: 1001, name: 'Cavaleiros Ímpares', leader: 'Zé' });
});

// captured from the local BRProject server
test('real server bytes', () => {
  const real = (hex) => { const r = new PacketReader(Buffer.from(hex, 'hex')); r.readC(); const out = area.receiveEx[r.readH()](r, {}); assert.equal(r.remaining(), 0); return out; };
  assert.deepEqual(real('fe3d00ffffffff43006c006100510075006100740072006f00000000000900000041006300610039003600300039003600000043006c00610054007200650073000000'),
    { op: 'clanMemberInfo', unit: -1, name: 'ClaQuatro', title: '', grade: 9, unitName: 'Aca96096', sponsor: 'ClaTres' });
  assert.deepEqual(real('fe3a007201000001000000'), { op: 'clanSkillAdd', id: 370, level: 1 });
});

function send(msg, players = [[500, 'Alvo']]) {
  const sent = [];
  const ctx = { send: w => sent.push(w.build()), bridge: { playersByName: new Map(players) }, log() {} };
  area.requests[msg.op](msg, ctx);
  return sent;
}
const bytes = (msg, expected, players) => assert.deepEqual(send(msg, players), [expected.build()]);
const b64 = n => Buffer.alloc(n, 7).toString('base64');

test('alliance requests', () => {
  bytes({ op: 'allyInvite', name: 'Alvo' }, W(0x82).writeD(500));
  assert.deepEqual(send({ op: 'allyInvite', name: 'Ninguém' }), []);
  bytes({ op: 'allyAnswer', accept: 1 }, W(0x83).writeD(1));
  bytes({ op: 'allyAnswer', accept: 0 }, W(0x83).writeD(0));
  bytes({ op: 'allyLeave' }, W(0x84));
  bytes({ op: 'allyKick', clan: 'Braço' }, W(0x85).writeS('Braço'));
  bytes({ op: 'allyDissolve' }, W(0x86));
  bytes({ op: 'allyInfo' }, W(0x8e));
  bytes({ op: 'allyCrestRequest', id: 5 }, W(0x88).writeD(5));
  bytes({ op: 'allyCrestSet', data: b64(192) }, W(0x87).writeD(192).writeB(Buffer.alloc(192, 7)));
  bytes({ op: 'allyCrestSet', data: '' }, W(0x87).writeD(0));
});

test('war requests', () => {
  bytes({ op: 'warDeclare', clan: 'Inimigos' }, W(0x4d).writeS('Inimigos'));
  bytes({ op: 'warStop', clan: 'Inimigos' }, W(0x4f).writeS('Inimigos'));
  bytes({ op: 'warSurrender', clan: 'Inimigos' }, W(0x51).writeS('Inimigos'));
  bytes({ op: 'warSurrenderSelf', clan: 'Inimigos' }, W(0x69).writeS('Inimigos'));
  bytes({ op: 'warList', tab: 1, page: 2 }, W(0xd0, 0x1e).writeD(2).writeD(1));
});

test('crest and title requests', () => {
  bytes({ op: 'clanCrestSet', data: b64(256) }, W(0x53).writeD(256).writeB(Buffer.alloc(256, 7)));
  bytes({ op: 'largeCrestSet', data: b64(2176) }, W(0xd0, 0x11).writeD(2176).writeB(Buffer.alloc(2176, 7)));
  bytes({ op: 'largeCrestSet', data: '' }, W(0xd0, 0x11).writeD(0));
  bytes({ op: 'largeCrestRequest', id: 9 }, W(0xd0, 0x10).writeD(9));
  bytes({ op: 'clanTitle', name: 'Márcio', title: 'Capitão' }, W(0x55).writeS('Márcio').writeS('Capitão'));
});

test('member, rank and unit requests', () => {
  bytes({ op: 'clanRefresh' }, W(0x3c));
  bytes({ op: 'clanRankList' }, W(0xd0, 0x1a));
  bytes({ op: 'clanRankView', rank: 3 }, W(0xc0).writeD(3).writeD(1));
  bytes({ op: 'clanRankSet', rank: 3, privs: 66 }, W(0xc0).writeD(3).writeD(2).writeD(66));
  bytes({ op: 'clanMemberPower', name: 'Ana', unit: -1 }, W(0xd0, 0x1b).writeD(-1).writeS('Ana'));
  bytes({ op: 'clanMemberInfo', name: 'Ana', unit: 100 }, W(0xd0, 0x1d).writeD(100).writeS('Ana'));
  bytes({ op: 'clanMemberGrade', name: 'Ana', grade: 5 }, W(0xd0, 0x1c).writeS('Ana').writeD(5));
  bytes({ op: 'clanApprentice', set: 1, member: 'Novato', target: 'Ana' }, W(0xd0, 0x19).writeD(1).writeS('Novato').writeS('Ana'));
  bytes({ op: 'clanSwapUnit', member: 'Ana', unit: 100, other: 'Bia' }, W(0xd0, 0x24).writeD(1).writeS('Ana').writeD(100).writeS('Bia'));
});

test('invalid requests are refused before reaching the server', () => {
  for (const msg of [
    { op: 'warDeclare', clan: '' }, { op: 'warDeclare', clan: 'x'.repeat(17) }, { op: 'warStop' },
    { op: 'warList', tab: 2, page: 0 }, { op: 'warList', tab: 0, page: -1 },
    { op: 'clanCrestSet', data: b64(255) }, { op: 'clanCrestSet', data: '!!' }, { op: 'allyCrestSet', data: b64(256) },
    { op: 'largeCrestSet', data: b64(3000) },
    { op: 'clanTitle', name: 'Ana', title: 'x'.repeat(17) }, { op: 'clanTitle', name: 'Ana', title: 'a\0b' },
    { op: 'clanRankView', rank: 0 }, { op: 'clanRankSet', rank: 10, privs: 0 }, { op: 'clanRankSet', rank: 1, privs: -1 },
    { op: 'clanMemberPower', name: 'Ana', unit: 7 }, { op: 'clanMemberGrade', name: 'Ana', grade: 1.5 },
    { op: 'clanApprentice', set: 2, member: 'a', target: 'b' }, { op: 'clanSwapUnit', member: 'a', unit: 3, other: 'b' },
    { op: 'allyAnswer', accept: 7 }, { op: 'largeCrestRequest', id: '9' },
  ]) assert.throws(() => send(msg), RangeError, JSON.stringify(msg));
});
