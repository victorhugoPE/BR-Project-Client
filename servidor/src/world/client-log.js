// client-log.js — POST /client-log: one problem report from a player's browser
// (editor/world/js/client-log.js), written as a single JSON line to stdout so it
// lands in the broker log next to the gateway lines. Added 2026-12-18 after a
// phone froze under autofarm with nothing in any log.
//
// Public endpoint: small body cap, per-IP rate limit, every field cut to size,
// no storage besides the log line.

export const CLIENT_LOG_PATH = '/client-log';
const MAX_BODY_BYTES = 8 * 1024;
const REQUESTS_PER_MINUTE = 30;
const KINDS = new Set(['error', 'rejection', 'frame', 'stall', 'curtain', 'taps', 'slide', 'boot', 'net', 'window', 'system']);

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);

/** Validates one report -> a flat object safe to log. Throws on garbage. */
export function parseClientReport(body) {
  if (!body || typeof body !== 'object') throw new Error('body must be an object');
  const kind = str(body.kind, 24);
  if (!KINDS.has(kind)) throw new Error('unknown kind');
  let ctx = null;
  if (body.ctx && typeof body.ctx === 'object') {
    ctx = {};
    for (const [k, v] of Object.entries(body.ctx).slice(0, 24)) {
      const key = String(k).slice(0, 32);
      if (typeof v === 'number' && Number.isFinite(v)) ctx[key] = v;
      else if (typeof v === 'boolean' || v === null) ctx[key] = v;
      else if (typeof v === 'string') ctx[key] = v.slice(0, 120);
    }
  }
  return {
    kind,
    msg: str(body.msg, 400),
    stack: str(body.stack, 1500),
    ms: typeof body.ms === 'number' && Number.isFinite(body.ms) ? Math.round(body.ms) : null,
    release: str(body.release, 32),
    ctx,
  };
}

export function createClientLog({ now = Date.now, log = (line) => console.log(line) } = {}) {
  const hits = new Map();
  const limited = (ip) => {
    const t = now();
    const h = hits.get(ip);
    if (!h || t - h.windowStart >= 60_000) {
      if (hits.size > 5000) hits.clear();
      hits.set(ip, { windowStart: t, count: 1 });
      return false;
    }
    h.count++;
    return h.count > REQUESTS_PER_MINUTE;
  };
  const done = (res, status) => { res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Length': 0 }); res.end(); };
  return {
    async handle(req, res) {
      if (req.method !== 'POST') { done(res, 405); return; }
      const ip = String(req.headers['cf-connecting-ip'] || req.socket?.remoteAddress || '?');
      if (limited(ip)) { done(res, 429); return; }
      let text = '';
      try {
        text = await new Promise((resolve, reject) => {
          let size = 0; const chunks = [];
          req.on('data', (c) => {
            size += c.length;
            if (size > MAX_BODY_BYTES) { reject(new Error('too large')); req.destroy(); return; }
            chunks.push(c);
          });
          req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          req.on('error', reject);
        });
        const report = parseClientReport(JSON.parse(text));
        log(`[client-log] ${JSON.stringify({ t: new Date(now()).toISOString(), ip, ua: str(req.headers['user-agent'], 160), ...report })}`);
      } catch {
        done(res, 400);
        return;
      }
      done(res, 204);
    },
  };
}
