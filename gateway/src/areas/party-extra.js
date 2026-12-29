'use strict';
// party positions, radar marks, party matching and command channel
// Contract: ./index.js

const { PacketWriter } = require('../l2io.js');

const NAME_MAX = 16;
const TITLE_MAX = 64;
// RequestUserCommand ids (BRProject handler/usercommandhandlers)
const CMD_CC_DISBAND = 93;
const CMD_CC_LEAVE = 96;
const CMD_CC_LIST = 97;

// index.js requires this file while it is still loading, so its helpers are looked up late.
const int = (v, min, max) => require('./index.js').int(v, min, max);
const name = v => {
  const s = require('./index.js').text(v, NAME_MAX);
  if (!s.trim()) throw new RangeError('empty name');
  return s;
};

// A count the packet cannot possibly hold means the layout is wrong.
function list(r, minBytes, entry) {
  const count = r.readD();
  if (count < 0 || count * minBytes > r.remaining()) throw new RangeError(`bad count ${count}`);
  return Array.from({ length: count }, () => entry(r));
}

const roomMember = r => ({
  id: r.readD(), name: r.readS(), classId: r.readD(), level: r.readD(), location: r.readD(), status: r.readD(),
});

const receive = {
  0xa7: r => ({ op: 'partyPositions', list: list(r, 16, () => ({ id: r.readD(), x: r.readD(), y: r.readD(), z: r.readD() })) }),
  0xeb: r => ({ op: 'radarControl', show: r.readD(), type: r.readD(), x: r.readD(), y: r.readD(), z: r.readD() }),
  0x96: r => {
    r.readD();   // 0 when the list is empty
    return {
      op: 'partyRooms',
      rooms: list(r, 28, () => ({
        id: r.readD(), title: r.readS(), location: r.readD(), minLvl: r.readD(), maxLvl: r.readD(),
        members: r.readD(), maxMembers: r.readD(), leader: r.readS(),
      })),
    };
  },
  0x97: r => ({
    op: 'partyRoom', id: r.readD(), maxMembers: r.readD(), minLvl: r.readD(), maxLvl: r.readD(),
    loot: r.readD(), location: r.readD(), title: r.readS(),
  }),
};

const receiveEx = {
  0x0e: r => ({ op: 'partyRoomMembers', mode: r.readD(), members: list(r, 22, roomMember) }),
  0x0f: () => ({ op: 'partyRoomClosed' }),
  0x10: r => ({ op: 'partyRoomMember', mode: r.readD(), member: roomMember(r) }),
  0x25: () => ({ op: 'ccOpen' }),
  0x26: () => ({ op: 'ccClose' }),
  0x27: r => ({ op: 'ccAsk', from: r.readS() }),
  0x30: r => {
    const leader = r.readS();
    r.readD();   // always 0
    const members = r.readD();
    return { op: 'ccInfo', leader, members, parties: list(r, 10, () => ({ leader: r.readS(), leaderId: r.readD(), members: r.readD() })) };
  },
  0x34: r => ({ op: 'partyRoomAsk', from: r.readS() }),
  0x35: r => {
    r.readD();   // mode, echo of the request
    return { op: 'partyWaiting', players: list(r, 10, () => ({ name: r.readS(), classId: r.readD(), level: r.readD() })) };
  },
  0x4a: r => ({ op: 'ccPartyMembers', members: list(r, 10, () => ({ name: r.readS(), id: r.readD(), classId: r.readD() })) }),
  0x5a: r => ({ op: 'ccPartyUpdate', leader: r.readS(), leaderId: r.readD(), members: r.readD(), mode: r.readD() }),
};

const packet = (opcode, ...ds) => {
  const w = new PacketWriter().writeC(opcode);
  for (const v of ds) w.writeD(v);
  return w;
};
const ex = (sub, ...ds) => {
  const w = new PacketWriter().writeC(0xd0).writeH(sub);
  for (const v of ds) w.writeD(v);
  return w;
};

// bbs region: -1 every region, -2 the player's own; level mode: 0 rooms that accept my level, 1 all
const region = msg => [int(msg.location, -2, 100), msg.allLevels ? 1 : 0];
const roomId = v => int(v, 1, 0x7fffffff);
const levels = msg => {
  const min = int(msg.minLvl, 1, 80);
  return [min, int(msg.maxLvl, min, 80)];
};

const requests = {
  partyRoomList: (msg, ctx) => ctx.send(packet(0x6f, 0, ...region(msg))),
  partyRoomSave: (msg, ctx) => {
    const title = require('./index.js').text(msg.title, TITLE_MAX).trim();
    if (!title) throw new RangeError('empty title');
    ctx.send(packet(0x70, int(msg.roomId, 0, 0x7fffffff), int(msg.maxMembers, 2, 12), ...levels(msg), int(msg.loot, 0, 4))
      .writeS(title));
  },
  partyRoomJoin: (msg, ctx) => ctx.send(packet(0x71, msg.roomId === -1 ? -1 : roomId(msg.roomId), ...region(msg))),
  partyRoomKick: (msg, ctx) => ctx.send(ex(0x01, roomId(msg.id))),
  partyRoomClose: (msg, ctx) => ctx.send(ex(0x02, roomId(msg.roomId), 0)),
  partyRoomLeave: (msg, ctx) => ctx.send(ex(0x03, roomId(msg.roomId), 0)),
  partyRoomInvite: (msg, ctx) => ctx.send(ex(0x14).writeS(name(msg.name))),
  partyRoomAnswer: (msg, ctx) => ctx.send(ex(0x15, msg.accept === true ? 1 : 0)),
  partyWaitingList: (msg, ctx) => ctx.send(ex(0x16, 1, ...levels(msg), 1)),
  partyWaitingExit: (msg, ctx) => ctx.send(ex(0x17)),
  ccAnswer: (msg, ctx) => ctx.send(ex(0x0e, msg.accept === true ? 1 : 0)),
  ccOust: (msg, ctx) => ctx.send(ex(0x0f).writeS(name(msg.name))),
  ccShowParty: (msg, ctx) => ctx.send(ex(0x26, roomId(msg.leaderId))),
  ccRefresh: (msg, ctx) => ctx.send(packet(0xaa, CMD_CC_LIST)),
  ccLeave: (msg, ctx) => ctx.send(packet(0xaa, CMD_CC_LEAVE)),
  ccDisband: (msg, ctx) => ctx.send(packet(0xaa, CMD_CC_DISBAND)),
};

module.exports = { receive, receiveEx, requests };
