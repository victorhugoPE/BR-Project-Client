'use strict';
// Botão Quit: op 'logout' -> Logout 0x09; LeaveWorld 0x7E marca o fechamento
// como 'logout' (página volta ao login) e invalida a chave de retomada do F5.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');
const { GameSession } = require('../src/gameclient.js');

function fixture({ inGame = true } = {}) {
  const ws = new EventEmitter();
  ws.readyState = 1;
  const messages = [];
  ws.send = d => messages.push(JSON.parse(d));
  ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {});
  const game = new GameSession();
  const packets = [];
  game._send = b => packets.push(Buffer.from(b));
  if (inGame) { game.state = 'IN_GAME'; bridge.entered = true; }
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  return { bridge, game, packets, messages, send: v => bridge._onMessage(JSON.stringify(v)) };
}

test('logout op sends the empty Logout packet (0x09) only in game', async () => {
  const f = fixture();
  await f.send({ op: 'logout' });
  assert.deepEqual(f.packets, [Buffer.from([0x09])]);
  const g = fixture({ inGame: false });
  await g.send({ op: 'logout' });
  assert.equal(g.packets.length, 0);
});

test('LeaveWorld marks the close reason as logout', () => {
  const f = fixture();
  f.game.emit('leaveWorld');
  assert.equal(f.bridge.closeReason, 'logout');
});

test('LeaveWorld (0x7E) is dispatched as leaveWorld', () => {
  const f = fixture();
  let seen = false;
  f.game.on('leaveWorld', () => { seen = true; });
  const { PacketReader } = require('../src/l2io.js');
  const r = new PacketReader(Buffer.from([0x7e]));
  f.game._dispatch(r.readC(), r);
  assert.equal(seen, true);
});
