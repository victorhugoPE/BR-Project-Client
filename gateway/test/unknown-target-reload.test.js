'use strict';
// 2026-12-16 (prod): the server autofarm targeted a monster whose NpcInfo the
// browser never got (NpcSpawnPacer drops a paced NpcInfo when the player is out
// of range at dispatch). The client then showed "#<id>", the MP bar and skill
// FX with no target. The gateway logs such a target and asks RequestReload
// (resends every visible object), at most once per 5 s.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');

function fixture() {
  const ws = new EventEmitter();
  ws.readyState = 1;
  const sent = [];
  ws.send = (s) => sent.push(JSON.parse(s));
  const logs = [];
  const bridge = new Bridge(ws, {}, (m) => logs.push(String(m)));
  const game = new GameSession();
  const packets = [];
  game._send = b => packets.push(Buffer.from(b));
  game.state = 'IN_GAME';
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  bridge.log = (m) => logs.push(String(m));
  const reloads = () => packets.filter(p => p.length === 1 && p[0] === 0xcf).length;
  return { bridge, game, sent, logs, reloads };
}

const npc = (id) => ({ id, npcId: 20001, isAttackable: 1, x: 0, y: 0, z: 0, heading: 0 });

test('target of a known NPC: no reload', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { game, reloads, sent } = fixture();
  game.emit('npcInfo', npc(100));
  game.emit('myTarget', { id: 100, color: 0 });
  assert.equal(reloads(), 0);
  assert.ok(sent.some(m => m.op === 'target_ok' && m.id === 100));
});

test('target the client never received: logs and asks RequestReload once per 5 s', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { game, reloads, logs, sent } = fixture();
  game.emit('myTarget', { id: 268455874, color: 3 });
  assert.equal(reloads(), 0, 'waits 150 ms for the NpcInfo');
  t.mock.timers.tick(150);
  assert.equal(reloads(), 1);
  assert.ok(logs.some(l => l.includes('alvo: 268455874')));
  assert.ok(sent.some(m => m.op === 'target_ok' && m.id === 268455874), 'target_ok still forwarded');
  game.emit('myTarget', { id: 268455875, color: 3 });
  t.mock.timers.tick(150);
  assert.equal(reloads(), 1, 'rate limited');
  t.mock.timers.tick(5001);
  game.emit('myTarget', { id: 268455876, color: 3 });
  t.mock.timers.tick(150);
  assert.equal(reloads(), 2);
});

test('a removed NPC becomes unknown again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { game, reloads } = fixture();
  game.emit('npcInfo', npc(200));
  game.emit('delete', 200);
  game.emit('myTarget', { id: 200, color: 0 });
  t.mock.timers.tick(150);
  assert.equal(reloads(), 1);
});

test('NpcInfo arriving within 150 ms: no reload and the 5 s slot is not spent', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { game, reloads, logs } = fixture();
  game.emit('myTarget', { id: 300, color: 0 });
  t.mock.timers.tick(100);
  game.emit('npcInfo', npc(300));
  t.mock.timers.tick(100);
  assert.equal(reloads(), 0);
  assert.ok(!logs.some(l => l.includes('alvo: 300')));
  game.emit('myTarget', { id: 301, color: 0 });
  t.mock.timers.tick(150);
  assert.equal(reloads(), 1);
});
