'use strict';
// UserInfo social block (karma, title, PK/PvP kills, recommendations) reaches
// the client on charSheet — the status window ("Informações") shows them.
// Same synthetic UserInfo layout as ride-cubic-packets.test.js (UserInfo.java).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

const FORMAT = 'dddddSddddQddddddddddddddddddddddddddddddddddddddddddddddddhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhddddddddddddddddddddffffddddSdddddcccddh';
const WIDTHS = { d: 4, h: 2, c: 1, Q: 8, f: 8 };

function userInfo({ karma, title, pk, pvp, recomLeft, recomHave }) {
  const firstF = FORMAT.indexOf('f');
  const at = {
    [firstF - 9]: karma,                    // pvpFlag, KARMA, run, walk, swim x2, 0, 0, fly x2
    [FORMAT.length - 3]: pk,                // ... ccc, D pk, D pvp, H cubics
    [FORMAT.length - 2]: pvp,
  };
  const parts = [Buffer.from([4])];
  [...FORMAT].forEach((type, i) => {
    if (type === 'S') {
      const text = i === 5 ? 'AgaZe' : title;
      parts.push(Buffer.from(text + '\0', 'utf16le'));
      return;
    }
    const b = Buffer.alloc(WIDTHS[type]);
    if (type === 'f') b.writeDoubleLE(1);
    if (type === 'd' && at[i] != null) b.writeInt32LE(at[i]);
    parts.push(b);
  });
  // after cubics: C party, D abnormal, C 0, D clanPriv, H recomLeft, H recomHave
  const tail = Buffer.alloc(128);
  tail.writeUInt16LE(recomLeft, 1 + 4 + 1 + 4);
  tail.writeUInt16LE(recomHave, 1 + 4 + 1 + 4 + 2);
  return Buffer.concat([...parts, tail]);
}

test('UserInfo karma, title, PK/PvP and recommendations reach charSheet', () => {
  const ws = new EventEmitter(), messages = [], errors = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));

  game._onPacket(userInfo({ karma: 120, title: 'Caçador', pk: 2, pvp: 7, recomLeft: 3, recomHave: 11 }));

  assert.deepEqual(errors, []);
  const sheet = messages.find(m => m.op === 'charSheet');
  assert.ok(sheet, 'charSheet sent');
  assert.equal(sheet.karma, 120);
  assert.equal(sheet.title, 'Caçador');
  assert.equal(sheet.pkCount, 2);
  assert.equal(sheet.pvpCount, 7);
  assert.equal(sheet.recLeft, 3);
  assert.equal(sheet.recHave, 11);
});
