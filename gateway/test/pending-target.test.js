'use strict';
// useSkill/talk on a new target: the second packet leaves as soon as the server
// confirms the target (400 ms is only the ceiling), and a newer player order
// drops it instead of letting it cut the walk afterwards.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.send = () => {};
  const bridge = new Bridge(ws, {}, () => {});
  const game = new GameSession();
  const out = [];
  game.action = id => out.push(`action:${id}`);
  game.useSkill = id => out.push(`skill:${id}`);
  game.moveTo = () => out.push('move');
  game.attackRequest = id => out.push(`attack:${id}`);
  game.state = 'IN_GAME';
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  game.emit('npcInfo', { id: 7, npcId: 20001 });
  const op = m => bridge._onMessage(JSON.stringify(m));
  return { bridge, game, out, op };
}

test('skill leaves on MyTargetSelected, not after 400 ms', (t) => {
  const { game, out, op } = fixture(t);
  op({ op: 'useSkill', skillId: 3, targetId: 7 });
  assert.deepEqual(out, ['action:7']);
  game.emit('myTarget', { id: 7, color: 0 });
  assert.deepEqual(out, ['action:7', 'skill:3']);
  t.mock.timers.tick(1000);
  assert.deepEqual(out, ['action:7', 'skill:3'], 'sent once');
});

test('without confirmation the skill leaves at 400 ms', (t) => {
  const { out, op } = fixture(t);
  op({ op: 'useSkill', skillId: 3, targetId: 7 });
  t.mock.timers.tick(399);
  assert.deepEqual(out, ['action:7']);
  t.mock.timers.tick(1);
  assert.deepEqual(out, ['action:7', 'skill:3']);
});

test('a second tap before confirmation sends no second Action (attack) and one skill', (t) => {
  const { game, out, op } = fixture(t);
  op({ op: 'useSkill', skillId: 3, targetId: 7 });
  t.mock.timers.tick(100);
  op({ op: 'useSkill', skillId: 4, targetId: 7 });
  game.emit('myTarget', { id: 7, color: 0 });
  assert.deepEqual(out, ['action:7', 'skill:4']);
});

for (const order of [{ op: 'moveTo', x: 1, y: 2, z: 3 }, { op: 'attack', id: 9 }, { op: 'target', id: 9 }, { op: 'cancelTarget' }]) {
  test(`${order.op} cancels the pending skill`, (t) => {
    const { game, out, op } = fixture(t);
    op({ op: 'useSkill', skillId: 3, targetId: 7 });
    op(order);
    game.emit('myTarget', { id: 7, color: 0 });
    t.mock.timers.tick(1000);
    assert.ok(!out.includes('skill:3'), out.join());
  });
}

test('talk: the second Action follows the confirmation and a ground click cancels it', (t) => {
  const { game, out, op } = fixture(t);
  op({ op: 'talk', id: 7 });
  game.emit('myTarget', { id: 7, color: 0 });
  assert.deepEqual(out, ['action:7', 'action:7']);
  out.length = 0;
  game.emit('myTarget', { id: 0, color: 0 });
  op({ op: 'talk', id: 7 });
  op({ op: 'moveTo', x: 1, y: 2, z: 3 });
  t.mock.timers.tick(1000);
  assert.deepEqual(out, ['action:7', 'move']);
});
