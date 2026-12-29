'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

const FORMATS = {
  user: 'dddddSddddQddddddddddddddddddddddddddddddddddddddddddddddddhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhddddddddddddddddddddffffddddSdddddcccddh',
  char: 'dddddSdddddddddddddddhhhhhhhhhhhhhhhhhhhhhhhhddddddddddddddffffdddSdddddccccccch',
};
const WIDTHS = { d: 4, h: 2, c: 1, Q: 8, f: 8 };

function packet(kind, abnormal) {
  const parts = [Buffer.from([kind === 'user' ? 4 : 3])];
  [...FORMATS[kind]].forEach((type, index) => {
    const bytes = type === 'S' ? Buffer.from('\0', 'utf16le') : Buffer.alloc(WIDTHS[type]);
    if (type === 'd' && index === 4) bytes.writeInt32LE(91);
    if (type === 'f') bytes.writeDoubleLE(1);
    parts.push(bytes);
  });
  const tail = Buffer.alloc(128);      // after the cubic count: C party room, D abnormal
  tail.writeUInt32LE(abnormal, 1);
  return Buffer.concat([...parts, tail]);
}

function npcInfo(abnormal) {
  const w = new PacketWriter().writeC(0x16).writeD(500).writeD(1020001).writeD(1);
  for (let i = 0; i < 5; i++) w.writeD(0);                  // x y z heading 0
  for (let i = 0; i < 10; i++) w.writeD(100);               // atk speeds + 8 speeds
  const f = v => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b; };
  const head = w.build();
  const doubles = Buffer.concat([f(1), f(1), f(10), f(20)]);
  const mid = new PacketWriter().writeD(0).writeD(0).writeD(0)
    .writeC(1).writeC(1).writeC(0).writeC(0).writeC(0).build();
  const names = Buffer.from('\0\0', 'utf16le');
  const rest = Buffer.alloc(3 * 4 + 5 * 4 + 2 + 16 + 8);
  rest.writeUInt32LE(abnormal, 12);                         // after summon, pvp, karma
  return Buffer.concat([head, doubles, mid, names, rest]);
}

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  return { game, messages, errors };
}

for (const [kind, op] of [['char', 'addPlayer'], ['user', 'charSheet']]) {
  test(`${op} carries the abnormal effect mask, including zero (clears it)`, () => {
    const f = fixture();
    f.game._onPacket(packet(kind, 0x80000240));
    f.game._onPacket(packet(kind, 0));
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.messages.filter(m => m.op === op).map(m => m.abnormal), [0x80000240, 0]);
  });
}

test('addNpc carries the abnormal effect mask of NpcInfo', () => {
  const f = fixture();
  f.game._onPacket(npcInfo(0x40));
  f.game._onPacket(npcInfo(0));
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages.filter(m => m.op === 'addNpc').map(m => m.abnormal), [0x40, 0]);
});

test('a shortened NpcInfo (no tail) omits the field instead of claiming zero', () => {
  const f = fixture();
  f.game._onPacket(npcInfo(0x40).subarray(0, -20));
  const add = f.messages.find(m => m.op === 'addNpc');
  assert.ok(add);
  assert.ok(!('abnormal' in add));
});

// Hero byte (CharInfo.java:193 / UserInfo.java:239) drives the original
// LineageEffect.e_u091_aura. Offsets are in the zero tail after the cubics.
for (const [kind, op, at] of [['char', 'addPlayer', 27], ['user', 'charSheet', 43]]) {
  test(`${op} carries the hero flag`, () => {
    const f = fixture();
    const hero = packet(kind, 0);
    hero[hero.length - 128 + at] = 1;
    f.game._onPacket(hero);
    f.game._onPacket(packet(kind, 0));
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.messages.filter(m => m.op === op).map(m => m.hero), [true, false]);
  });
}
