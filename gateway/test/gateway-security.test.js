'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  DEFAULT_ALLOWED_ORIGINS,
  createOriginPolicy,
  ConnectionRateLimiter,
} = require('../src/gateway-security.js');

test('default origin policy allows only the local development origins', () => {
  const policy = createOriginPolicy();

  for (const origin of DEFAULT_ALLOWED_ORIGINS) {
    assert.equal(policy.isAllowed(origin), true, origin);
  }
  assert.equal(policy.isAllowed('https://evil.example'), false);
  assert.equal(policy.isAllowed(undefined), false);
});

test('origin policy accepts an explicit allowlist and trims entries', () => {
  const policy = createOriginPolicy(' https://game.example , http://localhost:8090 ');

  assert.equal(policy.isAllowed('https://game.example'), true);
  assert.equal(policy.isAllowed('http://localhost:8090'), true);
  assert.equal(policy.isAllowed('http://untrusted.test:8090'), false);
});

test('origin policy can explicitly allow non-browser clients without Origin', () => {
  const policy = createOriginPolicy('', { allowNoOrigin: true });

  assert.equal(policy.isAllowed(undefined), true);
  assert.equal(policy.isAllowed(''), true);
});

test('rate limiter allows a bounded burst and rejects the next connection', () => {
  const limiter = new ConnectionRateLimiter({ maxAttempts: 2, windowMs: 1000 });

  assert.equal(limiter.allow('192.0.2.10', 0), true);
  assert.equal(limiter.allow('192.0.2.10', 1), true);
  assert.equal(limiter.allow('192.0.2.10', 2), false);
  assert.equal(limiter.allow('192.0.2.11', 2), true);
});

test('rate limiter expires attempts after the configured window', () => {
  const limiter = new ConnectionRateLimiter({ maxAttempts: 1, windowMs: 1000 });

  assert.equal(limiter.allow('192.0.2.10', 100), true);
  assert.equal(limiter.allow('192.0.2.10', 500), false);
  assert.equal(limiter.allow('192.0.2.10', 1100), true);
});

test('rate limiter rejects invalid addresses instead of sharing a global bucket', () => {
  const limiter = new ConnectionRateLimiter({ maxAttempts: 1, windowMs: 1000 });

  assert.equal(limiter.allow('', 0), false);
  assert.equal(limiter.allow(null, 0), false);
});

// Behind the Cloudflare tunnel every socket is 127.0.0.1: the per-IP connection
// limit must count the player's real IP, or 20 entries/min cap the whole server.
test('rate-limit key: the real player IP behind the local tunnel, the socket IP otherwise', () => {
  const { rateLimitKey } = require('../src/gateway-security.js');
  const req = (addr, headers = {}) => ({ socket: { remoteAddress: addr }, headers });
  assert.equal(rateLimitKey(req('127.0.0.1', { 'cf-connecting-ip': '2804:214::1' })), '2804:214::1');
  assert.equal(rateLimitKey(req('::ffff:127.0.0.1', { 'cf-connecting-ip': '200.1.2.3' })), '200.1.2.3');
  assert.equal(rateLimitKey(req('::1', { 'x-forwarded-for': '200.9.9.9, 10.0.0.1' })), '200.9.9.9');
  // a direct (non-loopback) connection cannot pick its own key with a header
  assert.equal(rateLimitKey(req('45.6.7.8', { 'cf-connecting-ip': '1.1.1.1' })), '45.6.7.8');
  assert.equal(rateLimitKey(req('127.0.0.1')), '127.0.0.1');
});

test('two players behind the tunnel no longer share the 20-per-minute bucket', () => {
  const { rateLimitKey } = require('../src/gateway-security.js');
  const limiter = new ConnectionRateLimiter({ maxAttempts: 20, windowMs: 60000 });
  const tunnel = (ip) => ({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': ip } });
  for (let i = 0; i < 20; i++) assert.equal(limiter.allow(rateLimitKey(tunnel('200.0.0.1')), 1000), true);
  assert.equal(limiter.allow(rateLimitKey(tunnel('200.0.0.1')), 1000), false, 'same player still limited');
  assert.equal(limiter.allow(rateLimitKey(tunnel('200.0.0.2')), 1000), true, 'another player is not');
  limiter.clear();
});
