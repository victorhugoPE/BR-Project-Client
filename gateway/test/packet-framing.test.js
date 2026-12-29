'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketFramer, frame } = require('../src/l2io.js');

test('fragmented headers and coalesced packets preserve every byte in order', () => {
  const received = [], f = new PacketFramer(body => received.push([...body]));
  f.push(Buffer.from([4]));
  assert.deepEqual(received, []);
  f.push(Buffer.from([0, 8]));
  assert.deepEqual(received, []);
  f.push(Buffer.from([9, 3, 0, 17, 5, 0, 32]));
  assert.deepEqual(received, [[8, 9], [17]]);
  f.push(Buffer.from([33, 34]));
  assert.deepEqual(received, [[8, 9], [17], [32, 33, 34]]);
  assert.equal(f.buf.length, 0);
});

for (const total of [0, 1, 2]) {
  test(`invalid frame length ${total} rejects once without decoding or looping`, () => {
    const errors = [], received = [];
    const f = new PacketFramer(body => received.push(body), error => errors.push(error));
    f.push(Buffer.from([total, 0, 3, 0, 17]));
    assert.equal(received.length, 0);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /invalid L2 packet length/);
    assert.equal(f.buf.length, 0);
    f.push(Buffer.from([3, 0, 17]));
    assert.equal(received.length, 0, 'failed framing cannot resume an ambiguous stream');
    assert.equal(errors.length, 1);
  });
}

test('largest uint16-framed payload works across many chunks', () => {
  const payload = Buffer.alloc(65533, 0xa5), received = [];
  const f = new PacketFramer(body => received.push(body));
  f.push(Buffer.from([255, 255]));
  for (let offset = 0; offset < payload.length; offset += 8192)
    f.push(payload.subarray(offset, offset + 8192));
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], payload);
});

test('a 300 KB burst in random chunks grows the buffer and keeps every byte', () => {
  let seed = 7;
  const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const bodies = [], packets = [];
  for (let size = 0; size < 300 * 1024;) {
    const body = Buffer.alloc(1 + rnd(900));
    for (let i = 0; i < body.length; i++) body[i] = rnd(256);
    bodies.push(body);
    packets.push(frame(body));
    size += body.length + 2;
  }
  const stream = Buffer.concat(packets), received = [], errors = [];
  const f = new PacketFramer(body => received.push(body), error => errors.push(error));
  f.push(stream.subarray(0, 100));             // partial packet left in the buffer
  f.push(stream.subarray(100, 100 + 65536));   // the read that used to kill the session
  for (let offset = 100 + 65536; offset < stream.length;) {
    const size = 1 + rnd(120 * 1024);
    f.push(stream.subarray(offset, offset + size));
    offset += size;
  }
  assert.deepEqual(errors, []);
  assert.equal(received.length, bodies.length);
  assert.ok(Buffer.concat(received).equals(Buffer.concat(bodies)));
  assert.equal(f.buffered, 0);
});

test('the grown buffer has a hard ceiling of 1 MiB', () => {
  const errors = [], f = new PacketFramer(() => {}, error => errors.push(error));
  f.push(Buffer.alloc(1024 * 1024 + 1));
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /ring buffer/);
});
