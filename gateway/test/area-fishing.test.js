'use strict';
// Fishing packets, bytes in the order of each BRProject writeImpl/readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const fishing = require('../src/areas/fishing.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [], sent = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = bytes => sent.push(bytes);
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  return { bridge, game, messages, errors, sent };
}
const ex = sub => new PacketWriter().writeC(0xfe).writeH(sub);
function receive(writer) {
  const f = fixture();
  f.game._onPacket(writer.build());
  assert.deepEqual(f.errors, []);
  return f.messages;
}
function leftover(sub, writer) {
  const r = new PacketReader(writer.build()); r.readC(); r.readH();
  fishing.receiveEx[sub](r);
  return r.remaining();
}

const cases = [
  [0x13, ex(0x13).writeD(501).writeD(8).writeD(-11).writeD(22).writeD(-33).writeC(1).writeC(1),
    { op: 'fishingStart', id: 501, fishType: 8, x: -11, y: 22, z: -33, nightLure: true, championship: true }],
  [0x14, ex(0x14).writeD(502).writeC(1), { op: 'fishingEnd', id: 502, win: true }],
  [0x15, ex(0x15).writeD(503).writeD(40).writeD(1200).writeC(1).writeC(2).writeC(0),
    { op: 'fishingCombat', id: 503, time: 40, hp: 1200, mode: 1, lureType: 2, deceptive: false }],
  [0x16, ex(0x16).writeD(504).writeD(31).writeD(900).writeC(0).writeC(2).writeC(1).writeD(50).writeC(1),
    { op: 'fishingHp', id: 504, time: 31, hp: 900, mode: 0, goodUse: 2, anim: 1, penalty: 50, deceptive: true }],
];
for (const [sub, writer, expected] of cases) {
  test(`${expected.op}: every field, nothing left over`, () => {
    assert.deepEqual(receive(writer), [expected]);
    assert.equal(leftover(sub, writer), 0);
  });
}

test('fishingRank sends D0 1F00 with no body', () => {
  const f = fixture();
  assert.equal(f.game.areas.request({ op: 'fishingRank' }), true);
  assert.deepEqual([...f.sent[0]], [0xd0, 0x1f, 0x00]);
});

// CharInfo.writeImpl: only the tail around the fishing fields matters here.
test('CharInfo: the bobber point is kept only while the player fishes', () => {
  for (const flag of [1, 0]) {
    const w = new PacketWriter().writeC(0x03);
    for (const v of [100, -200, 300, 0, 77]) w.writeD(v);
    w.writeS('Zé Pescador');
    for (let i = 0; i < 3; i++) w.writeD(0);                  // race, sex, class
    for (let i = 0; i < 12; i++) w.writeD(0);                 // paperdoll items
    for (let i = 0; i < 4; i++) w.writeH(0); w.writeD(0);
    for (let i = 0; i < 12; i++) w.writeH(0); w.writeD(0);
    for (let i = 0; i < 4; i++) w.writeH(0);
    for (let i = 0; i < 6 + 8; i++) w.writeD(0);          // pvp, karma, mAtkSpd, pAtkSpd, speeds
    for (let i = 0; i < 4; i++) w.writeF(1);                  // multipliers, collision
    for (let i = 0; i < 3; i++) w.writeD(0);                  // hair, face
    w.writeS('');
    for (let i = 0; i < 5; i++) w.writeD(0);
    for (let i = 0; i < 7; i++) w.writeC(0);
    w.writeH(0).writeC(0).writeD(0).writeC(0).writeH(0).writeD(0).writeD(0).writeD(0);
    w.writeC(0).writeC(0).writeD(0).writeC(0).writeC(0);      // enchant, team, crest, noble, hero
    w.writeC(flag).writeD(-1500).writeD(2500).writeD(-3600);
    w.writeD(0xffffff).writeD(4096).writeD(0).writeD(0).writeD(0).writeD(0);
    const [m] = receive(w);
    assert.equal(m.op, 'addPlayer');
    assert.equal(m.name, 'Zé Pescador');
    assert.deepEqual(m.fishing, flag ? { x: -1500, y: 2500, z: -3600 } : null);
  }
});

// Captured from the local BRProject server (24/12/2026): PesUm fishing, watched by a second player.
test('real captures: start, combat, hp and end', () => {
  const real = hex => { const f = fixture(); f.game._onPacket(Buffer.from(hex, 'hex')); assert.deepEqual(f.errors, []); return f.messages[0]; };
  assert.deepEqual(real('fe1300dde2001005000000ef290200a854feff08f2ffff0001'),
    { op: 'fishingStart', id: 268493533, fishType: 5, x: 141807, y: -109400, z: -3576, nightLure: false, championship: true });
  assert.deepEqual(real('fe1500dde200102300000064000000000000'),
    { op: 'fishingCombat', id: 268493533, time: 35, hp: 100, mode: 0, lureType: 0, deceptive: false });
  assert.deepEqual(real('fe1600dde2001023000000640000000000010000000000'),
    { op: 'fishingHp', id: 268493533, time: 35, hp: 100, mode: 0, goodUse: 0, anim: 1, penalty: 0, deceptive: false });   // a pump the fish resisted
  assert.deepEqual(real('fe1400dde2001001'), { op: 'fishingEnd', id: 268493533, win: true });
});

test('real capture: CharInfo of a fishing player', () => {
  const f = fixture();
  f.game._onPacket(Buffer.from('03142b0200a854feff18f2ffff00000000dde2001050006500730055006d0000000000000000000000000000000000000000000000811900007f1e000000000000000000000000000000000000000000008119000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000d50000006501000000000000000000007300000050000000320000003200000000000000000000000000000000000000000000a09999f13f00000000aaf1f43f0000000000002240000000000000374000000000000000000000000000000000000000000000000000000000000000000000010100000000000000000000000000000000000000e3010000e3010000000000000000000001192a0200a854feff08f2ffffffffff0000800000000000000000000077ffff0000000000', 'hex'));
  assert.deepEqual(f.errors, []);
  assert.equal(f.messages[0].name, 'PesUm');
  assert.deepEqual(f.messages[0].fishing, { x: 141849, y: -109400, z: -3576 });
});

// Audit find: BuyList.writeImpl announces _list.size() but skips sold-out limited stock.
test('BuyList: a sold-out limited product does not break the list', () => {
  const w = new PacketWriter().writeC(0x11).writeD(1000).writeD(7).writeH(2);
  w.writeH(4).writeD(1060).writeD(1060).writeD(3).writeH(5).writeH(0).writeD(0).writeH(0).writeH(0).writeH(0).writeD(250);
  assert.deepEqual(receive(w), [{ op: 'buyList', money: 1000, listId: 7, items: [{ itemId: 1060, count: 3, price: 250 }] }]);
});
