'use strict';
// Page reload + re-login while a teleport is unanswered. server reattaches the
// SAME Player object on reconnect (GameClient.loadCharFromDisk ->
// SafeDisconnectManager.prepareReconnect) and EnterWorld does not reset
// Creature.isTeleporting. If the old page closed before Appearing (0x30) was
// sent — a held cross-tile Appearing, or a socket that died mid-teleport —
// every later teleToLocation fails its compareAndSet(false, true) silently:
// the GM command still confirms (sysMsg 1983) but no TeleportToLocation is
// ever sent, so {op:'teleport'} never reaches the new page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

const APPEARING = Buffer.from([0x30]);
const DION = { x: 15000, y: 143000, z: -2700 };
const GIRAN = { x: 83000, y: 148000, z: -3400 };

function page() {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1;
  ws.send = raw => messages.push(JSON.parse(raw));
  ws.close = () => { if (ws.readyState === 3) return; ws.readyState = 3; ws.emit('close'); };
  const bridge = new Bridge(ws, {}, () => {});
  const game = new GameSession(), packets = [];
  game._send = bytes => { packets.push(Buffer.from(bytes)); return true; };
  bridge.game = game; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  return { ws, bridge, game, packets, messages };
}
const appearings = packets => packets.filter(p => p.equals(APPEARING)).length;
const enter = p => {
  p.game.pos = { ...DION, heading: 0 }; // gameclient sets pos from UserInfo
  p.game.emit('userInfo', { id: 42, name: 'Synthetic', ...DION, hp: 50, maxHp: 50 });
};

test('re-login after a reload with an unanswered teleport clears the stale lock on the new session', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const old = page();
  enter(old);
  old.game.emit('teleport', { id: 42, ...GIRAN }); // cross-tile: Appearing held
  const oldAppearings = appearings(old.packets);
  old.ws.close(); // page reload before sceneReady

  const next = page();
  enter(next);
  assert.equal(appearings(next.packets), 1, 'new session answers the stale teleport once at entry');
  assert.equal(appearings(old.packets), oldAppearings, 'nothing goes to the retired session');

  // The server can teleport again: the op reaches the NEW page, not the old.
  const oldCount = old.messages.length;
  next.game.emit('teleport', { id: 42, x: DION.x + 1000, y: DION.y, z: DION.z }); // same tile
  assert.deepEqual(next.messages.at(-1), { op: 'teleport', id: 42, x: DION.x + 1000, y: DION.y, z: DION.z });
  assert.equal(old.messages.length, oldCount);

  // A later UserInfo re-send does not repeat the entry Appearing.
  enter(next);
  assert.equal(appearings(next.packets), 2, 'entry Appearing + the new teleport answer only');
  next.bridge._shutdown();
});
