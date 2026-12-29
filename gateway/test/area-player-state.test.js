'use strict';
// gateway/src/areas/player-state.js. Bytes follow each BRProject writeImpl / readImpl.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const { tables } = require('../src/areas/index.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [], sent = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = bytes => sent.push(Buffer.from(bytes));
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  return { bridge, game, messages, errors, sent };
}

// runs a packet and checks nothing is left over
function receive(f, bytes) {
  let left = null;
  const op = bytes[0], sub = op === 0xfe ? bytes.readUInt16LE(1) : null;
  const table = op === 0xfe ? tables.receiveEx : tables.receive;
  const entry = table.get(op === 0xfe ? sub : op);
  assert.ok(entry, 'área lê o pacote');
  const real = entry.handler;
  entry.handler = (r, ctx) => { const out = real(r, ctx); left = r.remaining(); return out; };
  try { f.game._onPacket(bytes); } finally { entry.handler = real; }
  assert.deepEqual(f.errors, []);
  assert.equal(left, 0, 'sobraram bytes');
  return f.messages;
}

const d = (w, ...values) => { for (const v of values) w.writeD(v); return w; };
const w = opcode => new PacketWriter().writeC(opcode);
const ex = sub => w(0xfe).writeH(sub);

function one(bytes) {
  return receive(fixture(), bytes);
}

test('EtcStatusUpdate F3', () => {
  assert.deepEqual(one(d(w(0xf3), 5, 3, 1, 0, 1, 0, 7).build()), [
    { op: 'etcStatus', charges: 5, weight: 3, blocked: true, danger: false, grade: true, courage: false, deathPenalty: 7 }]);
});

test('ShortBuffStatusUpdate F4', () => {
  assert.deepEqual(one(d(w(0xf4), 2037, 2, 14).build()), [{ op: 'shortBuff', skillId: 2037, level: 2, seconds: 14 }]);
});

test('ExRegenMax FE:01', () => {
  assert.deepEqual(one(d(ex(0x01), 1, 15, 3).writeF(16.5).build()), [{ op: 'regenMax', seconds: 15, interval: 3, hp: 16.5 }]);
});

test('ExPCCafePointInfo FE:31', () => {
  assert.deepEqual(one(d(ex(0x31), 1200, -30).writeC(2).writeD(9).writeC(3).build()), [
    { op: 'pcCafe', points: 1200, modify: -30, period: 2, remaining: 9, type: 3 }]);
});

test('ExUseSharedGroupItem FE:49', () => {
  assert.deepEqual(one(d(ex(0x49), 1539, 8, 9, 10).build()), [{ op: 'itemReuse', itemId: 1539, group: 8, remaining: 9, total: 10 }]);
});

test('ChairSit E1: trono conhecido leva a posição', () => {
  assert.deepEqual(one(d(w(0xe1), 268435457, 23220010).build()), [
    { op: 'chairSit', id: 268435457, staticId: 23220010, x: 117161, y: 145097, z: -2559 }]);
  assert.deepEqual(one(d(w(0xe1), 2, 99).build()), [{ op: 'chairSit', id: 2, staticId: 99 }]);
});

// ServerObjectInfo.writeImpl
const serverObject = objectId => d(w(0x8c), objectId, 1035062).writeS('Torre da Vida').writeD(1)
  .writeD(100).writeD(-200).writeD(-300).writeD(16384)
  .writeF(1).writeF(1).writeF(30.5).writeF(80.25);
const serverObjectBytes = id => d(serverObject(id), 5000, 9000, 1, 0).build();

test('ServerObjectInfo 8C: objeto novo vira um NPC parado', () => {
  const f = fixture();
  const [npc] = receive(f, serverObjectBytes(4001));
  assert.equal(npc.op, 'addNpc');
  assert.equal(npc.id, 4001);
  assert.equal(npc.npcId, 35062);
  assert.equal(npc.name, 'Torre da Vida');
  assert.equal(npc.isAttackable, 1);
  assert.deepEqual([npc.x, npc.y, npc.z, npc.heading], [100, -200, -300, 16384]);
  assert.deepEqual([npc.runSpeed, npc.walkSpeed, npc.collisionRadius, npc.collisionHeight], [0, 0, 30.5, 80.25]);
  assert.ok(f.bridge.knownObjects.has(4001));
});

test('ServerObjectInfo 8C: NPC já visível não é recriado', () => {
  const f = fixture();
  f.bridge.knownObjects.add(4002);
  assert.deepEqual(receive(f, serverObjectBytes(4002)), [{ op: 'serverObject', id: 4002, isAttackable: 1 }]);
});

test('Dice D4 (seis D)', () => {
  assert.deepEqual(one(d(w(0xd4), 7, 4625, 4, 10, 20, -30).build()), [
    { op: 'dice', id: 7, itemId: 4625, number: 4, x: 10, y: 20, z: -30 }]);
});

test('D4 de 32 bytes continua sendo o FlyToLocation da server', () => {
  const f = fixture();
  f.game._onPacket(d(w(0xd4), 7, 1, 2, 3, 4, 5, 6, 3).build());
  assert.deepEqual(f.errors, []);
  assert.equal(f.messages[0].op, 'flyTo');
});

function ask(msg) {
  const f = fixture();
  assert.equal(f.game.areas.request(msg), true);
  assert.equal(f.sent.length, 1);
  return f.sent[0];
}

test('changeWait: com stand usa 0x1D; sem stand alterna pela ação 0', () => {
  assert.deepEqual(ask({ op: 'changeWait', stand: true }), d(w(0x1d), 1).build());
  assert.deepEqual(ask({ op: 'changeWait', stand: false }), d(w(0x1d), 0).build());
  assert.deepEqual(ask({ op: 'changeWait' }), d(w(0x45), 0, 0).writeC(0).build());
});

test('dropItem 0x12: objectId, count, x, y, z', () => {
  assert.deepEqual(ask({ op: 'dropItem', objectId: 90001, count: 250, x: 11, y: -22, z: -33 }),
    d(w(0x12), 90001, 250, 11, -22, -33).build());
});

test('unequipItem 0x11 e requestItemList 0x0F', () => {
  assert.deepEqual(ask({ op: 'unequipItem', slot: 0x80 }), d(w(0x11), 0x80).build());
  assert.deepEqual(ask({ op: 'requestItemList' }), w(0x0f).build());
});

test('skillUseGround D0:2F: x, y, z, skillId, ctrl (D), shift (C)', () => {
  assert.deepEqual(ask({ op: 'skillUseGround', skillId: 1419, x: 1, y: 2, z: -3, ctrl: true }),
    d(w(0xd0).writeH(0x2f), 1, 2, -3, 1419, 1).writeC(0).build());
});

test('pedidos inválidos não viram pacote', () => {
  const f = fixture();
  const bad = [
    { op: 'changeWait', stand: 'sim' },
    { op: 'dropItem', objectId: 90001, count: 0, x: 1, y: 1, z: 1 },
    { op: 'dropItem', objectId: 90001, count: -1, x: 1, y: 1, z: 1 },
    { op: 'dropItem', objectId: 90001, count: 1.5, x: 1, y: 1, z: 1 },
    { op: 'dropItem', objectId: '9', count: 1, x: 1, y: 1, z: 1 },
    { op: 'dropItem', objectId: 9, count: 1, x: 9e9, y: 1, z: 1 },
    { op: 'dropItem', objectId: 9, count: 1 },
    { op: 'unequipItem', slot: 0 },
    { op: 'skillUseGround', skillId: 0, x: 1, y: 1, z: 1 },
    { op: 'skillUseGround', skillId: 1419, x: NaN, y: 1, z: 1 },
  ];
  for (const msg of bad) assert.throws(() => f.game.areas.request(msg), RangeError, JSON.stringify(msg));
  assert.equal(f.sent.length, 0);
});


test('StaticObject 99: trono leva a posição, o resto não muda', () => {
  assert.deepEqual(one(d(w(0x99), 23220010, 500).build()), [
    { op: 'staticObject', staticId: 23220010, objId: 500, x: 117161, y: 145097, z: -2559 }]);
  assert.deepEqual(one(d(w(0x99), 20180001, 501).build()), [{ op: 'staticObject', staticId: 20180001, objId: 501 }]);
});

test('CharInfo leva o título no addPlayer', () => {
  const f = fixture();
  f.game.emit('charInfo', { id: 5, name: 'Aria', title: 'Caçadora' });
  assert.equal(f.messages.at(-1).title, 'Caçadora');
});
