'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../src/bridge.js');

function fixture() {
  const logs = [];
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.bufferedAmount = 0;
  ws.messages = [];
  ws.send = value => ws.messages.push(value);
  ws.close = () => { ws.readyState = 3; ws.emit('close'); };
  const bridge = new Bridge(ws, {
    maxWsMessageBytes: 64,
    maxBufferedBytes: 32,
  }, message => logs.push(message));
  return { bridge, ws, logs };
}

test('bridge closes oversized inbound WebSocket messages before JSON parsing', async () => {
  const f = fixture();

  await f.bridge._onMessage(JSON.stringify({ op: 'x', data: 'x'.repeat(100) }));

  assert.equal(f.bridge.closed, true);
  assert.equal(f.ws.readyState, 3);
  assert.match(f.logs[0], /inbound payload rejected bytes=/);
});

test('bridge drops outbound messages while the WebSocket buffer is above the limit', () => {
  const f = fixture();
  f.ws.bufferedAmount = 33;

  assert.equal(f.bridge.send({ op: 'large' }), false);
  assert.equal(f.ws.messages.length, 0);
  assert.match(f.logs[0], /backpressure: dropping outbound op=large/);
});

test('bridge rejects outbound JSON larger than the configured message limit', () => {
  const f = fixture();

  assert.equal(f.bridge.send({ op: 'large', value: 'x'.repeat(100) }), false);
  assert.equal(f.ws.messages.length, 0);
  assert.match(f.logs[0], /outbound payload rejected op=large/);
});

test('bridge logs login identity without logging credentials', () => {
  const f = fixture();
  f.bridge.loginPending = true;
  f.bridge.log('login: account=example-account');

  assert.equal(f.logs.some(line => /password|sessionKey|token/i.test(line)), false);
});

test('bridge answers a ping with a pong carrying the same timestamp', async () => {
  const f = fixture();

  await f.bridge._onMessage(JSON.stringify({ op: 'ping', t: 1234.5 }));

  assert.deepEqual(f.ws.messages.map(m => JSON.parse(m)).filter(m => m.op === 'pong'), [{ op: 'pong', t: 1234.5 }]);
  f.bridge._shutdown();
});
