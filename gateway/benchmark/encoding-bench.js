// Benchmark de codificação do gateway (sem rede, sem gameserver).
// Mede as etapas de CPU do caminho de saída/entrada L2:
//   - PacketWriter (serialização de campos)
//   - GameCrypt.encrypt / decrypt (XOR por byte, caminho quente do jogo)
// - LoginCrypt (Blowfish 1:1 servidor + checksum) — usado no login
//   - PacketFramer (reagrupamento de stream TCP com Buffer.concat)
//   - JSON stringify/parse (contrato WS com o browser)
//
// Uso:  node benchmark/encoding-bench.js [--iters N] [--json out.json]
// Saída: média/p50/p99 em ns/op e throughput (MB/s, pacotes/s).
'use strict';

const { performance } = require('perf_hooks');
const { PacketWriter, PacketFramer, frame } = require('../src/l2io.js');
const { GameCrypt, LoginCrypt } = require('../src/crypt.js');

const argv = process.argv.slice(2);
const argVal = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const ITERS = Number(argVal('--iters', 20000));
const WARMUP = Math.max(1000, Math.floor(ITERS / 10));
const JSON_OUT = argVal('--json', null);

// Tamanhos típicos de pacotes L2 (bytes de corpo, sem header).
const SIZES = [16, 64, 256, 1024];

function makeBody(size) {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size; i++) b[i] = (i * 31 + 7) & 0xff;
  return b;
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

// Executa fn ITERS vezes, mede cada chamada com hrtime (amostra p50/p99).
// Amostrar cada op é caro; por isso medimos blocos de BATCH ops.
function bench(name, bytesPerOp, fn) {
  const BATCH = 64;
  for (let i = 0; i < WARMUP; i++) fn(i);

  const samples = [];
  const batches = Math.max(1, Math.floor(ITERS / BATCH));
  const t0 = performance.now();
  for (let b = 0; b < batches; b++) {
    const s = performance.now();
    for (let j = 0; j < BATCH; j++) fn(b * BATCH + j);
    samples.push((performance.now() - s) * 1e6 / BATCH); // ns/op
  }
  const totalMs = performance.now() - t0;
  const ops = batches * BATCH;
  samples.sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const res = {
    name,
    ops,
    nsPerOpMean: round(mean),
    nsPerOpP50: round(percentile(samples, 50)),
    nsPerOpP99: round(percentile(samples, 99)),
    opsPerSec: Math.round(ops / (totalMs / 1000)),
    mbPerSec: bytesPerOp ? round((bytesPerOp * ops) / (totalMs / 1000) / (1024 * 1024)) : null,
  };
  return res;
}

function round(v) { return Math.round(v * 100) / 100; }

const results = [];

// 1) PacketWriter: serialização típica (opcode + 4 D + 1 S)
for (const size of SIZES) {
  const body = makeBody(size);
  results.push(bench(`PacketWriter.writeB size=${size}`, size, () => {
    new PacketWriter().writeC(0x12).writeD(1).writeD(2).writeD(3).writeD(4).writeB(body).build();
  }));
}

// 2) GameCrypt encrypt/decrypt (XOR stream, caminho quente de jogo)
for (const size of SIZES) {
  const key = Buffer.alloc(8, 0x5a);
  const enc = new GameCrypt();
  enc.setKey(key);
  enc._enabled = true;
  const dec = new GameCrypt();
  dec.setKey(key);
  dec._enabled = true;
  const body = makeBody(size);
  results.push(bench(`GameCrypt.encrypt size=${size}`, size, () => {
    const buf = Buffer.from(body);
    enc.encrypt(buf);
  }));
  results.push(bench(`GameCrypt.decrypt size=${size}`, size, () => {
    const buf = Buffer.from(body);
    dec.decrypt(buf);
  }));
}

// 3) LoginCrypt (Blowfish 1:1 + checksum) — usado no login, não no jogo
for (const size of [64, 256]) {
  const lc = new LoginCrypt();
  lc.setKey(Buffer.alloc(16, 0x3c));
  const body = makeBody(size);
  results.push(bench(`LoginCrypt.encrypt size=${size}`, size, () => {
    lc.encrypt(body);
  }));
}

// 4) PacketFramer: stream com pacotes de 64 bytes concatenados e chunks de 1 KiB
{
  const pkt = frame(makeBody(62));
  const stream = Buffer.concat(Array(16).fill(pkt)); // 1 KiB de stream
  results.push(bench('PacketFramer.push 1KiB (16 pkt, chunk=1KiB)', stream.length, () => {
    let n = 0;
    const f = new PacketFramer(() => { n++; });
    f.push(stream);
  }));
  // Chunks fragmentados em 100 bytes: exercita Buffer.concat em cada push
  results.push(bench('PacketFramer.push 1KiB fragmentado (100B chunks)', stream.length, () => {
    const f = new PacketFramer(() => {});
    for (let o = 0; o < stream.length; o += 100) f.push(stream.subarray(o, Math.min(o + 100, stream.length)));
  }));
}

// 5) JSON (contrato WS com o browser)
{
  const msg = { op: 'addPlayer', id: 268435456, name: 'Dwarf', race: 2, classId: 53, x: 1234, y: -5678, z: -3000, heading: 12345 };
  const text = JSON.stringify(msg);
  results.push(bench('JSON.stringify addPlayer', text.length, () => { JSON.stringify(msg); }));
  results.push(bench('JSON.parse addPlayer', text.length, () => { JSON.parse(text); }));
}

// Relatório
const pad = (s, n) => String(s).padEnd(n);
console.log(`\nBenchmark de codificação — iters=${ITERS} warmup=${WARMUP} node=${process.version}\n`);
console.log(pad('benchmark', 52) + pad('ns/op mean', 14) + pad('p50', 12) + pad('p99', 12) + pad('ops/s', 14) + 'MB/s');
console.log('-'.repeat(110));
for (const r of results) {
  console.log(
    pad(r.name, 52) +
    pad(r.nsPerOpMean, 14) +
    pad(r.nsPerOpP50, 12) +
    pad(r.nsPerOpP99, 12) +
    pad(r.opsPerSec, 14) +
    (r.mbPerSec ?? '-')
  );
}

if (JSON_OUT) {
  require('fs').writeFileSync(JSON_OUT, JSON.stringify({ node: process.version, iters: ITERS, results }, null, 2));
  console.log(`\nResultados gravados em ${JSON_OUT}`);
}
