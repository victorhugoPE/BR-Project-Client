'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rig } = require('./helpers-bridge.js');

// getUserCommandList() of every handler in handler/usercommandhandlers
const IDS = [0, 52, 61, 62, 77, 81, 88, 89, 90, 93, 96, 97, 99, 100, 109, 110, 203];

function clocked() {
  const r = rig();
  let now = 1000;
  r.bridge._now = () => now;
  r.tick = (ms = 500) => { now += ms; };
  return r;
}

test('userCommand sends RequestUserCommand for every handled id', async () => {
  const r = clocked();
  for (const id of IDS) { await r.op({ op: 'userCommand', id }); r.tick(); }
  assert.deepEqual(r.sent.map(p => [p[0], p.readInt32LE(1)]), IDS.map(id => [0xaa, id]));
});

test('userCommand drops ids outside the list and bad types', async () => {
  const r = clocked();
  for (const id of [1, 51, 98, 111, -1, '52', 52.5, null, undefined, {}, [52]]) {
    await r.op({ op: 'userCommand', id }); r.tick();
  }
  assert.equal(r.sent.length, 0);
});

test('userCommand is limited to one per 500 ms', async () => {
  const r = clocked();
  await r.op({ op: 'userCommand', id: 0 });
  r.tick(499);
  await r.op({ op: 'userCommand', id: 0 });
  assert.equal(r.sent.length, 1);
  r.tick(1);
  await r.op({ op: 'userCommand', id: 0 });
  assert.equal(r.sent.length, 2);
});

test('userCommand before entering the world sends nothing', async () => {
  const r = clocked();
  r.game.state = 'AUTHED';
  await r.op({ op: 'userCommand', id: 0 });
  assert.equal(r.sent.length, 0);
});
