'use strict';
// Synthetic plaintext packets matching servidor s2c/c2s writers; no sockets.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

const dwords = (...values) => {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeInt32LE(value, i * 4));
  return bytes;
};
const qword = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
const utf16z = (s) => Buffer.from(s + '\0', 'utf16le');
const packet = (op, ...parts) => Buffer.concat([Buffer.from([op]), ...parts]);

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [], sent = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw));
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = (payload) => { sent.push(Buffer.from(payload)); return true; };
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', error => errors.push(error));
  return { ws, bridge, game, messages, errors, sent };
}
const clientOp = (f, msg) => f.ws.emit('message', Buffer.from(JSON.stringify(msg)));

test('SystemMessage 36 with addName + addNumber(long) parses the Q damage (Player.java layout)', () => {
  const f = fixture();
  // writeC(100) D id=36, D count=2, D type0 S name, D type6 Q damage
  f.game._onPacket(packet(0x64, dwords(36, 2), dwords(0), utf16z('Orc'), dwords(6), qword(1234)));
  assert.deepEqual(f.errors, []);
  const typedParams = [{ type: 0, value: 'Orc' }, { type: 6, value: 1234 }];
  assert.deepEqual(f.messages, [{ op: 'sysMsg', id: 36, params: ['Orc', 1234], typedParams }]);
});

test('SystemMessage server-only param types 8..13 consume exactly their payload', () => {
  const f = fixture();
  const aug = Buffer.alloc(8); aug.writeInt32LE(6579, 0); aug.writeUInt16LE(3, 4); aug.writeUInt16LE(4, 6);
  f.game._onPacket(packet(0x64, dwords(9001, 6), dwords(8), aug, dwords(9, 2), dwords(10, 7),
    dwords(11, 24190001), dwords(12), dwords(13, 1000)));
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages[0].typedParams, [
    { type: 8, value: { itemId: 6579, stat1: 3, stat2: 4 } }, { type: 9, value: 2 },
    { type: 10, value: 7 }, { type: 11, value: 24190001 }, { type: 12, value: null }, { type: 13, value: 1000 },
  ]);
});

test('SystemMessage long outside the safe integer range becomes a decimal string; truncated Q errors', () => {
  const f = fixture();
  f.game._onPacket(packet(0x64, dwords(1, 1), dwords(6), qword('9007199254740993')));
  assert.deepEqual(f.messages[0].typedParams, [{ type: 6, value: '9007199254740993' }]);
  const g = fixture();
  // 4 of 8 bytes would be a complete BRProject D (brproject-packets.test.js)
  g.game._onPacket(packet(0x64, dwords(1, 1), dwords(6), Buffer.from([0xd2, 0x04])));
  assert.equal(g.errors.length, 1); assert.deepEqual(g.messages, []);
});

test('StartRotating 0x62 and FinishRotating 0x63 become rotation ops', () => {
  const f = fixture();
  f.game._onPacket(packet(0x62, dwords(268437000, 32768, 1, 65535)));
  f.game._onPacket(packet(0x63, dwords(268437000, 16384, 65535, 0)));
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, [
    { op: 'startRotating', id: 268437000, heading: 32768, side: 1, speed: 65535 },
    { op: 'finishRotating', id: 268437000, heading: 16384, speed: 65535 },
  ]);
});

test('TargetSelected 0x29 becomes targetSelected with the selector position', () => {
  const f = fixture();
  f.game._onPacket(packet(0x29, dwords(268437001, 268437002, -71000, 258000, -3100)));
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, [{ op: 'targetSelected', id: 268437001, targetId: 268437002, x: -71000, y: 258000, z: -3100 }]);
});

test('target/attack carry shift and useSkill carries ctrl/shift; non-boolean flags count as false', () => {
  const f = fixture();
  clientOp(f, { op: 'target', id: 77, shift: true });
  clientOp(f, { op: 'attack', id: 77, shift: true });
  clientOp(f, { op: 'attack', id: 77, shift: 1 });
  f.bridge.currentTarget = 77;
  clientOp(f, { op: 'useSkill', skillId: 3, ctrl: true, shift: true });
  clientOp(f, { op: 'useSkill', skillId: 3, ctrl: 'yes' });
  const [action, attack, attackNum, skill, skillBad] = f.sent;
  assert.equal(action[0], 0x04); assert.equal(action[17], 1);
  assert.equal(attack[0], 0x0a); assert.equal(attack[17], 1);
  assert.equal(attackNum[17], 0);
  assert.deepEqual([...skill], [0x2f, 3, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual([...skillBad], [0x2f, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test('cancelTarget emits RequestTargetCanceld 0x37 with H unselect, only in game', () => {
  const f = fixture();
  clientOp(f, { op: 'cancelTarget' });
  clientOp(f, { op: 'cancelTarget', unselect: true });
  assert.deepEqual(f.sent.map(b => [...b]), [[0x37, 0, 0], [0x37, 1, 0]]);
  f.bridge.entered = false;
  clientOp(f, { op: 'cancelTarget' });
  assert.equal(f.sent.length, 2);
});

test('attack op exposes ssGrade from the low nibble of the hit flags', () => {
  const f = fixture();
  f.game.emit('attack', { attackerId: 1, x: 0, y: 0, z: 0,
    hits: [{ targetId: 2, damage: 50, flags: 0x10 | 0x20 | 3 }] });
  const atk = f.messages.find(m => m.op === 'attack');
  assert.equal(atk.soulshot, true); assert.equal(atk.critical, true); assert.equal(atk.ssGrade, 3);
});

test('SetupGauge 0x6d matches server D color, D time, D time', () => {
  const f = fixture();
  f.game._onPacket(packet(0x6d, dwords(0, 1500, 1500)));
  assert.deepEqual(f.messages, [{ op: 'gauge', color: 'blue', time: 1500, maxTime: 1500 }]);
});
