'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');

test('a packet that does not fit the length header is refused before the cipher moves', () => {
  const game = new GameSession(), out = [];
  let ciphered = 0;
  game.sock = { writable: true, write: bytes => out.push(bytes.length) };
  game.crypt.encrypt = () => { ciphered++; };
  assert.throws(() => game._send(new PacketWriter().writeC(0xcc).writeS('a'.repeat(33000)).build()), RangeError);
  assert.equal(ciphered, 0);
  game._send(new PacketWriter().writeC(0xcf).build());
  assert.deepEqual([ciphered, out], [1, [3]]);
});
