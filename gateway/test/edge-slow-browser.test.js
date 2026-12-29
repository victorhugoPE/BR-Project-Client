'use strict';
// deploy/edge sits between the gateway and the browser and always reads from the
// gateway, so only the edge can see a slow browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const EDGE = path.join(__dirname, '..', '..', 'deploy', 'edge', 'server.js');
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise(r => setTimeout(r, 20));
  }
};

async function rig(t, env) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise(r => wss.once('listening', r));
  const edge = spawn(process.execPath, [EDGE], { env: { ...process.env, EDGE_PORT: '0',
    EDGE_WS_UPSTREAM: `ws://127.0.0.1:${wss.address().port}`, ...env } });
  let out = '';
  edge.stdout.on('data', d => { out += d; });
  edge.stderr.on('data', d => { out += d; });
  t.after(() => { edge.kill(); wss.close(); });
  await until(() => /listening on [^:]+:\d+/.test(out));
  const port = +/listening on [^:]+:(\d+)/.exec(out)[1];
  const connected = new Promise(r => wss.once('connection', r));
  const browser = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  t.after(() => browser.terminate());
  await new Promise(r => browser.once('open', r));
  return { browser, gateway: await connected, out: () => out };
}

test('a browser that stops reading is closed with a log once the edge buffer passes the limit', async (t) => {
  const { browser, gateway, out } = await rig(t, { EDGE_MAX_BUFFERED_BYTES: '65536' });
  let closed = false;
  gateway.on('close', () => { closed = true; });
  browser._socket.pause();
  const chunk = 'y'.repeat(32 * 1024);
  await until(() => { if (!closed) for (let i = 0; i < 50; i++) gateway.send(chunk, () => {}); return closed; });
  assert.match(out(), /slow browser .*closing/);
});

test('delay up to the browser is measured with WebSocket ping and logged', async (t) => {
  const { browser, out } = await rig(t, { EDGE_PING_MS: '50', EDGE_LAG_LOG_MS: '200' });
  await new Promise(r => setTimeout(r, 300));
  assert.doesNotMatch(out(), /browser lag/);
  browser._socket.pause();
  await until(() => /browser lag .*rttMax=\d+ms/.test(out()));
});
