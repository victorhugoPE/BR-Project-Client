// POST /client-log: validation, size cap, rate limit, one log line per report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createClientLog, parseClientReport } from '../src/world/client-log.js';

function req(body, { method = 'POST', ip = '1.1.1.1' } = {}) {
  const r = new EventEmitter();
  r.method = method; r.headers = { 'cf-connecting-ip': ip, 'user-agent': 'UA' }; r.socket = {};
  r.destroy = () => {};
  setImmediate(() => { if (body != null) r.emit('data', Buffer.from(body)); r.emit('end'); });
  return r;
}
function res() { return { status: 0, writeHead(s) { this.status = s; }, end() {} }; }

test('a valid report is logged once and answered 204', async () => {
  const lines = [];
  const h = createClientLog({ log: (l) => lines.push(l), now: () => 0 });
  const r = res();
  await h.handle(req(JSON.stringify({ kind: 'frame', msg: 'boom', ctx: { farm: true, n: 3, o: { x: 1 } } })), r);
  assert.equal(r.status, 204);
  assert.equal(lines.length, 1);
  const rec = JSON.parse(lines[0].replace('[client-log] ', ''));
  assert.equal(rec.kind, 'frame');
  assert.deepEqual(rec.ctx, { farm: true, n: 3 });   // nested objects dropped
  assert.equal(rec.ip, '1.1.1.1');
});

test('garbage, unknown kinds, GET and oversized bodies are refused', async () => {
  const h = createClientLog({ log: () => assert.fail('must not log') });
  for (const [b, opt, want] of [['{', {}, 400], [JSON.stringify({ kind: 'x' }), {}, 400], [null, { method: 'GET' }, 405],
    [JSON.stringify({ kind: 'error', msg: 'a'.repeat(9000) }), {}, 400]]) {
    const r = res(); await h.handle(req(b, opt), r); assert.equal(r.status, want);
  }
  assert.throws(() => parseClientReport(null));
});

test('more than 30 reports a minute from one IP get 429', async () => {
  const h = createClientLog({ log: () => {}, now: () => 0 });
  let last = 0;
  for (let i = 0; i < 31; i++) { const r = res(); await h.handle(req(JSON.stringify({ kind: 'error', msg: 'm' })), r); last = r.status; }
  assert.equal(last, 429);
});

test('the isolator report kinds are accepted', () => {
  for (const kind of ['boot', 'net', 'window', 'system']) assert.equal(parseClientReport({ kind }).kind, kind);
});
