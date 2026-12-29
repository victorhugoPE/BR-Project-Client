'use strict';
// NpcSay (0x02, servidor s2c/NpcSay) e CreatureSay (0x4A) chegam ao cliente como
// {op:'chat'} com o objectId de quem falou (balão em cima da cabeça).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

function rig() {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  return { game, messages };
}
const str = (s) => Buffer.from((s || '') + '\0', 'utf16le');
function npcSay(objectId, type, npcId, texts) {
  const head = Buffer.alloc(13);
  head[0] = 0x02; head.writeInt32LE(objectId, 1); head.writeInt32LE(type, 5); head.writeInt32LE(1000000 + npcId, 9);
  return Buffer.concat([head, ...texts.map(str)]);
}

test('NpcSay comum vira fala no canal 0 com objectId e npcId', () => {
  const { game, messages } = rig();
  game._onPacket(npcSay(0x1000123, 22, 31360, ["You're a hard worker, Rayla!", '', '', '', '']));
  assert.deepEqual(messages.find(m => m.op === 'chat'),
    { op: 'chat', npc: true, npcId: 31360, objectId: 0x1000123, channel: 0, text: "You're a hard worker, Rayla!" });
});

test('NpcSay de grito (SHOUT) vai no canal 1', () => {
  const { game, messages } = rig();
  game._onPacket(npcSay(7, 1, 20001, ['Aaargh!', '', '', '', '']));
  assert.equal(messages.find(m => m.op === 'chat').channel, 1);
});

test('NpcSay sem texto não gera fala vazia', () => {
  const { game, messages } = rig();
  game._onPacket(npcSay(7, 0, 20001, ['', '', '', '', '']));
  assert.equal(messages.some(m => m.op === 'chat'), false);
});

test('CreatureSay agora leva o objectId', () => {
  const { game, messages } = rig();
  const head = Buffer.alloc(9); head[0] = 0x4a; head.writeInt32LE(55, 1); head.writeInt32LE(0, 5);
  game._onPacket(Buffer.concat([head, str('Fulano'), str('oi')]));
  const m = messages.find(x => x.op === 'chat');
  assert.equal(m.objectId, 55);
  assert.equal(m.from, 'Fulano');
});
