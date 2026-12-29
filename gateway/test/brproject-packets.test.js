'use strict';
// Server packets that differ between BRProject (ext/mods/gameserver/network/serverpackets)
// and server (l2/gameserver/network/l2/s2c). Bytes follow each server's writeImpl.
// The gateway tells them apart by the packet itself, with no configuration.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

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

// opcode + a run of D fields
function packet(opcode, ...values) {
  const w = new PacketWriter().writeC(opcode);
  for (const v of values) w.writeD(v);
  return w.build();
}

function send(bytes) {
  const f = fixture();
  f.game._onPacket(bytes);
  assert.deepEqual(f.errors, []);
  return f.messages;
}

// ---- SystemMessage 0x64: type 6 is D on BRProject, Q on server ----

const params = bytes => send(bytes)[0].typedParams.map(p => [p.type, p.value]);

test('SystemMessage: BRProject item number (type 6, 4 bytes)', () => {
  assert.deepEqual(params(packet(0x64, 28, 1, 6, 500)), [[6, 500]]);
  assert.deepEqual(params(packet(0x64, 29, 2, 3, 57, 6, -5)), [[3, 57], [6, -5]]);
  assert.deepEqual(params(packet(0x64, 29, 3, 6, 3, 7, -100, 200, -300, 4, 226, 2)),
    [[6, 3], [7, [-100, 200, -300]], [4, { id: 226, level: 2 }]]);
});

test('SystemMessage: BRProject bytes that also close as a Q are still read as D', () => {
  // As Q: value = 100 + (1 << 32), then a payload-less type 12 closes the packet.
  assert.deepEqual(params(packet(0x64, 29, 2, 6, 100, 1, 12)), [[6, 100], [1, 12]]);
});

test('SystemMessage: server long (type 6, 8 bytes) keeps working', () => {
  assert.deepEqual(params(packet(0x64, 28, 1, 6, 500, 0)), [[6, 500]]);
  assert.deepEqual(params(packet(0x64, 36, 2, 6, -5, -1, 1, 7)), [[6, -5], [1, 7]]);
  assert.deepEqual(params(packet(0x64, 28, 1, 6, 705032704, 1)), [[6, 5000000000]]);
});

// ---- FlyToLocation: 0xC5 on BRProject, 0xD4 on server; 0xD4 is also Dice on both ----

test('FlyToLocation: BRProject 0xC5', () => {
  assert.deepEqual(send(packet(0xc5, 500, 10, -20, 30, -40, 50, -60, 3)),
    [{ op: 'flyTo', id: 500, tx: 10, ty: -20, tz: 30, x: -40, y: 50, z: -60, flyType: 3 }]);
});

test('Dice (0xD4, six D on both servers) is not read as a FlyToLocation', () => {
  assert.deepEqual(send(packet(0xd4, 500, 4625, 3, 10, 20, 30)).map(m => m.op), ['dice']);
});

// ---- StopRotation 0x63: last field D (server) or C (BRProject StopRotation.java) ----

test('FinishRotating: 4-byte and 1-byte tails', () => {
  const expected = [{ op: 'finishRotating', id: 500, heading: 49152, speed: 65535 }];
  assert.deepEqual(send(packet(0x63, 500, 49152, 65535, 0)), expected);
  const brp = new PacketWriter().writeC(0x63).writeD(500).writeD(49152).writeD(65535).writeC(49152).build();
  assert.deepEqual(send(brp), expected);
});

// ---- Ride 0x86: BRProject stops at the mount id ----

test('Ride: BRProject mount and dismount, without x y z', () => {
  assert.deepEqual(send(packet(0x86, 500, 1, 1, 1012526)),
    [{ op: 'ride', id: 500, riding: true, mountType: 1, npcId: 12526 }]);
  assert.deepEqual(send(packet(0x86, 500, 0, 0, 1000000)),
    [{ op: 'ride', id: 500, riding: false, mountType: 0, npcId: 0 }]);
});

// ---- DoorInfo 0x4C ----

const door = bytes => {
  const [m] = send(bytes);
  return { curHp: m.curHp, maxHp: m.maxHp, showHp: m.showHp, autoAttackable: m.autoAttackable };
};

test('DoorInfo: BRProject writes showHp, 1, closed, maxHp, hp, 0, 0', () => {
  assert.deepEqual(door(packet(0x4c, 900, 19210001, 1, 1, 1, 5000, 1200, 0, 0)),
    { curHp: 1200, maxHp: 5000, showHp: true, autoAttackable: 1 });
  assert.deepEqual(door(packet(0x4c, 900, 19210001, 1, 1, 1, 5000, 5000, 0, 0)),
    { curHp: 5000, maxHp: 5000, showHp: true, autoAttackable: 1 });
  assert.deepEqual(door(packet(0x4c, 900, 19210001, 0, 1, 1, 5000, 5000, 0, 0)),
    { curHp: 5000, maxHp: 5000, showHp: false, autoAttackable: 0 });
});

test('DoorInfo: server writes attackable, 1, closed, hp, maxHp, showHp, damage', () => {
  assert.deepEqual(door(packet(0x4c, 900, 19210001, 1, 1, 1, 1200, 5000, 1, 4)),
    { curHp: 1200, maxHp: 5000, showHp: true, autoAttackable: 1 });
  assert.deepEqual(door(packet(0x4c, 900, 19210001, 0, 1, 1, 4900, 5000, 0, 0)),
    { curHp: 4900, maxHp: 5000, showHp: false, autoAttackable: 0 });
});

// ---- Monster level in the NpcInfo title ----

function npcInfo(title) {
  const w = new PacketWriter().writeC(0x16).writeD(500).writeD(1020001).writeD(1);
  for (let i = 0; i < 5; i++) w.writeD(0);        // x y z heading 0
  for (let i = 0; i < 10; i++) w.writeD(100);     // atk speeds + 8 speeds
  w.writeF(1).writeF(1).writeF(10).writeF(20);
  w.writeD(0).writeD(0).writeD(0).writeC(1).writeC(1).writeC(0).writeC(0).writeC(0);
  return w.writeS('Gremlin').writeS(title).build();
}

test('NpcInfo: "Lvl N" (BRProject) and "Lv N" (server) both give the level', () => {
  for (const [title, level] of [['Lvl 20 * Scout', 20], ['Lv 20* Scout', 20], ['Lvl 7', 7]]) {
    assert.equal(send(npcInfo(title))[0].level, level);
  }
});

// ---- The rest of the NPC subtitle ----

const { rig } = require('./helpers-bridge.js');

function addNpcFor(title, summon = false) {
  const f = rig();
  f.game.emit('npcInfo', { id: 500, npcId: 20001, isAttackable: 1, name: 'Gremlin', title, level: null,
    ...(summon ? { npcInfoTail: { prefix: [1, 0, 0] } } : {}) });
  return f.messages.find(m => m.op === 'addNpc');
}

test('addNpc carries the subtitle without the level in npcTitle', () => {
  for (const [title, rest] of [['Lvl 80 *', '*'], ['Lvl 80 * Champion', '* Champion'],
    ['Lv 20* Scout', '* Scout'], ['Lvl 7', undefined], ['Gatekeeper', 'Gatekeeper'], ['', undefined]]) {
    const m = addNpcFor(title);
    assert.equal(m.npcTitle, rest, title);
    assert.equal(m.summon, undefined);
  }
});

test('addNpc marks a summon, whose subtitle is the owner', () => {
  const m = addNpcFor('Fulano', true);
  assert.deepEqual([m.npcTitle, m.summon], ['Fulano', true]);
});
