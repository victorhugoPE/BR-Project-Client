'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

// addNpc must carry NpcInfo.isAttackable so the client can decide which NPCs
// line of sight may hide. Emits a parsed npcInfo row directly (the shape
// gameclient.js parseNpcInfo returns) and reads the bridge's addNpc message.
function harness() {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1;
  ws.send = raw => messages.push(JSON.parse(raw));
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  bridge.game = game;
  bridge.selfId = -1;
  bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  return { game, messages };
}

function npcRow(extra) {
  return {
    id: 4242, npcId: 20001, name: 'Gremlin', title: '', level: 5,
    x: 1000, y: 2000, z: -300, heading: 0, runSpeed: 120, walkSpeed: 80,
    speedMul: 1, running: 1, waitType: 0, combat: 0, pAtkSpd: 300, mAtkSpd: 300,
    atkSpdMul: 1, collisionRadius: 9, collisionHeight: 22, dead: 0,
    ...extra,
  };
}

test('addNpc forwards isAttackable from NpcInfo (attackable monster)', () => {
  const { game, messages } = harness();
  game.emit('npcInfo', npcRow({ isAttackable: 1 }));
  const add = messages.filter(m => m.op === 'addNpc').at(-1);
  assert.ok(add, 'addNpc was sent');
  assert.equal(add.isAttackable, 1);
});

test('addNpc forwards isAttackable 0 for a non-attackable NPC', () => {
  const { game, messages } = harness();
  game.emit('npcInfo', npcRow({ id: 4243, npcId: 30001, name: 'Guard', isAttackable: 0 }));
  const add = messages.filter(m => m.op === 'addNpc').at(-1);
  assert.equal(add.isAttackable, 0);
});
