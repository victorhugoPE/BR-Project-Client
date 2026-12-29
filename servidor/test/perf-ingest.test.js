import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAssetServer } from '../src/world/server.js';
import { PERF_PATH, createPerfIngest, parsePerfBatch, PerfInputError } from '../src/world/perf-ingest.js';

const SESSION = { id: '0b5f4d1e-8a2c-4c3e-9f1a-2b3c4d5e6f70', mobile: true, gpu: 'Mali-G52', dpr: 2 };
const SAMPLE = { t_ms: 2000, variant: 'base', tile: '22_22', frames: 30, fps: 15, frame_p95_ms: 90, draw_calls: 681 };

async function withServer(perfSink, fn) {
  const s = createAssetServer({ host: '127.0.0.1', port: 0, perfSink });
  await new Promise(r => s.server.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${s.server.address().port}`); }
  finally { await new Promise(r => s.close(r)); }
}
const post = (base, body, raw = false) => fetch(base + PERF_PATH, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw ? body : JSON.stringify(body),
});

test('parsePerfBatch keeps known fields and drops unknown ones', () => {
  const b = parsePerfBatch({ session: { ...SESSION, evil: 'x' }, samples: [{ ...SAMPLE, bogus: 1, fps: 15.5 }], events: [{ t_ms: 1, kind: 'tile', data: { to: '22_22' } }] });
  assert.equal(b.session.id, SESSION.id);
  assert.equal(b.session.mobile, 1);
  assert.equal(b.samples[0].fps, 15.5);
  assert.equal(b.samples[0].draw_calls, 681);
  assert.equal('bogus' in b.samples[0], false);
  assert.equal(b.events[0].data, '{"to":"22_22"}');
});

test('parsePerfBatch rejects a missing uuid, oversized batches and samples without fps', () => {
  assert.throws(() => parsePerfBatch({ session: { id: 'nope' } }), PerfInputError);
  assert.throws(() => parsePerfBatch({ session: SESSION, samples: Array(121).fill(SAMPLE) }), PerfInputError);
  assert.throws(() => parsePerfBatch({ session: SESSION, samples: [{ frames: 3 }] }), PerfInputError);
});

test('non-numeric metrics become null instead of strings reaching SQL', () => {
  const b = parsePerfBatch({ session: SESSION, samples: [{ ...SAMPLE, draw_calls: '1; DROP TABLE x' }] });
  assert.equal(b.samples[0].draw_calls, null);
});

test('POST stores the batch through the sink', async () => {
  const written = [];
  await withServer({ write: async (b) => { written.push(b); } }, async (base) => {
    const res = await post(base, { session: SESSION, samples: [SAMPLE] });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, samples: 1, events: 0 });
  });
  assert.equal(written.length, 1);
  assert.equal(written[0].samples[0].tile, '22_22');
});

test('without a configured database the endpoint answers 503', async () => {
  await withServer(null, async (base) => {
    assert.equal((await post(base, { session: SESSION })).status, 503);
  });
});

test('bad json and bad batches answer 400; GET answers 405', async () => {
  await withServer({ write: async () => {} }, async (base) => {
    assert.equal((await post(base, '{not json', true)).status, 400);
    assert.equal((await post(base, { session: { id: 'x' } })).status, 400);
    assert.equal((await fetch(base + PERF_PATH)).status, 405);
  });
});

test('a sink failure answers 500 without crashing the server', async () => {
  await withServer({ write: async () => { throw new Error('db down'); } }, async (base) => {
    assert.equal((await post(base, { session: SESSION })).status, 500);
    assert.equal((await fetch(base + '/healthz')).status, 200);
  });
});

test('more than 120 requests a minute from one ip answer 429', async () => {
  let t = 0;
  const ingest = createPerfIngest({ sink: { write: async () => {} }, now: () => t });
  const statuses = [];
  for (let i = 0; i < 121; i++) {
    const req = fakeReq(JSON.stringify({ session: SESSION }));
    const res = fakeRes();
    await ingest.handle(req, res);
    statuses.push(res.status);
  }
  assert.equal(statuses[119], 200);
  assert.equal(statuses[120], 429);
  t = 60_000;   // next minute
  const res = fakeRes();
  await ingest.handle(fakeReq(JSON.stringify({ session: SESSION })), res);
  assert.equal(res.status, 200);
});

function fakeReq(body) {
  const listeners = {};
  const req = {
    method: 'POST', headers: {}, socket: { remoteAddress: '10.0.0.1' },
    on(ev, fn) { listeners[ev] = fn; if (ev === 'end') queueMicrotask(() => { listeners.data?.(Buffer.from(body)); fn(); }); return req; },
    destroy() {},
  };
  return req;
}
function fakeRes() {
  return { status: 0, writeHead(s) { this.status = s; }, end() {} };
}
