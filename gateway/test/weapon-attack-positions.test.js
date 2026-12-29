'use strict';
// Weapon table from a server-format item fixture, Attack (0x05) attacker
// position + attackType forwarding, and MagicSkillUse (0x48) positions.
const path = require('node:path');
process.env.L2_ITEM_XML_DIR = path.join(__dirname, 'fixtures', 'items-type-attr');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const weapontypes = require('../src/weapontypes.js');

function harness() {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1;
  ws.send = raw => messages.push(JSON.parse(raw));
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  bridge.game = game;
  bridge.selfId = -1;
  bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  return { game, bridge, messages };
}

// server s2c/Attack.writeImpl field order.
function attackPacket(attackerId, hits, x, y, z) {
  const w = new PacketWriter().writeC(0x05).writeD(attackerId)
    .writeD(hits[0].targetId).writeD(hits[0].damage).writeC(hits[0].flags || 0)
    .writeD(x).writeD(y).writeD(z).writeH(hits.length - 1);
  for (const h of hits.slice(1)) w.writeD(h.targetId).writeD(h.damage).writeC(h.flags || 0);
  return w.build();
}

test('weapon table loads the server <weapon> schema and maps BOW', () => {
  assert.equal(weapontypes.size(), 3, 'only <weapon> blocks are weapons');
  assert.equal(weapontypes.weaponType(14), 'BOW');
  assert.equal(weapontypes.weaponType(2), 'SWORD');
  assert.equal(weapontypes.weaponType(248), 'DUAL');
  assert.equal(weapontypes.weaponType(57), 'NONE');
  assert.equal(weapontypes.weaponType(0), 'NONE');
});

test('parseItemXml still understands the server schema', () => {
  const xml = '<item id="7" type="Weapon" name="x"><set name="weapon_type" val="BOW"/></item>';
  assert.equal(weapontypes.parseItemXml(xml, new Map()).get(7), 'BOW');
});

test('player bow wielder: attack op carries attackType BOW, bow hitDelay and attacker x/y/z', () => {
  const { game, bridge, messages } = harness();
  bridge.atkById.set(777, { kind: 'player', pAtkSpd: 500, rhand: 14 });
  game._onPacket(attackPacket(777, [{ targetId: 4242, damage: 55 }], 1000, -2000, -3100));
  const atk = messages.filter(m => m.op === 'attack');
  assert.equal(atk.length, 1);
  assert.equal(atk[0].attackType, 'BOW');
  assert.equal(atk[0].hitDelay, 1000); // BOW: timeAtk = 500000 / 500
  assert.deepEqual([atk[0].x, atk[0].y, atk[0].z], [1000, -2000, -3100]);
});

test('NPC archer: rhand from NpcInfo resolves BOW for its attack op', () => {
  const { game, messages } = harness();
  game.emit('npcInfo', {
    id: 5151, npcId: 20001, name: 'Archer', title: '', x: 0, y: 0, z: 0, heading: 0,
    runSpeed: 120, walkSpeed: 80, speedMul: 1, pAtkSpd: 250, mAtkSpd: 300, atkSpdMul: 1,
    collisionRadius: 9, collisionHeight: 22, dead: 0, isAttackable: 1, rhand: 14,
  });
  game._onPacket(attackPacket(5151, [{ targetId: -1, damage: 9 }], 11, 22, 33));
  const atk = messages.filter(m => m.op === 'attack').at(-1);
  assert.equal(atk.attackType, 'BOW');
  assert.equal(atk.hitDelay, 2300); // NPC: 500000 / 250 + 300
  assert.deepEqual([atk.x, atk.y, atk.z], [11, 22, 33]);
});

test('multi-hit Attack forwards every hit with the shared attacker position', () => {
  const { game, bridge, messages } = harness();
  bridge.atkById.set(778, { pAtkSpd: 400, rhand: 248 });
  game._onPacket(attackPacket(778, [{ targetId: 1, damage: 10 }, { targetId: 2, damage: 20, flags: 0x20 }], 5, 6, 7));
  const atk = messages.filter(m => m.op === 'attack');
  assert.equal(atk.length, 2);
  assert.deepEqual(atk.map(a => [a.targetId, a.damage, a.hitIndex, a.x, a.y, a.z, a.attackType]),
    [[1, 10, 0, 5, 6, 7, 'DUAL'], [2, 20, 1, 5, 6, 7, 'DUAL']]);
  assert.equal(atk[1].critical, true);
});

test('skillCast carries caster and target positions from MagicSkillUse', () => {
  const { game, messages } = harness();
  // server s2c/MagicSkillUse.writeImpl field order.
  game._onPacket(new PacketWriter().writeC(0x48)
    .writeD(900).writeD(901).writeD(1177).writeD(3).writeD(1800).writeD(6000)
    .writeD(100).writeD(200).writeD(-300).writeD(0)
    .writeD(400).writeD(500).writeD(-600).build());
  const cast = messages.find(m => m.op === 'skillCast');
  assert.ok(cast);
  assert.deepEqual(cast, {
    op: 'skillCast', casterId: 900, targetId: 901, skillId: 1177, level: 3,
    hitTime: 1800, reuse: 6000,
    casterX: 100, casterY: 200, casterZ: -300, targetX: 400, targetY: 500, targetZ: -600,
  });
});

test('MagicSkillLaunched forwards every target of any caster', () => {
  const { game, messages } = harness();
  game._onPacket(new PacketWriter().writeC(0x76)
    .writeD(12345).writeD(1177).writeD(3).writeD(2).writeD(7).writeD(8).build());
  const launches = messages.filter(m => m.op === 'skillLaunch');
  assert.deepEqual(launches.map(l => [l.casterId, l.targetId]), [[12345, 7], [12345, 8]]);
});

test('MoveToPawn forwards the distance field', () => {
  const { game, messages } = harness();
  game._onPacket(new PacketWriter().writeC(0x60)
    .writeD(55).writeD(66).writeD(40).writeD(1).writeD(2).writeD(3).build());
  const m = messages.find(x => x.op === 'moveToPawn');
  assert.equal(m.distance, 40);
  assert.deepEqual([m.id, m.targetId, m.x, m.y, m.z], [55, 66, 1, 2, 3]);
});

test('MagicSkillLaunched with zero targets (server: no trailing DWORD) still emits', () => {
  const { game, messages } = harness();
  game._onPacket(new PacketWriter().writeC(0x76).writeD(1).writeD(2).writeD(3).writeD(0).build());
  const l = messages.filter(m => m.op === 'skillLaunch');
  assert.deepEqual(l.map(x => [x.casterId, x.targetId, x.skillId]), [[1, 0, 2]]);
});
