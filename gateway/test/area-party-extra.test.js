'use strict';
// Party positions, radar marks, party matching and command channel.
// Bytes follow BRProject's writeImpl (server) and readImpl (client requests).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const area = require('../src/areas/party-extra.js');

// Reads one packet with the area's handler and proves nothing is left unread.
function read(build) {
  const w = build(new PacketWriter());
  const bytes = w.build();
  const { PacketReader } = require('../src/l2io.js');
  const r = new PacketReader(bytes);
  const op = r.readC();
  const table = op === 0xfe ? area.receiveEx : area.receive;
  const id = op === 0xfe ? r.readH() : op;
  const message = table[id](r, {});
  assert.equal(r.remaining(), 0, 'bytes left over');
  return message;
}

const ex = sub => new PacketWriter().writeC(0xfe).writeH(sub);

test('A7 PartyMemberPosition', () => {
  assert.deepEqual(read(w => w.writeC(0xa7).writeD(2)
    .writeD(268000001).writeD(-83000).writeD(149000).writeD(-3400)
    .writeD(268000002).writeD(12).writeD(-13).writeD(14)),
  { op: 'partyPositions', list: [{ id: 268000001, x: -83000, y: 149000, z: -3400 }, { id: 268000002, x: 12, y: -13, z: 14 }] });
});

test('EB RadarControl', () => {
  assert.deepEqual(read(w => w.writeC(0xeb).writeD(0).writeD(1).writeD(-5).writeD(6).writeD(-7)),
    { op: 'radarControl', show: 0, type: 1, x: -5, y: 6, z: -7 });
});

test('96 PartyMatchList', () => {
  assert.deepEqual(read(w => w.writeC(0x96).writeD(1).writeD(1)
    .writeD(3).writeS('Caçada em Cruma').writeD(5).writeD(40).writeD(52).writeD(4).writeD(9).writeS('Ária')),
  { op: 'partyRooms', rooms: [{ id: 3, title: 'Caçada em Cruma', location: 5, minLvl: 40, maxLvl: 52, members: 4, maxMembers: 9, leader: 'Ária' }] });
  assert.deepEqual(read(w => w.writeC(0x96).writeD(0).writeD(0)), { op: 'partyRooms', rooms: [] });
});

test('97 PartyMatchDetail', () => {
  assert.deepEqual(read(w => w.writeC(0x97).writeD(3).writeD(9).writeD(40).writeD(52).writeD(2).writeD(6).writeS('Sala número 1')),
    { op: 'partyRoom', id: 3, maxMembers: 9, minLvl: 40, maxLvl: 52, loot: 2, location: 6, title: 'Sala número 1' });
});

test('FE:0E ExPartyRoomMember and FE:10 ExManagePartyRoomMember', () => {
  assert.deepEqual(read(() => ex(0x0e).writeD(1).writeD(1).writeD(7).writeS('João').writeD(88).writeD(76).writeD(13).writeD(1)),
    { op: 'partyRoomMembers', mode: 1, members: [{ id: 7, name: 'João', classId: 88, level: 76, location: 13, status: 1 }] });
  assert.deepEqual(read(() => ex(0x10).writeD(2).writeD(8).writeS('Zé').writeD(25).writeD(20).writeD(100).writeD(0)),
    { op: 'partyRoomMember', mode: 2, member: { id: 8, name: 'Zé', classId: 25, level: 20, location: 100, status: 0 } });
});

test('FE:0F close, FE:34 ask, FE:35 waiting list', () => {
  assert.deepEqual(read(() => ex(0x0f)), { op: 'partyRoomClosed' });
  assert.deepEqual(read(() => ex(0x34).writeS('Antônio')), { op: 'partyRoomAsk', from: 'Antônio' });
  assert.deepEqual(read(() => ex(0x35).writeD(1).writeD(1).writeS('Íris').writeD(17).writeD(33)),
    { op: 'partyWaiting', players: [{ name: 'Íris', classId: 17, level: 33 }] });
});

test('command channel packets', () => {
  assert.deepEqual(read(() => ex(0x25)), { op: 'ccOpen' });
  assert.deepEqual(read(() => ex(0x26)), { op: 'ccClose' });
  assert.deepEqual(read(() => ex(0x27).writeS('Cláudio')), { op: 'ccAsk', from: 'Cláudio' });
  assert.deepEqual(read(() => ex(0x30).writeS('Líder').writeD(0).writeD(12).writeD(2)
    .writeS('Líder').writeD(101).writeD(7).writeS('Beta').writeD(102).writeD(5)),
  { op: 'ccInfo', leader: 'Líder', members: 12, parties: [{ leader: 'Líder', leaderId: 101, members: 7 }, { leader: 'Beta', leaderId: 102, members: 5 }] });
  assert.deepEqual(read(() => ex(0x4a).writeD(1).writeS('Mônica').writeD(55).writeD(97)),
    { op: 'ccPartyMembers', members: [{ name: 'Mônica', id: 55, classId: 97 }] });
  assert.deepEqual(read(() => ex(0x5a).writeS('Beta').writeD(102).writeD(5).writeD(1)),
    { op: 'ccPartyUpdate', leader: 'Beta', leaderId: 102, members: 5, mode: 1 });
});

// Captured from the local BRProject server (two parties of two in a command channel).
test('real captures', () => {
  const real = hex => read(() => ({ build: () => Buffer.from(hex, 'hex') }));
  assert.deepEqual(real('fe300050006500780041006c0066006100000000000000040000000200000050006500780041006c0066006100000098e3001002000000500065007800470061006d0061000000bae3001002000000'),
    { op: 'ccInfo', leader: 'PexAlfa', members: 4, parties: [{ leader: 'PexAlfa', leaderId: 268493720, members: 2 }, { leader: 'PexGama', leaderId: 268493754, members: 2 }] });
  assert.deepEqual(real('a70200000098e3001018460100c8440200cff2ffffa9e30010e645010078440200b8f2ffff'),
    { op: 'partyPositions', list: [{ id: 268493720, x: 83480, y: 148680, z: -3377 }, { id: 268493737, x: 83430, y: 148600, z: -3400 }] });
});

test('counts larger than the packet are refused', () => {
  assert.throws(() => read(w => w.writeC(0xa7).writeD(100000)));
  assert.throws(() => read(w => w.writeC(0x96).writeD(1).writeD(-1)));
});

// ---- browser -> server ----

function session() {
  const ws = new EventEmitter(), sent = [];
  ws.readyState = 1; ws.send = () => {}; ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = bytes => sent.push(Buffer.from(bytes));
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  return { send: msg => { sent.length = 0; assert.equal(game.areas.request(msg), true); return sent[0]; } };
}
const D = (w, ...v) => { for (const x of v) w.writeD(x); return w; };
const c = op => new PacketWriter().writeC(op);
const d0 = sub => new PacketWriter().writeC(0xd0).writeH(sub);

test('requests: bytes of each readImpl', () => {
  const { send } = session();
  const cases = [
    [{ op: 'partyRoomList', location: -2, allLevels: true }, D(c(0x6f), 0, -2, 1)],
    [{ op: 'partyRoomList', location: 6, allLevels: false }, D(c(0x6f), 0, 6, 0)],
    [{ op: 'partyRoomSave', roomId: 0, maxMembers: 9, minLvl: 40, maxLvl: 52, loot: 2, title: 'Caça' }, D(c(0x70), 0, 9, 40, 52, 2).writeS('Caça')],
    [{ op: 'partyRoomJoin', roomId: -1, location: -1, allLevels: false }, D(c(0x71), -1, -1, 0)],
    [{ op: 'partyRoomKick', id: 77 }, D(d0(0x01), 77)],
    [{ op: 'partyRoomClose', roomId: 3 }, D(d0(0x02), 3, 0)],
    [{ op: 'partyRoomLeave', roomId: 3 }, D(d0(0x03), 3, 0)],
    [{ op: 'ccAnswer', accept: true }, D(d0(0x0e), 1)],
    [{ op: 'ccOust', name: 'Beta' }, d0(0x0f).writeS('Beta')],
    [{ op: 'partyRoomInvite', name: 'Íris' }, d0(0x14).writeS('Íris')],
    [{ op: 'partyRoomAnswer', accept: false }, D(d0(0x15), 0)],
    [{ op: 'partyWaitingList', minLvl: 1, maxLvl: 80 }, D(d0(0x16), 1, 1, 80, 1)],
    [{ op: 'partyWaitingExit' }, d0(0x17)],
    [{ op: 'ccShowParty', leaderId: 102 }, D(d0(0x26), 102)],
    [{ op: 'ccRefresh' }, D(c(0xaa), 97)],
    [{ op: 'ccLeave' }, D(c(0xaa), 96)],
    [{ op: 'ccDisband' }, D(c(0xaa), 93)],
  ];
  for (const [msg, w] of cases) assert.deepEqual(send(msg), w.build(), msg.op);
});

test('bad requests are dropped', () => {
  const { send } = session();
  const save = { op: 'partyRoomSave', roomId: 0, maxMembers: 9, minLvl: 1, maxLvl: 80, loot: 0, title: 'a' };
  for (const msg of [
    { op: 'partyRoomList', location: 101, allLevels: true },
    { op: 'partyRoomList', location: -3 },
    { ...save, maxMembers: 1 }, { ...save, maxMembers: 13 }, { ...save, minLvl: 0 }, { ...save, maxLvl: 81 },
    { ...save, minLvl: 50, maxLvl: 40 }, { ...save, loot: 5 }, { ...save, title: '  ' }, { ...save, title: 'x'.repeat(65) },
    { ...save, roomId: -1 }, { ...save, title: 'a\0b' },
    { op: 'partyRoomJoin', roomId: 0, location: -1 }, { op: 'partyRoomKick', id: 0 }, { op: 'partyRoomKick', id: '7' },
    { op: 'partyRoomInvite', name: '' }, { op: 'ccOust', name: 'x'.repeat(17) },
    { op: 'partyWaitingList', minLvl: 30, maxLvl: 20 }, { op: 'ccShowParty', leaderId: -1 },
  ]) assert.throws(() => send(msg), RangeError, JSON.stringify(msg));
});

// A real packet goes through the whole session: nothing is swallowed by the old switch.
test('areas receive before the legacy switch', () => {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game._onPacket(D(c(0xeb), 2, 2, 1, 2, 3).build());
  assert.deepEqual(messages, [{ op: 'radarControl', show: 2, type: 2, x: 1, y: 2, z: 3 }]);
});
