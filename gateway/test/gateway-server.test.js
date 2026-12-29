'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { WebSocket } = require('ws');
const { createConfig, createGatewayServer } = require('../src/server.js');

test('gateway defaults LoginServer to localhost:2106 and allows host override', () => {
  const config = createConfig({});
  assert.equal(config.loginHost, '127.0.0.1');
  assert.equal(config.loginPort, 2106);
  assert.equal(createConfig({ L2_LOGIN_HOST: 'login.example' }).loginHost, 'login.example');
});

function getFreePort() {
  return 0; // Node atribui porta livre
}

test('gateway accepts WebSocket connections only and does not serve asset HTTP', async () => {
  const gateway = createGatewayServer({
    config: { host: '127.0.0.1', port: 0 },
    log: () => {},
  });
  await new Promise((resolve) => gateway.listen(resolve));
  const { port } = gateway.server.address();
  const response = await fetch(`http://127.0.0.1:${port}/scenes`);
  assert.equal(response.status, 404);
  assert.match(response.headers.get('content-type') || '', /text\/plain/);
  await new Promise((resolve) => gateway.close(resolve));
});

test('gateway rejects connections with non-whitelisted Origin', async () => {
  const gateway = createGatewayServer({
    config: {
      port: getFreePort(),
      allowedOrigins: 'http://localhost:8090,http://127.0.0.1:8090',
      allowNoOrigin: false,
    },
    log: () => {},
  });

  await new Promise((res) => gateway.listen(res));
  const { port } = gateway.server.address();

  await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
      origin: 'https://malicious-site.example',
    });
    ws.on('error', (err) => {
      assert.match(err.message, /unexpected server response: 403/i);
      resolve();
    });
  });

  await new Promise((res) => gateway.close(res));
});

test('gateway accepts connection with whitelisted Origin', async () => {
  const gateway = createGatewayServer({
    config: {
      port: getFreePort(),
      allowedOrigins: 'http://localhost:8090,http://127.0.0.1:8090',
      allowNoOrigin: false,
    },
    log: () => {},
  });

  await new Promise((res) => gateway.listen(res));
  const { port } = gateway.server.address();

  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
      origin: 'http://localhost:8090',
    });
    ws.on('open', () => {
      ws.close();
      resolve();
    });
    ws.on('error', reject);
  });

  await new Promise((res) => gateway.close(res));
});

test('gateway rejects connections exceeding rate limit for the same IP', async () => {
  const gateway = createGatewayServer({
    config: {
      port: getFreePort(),
      allowedOrigins: 'http://127.0.0.1:8090',
      maxConnectionsPerIp: 2,
      rateWindowMs: 5000,
    },
    log: () => {},
  });

  await new Promise((res) => gateway.listen(res));
  const { port } = gateway.server.address();

  const conn1 = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://127.0.0.1:8090' });
  await new Promise((res, rej) => { conn1.on('open', res); conn1.on('error', rej); });

  const conn2 = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://127.0.0.1:8090' });
  await new Promise((res, rej) => { conn2.on('open', res); conn2.on('error', rej); });

  // Terceira tentativa com limite 2 deve tomar 429
  await new Promise((resolve) => {
    const conn3 = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://127.0.0.1:8090' });
    conn3.on('error', (err) => {
      assert.match(err.message, /unexpected server response: 429/i);
      resolve();
    });
  });

  conn1.close();
  conn2.close();
  await new Promise((res) => gateway.close(res));
});

test('gateway defaults host to 0.0.0.0 for LAN and cloudflared compatibility', () => {
  const gateway = createGatewayServer();
  assert.equal(gateway.config.host, '0.0.0.0');
});

test('handshake timeout requires a login message and closes unauthenticated connections', async () => {
  const gateway = createGatewayServer({
    config: {
      port: getFreePort(),
      allowedOrigins: 'http://127.0.0.1:8090',
      handshakeTimeoutMs: 50,
    },
    log: () => {},
  });

  await new Promise((res) => gateway.listen(res));
  const { port } = gateway.server.address();

  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://127.0.0.1:8090' });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });

  // Envia mensagem que NÃO é login; o handshake DEVE continuar rodando e derrubar o WS
  ws.send(JSON.stringify({ op: 'ping' }));

  const closeCode = await new Promise((resolve) => {
    ws.on('close', (code) => resolve(code));
  });
  assert.equal(closeCode, 1008);

  await new Promise((res) => gateway.close(res));
});

test('a resume message (F5) clears the handshake timeout like a login', async () => {
  const gateway = createGatewayServer({
    config: {
      port: getFreePort(),
      allowedOrigins: 'http://127.0.0.1:8090',
      handshakeTimeoutMs: 50,
    },
    log: () => {},
  });
  await new Promise((res) => gateway.listen(res));
  const { port } = gateway.server.address();

  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://127.0.0.1:8090' });
  try {
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    let closeCode = null;
    ws.on('close', (code) => { closeCode = code; });
    ws.send(JSON.stringify({ op: 'resume', token: 'unknown-token', deviceId: 'test' }));

    await new Promise((res) => setTimeout(res, 200));
    assert.equal(closeCode, null);
    assert.equal(ws.readyState, WebSocket.OPEN);
  } finally {
    ws.terminate();
    for (const client of gateway.wss.clients) client.terminate();
    await new Promise((res) => gateway.close(res));
  }
});
