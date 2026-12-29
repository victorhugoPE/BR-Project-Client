'use strict';
// observer, olympiad, heroes, seven signs, race, bosses and cursed weapons (contract: ./index.js)
const { PacketWriter } = require('../l2io.js');

const HERO_WORDS_MAX = 300; // RequestWriteHeroWords.java

const list = (count, item) => Array.from({ length: count }, item);
const ex = sub => new PacketWriter().writeC(0xd0).writeH(sub);
// index.js loads this file, so its validators can only be required at call time
const check = () => require('./index.js');

const loc = r => ({ x: r.readD(), y: r.readD(), z: r.readD() });
const cabalScore = r => ({ stone: r.readD(), festival: r.readD(), total: r.readD(), percent: r.readC() });
const festivalSide = r => {
  const score = r.readD();
  return { score, members: list(r.readC(), () => r.readS()).filter(Boolean) };
};

const SSQ_PAGES = {
  1: r => {
    const cycle = r.readD();
    r.readD(); r.readD(); // two SystemMessage ids that only restate the period
    return { cycle, cabal: r.readC(), seal: r.readC(), stones: r.readD(), adena: r.readD(), dusk: cabalScore(r), dawn: cabalScore(r) };
  },
  2: r => {
    r.readH();
    return { festivals: list(r.readC(), () => ({ id: r.readC(), maxScore: r.readD(), dusk: festivalSide(r), dawn: festivalSide(r) })) };
  },
  3: r => ({
    keepPercent: r.readC(), claimPercent: r.readC(),
    seals: list(r.readC(), () => ({ seal: r.readC(), owner: r.readC(), dusk: r.readC(), dawn: r.readC() })),
  }),
  4: r => ({
    winner: r.readC(),
    seals: list(r.readC(), () => {
      const seal = { owner: r.readC(), predicted: r.readC(), msgId: r.readH() };
      r.readH();
      return seal;
    }),
  }),
};

function runner(r) {
  const id = r.readD(), npcId = r.readD() - 1000000;
  for (let i = 0; i < 6; i++) r.readD(); // start and finish points on the track
  r.readF(); r.readF(); r.readD();       // collision size
  const speeds = list(20, () => r.readC());
  r.readD();
  return { id, npcId, speeds };
}

module.exports = {
  receive: {
    0xdf: r => ({ op: 'observerStart', ...loc(r), yaw: r.readD(), pitch: r.readD() }),
    0xe0: r => ({ op: 'observerEnd', ...loc(r) }),
    0xf5: r => {
      const page = r.readC(), period = r.readC();
      return SSQ_PAGES[page] ? { op: 'ssqStatus', page, period, ...SSQ_PAGES[page](r) } : null;
    },
    0xdd: r => ({ op: 'monRace', code1: r.readD(), code2: r.readD(), runners: list(r.readD(), () => runner(r)) }),
  },
  receiveEx: {
    0x29: r => ({ op: 'olyUser', side: r.readC(), id: r.readD(), name: r.readS(), classId: r.readD(),
      hp: r.readD(), maxHp: r.readD(), cp: r.readD(), maxCp: r.readD() }),
    0x2a: r => ({ op: 'olyBuffs', id: r.readD(), effects: list(r.readD(), () => ({ skillId: r.readD(), level: r.readH(), duration: r.readD() })) }),
    0x2b: r => ({ op: 'olyMode', mode: r.readC() }),
    0x2c: () => ({ op: 'olyEnd' }),
    0x23: r => ({ op: 'heroList', heroes: list(r.readD(), () => ({ name: r.readS(), classId: r.readD(), clan: r.readS(),
      clanCrest: r.readD(), ally: r.readS(), allyCrest: r.readD(), count: r.readD() })) }),
    0x33: r => {
      const rank = r.readD(), points = r.readD(), count = r.readD();
      const bosses = list(count, () => {
        const boss = { npcId: r.readD(), points: r.readD() };
        r.readD();
        return boss;
      });
      // without a record the server writes four zeros instead of an empty count
      if (!count && r.remaining() >= 12) { r.readD(); r.readD(); r.readD(); }
      return { op: 'bossRecord', rank, points, bosses };
    },
    0x45: r => ({ op: 'cursedList', ids: list(r.readD(), () => r.readD()) }),
    0x46: r => {
      const count = r.readD();
      if (!count) r.readD();
      return { op: 'cursedLoc', weapons: list(count, () => ({ id: r.readD(), active: r.readD() === 1, ...loc(r) })) };
    },
  },
  requests: {
    observerReturn: (msg, ctx) => ctx.send(new PacketWriter().writeC(0xb8)),
    olyObserverEnd: (msg, ctx) => ctx.send(ex(0x12)),
    olyMatchList: (msg, ctx) => ctx.send(ex(0x13)),
    heroWords: (msg, ctx) => ctx.send(ex(0x0c).writeS(check().text(msg.text, HERO_WORDS_MAX))),
    ssqStatus: (msg, ctx) => ctx.send(new PacketWriter().writeC(0xc7).writeC(check().int(msg.page, 1, 4))),
    bossRecord: (msg, ctx) => ctx.send(ex(0x18).writeD(0)), // the server ignores the boss id
    cursedList: (msg, ctx) => ctx.send(ex(0x22)),
    cursedLoc: (msg, ctx) => ctx.send(ex(0x23)),
  },
};
