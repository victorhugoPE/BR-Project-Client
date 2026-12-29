'use strict';
// item enchant, augmentation and skill enchant
// Contract: ./index.js

const { PacketWriter } = require('../l2io.js');
const { SCROLLS, STATS, SKILL_START, SKILLS } = require('./forge-data.js');

const MAX_INT = 0x7fffffff;
const MAX_SKILLS = 1000, MAX_REQUIREMENTS = 16;

// AugmentationData.getAugStatsById: each half of the id is a stat pair, a base stat or a skill.
const STAT_END = 14560, STAT_BLOCK = 3640, STAT_SUBBLOCK = 91, STAT_COUNT = 13;
const BASE_STATS = { 16341: 'STR', 16342: 'CON', 16343: 'INT', 16344: 'MEN' };
const PAIRS = Array.from({ length: STAT_COUNT }, (_, i) => [i, i]);
for (let i = 0; i < STAT_COUNT; i++) for (let j = i + 1; j < STAT_COUNT; j++) PAIRS.push([i, j]);

function augment(stat12, stat34) {
  const stats = [];
  let skill = null;
  for (const id of [stat12, stat34]) {
    if (id >= 1 && id <= STAT_END) {
      const base = id - 1, color = STATS[Math.trunc(base / STAT_BLOCK)];
      const level = Math.trunc((base % STAT_BLOCK) / STAT_SUBBLOCK);
      const [a, b] = PAIRS[(base % STAT_BLOCK) % STAT_SUBBLOCK];
      for (const index of a === b ? [a] : [a, b]) {
        const [stat, solo, combined] = color[index];
        const values = a === b ? solo : combined;
        stats.push({ stat, value: values[level] ?? values.at(-1) });
      }
    } else if (BASE_STATS[id]) stats.push({ stat: BASE_STATS[id], value: 1 });
    else if (SKILLS[id - SKILL_START]) {
      const [skillId, level] = SKILLS[id - SKILL_START];
      skill = { id: skillId, level };
    }
  }
  return { stats, skill };
}

function count(r, max) {
  const n = r.readD();
  if (n < 0 || n > max) throw new RangeError('invalid list length');
  return n;
}

const readQ = r => Number(r.readQ());

// index.js requires this file, so it is only looked up when a request arrives.
const int = (value, max = MAX_INT) => require('./index.js').int(value, 1, max);

function send(ctx, opcode, sub, ...values) {
  const w = new PacketWriter().writeC(opcode);
  if (sub != null) w.writeH(sub);
  for (const v of values) w.writeD(v);
  ctx.send(w);
}

const refine = (sub) => (msg, ctx) => send(ctx, 0xd0, sub,
  int(msg.targetId), int(msg.stoneId), int(msg.gemId), int(msg.count));

module.exports = {
  augment,
  receive: {
    0x6f: r => {
      const scrollItemId = r.readD();
      return { op: 'enchantChoose', scrollItemId, scroll: SCROLLS[scrollItemId] ?? null };
    },
    0x81: r => ({ op: 'enchantResult', result: r.readD() }),
  },
  receiveEx: {
    0x17: r => {
      const skills = [];
      for (let n = count(r, MAX_SKILLS); n > 0; n--)
        skills.push({ id: r.readD(), level: r.readD(), sp: r.readD(), exp: readQ(r) });
      return { op: 'enchantSkillList', skills };
    },
    0x18: r => {
      const msg = { op: 'enchantSkillInfo', id: r.readD(), level: r.readD(), sp: r.readD(), exp: readQ(r), rate: r.readD(), requirements: [] };
      for (let n = count(r, MAX_REQUIREMENTS); n > 0; n--) {
        msg.requirements.push({ type: r.readD(), itemId: r.readD(), count: r.readD() });
        r.readD();
      }
      return msg;
    },
    0x50: () => ({ op: 'variationMakeWnd' }),
    0x51: () => ({ op: 'variationCancelWnd' }),
    0x52: r => {
      const objectId = r.readD();
      r.readD(); r.readD();
      return { op: 'variationTarget', objectId };
    },
    0x53: r => {
      const msg = { op: 'variationStone', objectId: r.readD(), itemId: r.readD(), gemItemId: r.readD(), gemCount: r.readD() };
      r.readD();
      return msg;
    },
    0x54: r => {
      const objectId = r.readD();
      r.readD();
      const amount = r.readD();
      r.readD(); r.readD();
      return { op: 'variationGem', objectId, count: amount };
    },
    0x55: r => {
      const stat12 = r.readD(), stat34 = r.readD(), success = r.readD() === 1;
      return { op: 'variationResult', success, ...augment(stat12, stat34) };
    },
    0x56: r => {
      const objectId = r.readD(), itemId = r.readD(), stat12 = r.readD(), stat34 = r.readD(), price = readQ(r);
      r.readD();
      return { op: 'variationCancelTarget', objectId, itemId, price, ...augment(stat12, stat34) };
    },
    0x57: r => {
      r.readD();
      return { op: 'variationCancelResult', success: r.readD() === 1 };
    },
  },
  requests: {
    enchantItem: (msg, ctx) => send(ctx, 0x58, null, int(msg.objectId)),
    // No item has this id: the server frees activeEnchantItem (else it refuses logout).
    enchantCancel: (msg, ctx) => send(ctx, 0x58, null, -1),
    refineTarget: (msg, ctx) => send(ctx, 0xd0, 0x29, int(msg.objectId)),
    refineStone: (msg, ctx) => send(ctx, 0xd0, 0x2a, int(msg.targetId), int(msg.stoneId)),
    refineGem: refine(0x2b),
    refine: refine(0x2c),
    refineCancelTarget: (msg, ctx) => send(ctx, 0xd0, 0x2d, int(msg.objectId)),
    refineCancel: (msg, ctx) => send(ctx, 0xd0, 0x2e, int(msg.objectId)),
    enchantSkillInfo: (msg, ctx) => send(ctx, 0xd0, 0x06, int(msg.id, 100000), int(msg.level, 1000)),
    enchantSkill: (msg, ctx) => send(ctx, 0xd0, 0x07, int(msg.id, 100000), int(msg.level, 1000)),
  },
};
