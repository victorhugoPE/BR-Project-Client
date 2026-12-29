'use strict';
// Fishing: ExFishing* (0xFE:13..16) and the championship ranking (D0:1F).
// Casting, pumping and reeling are ordinary skills and go through useSkill.

module.exports = {
  receiveEx: {
    0x13: r => ({ op: 'fishingStart', id: r.readD(), fishType: r.readD(),
      x: r.readD(), y: r.readD(), z: r.readD(), nightLure: r.readC() !== 0, championship: r.readC() !== 0 }),
    0x14: r => ({ op: 'fishingEnd', id: r.readD(), win: r.readC() !== 0 }),
    // mode: 0 = fish resting (pumping works), 1 = fighting (reeling works)
    0x15: r => ({ op: 'fishingCombat', id: r.readD(), time: r.readD(), hp: r.readD(),
      mode: r.readC(), lureType: r.readC(), deceptive: r.readC() !== 0 }),
    // goodUse: 1 worked, 2 fish regained; anim: 0 tick, 1 pumping, 2 reeling
    0x16: r => ({ op: 'fishingHp', id: r.readD(), time: r.readD(), hp: r.readD(), mode: r.readC(),
      goodUse: r.readC(), anim: r.readC(), penalty: r.readD(), deceptive: r.readC() !== 0 }),
  },
  requests: {
    // RequestExFishRanking has no body; the server answers with NpcHtmlMessage.
    fishingRank: (msg, ctx) => {
      const { PacketWriter } = require('../l2io.js');
      ctx.send(new PacketWriter().writeC(0xd0).writeH(0x1f));
    },
  },
};
