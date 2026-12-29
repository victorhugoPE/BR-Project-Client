'use strict';
// hitDelay must follow BRProject: Formulas.calculateTimeBetweenAttacks and
// CreatureAttack (player melee 350000, else 500000, NPC +300, dual DEX).
const path = require('node:path');
process.env.L2_ITEM_XML_DIR = path.join(__dirname, 'fixtures', 'items-type-attr');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

const SWORD = 2, BOW = 14, DUAL = 248;
const SELF = 42;

function harness() {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1;
  ws.send = raw => messages.push(JSON.parse(raw));
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge.selfId = SELF;
  bridge._wireGame(game, {}, true);
  for (const t of [bridge.wsPingTimer, bridge.appBeatTimer, bridge.telemetryTimer]) clearInterval(t);
  game.state = 'IN_GAME';
  const swing = (id, count = 1) => {
    const w = new PacketWriter().writeC(0x05).writeD(id).writeD(1).writeD(5).writeC(0)
      .writeD(0).writeD(0).writeD(0).writeH(count - 1);
    for (let i = 1; i < count; i++) w.writeD(1).writeD(5).writeC(0);
    messages.length = 0;
    game._onPacket(w.build());
    return messages.filter(m => m.op === 'attack');
  };
  return { game, bridge, swing, delays: (id, n) => swing(id, n).map(m => m.hitDelay) };
}

const userInfo = (rhand, pAtkSpd, dex) =>
  ({ id: SELF, name: 'Me', pAtkSpd, dex, paperdoll: { rhand }, cubics: [] });
const charInfo = (id, rhand, pAtkSpd) =>
  ({ id, name: 'Other', pAtkSpd, paperdoll: { rhand }, cubics: [] });
const npcInfo = (id, rhand, pAtkSpd, prefix = [0, 0, 0]) =>
  ({ id, npcId: 20001, name: 'N', pAtkSpd, rhand, npcInfoTail: { prefix } });

test('player melee uses 350000, contact at half', () => {
  const h = harness();
  h.game.emit('userInfo', userInfo(SWORD, 416, 30));
  assert.deepEqual(h.delays(SELF), [420]);   // floor(350000/416)=841
  h.game.emit('charInfo', charInfo(7, 0, 416));
  assert.deepEqual(h.delays(7), [420]);      // unarmed
});

test('player bow uses 500000, whole time', () => {
  const h = harness();
  h.game.emit('charInfo', charInfo(7, BOW, 322));
  assert.deepEqual(h.delays(7), [1552]);
});

test('NPC uses 500000 + 300', () => {
  const h = harness();
  h.game.emit('npcInfo', npcInfo(9, SWORD, 272));
  assert.deepEqual(h.delays(9), [1069]);     // (1838+300)/2
  h.game.emit('npcInfo', npcInfo(10, BOW, 250));
  assert.deepEqual(h.delays(10), [2300]);
});

test('summon (NpcInfo prefix 1): 500000, no +300, never dual or bow', () => {
  const h = harness();
  h.game.emit('npcInfo', npcInfo(11, BOW, 250, [1, 0, 0]));
  const [m] = h.swing(11);
  assert.equal(m.hitDelay, 1000);
  assert.equal(m.attackType, 'NONE');
});

test('own summon (PetInfo) is timed as a summon', () => {
  const h = harness();
  h.bridge.atkById.set(12, { kind: 'summon', pAtkSpd: 250, rhand: 0 });
  assert.deepEqual(h.delays(12), [1000]);
});

test('dual: first at T/4, second adds the DEX recovery', () => {
  const h = harness();
  // T=floor(350000/325)=1076, sAtk=538, interval=269
  h.game.emit('userInfo', userInfo(DUAL, 325, 30));
  assert.deepEqual(h.delays(SELF, 2), [269, 511]);  // factor 0.9 -> 242
  h.game.emit('userInfo', userInfo(DUAL, 325, 50));
  assert.deepEqual(h.delays(SELF, 2), [269, 457]);  // 0.7 -> 188
  h.game.emit('userInfo', userInfo(DUAL, 325, 90));
  assert.deepEqual(h.delays(SELF, 2), [269, 403]);  // clamped 0.5 -> 134
  h.game.emit('charInfo', charInfo(7, DUAL, 325));  // unknown DEX: 30
  assert.deepEqual(h.delays(7, 2), [269, 511]);
  h.game.emit('npcInfo', npcInfo(9, DUAL, 325));    // T=1838, no DEX
  assert.deepEqual(h.delays(9, 2), [459, 918]);
});

test('attack speed StatusUpdate (ATK_SPD 18) retimes another creature', () => {
  const h = harness();
  h.game.emit('charInfo', charInfo(7, SWORD, 300));
  h.game.emit('statusUpdate', { id: 7, attrs: [{ type: 18, value: 416 }] });
  assert.deepEqual(h.delays(7), [420]);
});
