// perf-uploader.js — batches ?perf=1 samples/events to POST /perf/ingest.
// Every batch repeats the session header (the server inserts it once), so a
// lost request never orphans later rows.
//
// Robustness (battery 2, 2026-12-14, lost everything after 160 s on the
// owner's phone): a request that hangs is aborted after REQUEST_TIMEOUT_MS
// and retried; no status makes the uploader give up except 404/405 (endpoint
// absent); batches stay under MAX_BODY_BYTES; the pending queue is mirrored to
// localStorage so rows of a page that closed or crashed are sent on the next
// load.

export const PERF_INGEST_URL = '/perf/ingest';
export const STORE_KEY = 'brpc.perf.pending';
const MAX_BATCH_ROWS = 60;
const MAX_BODY_BYTES = 48 * 1024;      // below sendBeacon/keepalive's 64 KB
const MAX_PENDING = 600;               // ~20 min of 2 s samples
const REQUEST_TIMEOUT_MS = 8000;

export class PerfUploader {
  constructor({ session, url = PERF_INGEST_URL, fetchImpl = globalThis.fetch?.bind(globalThis),
    beacon = globalThis.navigator?.sendBeacon?.bind(globalThis.navigator),
    storage = safeStorage(), log = () => {}, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    this.session = session;
    this.url = url;
    this.fetch = fetchImpl;
    this.beacon = beacon;
    this.storage = storage;
    this.log = log;
    this.timeoutMs = timeoutMs;
    this.samples = [];
    this.events = [];
    this.stopped = false;
    this.inFlight = false;
    this.sent = 0;
    this.failures = 0;
    this.lastStatus = null;
    this.leftovers = this._loadLeftovers();   // [{ session, samples, events }] of earlier pages
  }

  addSample(sample) {
    if (this.stopped) return;
    this.samples.push(sample);
    if (this.samples.length > MAX_PENDING) this.samples.splice(0, this.samples.length - MAX_PENDING);
    this._persist();
  }

  addEvent(kind, data, tMs) {
    if (this.stopped) return;
    this.events.push({ kind, data, t_ms: tMs });
    if (this.events.length > MAX_PENDING) this.events.splice(0, this.events.length - MAX_PENDING);
    this._persist();
  }

  get pending() { return this.samples.length + this.events.length; }

  /** Takes rows from the front while the JSON body stays under MAX_BODY_BYTES. */
  _take(source = this) {
    const batch = { session: source.session, samples: [], events: [] };
    let bytes = JSON.stringify(batch).length;
    for (const key of ['samples', 'events']) {
      while (source[key].length && batch[key].length < MAX_BATCH_ROWS) {
        const size = JSON.stringify(source[key][0]).length + 1;
        if (bytes + size > MAX_BODY_BYTES && (batch.samples.length || batch.events.length)) break;
        batch[key].push(source[key].shift());
        bytes += size;
      }
    }
    return batch;
  }

  async _post(batch) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), this.timeoutMs) : null;
    try {
      const res = await this.fetch(this.url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch), signal: ctrl?.signal,
      });
      return res.status;
    } catch {
      return 0;   // network error or timeout
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Sends pending rows (leftovers of earlier pages first). Returns the last HTTP status, 0 on network error, null when idle. */
  async flush() {
    if (this.stopped || this.inFlight || !this.fetch) return null;
    const source = this.leftovers.length ? this.leftovers[0] : this;
    if (!source.samples.length && !source.events.length) {
      if (source !== this) { this.leftovers.shift(); this._persist(); return this.flush(); }
      return null;
    }
    const batch = this._take(source);
    this.inFlight = true;
    let status;
    try {
      status = await this._post(batch);
    } finally {
      this.inFlight = false;
    }
    this.lastStatus = status;
    if (status === 404 || status === 405) {
      this.stopped = true;
      this.log(`[perf] capture endpoint missing on this server (${status}); stopped`);
    } else if (status === 400) {
      this.failures++;   // malformed batch: drop it rather than resend forever
    } else if (status >= 200 && status < 300) {
      if (source === this) this.sent += batch.samples.length;
    } else {
      // 0 (network/timeout), 429, 5xx, 503 (capture off): keep the rows, retry later
      this.failures++;
      source.samples.unshift(...batch.samples);
      source.events.unshift(...batch.events);
    }
    this._persist();
    return status;
  }

  /** Flushes until the queue is empty, a request fails, or maxBatches were sent. */
  async drain(maxBatches = 12) {
    for (let i = 0; i < maxBatches; i++) {
      const status = await this.flush();
      if (status === null || !(status >= 200 && status < 300)) return status;
    }
    return 200;
  }

  /** Page is going away: hand one batch to sendBeacon; localStorage keeps the rest. */
  flushOnExit() {
    this._persist();
    if (this.stopped || !this.beacon || (!this.samples.length && !this.events.length)) return false;
    const peek = { session: this.session, samples: [...this.samples], events: [...this.events] };
    const batch = this._take(peek);
    const ok = this.beacon(this.url, new Blob([JSON.stringify(batch)], { type: 'application/json' }));
    if (ok) {
      // the beacon is fire-and-forget: drop what it carries from the queue
      this.samples.splice(0, batch.samples.length);
      this.events.splice(0, batch.events.length);
      this._persist();
    }
    return ok;
  }

  _persist() {
    if (!this.storage) return;
    const pages = [...this.leftovers];
    if (this.samples.length || this.events.length) {
      pages.push({ session: this.session, samples: this.samples, events: this.events });
    }
    try {
      if (pages.length) this.storage.setItem(STORE_KEY, JSON.stringify(pages));
      else this.storage.removeItem(STORE_KEY);
    } catch { /* quota: the in-memory queue still works */ }
  }

  _loadLeftovers() {
    if (!this.storage) return [];
    try {
      const pages = JSON.parse(this.storage.getItem(STORE_KEY) || '[]');
      return Array.isArray(pages)
        ? pages.filter(p => p?.session?.id && p.session.id !== this.session?.id
            && Array.isArray(p.samples) && Array.isArray(p.events))
        : [];
    } catch {
      return [];
    }
  }
}

function safeStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
