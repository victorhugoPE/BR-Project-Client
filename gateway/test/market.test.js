'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { buildMarketBypass, readMarketData, MARKET_EX_ID } = require('../src/market.js');

test('state, mine and sellable take no arguments', () => {
  assert.equal(buildMarketBypass({ action: 'state' }), '_market state');
  assert.equal(buildMarketBypass({ action: 'mine', extra: 'x' }), '_market mine');
  assert.equal(buildMarketBypass({ action: 'sellable' }), '_market sellable');
});

test('list encodes page, sort and search text', () => {
  assert.equal(buildMarketBypass({ action: 'list' }), '_market list 0 new all all -');
  assert.equal(
    buildMarketBypass({ action: 'list', page: 2, sort: 'price_asc', category: 'weapon', grade: 'b', query: 'Sword of Valhalla' }),
    '_market list 2 price_asc weapon b Sword%20of%20Valhalla',
  );
  assert.equal(buildMarketBypass({ action: 'list', sort: 'drop table', category: 'x;y', grade: 'z' }),
    '_market list 0 new all all -');
});

test('list search is trimmed to 40 characters', () => {
  const out = buildMarketBypass({ action: 'list', query: 'a'.repeat(100) });
  assert.equal(out, `_market list 0 new all all ${'a'.repeat(40)}`);
});

test('sell, buy and cancel require positive integers', () => {
  assert.equal(buildMarketBypass({ action: 'sell', objectId: 268500001, count: 30, unitPrice: 5 }),
    '_market sell 268500001 30 5');
  assert.equal(buildMarketBypass({ action: 'buy', listingId: 12, count: 3, unitPrice: 7 }), '_market buy 12 3 7');
  assert.equal(buildMarketBypass({ action: 'cancel', listingId: 12 }), '_market cancel 12');
  assert.equal(buildMarketBypass({ action: 'sell', objectId: 1, count: 0, unitPrice: 5 }), null);
  assert.equal(buildMarketBypass({ action: 'buy', listingId: -1, count: 1, unitPrice: 1 }), null);
  assert.equal(buildMarketBypass({ action: 'cancel', listingId: '12 ; admin_kill' }), null);
  assert.equal(buildMarketBypass({ action: 'sell', objectId: 1, count: 1, unitPrice: 2.5 }), null);
});

test('unknown actions are rejected', () => {
  assert.equal(buildMarketBypass({ action: 'admin' }), null);
  assert.equal(buildMarketBypass({}), null);
});

test('readMarketData parses the JSON string after the ex id', () => {
  const w = new PacketWriter().writeS(JSON.stringify({ t: 'state', enabled: true, tickets: 12 }));
  const r = new PacketReader(w.build());
  assert.deepEqual(readMarketData(r), { t: 'state', enabled: true, tickets: 12 });
  assert.equal(MARKET_EX_ID, 0x0e1b);
});

test('readMarketData rejects payloads that are not objects', () => {
  const w = new PacketWriter().writeS('[1,2]');
  assert.throws(() => readMarketData(new PacketReader(w.build())), /market/);
});
