'use strict';

const http = require('http');
const { WebSocketServer } = require('ws');
const { Bridge } = require('./bridge.js');
const { loadNpcNames } = require('./npcnames.js');
const { createOriginPolicy, ConnectionRateLimiter, LoginFailureLimiter,
  rateLimitKey } = require('./gateway-security.js');
const { createRegistrarFromEnv } = require('./account-registration.js');

const DEFAULT_MAX_PAYLOAD = 64 * 1024;
const DEFAULT_HANDSHAKE_TIMEOUT = 15_000;
const DEFAULT_MAX_CONNECTIONS_PER_IP = 20;
const DEFAULT_RATE_WINDOW = 60_000;
const DEFAULT_MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

function numberFromEnv(value, fallback, minimum = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback;
}

function createConfig(env = process.env) {
  return {
    host: env.GATEWAY_HOST || '0.0.0.0',
    port: numberFromEnv(env.GATEWAY_PORT, 8090, 0),
    loginHost: env.L2_LOGIN_HOST || '127.0.0.1',
    loginPort: numberFromEnv(env.L2_LOGIN_PORT, 2106, 1),
    serverId: numberFromEnv(env.L2_SERVER_ID, 1, 0),
    maxPayload: numberFromEnv(env.GATEWAY_MAX_PAYLOAD, DEFAULT_MAX_PAYLOAD, 1024),
    handshakeTimeoutMs: numberFromEnv(env.GATEWAY_HANDSHAKE_TIMEOUT_MS, DEFAULT_HANDSHAKE_TIMEOUT, 100),
    maxConnectionsPerIp: numberFromEnv(env.GATEWAY_MAX_CONNECTIONS_PER_IP,
      DEFAULT_MAX_CONNECTIONS_PER_IP, 1),
    rateWindowMs: numberFromEnv(env.GATEWAY_RATE_WINDOW_MS, DEFAULT_RATE_WINDOW, 100),
    maxBufferedBytes: numberFromEnv(env.GATEWAY_MAX_BUFFERED_BYTES,
      DEFAULT_MAX_BUFFERED_BYTES, 1024),
    allowedOrigins: env.GATEWAY_ALLOWED_ORIGINS || '',
    allowNoOrigin: env.GATEWAY_ALLOW_NO_ORIGIN === '1',
  };
}

function createGatewayServer(options = {}) {
  const config = { ...createConfig(), ...(options.config || {}) };
  const log = options.log || ((message) => console.log(
    `[brpc-gateway ${new Date().toISOString()}] ${message}`
  ));
  const BridgeClass = options.BridgeClass || Bridge;
  const originPolicy = options.originPolicy || createOriginPolicy(
    config.allowedOrigins, { allowNoOrigin: config.allowNoOrigin }
  );
  const rateLimiter = options.rateLimiter || new ConnectionRateLimiter({
    maxAttempts: config.maxConnectionsPerIp,
    windowMs: config.rateWindowMs,
  });
  const registrar = options.registrar || createRegistrarFromEnv(process.env, log);
  const loginFailures = new LoginFailureLimiter(); // shared by every connection
  const connections = new Map();
  let shuttingDown = false;

/** Emite evento de conexão como JSON estruturado, para o broker capturar. */
function logEvent(event, { ip, cfIp, account } = {}) {
  log(JSON.stringify({
    event,
    ip: ip || 'unknown',
    cfIp: cfIp || 'none',
    account: account || 'none',
    ts: Date.now(),
  }));
}
  const server = http.createServer((req, res) => {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('gateway websocket endpoint only');
  });
  const wss = new WebSocketServer({
    server,
    maxPayload: config.maxPayload,
    verifyClient: ({ origin, req }, done) => {
      const ip = req.socket.remoteAddress;
      if (!originPolicy.isAllowed(origin)) {
        log(`rejected WebSocket origin=${origin || 'none'} ip=${ip || 'unknown'}`);
        done(false, 403, 'Forbidden origin');
        return;
      }
      const key = rateLimitKey(req);   // the player's IP, not the tunnel's 127.0.0.1
      if (!rateLimiter.allow(key)) {
        log(`rejected WebSocket rate limit ip=${ip || 'unknown'} key=${key || 'unknown'}`);
        done(false, 429, 'Too many connections');
        return;
      }
      done(true);
    },
  });

  wss.on('connection', (ws, req) => {
    if (shuttingDown) {
      ws.close(1012, 'Server restarting');
      return;
    }
    const ip = req.socket.remoteAddress || 'unknown';
    const cfIp = (req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0]?.trim() || '').trim() || 'none';
    const timer = setTimeout(() => {
      log(`closing unauthenticated WebSocket ip=${ip}`);
      try { ws.close(1008, 'Handshake timeout'); } catch (_) { /* already closed */ }
    }, config.handshakeTimeoutMs);
    const bridge = new BridgeClass(ws, { ...config, maxWsMessageBytes: config.maxPayload,
      maxBufferedBytes: config.maxBufferedBytes, clientIp: ip, clientCfIp: cfIp, registrar,
      rateKey: rateLimitKey(req), loginFailures }, log);
    logEvent('conn.open', { ip, cfIp });
    const onMessage = (data) => {
      try {
        const message = JSON.parse(data);
        // 'resume' (F5) entra no mundo sem 'login': também encerra o prazo de handshake
        if (message && !Array.isArray(message) && (message.op === 'login' || message.op === 'resume')) {
          clearHandshake();
          ws.off('message', onMessage);
        }
      } catch (_) { /* Bridge owns malformed-message handling. */ }
    };
    ws.on('message', onMessage);
    const clearHandshake = () => clearTimeout(timer);
    ws.once('close', () => {
      clearHandshake();
      ws.off('message', onMessage);
      connections.delete(ws);
      logEvent('conn.close', { ip, cfIp });
    });
    connections.set(ws, bridge);
    log(`WebSocket client connected ip=${ip}`);
  });

  const npcCount = options.npcCount == null ? loadNpcNames().size : options.npcCount;

  return {
    config,
    server,
    wss,
    connections,
    listen(callback) {
      return server.listen(config.port, config.host, () => {
        log(`⚡ ClientGate WebSocket ativo em ${config.host}:${config.port}`);
        log(`Create Account ${registrar.enabled ? 'ativo (BRPC_DB_*)' : 'desativado (sem BRPC_DB_USER)'}`);
        log(`⚔️ Conectando ao L2 Login ${config.loginHost}:${config.loginPort} (Server ID ${config.serverId}, ${npcCount} NPCs em cache)`);
        if (callback) callback();
      });
    },
    close(callback) {
      if (shuttingDown) return server.close(callback);
      shuttingDown = true;
      for (const [ws, bridge] of connections.entries()) {
        try { bridge._shutdown(); } catch (_) { /* cleanup is best effort */ }
        try { ws.close(1001, 'Server shutdown'); } catch (_) { /* already closed */ }
      }
      wss.close(() => server.close(callback));
    },
  };
}

if (require.main === module) {
  // Eager load so the weapon-table count lands in the startup log (it gates
  // the attackType / hitDelay of every Attack op).
  require('./weapontypes.js').size();
  createGatewayServer().listen();
}

module.exports = { createConfig, createGatewayServer };
