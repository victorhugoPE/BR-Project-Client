'use strict';
// Friends, friend messages, block list and server macros. Bytes follow BRProject's writeImpl/readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const area = require('../src/areas/friends.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [], sent = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game._send = bytes => sent.push(Buffer.from(bytes));
  game.on('parseError', e => errors.push(e));
  return { bridge, game, messages, errors, sent };
}

// Reads with the area's handler and checks that nothing is left over.
function read(bytes) {
  const r = new PacketReader(bytes);
  r.readC();
  const out = area.receive[bytes[0]](r, { state: {} });
  assert.equal(r.remaining(), 0, 'bytes left over');
  return out;
}

const w = opcode => new PacketWriter().writeC(opcode);

test('FA FriendList: id, name, online, object id when online', () => {
  const bytes = w(0xfa).writeD(2)
    .writeD(268).writeS('João').writeD(1).writeD(268)
    .writeD(269).writeS('Márcia').writeD(0).writeD(0).build();
  assert.deepEqual(read(bytes), { op: 'friendList', friends: [
    { id: 268, name: 'João', online: true }, { id: 269, name: 'Márcia', online: false }] });
  assert.deepEqual(read(w(0xfa).writeD(0).build()), { op: 'friendList', friends: [] });
  assert.throws(() => read(w(0xfa).writeD(1000000).build()), RangeError);
});

test('FB L2Friend: action, zero, name, online, object id', () => {
  assert.deepEqual(read(w(0xfb).writeD(3).writeD(0).writeS('Zé').writeD(1).writeD(77).build()),
    { op: 'friendUpdate', action: 3, name: 'Zé', online: true, id: 77 });
});

test('FC L2FriendStatus: online, name, object id', () => {
  assert.deepEqual(read(w(0xfc).writeD(0).writeS('Zé').writeD(77).build()),
    { op: 'friendStatus', online: false, name: 'Zé', id: 77 });
});

test('FD L2FriendSay: reason, receiver, sender, message', () => {
  assert.deepEqual(read(w(0xfd).writeD(0).writeS('Eu').writeS('Cê').writeS('olá, tudo bem?').build()),
    { op: 'friendSay', failed: false, to: 'Eu', from: 'Cê', text: 'olá, tudo bem?' });
  assert.equal(read(w(0xfd).writeD(620).writeS('a').writeS('b').writeS('c').build()).failed, true);
});

test('FD from the extension channel is ignored without error', () => {
  const fixtures = [
    w(0xfd).writeH(2).build(),                                   // RestoreClientWeather
    w(0xfd).writeH(1).writeD(3).writeD(9).build(),               // SetWeather-like
    w(0xfd).writeH(9).writeD(0).writeD(0).writeD(0).build(),
    w(0xfd).writeD(0).writeS('só um').build(),
  ];
  for (const bytes of fixtures) {
    const f = fixture();
    f.game._onPacket(bytes);
    assert.deepEqual([f.errors, f.messages], [[], []]);
  }
});

test('7D FriendAddRequest and 77 FriendAddRequestResult', () => {
  assert.deepEqual(read(w(0x7d).writeS('Ána').build()), { op: 'friendAsk', name: 'Ána' });
  assert.deepEqual(read(w(0x77).writeD(1).build()), { op: 'friendAddResult', accepted: true });
  assert.deepEqual(read(w(0x77).writeD(0).build()), { op: 'friendAddResult', accepted: false });
});

test('E7 SendMacroList: one macro with its commands', () => {
  const bytes = w(0xe7).writeD(4).writeC(0).writeC(2).writeC(1)
    .writeD(1001).writeS('Ataque').writeS('Descrição').writeS('ATQ').writeC(3).writeC(2)
    .writeC(1).writeC(1).writeD(56).writeC(5).writeS('/useskill Power Strike')
    .writeC(2).writeC(3).writeD(0).writeC(0).writeS('/delay 2').build();
  assert.deepEqual(read(bytes), { op: 'macroList', revision: 4, count: 2, macro: {
    id: 1001, name: 'Ataque', desc: 'Descrição', acronym: 'ATQ', icon: 3, commands: [
      { type: 1, d1: 56, d2: 5, cmd: '/useskill Power Strike' },
      { type: 3, d1: 0, d2: 0, cmd: '/delay 2' }] } });
  assert.deepEqual(read(w(0xe7).writeD(7).writeC(0).writeC(0).writeC(0).build()),
    { op: 'macroList', revision: 7, count: 0, macro: null });
});

test('server packets reach the browser through the game session', () => {
  const f = fixture();
  f.game._onPacket(w(0x7d).writeS('Ána').build());
  assert.deepEqual([f.errors, f.messages], [[], [{ op: 'friendAsk', name: 'Ána' }]]);
});

function request(msg) {
  const f = fixture();
  f.bridge.game.areas.request(msg);
  assert.equal(f.sent.length, 1);
  return f.sent[0];
}

test('friend requests write readImpl bytes', () => {
  assert.deepEqual(request({ op: 'friendInvite', name: 'João' }), w(0x5e).writeS('João').build());
  assert.deepEqual(request({ op: 'friendAnswer', accept: true }), w(0x5f).writeD(1).build());
  assert.deepEqual(request({ op: 'friendAnswer', accept: false }), w(0x5f).writeD(0).build());
  assert.deepEqual(request({ op: 'friendListRequest' }), w(0x60).build());
  assert.deepEqual(request({ op: 'friendDelete', name: 'Zé' }), w(0x61).writeS('Zé').build());
  // RequestSendL2FriendSay.readImpl: message first, then recipient
  assert.deepEqual(request({ op: 'friendSay', name: 'Zé', text: 'oi' }), w(0xcc).writeS('oi').writeS('Zé').build());
});

test('RequestBlock: name only for block and unblock', () => {
  assert.deepEqual(request({ op: 'block', type: 0, name: 'Zé' }), w(0xa0).writeD(0).writeS('Zé').build());
  assert.deepEqual(request({ op: 'block', type: 1, name: 'Zé' }), w(0xa0).writeD(1).writeS('Zé').build());
  for (const type of [2, 3, 4]) assert.deepEqual(request({ op: 'block', type }), w(0xa0).writeD(type).build());
});

const MACRO = { id: 0, name: 'Ataque', desc: 'Bate', acronym: 'ATQ', icon: 6, commands: [
  { type: 1, d1: 56, d2: 0, cmd: '/useskill X' }, { type: 3, d1: 0, d2: 0, cmd: '/delay 1' }] };

test('RequestMakeMacro and RequestDeleteMacro', () => {
  assert.deepEqual(request({ op: 'macroSave', ...MACRO }),
    w(0xc1).writeD(0).writeS('Ataque').writeS('Bate').writeS('ATQ').writeC(6).writeC(2)
      .writeC(1).writeC(1).writeD(56).writeC(0).writeS('/useskill X')
      .writeC(2).writeC(3).writeD(0).writeC(0).writeS('/delay 1').build());
  assert.deepEqual(request({ op: 'macroDelete', id: 1001 }), w(0xc2).writeD(1001).build());
});

test('bad requests are refused and nothing is sent', () => {
  const cmd = (extra) => ({ op: 'macroSave', ...MACRO, commands: [{ type: 3, d1: 0, d2: 0, cmd: extra }] });
  const bad = [
    { op: 'friendInvite', name: '' }, { op: 'friendInvite', name: 'x'.repeat(17) }, { op: 'friendInvite' },
    { op: 'friendAnswer', accept: 1 }, { op: 'friendDelete', name: 'a\0b' },
    { op: 'friendSay', name: 'Zé', text: '' }, { op: 'friendSay', name: 'Zé', text: 'x'.repeat(301) },
    { op: 'block', type: 5 }, { op: 'block', type: 0 },
    { op: 'macroSave', ...MACRO, name: '' }, { op: 'macroSave', ...MACRO, name: 'x'.repeat(13) },
    { op: 'macroSave', ...MACRO, desc: 'x'.repeat(33) }, { op: 'macroSave', ...MACRO, acronym: 'abcde' },
    { op: 'macroSave', ...MACRO, icon: 7 }, { op: 'macroSave', ...MACRO, id: -1 },
    { op: 'macroSave', ...MACRO, commands: Array(13).fill(MACRO.commands[0]) },
    { op: 'macroSave', ...MACRO, commands: null },
    cmd('a,b'), cmd('a;b'),
    cmd('x'.repeat(250)),   // the stored row "3,0,0,cmd;" passes 255
    { op: 'macroDelete', id: 0 },
  ];
  for (const msg of bad) {
    const f = fixture();
    assert.throws(() => f.bridge.game.areas.request(msg), RangeError, JSON.stringify(msg).slice(0, 80));
    assert.equal(f.sent.length, 0);
  }
});

test('a macro shortcut can be registered (type 4)', () => {
  const f = fixture();
  f.game.requestShortcutRegister({ page: 1, slot: 2, type: 'macro', id: 1001, characterType: 1 });
  assert.deepEqual(f.sent, [w(0x33).writeD(4).writeD(14).writeD(1001).writeD(1).build()]);
});

test('captured from the local BRProject server', () => {
  const real = (op, hex) => read(Buffer.concat([Buffer.from([op]), Buffer.from(hex, 'hex')]));
  assert.deepEqual(real(0xfb, '010000000000000046007200690044006f0069007300000001000000e0e90010'),
    { op: 'friendUpdate', action: 1, name: 'FriDois', online: true, id: 268495328 });
  assert.deepEqual(real(0xfd, '0000000046007200690044006f0069007300000046007200690055006d00610000006f006c00e1002c00200061006d0069006700e3006f000000'),
    { op: 'friendSay', failed: false, to: 'FriDois', from: 'FriUma', text: 'olá, amigão' });
});
