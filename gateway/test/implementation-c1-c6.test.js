// Testes de implementação C1–C4 + correções de regressão (node:test).
// Execução: node --test gateway/test/implementation-c1-c6.test.js
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
// Adaptador mínimo dos matchers usados aqui (antes bun:test) sobre node:assert.
const expect = actual => ({
  toBe: expected => assert.equal(actual, expected),
  toEqual: expected => assert.deepEqual(actual, expected),
  toBeInstanceOf: Ctor => assert.ok(actual instanceof Ctor),
  not: { toThrow: () => assert.doesNotThrow(actual) },
});
const { PacketFramer, PacketWriter, PacketReader, frame } = require('../src/l2io.js');
const { GameCrypt } = require('../src/crypt.js');

// Referência independente de framing (acumulador simples) para comparação.
function referenceFrames(chunks) {
  const acc = [], out = [];
  for (const c of chunks) {
    for (const byte of c) acc.push(byte);
    while (acc.length >= 2) {
      const total = acc[0] | (acc[1] << 8);
      if (total < 3) break;
      if (acc.length < total) break;
      out.push(acc.slice(2, total));
      acc.splice(0, total);
    }
  }
  return out;
}

function randomStream(rng, packets, maxBody) {
  const parts = [];
  for (let i = 0; i < packets; i++) {
    const n = 3 + Math.floor(rng() * maxBody);
    const p = Buffer.alloc(n);
    for (let j = 0; j < n; j++) p[j] = Math.floor(rng() * 256);
    p.writeUInt16LE(n, 0);
    parts.push(p);
  }
  return Buffer.concat(parts);
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function splitRandom(stream, rng, maxChunk) {
  const chunks = [];
  let o = 0;
  while (o < stream.length) {
    const k = 1 + Math.floor(rng() * maxChunk);
    chunks.push(stream.subarray(o, o + k));
    o += k;
  }
  return chunks;
}

describe('C1 PacketFramer (ring buffer)', () => {
  test('matches reference for every 1..3 byte fragmentation (no loss, no reorder)', () => {
    const rng = seeded(1);
    const stream = randomStream(rng, 60, 40);
    const chunks = splitRandom(stream, rng, 3);
    const got = [];
    const f = new PacketFramer(b => got.push([...b]));
    for (const c of chunks) f.push(c);
    expect(got).toEqual(referenceFrames(chunks.map(c => [...c])));
    expect(f.buffered).toBe(0);
  });

  test('matches reference across random chunk sizes over many trials', () => {
    for (let trial = 0; trial < 200; trial++) {
      const rng = seeded(100 + trial);
      const stream = randomStream(rng, 30, 500);
      const chunks = splitRandom(stream, rng, trial % 2 ? 7 : 2000);
      const got = [];
      const f = new PacketFramer(b => got.push([...b]));
      for (const c of chunks) f.push(c);
      expect(got).toEqual(referenceFrames(chunks.map(c => [...c])));
    }
  });

  test('wrap-around across the ring boundary keeps byte order', () => {
    // capacity pequeno força wrap e compactação repetidas.
    const got = [];
    const f = new PacketFramer(b => got.push([...b]), e => { throw e; }, 64);
    const pkt = (n, fill) => { const p = Buffer.alloc(n, fill); p.writeUInt16LE(n, 0); return p; };
    for (let i = 0; i < 50; i++) f.push(pkt(20, i & 0xff));
    expect(got.length).toBe(50);
    got.forEach((body, i) => expect(body[0]).toBe(i & 0xff));
  });

  test('invalid header length fails once and stops', () => {
    const errs = [], got = [];
    const f = new PacketFramer(b => got.push(b), e => errs.push(e), 64);
    f.push(Buffer.from([1, 0, 9, 9]));
    expect(errs.length).toBe(1);
    f.push(Buffer.from([3, 0, 1]));
    expect(got.length).toBe(0);
  });

  test('chunk larger than capacity fails with RangeError', () => {
    const errs = [];
    const f = new PacketFramer(() => {}, e => errs.push(e), 16);
    f.push(Buffer.alloc(32));
    expect(errs[0]).toBeInstanceOf(RangeError);
  });
});

describe('C2 GameCrypt.encrypt (prefix-XOR scan)', () => {
  // Referência: GameCrypt do commit cf3c0d7f (antes de C2), carregado do git
  // para não comparar a implementação consigo mesma. Ver test/fixtures/.
  const { GameCrypt: HeadGameCrypt } = require('./fixtures/head-crypt.js');

  test('encrypt is bit-identical to the HEAD cf3c0d7f GameCrypt for sizes 1..4096', () => {
    const key8 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    for (let n = 1; n <= 4096; n++) {
      const a = new GameCrypt(); a.setKey(key8); a._enabled = true;
      const b = new HeadGameCrypt(); b.setKey(key8); b._enabled = true;
      const data = Buffer.alloc(n);
      for (let i = 0; i < n; i++) data[i] = (i * 73 + n) & 0xff;
      const got = Buffer.from(data), exp = Buffer.from(data);
      a.encrypt(got);
      b.encrypt(exp);
      if (!got.equals(exp)) throw new Error(`mismatch at size ${n}`);
    }
  });

  test('encrypt is a no-op before the cipher is enabled (plaintext handshake)', () => {
    const g = new GameCrypt();
    g.setKey(Buffer.alloc(8, 9));
    const d = Buffer.from([1, 2, 3]);
    g.encrypt(d);
    expect([...d]).toEqual([1, 2, 3]);
  });
});

describe('C3 PacketWriter (buffer único, crescimento seguro)', () => {
  test('round-trips every scalar type through PacketReader', () => {
    const w = new PacketWriter();
    w.writeC(0xab).writeH(0x1234).writeD(-7).writeQ(123456789n).writeF(2.5).writeS('olá');
    const r = new PacketReader(Buffer.from(w.build()));
    expect(r.readC()).toBe(0xab);
    expect(r.readH()).toBe(0x1234);
    expect(r.readD()).toBe(-7);
    expect(r.readQ()).toBe(123456789n);
    expect(r.readF()).toBe(2.5);
    expect(r.readS()).toBe('olá');
  });

  test('writes remain valid after the buffer grows past MAX_DIRECT (regression)', () => {
    const w = new PacketWriter();
    w.writeB(Buffer.alloc(4000, 1));
    w.writeB(Buffer.alloc(200, 2));
    expect(() => w.writeD(5).writeC(9).writeS('x')).not.toThrow();
    const out = w.build();
    expect(out.length).toBe(4000 + 200 + 4 + 1 + 4);
    expect(out[out.length - 1]).toBe(0);
    const r = new PacketReader(Buffer.from(out));
    r.readB(4200);
    expect(r.readD()).toBe(5);
    expect(r.readC()).toBe(9);
    expect(r.readS()).toBe('x');
  });

  test('reset() reuses the writer cleanly', () => {
    const w = new PacketWriter();
    w.writeD(1);
    w.reset();
    w.writeC(7);
    expect([...w.build()]).toEqual([7]);
  });
});

describe('C4 outbound game path (regression: TCP, not browser WS)', () => {
  test('gameclient._send writes encrypted frame to the L2 TCP socket', async () => {
    const { GameSession } = require('../src/gameclient.js');
    const game = new GameSession();
    const written = [];
    game.sock = { writable: true, write: (b) => { written.push(Buffer.from(b)); return true; } };
    game.wsBridge = { ws: { readyState: 1, write() { throw new Error('must not write browser ws'); }, send() { throw new Error('must not send browser ws'); } } };
    game.crypt._enabled = false; // plaintext, para verificar o framing puro
    const ok = game._send(Buffer.from([0x00, 0x01]));
    expect(ok).toBe(true);
    expect(written.length).toBe(1);
    expect([...written[0]]).toEqual([4, 0, 0x00, 0x01]);
  });

  test('gameclient._send refuses to send when the browser WS is closed', () => {
    const { GameSession } = require('../src/gameclient.js');
    const game = new GameSession();
    game.sock = { writable: true, write: () => { throw new Error('must not write'); } };
    game.wsBridge = { ws: { readyState: 3 } };
    expect(game._send(Buffer.from([1]))).toBe(false);
    expect(game.closed).toBe(true);
  });
});
