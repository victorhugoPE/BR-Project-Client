'use strict';
// ConfirmDlg 0xED, RestartResponse 0x5F, ServerClose 0x26 and their requests
// (BRProject serverpackets/*.writeImpl, clientpackets/*.readImpl).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const { ResumeSessions } = require('../src/resume-sessions.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [], sent = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const resumeSessions = new ResumeSessions();
  const bridge = new Bridge(ws, { resumeSessions }, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = bytes => sent.push(Buffer.from(bytes));
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  const request = msg => bridge._onMessage(Buffer.from(JSON.stringify(msg)));
  return { game, bridge, messages, errors, sent, request, resumeSessions };
}

const confirm = (messageId) => new PacketWriter().writeC(0xed).writeD(messageId);

// The areas read the body after the opcode: run one packet and prove nothing is left over.
function read(bytes) {
  const f = fixture();
  let left;
  const receive = f.game.areas.receive.bind(f.game.areas);
  f.game.areas.receive = (kind, id, r) => { const hit = receive(kind, id, r); if (hit) left = r.remaining(); return hit; };
  f.game._onPacket(bytes);
  assert.deepEqual(f.errors, []);
  assert.equal(left, 0, 'bytes left over');
  return f.messages;
}

test('ConfirmDlg without parameters: count 0, time, requester (door)', () => {
  assert.deepEqual(read(confirm(1140).writeD(0).writeD(0).writeD(0).build()),
    [{ op: 'confirmDlg', id: 1140, params: [], time: 0, requesterId: 0 }]);
  assert.deepEqual(read(confirm(332).writeD(0).writeD(15000).writeD(268435471).build()),
    [{ op: 'confirmDlg', id: 332, params: [], time: 15000, requesterId: 268435471 }]);
});

test('ConfirmDlg: every parameter type, then time and requester (summon friend)', () => {
  const w = confirm(1842).writeD(5)
    .writeD(0).writeS('João Ação')
    .writeD(7).writeD(83400).writeD(-148600).writeD(-3400)
    .writeD(1).writeD(-12)
    .writeD(3).writeD(57)
    .writeD(4).writeD(1403).writeD(2)
    .writeD(30000).writeD(268435999);
  assert.deepEqual(read(w.build()), [{ op: 'confirmDlg', id: 1842, time: 30000, requesterId: 268435999, params: [
    { type: 0, value: 'João Ação' },
    { type: 7, value: { x: 83400, y: -148600, z: -3400 } },
    { type: 1, value: -12 },
    { type: 3, value: 57 },
    { type: 4, value: { id: 1403, level: 2 } },
  ] }]);
});

test('ConfirmDlg with parameters omits zero time and requester (resurrection, offline farm)', () => {
  assert.deepEqual(read(confirm(1510).writeD(1).writeD(0).writeS('Ária').build()),
    [{ op: 'confirmDlg', id: 1510, params: [{ type: 0, value: 'Ária' }], time: 0, requesterId: 0 }]);
  assert.deepEqual(read(confirm(1987).writeD(1).writeD(0).writeS('Você deseja se teleportar?').writeD(30000).build()),
    [{ op: 'confirmDlg', id: 1987, params: [{ type: 0, value: 'Você deseja se teleportar?' }], time: 30000, requesterId: 0 }]);
});

test('ConfirmDlg captured from the local BRProject: resurrection and summon friend', () => {
  assert.deepEqual(read(Buffer.from('ede6050000010000000000000043006e00660075006d000000', 'hex')),
    [{ op: 'confirmDlg', id: 1510, params: [{ type: 0, value: 'Cnfum' }], time: 0, requesterId: 0 }]);
  assert.deepEqual(read(Buffer.from('ed32070000020000000000000043006e00660075006d0000000700000018ab00003069020078faffff30750000dee30010', 'hex')),
    [{ op: 'confirmDlg', id: 1842, time: 30000, requesterId: 268493790, params: [
      { type: 0, value: 'Cnfum' }, { type: 7, value: { x: 43800, y: 158000, z: -1416 } }] }]);
});

test('ConfirmDlg truncated or with an unknown type is refused', () => {
  for (const bytes of [confirm(1).writeD(1).writeD(9).writeD(1).build(), confirm(1).writeD(99).build(),
    confirm(1).writeD(0).writeD(0).build()]) {
    const f = fixture();
    f.game._onPacket(bytes);
    assert.equal(f.errors.length, 1);
    assert.deepEqual(f.messages, []);
  }
});

test('ServerClose names the reason before the socket drops, without replacing "duplicate"', () => {
  const f = fixture();
  f.game._onPacket(new PacketWriter().writeC(0x26).build());
  assert.equal(f.bridge.closeReason, 'closed');
  const g = fixture();
  g.bridge.closeReason = 'duplicate';
  g.game._onPacket(new PacketWriter().writeC(0x26).build());
  assert.equal(g.bridge.closeReason, 'duplicate');
});

test('RestartResponse 0: refusal, the session goes on', () => {
  assert.deepEqual(read(new PacketWriter().writeC(0x5f).writeD(0).build()), [{ op: 'restartResult', ok: false }]);
});

test('RestartResponse 1: the F5 key is replaced and the character session is closed', () => {
  const f = fixture();
  f.bridge.loginCreds = { account: 'conta', password: 'senha-de-teste' };
  f.bridge.enterSlot = 2;
  f.bridge._issueResumeToken();
  const old = f.messages.at(-1).token;
  f.game._onPacket(new PacketWriter().writeC(0x5f).writeD(1).build());
  const result = f.messages.at(-1);
  assert.equal(result.op, 'restartResult');
  assert.equal(result.ok, true);
  assert.ok(result.token && result.token !== old);
  assert.equal(f.resumeSessions.take(old), null, 'the key of the character in the world is dead');
  assert.equal(f.bridge.entered, false);
  assert.equal(f.bridge.resumeToken, result.token);
  f.bridge._shutdown();
  assert.equal(f.resumeSessions.take(result.token).creds.account, 'conta', 'survives the reload');
});

test('dlgAnswer, duelAnswer and restart write what readImpl reads', async () => {
  const f = fixture();
  await f.request({ op: 'dlgAnswer', messageId: 1842, answer: 1, requesterId: 268435999 });
  await f.request({ op: 'duelAnswer', accept: true, party: false });
  await f.request({ op: 'duelAnswer', accept: false, party: true });
  await f.request({ op: 'restart' });
  const ex = (party, accept) => new PacketWriter().writeC(0xd0).writeH(0x28).writeD(party).writeD(0).writeD(accept).build();
  assert.deepEqual(f.sent, [
    new PacketWriter().writeC(0xc5).writeD(1842).writeD(1).writeD(268435999).build(),
    ex(0, 1), ex(1, 0),
    new PacketWriter().writeC(0x46).build(),
  ]);
});

test('invalid requests send nothing', async () => {
  const f = fixture();
  for (const msg of [
    { op: 'dlgAnswer', messageId: 1510, answer: 2, requesterId: 0 },
    { op: 'dlgAnswer', messageId: -1, answer: 1, requesterId: 0 },
    { op: 'dlgAnswer', messageId: '1510', answer: 1, requesterId: 0 },
    { op: 'dlgAnswer', messageId: 1510, answer: true, requesterId: 0 },
    { op: 'dlgAnswer', messageId: 1510, answer: 1, requesterId: 2 ** 31 },
    { op: 'duelAnswer', accept: 1, party: false },
    { op: 'duelAnswer', accept: true },
  ]) await f.request(msg);
  f.bridge.entered = false;
  await f.request({ op: 'restart' });
  assert.deepEqual(f.sent, []);
});
