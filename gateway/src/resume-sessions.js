'use strict';

// Resume after F5: the tab keeps only an opaque token (sessionStorage). The
// credentials stay in gateway memory while the token is valid and never reach
// the browser. A token is single use; once its tab disconnects it expires after
// ttlMs, the same window server SafeDisconnect keeps the character in the
// world (SafeDisconnectTimeoutMs = 300000), so a resume gets that same Player.

const { randomBytes } = require('node:crypto');

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 10000;

class ResumeSessions {
  constructor({ ttlMs = DEFAULT_TTL_MS, now = Date.now, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.maxEntries = maxEntries;
    this.entries = new Map(); // token -> { account, password, slot, expiresAt }
  }

  get size() { return this.entries.size; }

  /** New token for a session that just entered the world. Live until detach(). */
  issue(creds, slot) {
    this._sweep();
    while (this.entries.size >= this.maxEntries) this.entries.delete(this.entries.keys().next().value);
    const token = randomBytes(32).toString('base64url');
    this.entries.set(token, {
      account: String(creds.account), password: String(creds.password),
      slot: slot | 0, expiresAt: Infinity,
    });
    return token;
  }

  /** The tab disconnected: the token now expires after ttlMs. */
  detach(token) {
    const entry = this.entries.get(token);
    if (entry && entry.expiresAt === Infinity) entry.expiresAt = this.now() + this.ttlMs;
  }

  /** Single use: returns { creds, slot } and forgets the token, or null. */
  take(token) {
    if (typeof token !== 'string' || !token) return null;
    const entry = this.entries.get(token);
    this.entries.delete(token);
    if (!entry || entry.expiresAt <= this.now()) return null;
    return { creds: { account: entry.account, password: entry.password }, slot: entry.slot };
  }

  revoke(token) { this.entries.delete(token); }

  _sweep() {
    const now = this.now();
    for (const [token, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(token);
  }
}

module.exports = { ResumeSessions, DEFAULT_TTL_MS, sharedResumeSessions: new ResumeSessions() };
