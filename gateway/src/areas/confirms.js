'use strict';
// confirmation box, duel answer and return to character selection
// Contract: ./index.js

const { PacketWriter } = require('../l2io.js');

const INT_MAX = 0x7fffffff;
// required lazily: index.js requires this file
const int = (value, min, max) => require('./index.js').int(value, min, max);
const flag = (value) => {
  if (typeof value !== 'boolean') throw new RangeError('not a boolean');
  return value ? 1 : 0;
};

// ConfirmDlg.java parameter types (text, number, npc, item, skill, zone).
const PARAMS = {
  0: (r) => r.readS(),
  1: (r) => r.readD(),
  2: (r) => r.readD(),
  3: (r) => r.readD(),
  4: (r) => ({ id: r.readD(), level: r.readD() }),
  7: (r) => ({ x: r.readD(), y: r.readD(), z: r.readD() }),
};

function confirmDlg(r) {
  const id = r.readD(), count = r.readD();
  if (count < 0 || count * 4 > r.remaining()) throw new RangeError('invalid ConfirmDlg parameter count');
  const params = [];
  for (let i = 0; i < count; i++) {
    const type = r.readD();
    if (!PARAMS[type]) throw new RangeError('unsupported ConfirmDlg parameter type');
    params.push({ type, value: PARAMS[type](r) });
  }
  // Without parameters both words are always there; with them, each only when not
  // zero. No sender sets a requester without a time, so a single word is the time.
  let time = 0, requesterId = 0;
  if (!count || r.remaining() >= 4) time = r.readD();
  if (!count || r.remaining() >= 4) requesterId = r.readD();
  if (r.remaining() !== 0) throw new RangeError('invalid ConfirmDlg packet length');
  return { op: 'confirmDlg', id, params, time, requesterId };
}

// 1: the server has saved and removed the character and CharSelectInfo follows.
// The page reloads into the selection screen, so no window keeps the old
// character: it gets a new F5 key and the one of that character dies.
function restartResponse(r, { bridge }) {
  if (r.readD() !== 1) return { op: 'restartResult', ok: false };
  if (bridge.resumeToken) bridge.resumeSessions.revoke(bridge.resumeToken);
  bridge.resumeToken = bridge.loginCreds?.password
    ? bridge.resumeSessions.issue(bridge.loginCreds, bridge.enterSlot) : null;
  bridge.send({ op: 'restartResult', ok: true, token: bridge.resumeToken });
  bridge.entered = false;
  return null;
}

module.exports = {
  receive: {
    0xed: confirmDlg,
    0x5f: restartResponse,
    // ServerClose: the socket drops right after; 421 (another login) keeps its own reason.
    0x26: (r, { bridge }) => {
      bridge.closeReason ||= 'closed';
      return null;
    },
  },
  receiveEx: {},
  requests: {
    dlgAnswer: (msg, ctx) => ctx.send(new PacketWriter().writeC(0xc5)
      .writeD(int(msg.messageId, 0, INT_MAX))
      .writeD(int(msg.answer, 0, 1))
      .writeD(int(msg.requesterId, -INT_MAX - 1, INT_MAX))),
    // RequestDuelAnswerStart: D partyDuel, D unused, D accepted
    duelAnswer: (msg, ctx) => ctx.send(new PacketWriter().writeC(0xd0).writeH(0x28)
      .writeD(flag(msg.party)).writeD(0).writeD(flag(msg.accept))),
    restart: (msg, ctx) => ctx.send(new PacketWriter().writeC(0x46)),
  },
};
