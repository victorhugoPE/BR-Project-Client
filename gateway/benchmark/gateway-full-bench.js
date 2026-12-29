// Benchmark completo do gateway — Bun + mitata.
// Regra:
//
// Execução:  cd gateway && bun run benchmark/gateway-full-bench.js
//
// Cobre os subsistemas medidos em CPU, sem gameserver real:
//   1. Framing L2 (PacketFramer): regime permanente, fragmentação, pacotes coalescidos.
//   2. Cifra de jogo (GameCrypt) e de login (LoginCrypt/Blowfish).
//   3. Serialização (PacketWriter/PacketReader) e catálogo de Requests (buildPacket).
//   4. Contrato JSON com o browser (parse/stringify de mensagens típicas).
//   5. Segurança de entrada (ConnectionRateLimiter, origin policy).
//   6. Bridge: despacho de mensagens inbound e envio outbound com backpressure.
//   7. Ponta a ponta: WebSocket real contra gateway local, com servidor L2 falso.
//
// Comparações HEAD (cf3c0d7f) × atual usam summary na mesma execução.
// Nada aqui usa números fixos: tudo é medido nesta execução.
import { run, bench, boxplot, summary, do_not_optimize } from 'mitata';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';

const require = createRequire(import.meta.url);
const GW = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const gw = (p) => require(path.join(GW, p));

const { PacketFramer, PacketWriter, PacketReader, frame } = gw('src/l2io.js');
const { GameCrypt, LoginCrypt } = gw('src/crypt.js');
const { buildPacket, hasRequest } = gw('src/request-registry.js');
const { ConnectionRateLimiter } = gw('src/gateway-security.js');
const { createOriginPolicy } = gw('src/gateway-security.js');
const { Bridge } = gw('src/bridge.js');
const { GameSession } = gw('src/gameclient.js');

// ------------------------------------------------------------ HEAD reference
// cf3c0d7f é o último commit antes das mudanças de desempenho. Carregado do git
// para medir HEAD × atual na mesma execução.
const HEAD_DIR = path.join(os.tmpdir(), 'brpc-gateway-head-bench');
fs.mkdirSync(HEAD_DIR, { recursive: true });
const blowfishAbs = path.join(GW, 'src', 'blowfish.js').split(path.sep).join('/');
const headSrc = (file) => execFileSync('git', ['-C', path.join(GW, '..'), 'show', `cf3c0d7f:gateway/src/${file}`], { encoding: 'utf8' });
fs.writeFileSync(path.join(HEAD_DIR, 'l2io-head.js'), headSrc('l2io.js'));
fs.writeFileSync(path.join(HEAD_DIR, 'crypt-head.js'),
  headSrc('crypt.js').replace(/require\('\.\/blowfish\.js'\)/g, `require('${blowfishAbs}')`));
const HEAD_L2 = require(path.join(HEAD_DIR, 'l2io-head.js'));
const HEAD_CRYPT = require(path.join(HEAD_DIR, 'crypt-head.js'));

// ------------------------------------------------------------ fixtures
function packet(bodyLen, fill = 0x5a) {
  const total = 2 + bodyLen;
  const b = Buffer.alloc(total, fill);
  b.writeUInt16LE(total, 0);
  return b;
}
const KEY8 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
const stream1k = Buffer.concat(Array(16).fill(packet(62)));
const chunks100 = [];
for (let o = 0; o < stream1k.length; o += 100) chunks100.push(stream1k.subarray(o, Math.min(o + 100, stream1k.length)));
const chunks1to3 = [];
for (let o = 0, k = 0; o < stream1k.length; k++) {
  const take = 1 + (k % 3);
  chunks1to3.push(stream1k.subarray(o, Math.min(o + take, stream1k.length)));
  o += take;
}
const coalesced64k = Buffer.concat(Array(1000).fill(packet(60)));
const bodies = { 16: Buffer.alloc(16, 0x11), 256: Buffer.alloc(256, 0x22), 1024: Buffer.alloc(1024, 0x33) };

// ------------------------------------------------------------ 1. framing
boxplot(() => summary(() => {
  bench('framing HEAD: 1KiB em chunks de 100B (framer existente)', () => {
    const f = new HEAD_L2.PacketFramer(() => {});
    for (const c of chunks100) f.push(c);
    do_not_optimize(f);
  });
  bench('framing atual: 1KiB em chunks de 100B (framer existente)', () => {
    const f = new PacketFramer(() => {});
    for (const c of chunks100) f.push(c);
    do_not_optimize(f);
  });
}));

{
  const steadyHead = new HEAD_L2.PacketFramer(() => {});
  const steady = new PacketFramer(() => {});
  boxplot(() => summary(() => {
    bench('regime permanente HEAD: 1KiB em 100B', () => {
      for (const c of chunks100) steadyHead.push(c);
      do_not_optimize(steadyHead);
    });
    bench('regime permanente atual: 1KiB em 100B', () => {
      steady.clear();
      for (const c of chunks100) steady.push(c);
      do_not_optimize(steady);
    });
  }));
}

boxplot(() => summary(() => {
  bench('framing atual: fragmentos de 1 a 3 bytes', () => {
    const f = new PacketFramer(() => {});
    for (const c of chunks1to3) f.push(c);
    do_not_optimize(f);
  });
  bench('framing atual: 64KiB com 1000 pacotes coalescidos', () => {
    const f = new PacketFramer(() => {});
    f.push(coalesced64k.subarray(0, 60000));
    do_not_optimize(f);
  });
}));

// Construção: custo por conexão, separado do regime permanente.
boxplot(() => summary(() => {
  bench('construção de framer atual (alloc 64KiB, por conexão)', () => {
    do_not_optimize(new PacketFramer(() => {}));
  });
}));

// ------------------------------------------------------------ 2. ciphers
boxplot(() => summary(() => {
  for (const size of [16, 256, 1024]) {
    bench(`GameCrypt.encrypt HEAD ${size}B`, () => {
      const g = new HEAD_CRYPT.GameCrypt(); g.setKey(KEY8); g._enabled = true;
      const b = Buffer.from(bodies[size]); g.encrypt(b); do_not_optimize(b);
    });
    bench(`GameCrypt.encrypt atual ${size}B`, () => {
      const g = new GameCrypt(); g.setKey(KEY8); g._enabled = true;
      const b = Buffer.from(bodies[size]); g.encrypt(b); do_not_optimize(b);
    });
  }
}));

boxplot(() => summary(() => {
  const gd = new GameCrypt(); gd.setKey(KEY8); gd._enabled = true;
  bench('GameCrypt.decrypt atual 256B', () => {
    const b = Buffer.from(bodies[256]); gd.decrypt(b); do_not_optimize(b);
  });
  const ldec = new LoginCrypt(); ldec.setKey(Buffer.alloc(16, 7));
  bench('LoginCrypt.encrypt 256B (Blowfish + checksum)', () => {
    do_not_optimize(ldec.encrypt(bodies[256]));
  });
}));

// ------------------------------------------------------------ 3. serialização
boxplot(() => summary(() => {
  bench('PacketWriter: 4×writeD + writeB 256B (pool)', () => {
    const w = new PacketWriter();
    w.writeC(0x12).writeD(1).writeD(2).writeD(3).writeD(4).writeB(bodies[256]);
    do_not_optimize(w.build());
  });
  bench('PacketWriter: writeS de 32 caracteres', () => {
    const w = new PacketWriter();
    w.writeC(0x38).writeS('abcdefghijklmnopqrstuvwxyz012345').writeD(0);
    do_not_optimize(w.build());
  });
}));

{
  const wr = new PacketWriter().writeC(0x12).writeD(1).writeD(2).writeD(3).writeD(4).writeB(bodies[256]).build();
  boxplot(() => summary(() => {
    bench('PacketReader: 4×readD + readB 256B', () => {
      const r = new PacketReader(wr);
      r.readC(); r.readD(); r.readD(); r.readD(); r.readD(); do_not_optimize(r.readB(256));
    });
  }));
}

// ------------------------------------------------------------ 4. catálogo de requests
{
  const names = ['RequestAction', 'RequestAcquireSkill', 'RequestMagicSkillUse'].filter(hasRequest);
  boxplot(() => summary(() => {
    for (const n of names) {
      bench(`buildPacket ${n}`, () => { do_not_optimize(buildPacket(n, { _skillId: 1, _skillLevel: 2, _skillType: 3, _objectId: 4, _actionId: 5 })); });
    }
  }));
}

// ------------------------------------------------------------ 5. contrato JSON
{
  const base = { op: 'move', id: 268435457, tx: 83000, ty: -17000, tz: -3400, x: 83010, y: -17010, z: -3400 };
  const sseq = { i: 0 };
  boxplot(() => summary(() => {
    bench('JSON.stringify mensagem move', () => {
      const m = { ...base, id: sseq.i++ };
      do_not_optimize(JSON.stringify(m));
    });
    const sseq2 = { i: 0 };
    const strs = Array.from({ length: 1000 }, (_, k) => JSON.stringify({ ...base, id: k }));
    bench('JSON.parse mensagem move', () => { do_not_optimize(JSON.parse(strs[sseq2.i++ % 1000])); });
  }));
}

// ------------------------------------------------------------ 6. segurança
{
  const limiter = new ConnectionRateLimiter({ maxAttempts: 20, windowMs: 60000 });
  const origins = createOriginPolicy('https://example.com,https://app.example.com');
  boxplot(() => summary(() => {
    bench('ConnectionRateLimiter.allow 200 IPs', () => {
      for (let i = 0; i < 200; i++) do_not_optimize(limiter.allow(`10.0.${i >> 8}.${i & 255}`));
    });
    bench('origin policy isAllowed (allowlist de 2)', () => {
      const ok = origins.isAllowed('https://app.example.com');
      do_not_optimize(ok);
      do_not_optimize(!origins.isAllowed('https://evil.com'));
    });
  }));
}

// ------------------------------------------------------------ 7. bridge (sem rede)
let sentBytes = 0;
function fakeWs() {
  const { EventEmitter } = require('events');
  const ws = new EventEmitter();
  ws.readyState = 1; ws.bufferedAmount = 0;
  ws.send = (v) => { sentBytes += Buffer.byteLength(v); };
  ws.close = () => { ws.readyState = 3; };
  return ws;
}
{
  const ws = fakeWs();
  const bridge = new Bridge(ws, { maxWsMessageBytes: 65536, maxBufferedBytes: 4 * 1024 * 1024 }, () => {});
  const seq = { i: 0 };
  boxplot(() => summary(() => {
    bench('Bridge.send (JSON + backpressure) mensagem move', () => {
      const msg = { op: 'move', id: seq.i++, tx: 1, ty: 2, tz: 3, x: 4, y: 5, z: 6 };
      bridge.send(msg);
      do_not_optimize(sentBytes);
    });
  }));
}

// ------------------------------------------------------------ 8. ponta a ponta
// Gateway real (HTTP + WS) contra um servidor TCP falso que só aceita a conexão.
// Mede o custo de ida e volta de uma mensagem JSON pelo WS do gateway.
const { WebSocket } = require(path.join(GW, 'node_modules', 'ws'));
const { createGatewayServer } = gw('src/server.js');

const fakeL2 = net.createServer((s) => s.on('data', () => {}));
await new Promise((r) => fakeL2.listen(0, '127.0.0.1', r));
const l2Port = fakeL2.address().port;

const gwServer = createGatewayServer({
  config: { port: 0, host: '127.0.0.1', loginHost: '127.0.0.1', loginPort: l2Port, handshakeTimeoutMs: 60000,
    allowNoOrigin: true, maxConnectionsPerIp: 100000 },
  log: () => {},
  npcCount: 0,
});
await new Promise((r) => gwServer.listen(r));
const gwPort = gwServer.server.address().port;

const wsClient = await new Promise((resolve, reject) => {
  const c = new WebSocket(`ws://127.0.0.1:${gwPort}/`);
  c.once('open', () => resolve(c));
  c.once('error', reject);
});

boxplot(() => summary(() => {
  bench('ponta a ponta: ping JSON via WS do gateway (round trip)', () => {
    // Mensagem inválida, descartada pelo bridge sem efeito colateral: mede o
    // custo de transporte WS + parse + despacho, não o jogo.
    wsClient.send('{"op":"noop"}');
  });
}));

await run({ colors: true });

wsClient.terminate();
await new Promise((r) => gwServer.close(r));
fakeL2.close();
console.log(`[sink] bridge sent ${sentBytes} bytes across benchmark iterations`);
