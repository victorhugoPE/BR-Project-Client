'use strict';
// friends, friend messages, block list and macros kept by the server
// Contract: ./index.js

const { PacketWriter } = require('../l2io.js');

const NAME = 16;             // character names
const MESSAGE = 300;         // RequestSendL2FriendSay
const MAX_LINES = 12;        // RequestMakeMacro
const MAX_STORED = 255;      // MacroList: the commands column, "type,d1,d2,cmd;" per line
const BLOCK = 0, UNBLOCK = 1, BLOCK_ALL_OFF = 4;

// index.js loads this file, so its validators are reached only at call time.
const int = (...a) => require('./index.js').int(...a);
const text = (...a) => require('./index.js').text(...a);

function name(value) {
  if (!text(value, NAME)) throw new RangeError('empty name');
  return value;
}

/** A C string packet: fails instead of reading past the end. */
function str(r) {
  let end = r.pos;
  while (end + 1 < r.buf.length && r.buf.readUInt16LE(end) !== 0) end += 2;
  if (end + 1 >= r.buf.length) throw new RangeError('unterminated string');
  return r.readS();
}

// L2FriendSay shares 0xFD with the extension channel (0xFD H sub...), which the
// web client does not use: anything that is not exactly this layout is ignored.
function friendSay(r) {
  try {
    const reason = r.readD();
    if (reason !== 0 && reason !== 620) return null;
    const to = str(r), from = str(r), message = str(r);
    if (r.remaining() !== 0 || !to || !from) return null;
    return { op: 'friendSay', failed: reason !== 0, to, from, text: message };
  } catch { return null; }
}

function friendList(r) {
  const count = r.readD();
  if (count < 0 || count * 14 > r.remaining()) throw new RangeError('invalid FriendList count');
  const friends = [];
  for (let i = 0; i < count; i++) {
    const id = r.readD(), friend = str(r), online = r.readD() !== 0;
    r.readD();   // object id again, only when online
    friends.push({ id, name: friend, online });
  }
  return { op: 'friendList', friends };
}

// One packet per macro: the client gathers `count` of them for each revision.
function macroList(r) {
  const revision = r.readD();
  r.readC();
  const count = r.readC();
  if (!r.readC()) return { op: 'macroList', revision, count, macro: null };
  const macro = { id: r.readD(), name: str(r), desc: str(r), acronym: str(r), icon: r.readC(), commands: [] };
  const lines = r.readC();
  for (let i = 0; i < lines; i++) {
    r.readC();   // line number
    macro.commands.push({ type: r.readC(), d1: r.readD(), d2: r.readC(), cmd: str(r) });
  }
  return { op: 'macroList', revision, count, macro };
}

function macroSave(msg) {
  const id = int(msg.id, 0, 0x7fffffff);
  const title = text(msg.name, 12);
  if (!title.trim()) throw new RangeError('empty macro name');
  const desc = text(msg.desc, 32), acronym = text(msg.acronym, 4), icon = int(msg.icon, 0, 6);
  if (!Array.isArray(msg.commands) || msg.commands.length > MAX_LINES) throw new RangeError('bad macro lines');
  const w = new PacketWriter().writeC(0xc1).writeD(id).writeS(title).writeS(desc).writeS(acronym)
    .writeC(icon).writeC(msg.commands.length);
  let stored = 0;
  msg.commands.forEach((line, i) => {
    const type = int(line?.type, 0, 255), d1 = int(line.d1, -0x80000000, 0x7fffffff), d2 = int(line.d2, 0, 255);
    const cmd = text(line.cmd, MAX_STORED);
    // the server joins and splits the lines on these two
    if (/[,;]/.test(cmd)) throw new RangeError('macro line with , or ;');
    stored += `${type},${d1},${d2}${cmd ? ',' : ''}${cmd};`.length;
    w.writeC(i + 1).writeC(type).writeD(d1).writeC(d2).writeS(cmd);
  });
  if (stored > MAX_STORED) throw new RangeError('macro too long');
  return w;
}

module.exports = {
  receive: {
    0xfa: friendList,
    0xfb: r => {
      const action = r.readD();
      r.readD();
      return { op: 'friendUpdate', action, name: str(r), online: r.readD() !== 0, id: r.readD() };
    },
    0xfc: r => ({ op: 'friendStatus', online: r.readD() !== 0, name: str(r), id: r.readD() }),
    0xfd: friendSay,
    0x7d: r => ({ op: 'friendAsk', name: str(r) }),
    0x77: r => ({ op: 'friendAddResult', accepted: r.readD() !== 0 }),
    0xe7: macroList,
  },
  requests: {
    friendInvite: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x5e).writeS(name(msg.name))),
    friendAnswer: (msg, ctx) => {
      if (typeof msg.accept !== 'boolean') throw new RangeError('bad answer');
      ctx.send(new PacketWriter().writeC(0x5f).writeD(msg.accept ? 1 : 0));
    },
    friendListRequest: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x60)),
    friendDelete: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x61).writeS(name(msg.name))),
    friendSay: (msg, ctx) => {
      if (!text(msg.text, MESSAGE)) throw new RangeError('empty message');
      ctx.send(new PacketWriter().writeC(0xcc).writeS(msg.text).writeS(name(msg.name)));
    },
    block: (msg, ctx) => {
      const type = int(msg.type, BLOCK, BLOCK_ALL_OFF);
      const w = new PacketWriter().writeC(0xa0).writeD(type);
      if (type === BLOCK || type === UNBLOCK) w.writeS(name(msg.name));
      ctx.send(w);
    },
    macroSave: (msg, ctx) => ctx.send(macroSave(msg)),
    macroDelete: (msg, ctx) => ctx.send(new PacketWriter().writeC(0xc2).writeD(int(msg.id, 1, 0x7fffffff))),
  },
};
