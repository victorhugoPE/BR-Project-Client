'use strict';
// penalties, charges, short buff, sit, drop, unequip and other states of players and objects
// Contract: ./index.js. Server: BRProject (network/serverpackets, network/clientpackets).

const { PacketWriter } = require('../l2io.js');

// ChairSit names a static object only; StaticObjectInfo carries no position. These are
// the thrones (type 1) of BRProject game/data/xml/staticObjects.xml.
const THRONES = {
  24180017: [147456, 3272, -42],
  22190010: [83237, 37192, -2286],
  20220010: [22073, 160989, -2686],
  23220010: [117161, 145097, -2559],
  19210010: [-18112, 108761, -2492],
  23250010: [116024, 249768, -782],
  24160024: [147459, -49363, -2132],
  22130016: [77555, -153420, -405],
  20160010: [10128, -49162, -280],
};

const WORLD = 400000, HEIGHT = 32768;
function int(value, min, max) { // index.js requires this file, so no import back
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`integer out of ${min}..${max}`);
  return value;
}
const location = msg => [int(msg.x, -WORLD, WORLD), int(msg.y, -WORLD, WORLD), int(msg.z, -HEIGHT, HEIGHT)];
const packet = (opcode, ...values) => {
  const w = new PacketWriter().writeC(opcode);
  for (const v of values) w.writeD(v);
  return w;
};

module.exports = {
  receive: {
    0x99: r => { // StaticObject, plus the position of a throne: the sit request needs to target it
      const staticId = r.readD(), objId = r.readD(), at = THRONES[staticId];
      return { op: 'staticObject', staticId, objId, ...(at ? { x: at[0], y: at[1], z: at[2] } : {}) };
    },
    0xf3: r => ({ // EtcStatusUpdate
      op: 'etcStatus', charges: r.readD(), weight: r.readD(), blocked: r.readD() !== 0, danger: r.readD() !== 0,
      grade: r.readD() !== 0, courage: r.readD() !== 0, deathPenalty: r.readD(),
    }),
    0xf4: r => ({ op: 'shortBuff', skillId: r.readD(), level: r.readD(), seconds: r.readD() }),
    0xe1: r => { // ChairSit
      const id = r.readD(), staticId = r.readD(), at = THRONES[staticId];
      return { op: 'chairSit', id, staticId, ...(at ? { x: at[0], y: at[1], z: at[2] } : {}) };
    },
    // Dice has six D; FlyToLocation of server shares the opcode with eight and stays with gameclient.
    0xd4: r => (r.remaining() === 24
      ? { op: 'dice', id: r.readD(), itemId: r.readD(), number: r.readD(), x: r.readD(), y: r.readD(), z: r.readD() }
      : false),
    0x8c: (r, ctx) => { // ServerObjectInfo: an NPC that cannot move
      const id = r.readD(), npcId = r.readD() - 1000000, name = r.readS(), isAttackable = r.readD();
      const x = r.readD(), y = r.readD(), z = r.readD(), heading = r.readD();
      const speedMul = r.readF(), atkSpdMul = r.readF(), collisionRadius = r.readF(), collisionHeight = r.readF();
      r.readD(); r.readD(); r.readD(); r.readD(); // hp, maxHp, type, effect: HP comes with StatusUpdate on target
      // Already on screen (a creature slowed to 0): a second NpcInfo would rebuild its state.
      if (ctx.bridge.knownObjects.has(id)) return { op: 'serverObject', id, isAttackable };
      // Same path as NpcInfo, so the bridge tracks the object like any NPC.
      ctx.game.emit('npcInfo', {
        id, npcId, isAttackable, name, title: '', level: null, x, y, z, heading,
        runSpeed: 0, walkSpeed: 0, speedMul, running: 1, waitType: 1, combat: 0, rhand: 0, chest: 0, lhand: 0,
        pAtkSpd: 0, mAtkSpd: 0, atkSpdMul, collisionRadius, collisionHeight, dead: false,
      });
      return null;
    },
  },
  receiveEx: {
    0x01: r => { // ExRegenMax: D 1, D total seconds, D tick seconds, F hp per tick
      r.readD();
      return { op: 'regenMax', seconds: r.readD(), interval: r.readD(), hp: r.readF() };
    },
    0x31: r => ({ op: 'pcCafe', points: r.readD(), modify: r.readD(), period: r.readC(), remaining: r.readD(), type: r.readC() }),
    0x49: r => ({ op: 'itemReuse', itemId: r.readD(), group: r.readD(), remaining: r.readD(), total: r.readD() }),
  },
  requests: {
    changeWait(msg, ctx) {
      // Without a wanted posture (/sit, /stand macros) it toggles, as action 0 does.
      if (msg.stand === undefined) ctx.send(packet(0x45, 0, 0).writeC(0));
      else if (typeof msg.stand === 'boolean') ctx.send(packet(0x1d, msg.stand ? 1 : 0));
      else throw new RangeError('stand must be boolean');
    },
    dropItem(msg, ctx) {
      ctx.send(packet(0x12, int(msg.objectId, 1, 0x7fffffff), int(msg.count, 1, 0x7fffffff), ...location(msg)));
    },
    unequipItem(msg, ctx) {
      ctx.send(packet(0x11, int(msg.slot, 1, 0x7fffffff))); // body part mask, as in ItemList
    },
    requestItemList(msg, ctx) {
      ctx.send(packet(0x0f));
    },
    skillUseGround(msg, ctx) {
      const at = location(msg), skillId = int(msg.skillId, 1, 100000);
      ctx.send(new PacketWriter().writeC(0xd0).writeH(0x2f).writeD(at[0]).writeD(at[1]).writeD(at[2])
        .writeD(skillId).writeD(msg.ctrl ? 1 : 0).writeC(msg.shift ? 1 : 0));
    },
  },
};
