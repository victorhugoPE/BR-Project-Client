// HTTP via the Cloudflare tunnel → 301 to HTTPS; local requests untouched.
import test from 'node:test';
import assert from 'node:assert/strict';

test('httpsRedirectTarget', async () => {
  const { httpsRedirectTarget } = await import('../src/world/server.js');
  const req = (headers, url = '/x?y=1') => ({ headers, url });
  assert.equal(httpsRedirectTarget(req({ host: 'play.example.com', 'cf-visitor': '{"scheme":"http"}' })),
    'https://play.example.com/x?y=1');
  assert.equal(httpsRedirectTarget(req({ host: 'play.example.com', 'x-forwarded-proto': 'http' })),
    'https://play.example.com/x?y=1');
  assert.equal(httpsRedirectTarget(req({ host: 'play.example.com', 'cf-visitor': '{"scheme":"https"}' })), null);
  assert.equal(httpsRedirectTarget(req({ host: '127.0.0.1:8083' })), null);
  // cloudflared rewrites Host to the origin: redirect to the public host.
  assert.equal(httpsRedirectTarget(req({ host: '127.0.0.1:8083', 'cf-visitor': '{"scheme":"http"}', 'x-forwarded-proto': 'http' }), 'play.example.com'),
    'https://play.example.com/x?y=1');
  assert.equal(httpsRedirectTarget(req({ host: '127.0.0.1:8083', 'cf-visitor': '{"scheme":"https"}', 'x-forwarded-proto': 'https' })), null);
  assert.equal(httpsRedirectTarget(req({ host: 'localhost:8083', 'x-forwarded-proto': 'http' })), null);
});
