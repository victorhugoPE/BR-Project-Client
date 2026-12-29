'use strict';
// Ride 0x86 plus mountType / mountNpcId / cubics in CharInfo and UserInfo.
// Packets use the same synthetic source-format layout as appearance-packets
// (server CharInfo.java / UserInfo.java / Ride.java); the 128-byte zero tail
// stands in for the fields after the ones under test.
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
const TAIL = 128;

// kind: 'char' | 'user'. Layout from the end: [mountType ... h(cubicCount)] + tail.
function packet(kind, { id = 42, mountType = 0, mountNpcId = 0, cubics = [] } = {}) {
  const format = FORMATS[kind];
  const parts = [Buffer.from([kind === 'user' ? 4 : 3])];
  [...format].forEach((type, index) => {
    const bytes = type === 'S' ? Buffer.from((index === 5 ? 'Rider' : '') + '\0', 'utf16le') : Buffer.alloc(WIDTHS[type]);
    if (type === 'd' && index === 4) bytes.writeInt32LE(id);
    if (type === 'f') bytes.writeDoubleLE(1);
    parts.push(bytes);
  });
  const head = Buffer.concat(parts);                     // ends with the cubic count h
  // CharInfo: ... C mountType, C operateType, H cubics.  UserInfo: C mountType,
  // C operateType, C crystallize, D pk, D pvp, H cubics.
  const mountAt = kind === 'user' ? head.length - 2 - 8 - 3 : head.length - 2 - 2;
  head[mountAt] = mountType;
  head.writeUInt16LE(cubics.length, head.length - 2);
  const cubicBytes = Buffer.alloc(cubics.length * 2);
  cubics.forEach((c, i) => cubicBytes.writeUInt16LE(c, i * 2));
  const tail = Buffer.alloc(TAIL);
  // after cubics: CharInfo C party, D abnormal, C recomLeft, H recomHave, D mountNpc
  //               UserInfo C party, D abnormal, C 0, D clanPriv, H H, D mountNpc
  const npcAt = kind === 'user' ? 1 + 4 + 1 + 4 + 2 + 2 : 1 + 4 + 1 + 2;
  tail.writeInt32LE(mountNpcId ? mountNpcId + 1000000 : 0, npcAt);
  return Buffer.concat([head, cubicBytes, tail]);
}

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', error => errors.push(error));
  return { game, messages, errors, bridgeRef: bridge };
}

test('CharInfo carries mountType, mountNpcId and cubic ids to addPlayer', () => {
  const f = fixture();
  f.game._onPacket(packet('char', { id: 91, mountType: 1, mountNpcId: 12526, cubics: [1, 4, 9] }));
  assert.deepEqual(f.errors, []);
  const add = f.messages.find(m => m.op === 'addPlayer');
  assert.equal(add.mountType, 1); assert.equal(add.mountNpcId, 12526);
  assert.deepEqual(add.cubics, [1, 4, 9]);
});

test('CharInfo without a mount reports mountType 0, npc 0 and no cubics', () => {
  const f = fixture();
  f.game._onPacket(packet('char', { id: 92 }));
  const add = f.messages.find(m => m.op === 'addPlayer');
  assert.equal(add.mountType, 0); assert.equal(add.mountNpcId, 0); assert.deepEqual(add.cubics, []);
});

test('UserInfo carries mount and cubics on enterWorld and charSheet', () => {
  const f = fixture();
  f.game.appearing = () => {};
  f.game.state = 'ENTERING';
  f.messages.length = 0;
  f.bridgeRef.entered = false;
  f.game._onPacket(packet('user', { id: 42, mountType: 2, mountNpcId: 12621, cubics: [2, 3] }));
  assert.deepEqual(f.errors, []);
  const sheet = f.messages.find(m => m.op === 'charSheet');
  assert.equal(sheet.mountType, 2); assert.equal(sheet.mountNpcId, 12621); assert.deepEqual(sheet.cubics, [2, 3]);
  const entry = f.messages.find(m => m.op === 'enterWorld');
  assert.equal(entry.char.mountType, 2); assert.deepEqual(entry.char.cubics, [2, 3]);
});

test('Ride 0x86 forwards mount state with npc id stripped of the 1000000 offset', () => {
  const f = fixture();
  f.game._onPacket(new PacketWriter().writeC(0x86).writeD(500).writeD(1).writeD(1).writeD(1012526)
    .writeD(-80000).writeD(150000).writeD(-3000).build());
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, [{ op: 'ride', id: 500, riding: true, mountType: 1, npcId: 12526,
    x: -80000, y: 150000, z: -3000 }]);
});

test('Ride dismount: isRiding 0 and npc offset only', () => {
  const f = fixture();
  f.game._onPacket(new PacketWriter().writeC(0x86).writeD(500).writeD(0).writeD(0).writeD(1000000)
    .writeD(1).writeD(2).writeD(3).build());
  assert.deepEqual(f.messages, [{ op: 'ride', id: 500, riding: false, mountType: 0, npcId: 0, x: 1, y: 2, z: 3 }]);
});
