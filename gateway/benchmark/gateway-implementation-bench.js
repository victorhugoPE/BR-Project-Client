// Benchmark do gateway — mitata sob Bun (regra:
// Execução: cd gateway && bun run benchmark/gateway-implementation-bench.js
//
// Regras aplicadas:
//  - do_not_optimize sobre o resultado de cada operação (impede eliminação pelo JIT);
//  - construção de framer/writer medida em bench separado do regime permanente;
//  - comparações HEAD × atual na mesma execução, via summary.
'use strict';

import { run, bench, boxplot, summary, do_not_optimize } from 'mitata';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const __dirname_gw = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const { PacketFramer, PacketWriter, packetWriterPool, frame } = require('../src/l2io.js');
const { GameCrypt } = require('../src/crypt.js');
const { GameSession } = require('../src/gameclient.js');
const { ConnectionRateLimiter } = require('../src/gateway-security.js');

// Implementação de referência (HEAD cf3c0d7f), carregada do git para comparação real.
const headFiles = {
  l2io: execFileSync('git', ['show', 'cf3c0d7f:gateway/src/l2io.js'], { encoding: 'utf8' }),
  crypt: execFileSync('git', ['show', 'cf3c0d7f:gateway/src/crypt.js'], { encoding: 'utf8' }),
};
const benchDir = path.join(os.tmpdir(), 'brpc-gateway-head-bench');
fs.mkdirSync(benchDir, { recursive: true });
const blowfishAbs = path.resolve(__dirname_gw, '../src/blowfish.js').split(path.sep).join('/');
fs.writeFileSync(path.join(benchDir, 'l2io-head.js'), headFiles.l2io);
fs.writeFileSync(path.join(benchDir, 'crypt-head.js'), headFiles.crypt.replace(/require\('\.\/blowfish\.js'\)/g, `require('${blowfishAbs}')`));
const HEAD_L2 = require(path.join(benchDir, 'l2io-head.js'));
const HEAD_CRYPT = require(path.join(benchDir, 'crypt-head.js'));

function makePacket(bodyLen) {
  const total = 2 + bodyLen;
  const buf = Buffer.alloc(total);
  buf.writeUInt16LE(total, 0);
  for (let i = 0; i < bodyLen; i++) buf[2 + i] = (i * 31 + 7) & 0xff;
  return buf;
}
const stream1k = Buffer.concat(Array(16).fill(makePacket(62)));
const chunks100 = [];
for (let o = 0; o < stream1k.length; o += 100) chunks100.push(stream1k.subarray(o, Math.min(o + 100, stream1k.length)));

const key8 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);

// ---------------------------------------------------------------- C1 framer
boxplot(() => summary(() => {
  bench('C1 HEAD framer 1KiB em chunks 100B (reutilizado)', () => {
    const f = new HEAD_L2.PacketFramer(() => {});
    for (const c of chunks100) f.push(c);
    do_not_optimize(f);
  });
  bench('C1 atual framer 1KiB em chunks 100B (reutilizado)', () => {
    const f = new PacketFramer(() => {});
    for (const c of chunks100) f.push(c);
    do_not_optimize(f);
  });
}));

// Regime permanente real: framer reutilizado (1 por conexão em produção).
{
  const steady = new PacketFramer(() => {});
  const steadyHead = new HEAD_L2.PacketFramer(() => {});
  boxplot(() => summary(() => {
    bench('C1 regime permanente HEAD (framer já existente)', () => {
      for (const c of chunks100) steadyHead.push(c);
      do_not_optimize(steadyHead.buffered ?? 0);
    });
    bench('C1 regime permanente atual (framer já existente)', () => {
      steady.clear();
      for (const c of chunks100) steady.push(c);
      do_not_optimize(steady.buffered);
    });
  }));
}

// Custo de construção, separado do regime permanente.
boxplot(() => summary(() => {
  bench('C1 construção framer atual (alloc 64KiB)', () => {
    do_not_optimize(new PacketFramer(() => {}));
  });
}));

// ---------------------------------------------------------------- C2 cifra
boxplot(() => summary(() => {
  for (const size of [16, 256, 1024]) {
    const body = Buffer.alloc(size, 0x11);
    bench(`C2 HEAD GameCrypt.encrypt ${size}B`, () => {
      const g = new HEAD_CRYPT.GameCrypt(); g.setKey(key8); g._enabled = true;
      const b = Buffer.from(body); g.encrypt(b); do_not_optimize(b);
    });
    bench(`C2 atual GameCrypt.encrypt ${size}B`, () => {
      const g = new GameCrypt(); g.setKey(key8); g._enabled = true;
      const b = Buffer.from(body); g.encrypt(b); do_not_optimize(b);
    });
  }
}));

// ---------------------------------------------------------------- C3 writer
boxplot(() => summary(() => {
  for (const size of [16, 256, 1024]) {
    const body = Buffer.alloc(size, 0x22);
    bench(`C3 writeB ${size}B (pool)`, () => {
      const w = packetWriterPool.acquire();
      w.writeC(0x12).writeD(1).writeD(2).writeD(3).writeD(4).writeB(body);
      do_not_optimize(w.build());
      packetWriterPool.release(w);
    });
  }
}));

// ---------------------------------------------------------------- C4 saída C2S
{
  const game = new GameSession();
  game.sock = { writable: true, write: (b) => { do_not_optimize(b); return true; } };
  game.wsBridge = { ws: { readyState: 1 } };
  game.crypt._enabled = true;
  game.crypt.setKey(key8);
  const body = Buffer.alloc(64, 0x33);
  boxplot(() => summary(() => {
    bench('C4 gameclient._send 64B (encrypt+frame+sock.write)', () => { game._send(body); });
  }));
}

// ---------------------------------------------------------------- C5 rate limiter
{
  const limiter = new ConnectionRateLimiter({ maxAttempts: 20, windowMs: 60000 });
  boxplot(() => summary(() => {
    bench('C5 ConnectionRateLimiter.allow 200 IPs', () => {
      for (let i = 0; i < 200; i++) do_not_optimize(limiter.allow(`10.0.0.${i % 256}`));
    });
  }));
}

await run();
