'use strict';
// Real Bridge + GameSession, no sockets: server packets in, browser ops in,
// JSON to the browser and C2S payloads out.
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');

function rig() {
  const ws = new EventEmitter(), messages = [], sent = [], errors = [];
  ws.readyState = 1;
  ws.send = raw => messages.push(JSON.parse(raw));
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  game._send = bytes => { sent.push(Buffer.from(bytes)); };
  game.on('parseError', e => errors.push(e));
  bridge.game = game; bridge.entered = true; bridge.selfId = 42;
  bridge._wireGame(game, {}, true);
  // the socket heartbeats would keep the test process alive
  for (const t of [bridge.wsPingTimer, bridge.appBeatTimer, bridge.telemetryTimer]) clearInterval(t);
  game.state = 'IN_GAME';
  const op = msg => bridge._onMessage(JSON.stringify(msg));
  return { bridge, game, messages, sent, errors, op };
}

module.exports = { rig };
