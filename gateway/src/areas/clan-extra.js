'use strict';
// alliance, wars, crests, titles, ranks and clan skills
// Contract: ./index.js
const { PacketWriter } = require('../l2io.js');

// index.js requires this file, so its validators are read at call time.
const check = () => require('./index.js');
const int = (v, min, max) => check().int(v, min, max);
const name = v => {
  const s = check().text(v, 16);
  if (!s) throw new RangeError('empty name');
  return s;
};
// academy, royal guards and knights (Clan.SUBUNIT_*); 0 is the main clan
const UNITS = [-1, 0, 100, 200, 1001, 1002, 2001, 2002];
const unit = v => {
  if (!UNITS.includes(v)) throw new RangeError('unknown unit');
  return v;
};
// CrestType sizes; '' deletes the crest
function crest(data, size) {
  if (typeof data !== 'string' || data.length > 4000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new RangeError('bad crest');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length !== 0 && bytes.length !== size) throw new RangeError(`crest must have ${size} bytes`);
  return bytes;
}

const writer = (op, sub) => {
  const w = new PacketWriter().writeC(op);
  if (sub !== undefined) w.writeH(sub);
  return w;
};
const id = r => r.readD();
const bytes = (r, length) => (length > 0 ? r.readB(length).toString('base64') : null);
const rows = (r, one) => Array.from({ length: Math.min(r.readD(), Math.floor(r.remaining() / 2)) }, one);

// opcode + a name
const byName = (op, field) => (msg, ctx) => ctx.send(writer(op).writeS(name(msg[field])));
const bare = (op, sub) => (msg, ctx) => ctx.send(writer(op, sub));
const byId = (op, sub) => (msg, ctx) => ctx.send(writer(op, sub).writeD(int(msg.id, 1, 0x7fffffff)));
const upload = (op, sub, size) => (msg, ctx) => {
  const data = crest(msg.data, size);
  ctx.send(writer(op, sub).writeD(data.length).writeB(data));
};

module.exports = {
  receive: {
    // TitleUpdate: D objectId, S title
    0xcc: r => ({ op: 'titleUpdate', id: id(r), title: r.readS() }),
    0x30: r => ({ op: 'clanRankPrivs', rank: r.readD(), action: r.readD(), privs: r.readD() }),
    0xa8: r => {
      const fromId = r.readD(), allyName = r.readS();
      r.readS();
      return { op: 'allyAsk', fromId, allyName, from: r.readS() };
    },
    0xae: r => { const crestId = r.readD(); return { op: 'allyCrest', id: crestId, data: bytes(r, r.readD()) }; },
    0xb4: r => {
      const head = { op: 'allianceInfo', name: r.readS(), total: r.readD(), online: r.readD(), leaderClan: r.readS(), leader: r.readS() };
      head.clans = rows(r, () => {
        const clanName = r.readS();
        r.readD();
        return { name: clanName, level: r.readD(), leader: r.readS(), total: r.readD(), online: r.readD() };
      });
      return head;
    },
  },
  receiveEx: {
    0x28: r => { r.readD(); const crestId = r.readD(); return { op: 'largeCrest', id: crestId, data: bytes(r, r.readD()) }; },
    0x39: r => ({ op: 'clanSkills', skills: rows(r, () => ({ id: r.readD(), level: r.readD() })) }),
    0x3a: r => ({ op: 'clanSkillAdd', id: r.readD(), level: r.readD() }),
    0x3b: r => ({ op: 'clanRanks', ranks: rows(r, () => ({ grade: r.readD(), count: r.readD() })) }),
    0x3c: r => ({ op: 'clanMemberPower', grade: r.readD(), name: r.readS(), privs: r.readD() }),
    0x3d: r => ({ op: 'clanMemberInfo', unit: r.readD(), name: r.readS(), title: r.readS(), grade: r.readD(), unitName: r.readS(), sponsor: r.readS() }),
    0x3e: r => {
      const tab = r.readD(), page = r.readD(), names = [];
      r.readD(); // count: wrong on some attacker pages (PledgeReceiveWarList), so read to the end
      while (r.remaining() > 0) { names.push(r.readS()); r.readD(); r.readD(); }
      return { op: 'clanWars', tab, page, names };
    },
    0x3f: r => { r.readD(); return { op: 'clanUnitCreated', id: r.readD(), name: r.readS(), leader: r.readS() }; },
  },
  requests: {
    allyInvite(msg, ctx) {
      const target = name(msg.name);
      for (const [objectId, playerName] of ctx.bridge.playersByName) {
        if (playerName === target) return ctx.send(writer(0x82).writeD(objectId));
      }
      ctx.log('no visible player for alliance invite');
    },
    allyAnswer: (msg, ctx) => ctx.send(writer(0x83).writeD(int(msg.accept, 0, 1))),
    allyLeave: bare(0x84),
    allyKick: byName(0x85, 'clan'),
    allyDissolve: bare(0x86),
    allyInfo: bare(0x8e),
    allyCrestSet: upload(0x87, undefined, 192),
    allyCrestRequest: byId(0x88),
    warDeclare: byName(0x4d, 'clan'),
    warStop: byName(0x4f, 'clan'),
    warSurrender: byName(0x51, 'clan'),
    warSurrenderSelf: byName(0x69, 'clan'),
    warList: (msg, ctx) => ctx.send(writer(0xd0, 0x1e).writeD(int(msg.page, 0, 100)).writeD(int(msg.tab, 0, 1))),
    clanCrestSet: upload(0x53, undefined, 256),
    largeCrestSet: upload(0xd0, 0x11, 2176),
    largeCrestRequest: byId(0xd0, 0x10),
    clanTitle: (msg, ctx) => ctx.send(writer(0x55).writeS(name(msg.name)).writeS(check().text(msg.title, 16))),
    clanRefresh: bare(0x3c),
    clanRankList: bare(0xd0, 0x1a),
    clanRankView: (msg, ctx) => ctx.send(writer(0xc0).writeD(int(msg.rank, 1, 9)).writeD(1)),
    clanRankSet: (msg, ctx) => ctx.send(writer(0xc0).writeD(int(msg.rank, 1, 9)).writeD(2).writeD(int(msg.privs, 0, 8388606))),
    clanMemberPower: (msg, ctx) => ctx.send(writer(0xd0, 0x1b).writeD(unit(msg.unit)).writeS(name(msg.name))),
    clanMemberGrade: (msg, ctx) => ctx.send(writer(0xd0, 0x1c).writeS(name(msg.name)).writeD(int(msg.grade, 1, 9))),
    clanMemberInfo: (msg, ctx) => ctx.send(writer(0xd0, 0x1d).writeD(unit(msg.unit)).writeS(name(msg.name))),
    clanApprentice: (msg, ctx) => ctx.send(writer(0xd0, 0x19).writeD(int(msg.set, 0, 1)).writeS(name(msg.member)).writeS(name(msg.target))),
    clanSwapUnit: (msg, ctx) => ctx.send(writer(0xd0, 0x24).writeD(1).writeS(name(msg.member)).writeD(unit(msg.unit)).writeS(name(msg.other))),
  },
};
