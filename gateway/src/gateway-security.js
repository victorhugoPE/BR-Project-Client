'use strict';

const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'http://localhost:8090',
  'http://127.0.0.1:8090',
  'http://localhost:8083',
  'http://127.0.0.1:8083',
]);

function normalizeOrigin(origin) {
  return typeof origin === 'string' ? origin.trim() : '';
}

function createOriginPolicy(allowlist = '', options = {}) {
  const allowNoOrigin = !!options.allowNoOrigin;
  const set = new Set();

  if (typeof allowlist === 'string' && allowlist.trim()) {
    for (const item of allowlist.split(',')) {
      const normalized = normalizeOrigin(item);
      if (normalized) set.add(normalized);
    }
  } else if (Array.isArray(allowlist)) {
    for (const item of allowlist) {
      const normalized = normalizeOrigin(item);
      if (normalized) set.add(normalized);
    }
  } else {
    for (const item of DEFAULT_ALLOWED_ORIGINS) {
      set.add(item);
    }
  }

  return {
    isAllowed(origin) {
      const normalized = normalizeOrigin(origin);
      if (!normalized) return allowNoOrigin;
      if (set.has(normalized)) return true;
      if (normalized.endsWith('.trycloudflare.com')) return true;
      // Permite IPs de rede local privada (Wi-Fi/LAN: 192.168.x.x, 10.x.x.x, 172.16-31.x.x)
      try {
        const u = new URL(normalized);
        const h = u.hostname;
        if (h === '127.0.0.1' || h === 'localhost') return true;
        if (/^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(h)) return true;
      } catch (_) {}
      return false;
    },
    list() {
      return [...set];
    },
  };
}

class ConnectionRateLimiter {
  constructor(options = {}) {
    this.maxAttempts = Math.max(1, Number(options.maxAttempts || 20));
    this.windowMs = Math.max(100, Number(options.windowMs || 60000));
    this.hits = new Map();
    this._callsSincePrune = 0;
    // Prune periódico para não deixar IPs antigos crescerem sem limite no Map.
    // unref() permite que o processo encerre mesmo com o timer ativo.
    this._pruneTimer = setInterval(() => this._prune(Date.now()), this.windowMs);
    if (this._pruneTimer.unref) this._pruneTimer.unref();
  }

  _prune(now) {
    for (const [key, timestamps] of this.hits.entries()) {
      const fresh = timestamps.filter(t => now - t < this.windowMs);
      if (fresh.length === 0) this.hits.delete(key);
      else this.hits.set(key, fresh);
    }
  }

  allow(ip, now = Date.now()) {
    if (!ip || typeof ip !== 'string') return false;
    const key = ip.trim();
    if (!key) return false;

    const bucket = this.hits.get(key) || [];
    const fresh = bucket.filter(t => now - t < this.windowMs);

    if (fresh.length >= this.maxAttempts) {
      this.hits.set(key, fresh);
      return false;
    }

    fresh.push(now);
    this.hits.set(key, fresh);
    this._callsSincePrune++;
    // Prune incremental a cada 1000 chamadas para limpar IPs esporádicos
    // entre os intervalos do timer.
    if (this._callsSincePrune >= 1000) {
      this._prune(now);
      this._callsSincePrune = 0;
    }
    return true;
  }

  clear() {
    this.hits.clear();
  }
}

// Wrong-password limit at the login screen: per account + player IP, and per IP
// across accounts. An attempt takes its slot when it starts, so parallel
// connections cannot all get in before the first answer; only failed() keeps it.
class LoginFailureLimiter {
  constructor({ maxPerAccount = 5, maxPerIp = 15, windowMs = 10 * 60_000,
    maxKeys = 10_000, now = Date.now } = {}) {
    Object.assign(this, { maxPerAccount, maxPerIp, windowMs, maxKeys, now });
    this.pairs = new Map(); // "ip\naccount" -> [{at}]
    this.ips = new Map();   // ip -> [{at}]
  }

  get size() { return this.pairs.size + this.ips.size; }

  _fresh(map, key, t) {
    return (map.get(key) || []).filter((hit) => t - hit.at < this.windowMs);
  }

  _store(map, key, hits) {
    map.delete(key); // re-inserted last: the oldest key is the one evicted
    if (!hits.length) return;
    map.set(key, hits);
    if (map.size > this.maxKeys) map.delete(map.keys().next().value);
  }

  /** null when blocked; otherwise the attempt, to be settled once. */
  start(ip, account) {
    const t = this.now();
    const pair = `${ip}\n${account}`;
    const pairHits = this._fresh(this.pairs, pair, t);
    const ipHits = this._fresh(this.ips, ip, t);
    if (pairHits.length >= this.maxPerAccount || ipHits.length >= this.maxPerIp) return null;
    const hit = { at: t };
    this._store(this.pairs, pair, [...pairHits, hit]);
    this._store(this.ips, ip, [...ipHits, hit]);
    const drop = (map, key) => this._store(map, key, (map.get(key) || []).filter((h) => h !== hit));
    let open = true;
    const settle = (action) => { if (open) { open = false; action(); } };
    return {
      failed: () => settle(() => {}),
      release: () => settle(() => { drop(this.pairs, pair); drop(this.ips, ip); }),
      succeeded: () => settle(() => { this.pairs.delete(pair); drop(this.ips, ip); }),
    };
  }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Key for the per-IP connection limit. Behind the Cloudflare tunnel every
// socket comes from 127.0.0.1 (cloudflared), so the socket address made all
// players share one bucket: 20 entries per minute for the whole server
// (2026-12-19). The tunnel reports the player in CF-Connecting-IP; that header
// is trusted ONLY on a loopback socket, so a direct connection cannot choose
// its own key.
function rateLimitKey(req) {
  const socketIp = req?.socket?.remoteAddress || '';
  if (!LOOPBACK.has(socketIp)) return socketIp;
  const h = req.headers || {};
  const forwarded = String(h['cf-connecting-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || '').trim();
  return forwarded || socketIp;
}

module.exports = {
  DEFAULT_ALLOWED_ORIGINS,
  createOriginPolicy,
  ConnectionRateLimiter,
  LoginFailureLimiter,
  rateLimitKey,
};
