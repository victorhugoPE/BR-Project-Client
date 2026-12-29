'use strict';
// community board, petition, maps, calculator and guides
// Contract: ./index.js

const { PacketWriter } = require('../l2io.js');

// ShowBoard.java always writes these 8 tab commands before the page.
const BOARD_TABS = 8;
const PETITION_MAX = 255;     // RequestPetition refuses longer text
const PETITION_TYPES = 9;     // PetitionType 1..9 (0 is NONE)
const PETITION_RATES = 5;     // PetitionRate 0..4
const WRITE_MAX = 4000;

// index.js loads this file, so it is only reachable once a request runs
const check = () => require('./index.js');

function writtenText(value, max) {
  const s = check().text(value, max).trim();
  if (!s) throw new RangeError('empty text');
  return s;
}

/** ShowBoard: C shown, 8 S tab commands, S "<id>\x08<content>". A page comes as 101 + 102 + 103. */
function showBoard(r, ctx) {
  if (!r.readC()) { ctx.state.html = null; return { op: 'boardClose' }; }
  for (let i = 0; i < BOARD_TABS; i++) r.readS();
  const code = r.readS();
  const at = code.indexOf('\u0008');
  const id = code.slice(0, at), content = code.slice(at + 1);
  if (id === '101') { ctx.state.html = content; return null; }
  if (id === '102' || id === '103') {
    if (ctx.state.html == null) return null;
    ctx.state.html += content;
    if (id === '102') return null;
    const html = ctx.state.html;
    ctx.state.html = null;
    return { op: 'board', html };
  }
  if (id === '1001') return { op: 'board', html: content, form: true };
  // 1002: each value is followed by " \x08"
  if (id === '1002') return { op: 'boardFields', values: content.split('\u0008').slice(0, -1).map(v => v.replace(/ $/, '')) };
  return null;
}

module.exports = {
  receive: {
    0x6e: showBoard,
    0x9d: r => ({ op: 'showMiniMap', mapId: r.readD(), period: r.readD() }),
    0xdc: r => ({ op: 'calculator', id: r.readD() }),
    0xde: r => ({ op: 'townMap', texture: r.readS(), x: r.readD(), y: r.readD() }),
    0xf6: () => ({ op: 'petitionVote' }),
  },
  receiveEx: {
    0x19: () => ({ op: 'questInfo' }),
    // ExMailArrived: the server already sends the NEW_MAIL system message with it
    0x2d: () => null,
  },
  requests: {
    boardOpen: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x57).writeD(0)),
    boardWrite(msg, ctx) {
      if (!Array.isArray(msg.args) || msg.args.length !== 5) throw new RangeError('5 arguments');
      const w = new PacketWriter().writeC(0x22).writeS(writtenText(msg.url, 64));
      for (const arg of msg.args) w.writeS(check().text(arg, WRITE_MAX));
      ctx.send(w);
    },
    linkHtml(msg, ctx) {
      const link = check().text(msg.link, 128);
      if (link.includes('..') || !link.includes('.htm')) throw new RangeError('bad link');
      ctx.send(new PacketWriter().writeC(0x20).writeS(link));
    },
    petitionSend(msg, ctx) {
      const type = check().int(msg.type, 1, PETITION_TYPES);
      ctx.send(new PacketWriter().writeC(0x7f).writeS(writtenText(msg.content, PETITION_MAX)).writeD(type));
    },
    petitionCancel: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x80)),
    petitionFeedback(msg, ctx) {
      const rate = check().int(msg.rate, 0, PETITION_RATES - 1);
      const feedback = check().text(msg.feedback, PETITION_MAX);
      ctx.send(new PacketWriter().writeC(0xc8).writeD(0).writeD(rate).writeS(feedback));
    },
    gmList: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x81)),
    showMiniMap: (msg, ctx) => ctx.send(new PacketWriter().writeC(0xcd)),
    tutorialCmd: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x7c).writeS(writtenText(msg.command, 200))),
  },
};
