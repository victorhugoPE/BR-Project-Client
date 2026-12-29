'use strict';
// pet and summon: body, status, inventory, orders and party buffs
// Contract: ./index.js
// The owner gets PetInfo (never NpcInfo) for his own summon, so PetInfo also
// builds the body: the same `addNpc` the browser gets for everyone else.

const { PacketWriter } = require('../l2io.js');
const { npcName } = require('../npcnames.js');

const MAX_D = 0x7fffffff;
// index.js requires this file while loading: ask for its helpers at call time.
const checks = () => require('./index.js');
const q = (r) => Number(r.readQ());

function petInfo(r, ctx) {
  const summonType = r.readD();
  const id = r.readD();
  const npcId = r.readD() - 1000000;
  r.readD(); // 0
  const x = r.readD(), y = r.readD(), z = r.readD(), heading = r.readD();
  r.readD(); // 0
  const mAtkSpd = r.readD(), pAtkSpd = r.readD();
  const runSpeed = r.readD(), walkSpeed = r.readD();
  for (let i = 0; i < 6; i++) r.readD(); // swim / fly speeds
  const speedMul = r.readF(), atkSpdMul = r.readF(), collisionRadius = r.readF(), collisionHeight = r.readF();
  const rhand = r.readD(), chest = r.readD(), lhand = r.readD();
  r.readC(); // has owner
  const running = r.readC(), combat = r.readC(), dead = r.readC() !== 0, summonAnimationRaw = r.readC();
  const name = r.readS(), title = r.readS();
  r.readD(); // 1
  const pvpFlag = r.readD(), karma = r.readD(), fed = r.readD(), maxFed = r.readD();
  const hp = r.readD(), maxHp = r.readD(), mp = r.readD(), maxMp = r.readD(), sp = r.readD(), level = r.readD();
  const exp = q(r), expThisLevel = q(r), expNextLevel = q(r);
  const weight = r.readD(), maxWeight = r.readD();
  const pAtk = r.readD(), pDef = r.readD(), mAtk = r.readD(), mDef = r.readD();
  const accuracy = r.readD(), evasion = r.readD(), critical = r.readD(), speed = r.readD();
  const atkSpeed = r.readD(), castSpeed = r.readD();
  const abnormal = r.readD() >>> 0;
  const mountable = r.readH() !== 0;
  r.readC(); r.readH(); r.readC(); // move type, 0, team
  const ssPerHit = r.readD(), spsPerHit = r.readD();

  // The bridge must know the object, or targeting it would ask for a RequestReload.
  ctx.bridge.knownObjects.add(id);
  ctx.bridge.telemetry.added(id);
  ctx.bridge.atkById.set(id, { kind: 'summon', pAtkSpd, rhand });
  // The server states the pet's level before placing it: no body at the map origin.
  if (!x && !y) return null;
  return [{
    op: 'addNpc', id, npcId, isAttackable: 0, name: name || npcName(npcId), level,
    x, y, z, heading, runSpeed, walkSpeed, speedMul, running, waitType: 1, combat, summonAnimationRaw,
    abnormal, pAtkSpd, mAtkSpd, atkSpdMul, collisionRadius, collisionHeight, dead, rhand, chest, lhand,
    ...(title ? { npcTitle: title } : {}), summon: true,
  }, {
    op: 'petInfo', id, summonType, npcId, name, title, pvpFlag, karma, fed, maxFed, hp, maxHp, mp, maxMp, sp, level,
    exp, expThisLevel, expNextLevel, weight, maxWeight, pAtk, pDef, mAtk, mDef, accuracy, evasion, critical, speed,
    pAtkSpd: atkSpeed, mAtkSpd: castSpeed, mountable, ssPerHit, spsPerHit, dead,
  }];
}

function petStatus(r) {
  const summonType = r.readD(), id = r.readD();
  r.readD(); r.readD(); r.readD(); // position: the movement packets own it
  r.readS(); // title
  const fed = r.readD(), maxFed = r.readD(), hp = r.readD(), maxHp = r.readD();
  const mp = r.readD(), maxMp = r.readD(), level = r.readD();
  return { op: 'petStatus', id, summonType, fed, maxFed, hp, maxHp, mp, maxMp, level,
    exp: q(r), expThisLevel: q(r), expNextLevel: q(r) };
}

function petItem(r) {
  r.readH(); // type1
  const objectId = r.readD(), itemId = r.readD(), count = r.readD();
  const type2 = r.readH();
  r.readH(); // custom type 1
  const equipped = r.readH() !== 0;
  const slot = r.readD(), enchant = r.readH();
  r.readH(); // custom type 2
  return { objectId, itemId, count, type2, equipped, slot, enchant };
}

function list(r, read) {
  const out = [];
  for (let n = r.readH(); n > 0; n--) out.push(read(r));
  return out;
}

function petDelete(r, ctx) {
  const summonType = r.readD(), id = r.readD();
  ctx.bridge.knownObjects.delete(id);
  ctx.bridge.telemetry.removed(id);
  ctx.bridge.atkById.delete(id);
  return [{ op: 'petDelete', id, summonType }, { op: 'remove', id }];
}

// type: 0 party member, 1 pet, 2 servitor (PartySpelled.java)
function partySpelled(r) {
  const type = r.readD(), id = r.readD();
  const effects = [];
  for (let n = r.readD(); n > 0; n--) effects.push({ skillId: r.readD(), level: r.readH(), duration: r.readD() });
  return { op: 'spelled', type, id, effects };
}

function send(ctx, opcode, ...values) {
  const w = new PacketWriter().writeC(opcode);
  for (const v of values) w.writeD(v);
  ctx.send(w);
}

const objectId = (msg) => checks().int(msg.objectId, 1, MAX_D);
const count = (msg) => checks().int(msg.count, 1, MAX_D);

module.exports = {
  receive: {
    0xb0: (r) => ({ op: 'petStatusShow', summonType: r.readD() }),
    0xb1: petInfo,
    0xb2: (r) => ({ op: 'petItems', items: list(r, petItem) }),
    0xb3: (r) => ({ op: 'petItemsUpdate', changes: list(r, () => ({ state: r.readH(), ...petItem(r) })) }),
    0xb5: petStatus,
    0xb6: petDelete,
    0xd1: (r) => ({ op: 'petTime', maxTime: r.readD(), remaining: r.readD() }),
    0xee: partySpelled,
  },
  receiveEx: {},
  requests: {
    petName(msg, ctx) {
      const name = checks().text(msg.name, 16);
      if (!name) throw new RangeError('empty name');
      ctx.send(new PacketWriter().writeC(0x89).writeS(name));
    },
    petUseItem: (msg, ctx) => send(ctx, 0x8a, objectId(msg)),
    petGiveItem: (msg, ctx) => send(ctx, 0x8b, objectId(msg), count(msg)),
    petTakeItem: (msg, ctx) => send(ctx, 0x8c, objectId(msg), count(msg), 0),
  },
};
