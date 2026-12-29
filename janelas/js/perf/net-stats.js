// net-stats.js — network latency counters for the ?perf=1 capture. Pure (no
// DOM, no sockets): the probe feeds it ping/pong, ws message arrivals, frame
// boundaries and the gateway's netStats reply; snapshot() returns the
// `extra.net` object of one sample window and starts the next window.
//
//   rttMed/rttP95/rttMax  ws round trip phone <-> gateway (ping/pong, ms)
//   pongs / lost          answered pings / pings with no pong within 5 s
//   wsGaps500 / wsGapMax  gaps between game messages reaching the browser
//   burstMax              most messages handled inside one frame
//   gwGaps500 / gwGapMax  silence of the L2 server seen by the gateway
//
// wsGaps without gwGaps (or a high rtt) points at Wi-Fi / phone <-> gateway;
// gwGaps point at the game server being silent.
export const GAP_MS = 500;
export const LOST_MS = 5000;
const RING = 64;          // RTT samples kept per window (2 s window, 1 Hz ping)
const PENDING = 16;       // pings awaiting a pong
// Replies that are not game traffic: they would hide / fake gaps.
const NON_GAME_OPS = new Set(['pong', 'hb', 'netStats']);

export class NetStats {
  constructor() {
    this.rtt = new Float64Array(RING);
    this.sent = new Float64Array(PENDING);   // ping send times, 0 = free slot
    this.scratch = new Float64Array(RING);
    this._reset();
    this.lastMsgAt = 0;
    this.burst = 0;
    this.gw = null;
  }

  _reset() {
    this.rttN = 0;
    this.pongs = 0;
    this.lost = 0;
    this.wsGaps500 = 0;
    this.wsGapMax = 0;
    this.burstMax = 0;
  }

  /** A ping with token t (= performance.now() at send) left. */
  onPing(t) {
    let slot = 0;
    for (let i = 0; i < PENDING; i++) {
      if (this.sent[i] === 0) { slot = i; break; }
      if (this.sent[i] < this.sent[slot]) slot = i;   // none free: replace the oldest
    }
    this.sent[slot] = t;
  }

  onPong(t, now) {
    for (let i = 0; i < PENDING; i++) {
      if (this.sent[i] !== t || t === 0) continue;
      this.sent[i] = 0;
      this.rtt[this.rttN++ % RING] = now - t;
      this.pongs++;
      return;
    }
  }

  /** Expires pings older than LOST_MS (call once per sample). */
  expire(now) {
    for (let i = 0; i < PENDING; i++) {
      if (this.sent[i] !== 0 && now - this.sent[i] > LOST_MS) { this.sent[i] = 0; this.lost++; }
    }
  }

  /** A websocket message reached the browser. `inGame` gates the gap count. */
  onMessage(op, now, inGame = true) {
    if (NON_GAME_OPS.has(op)) return;
    if (inGame && this.lastMsgAt) {
      const gap = now - this.lastMsgAt;
      if (gap > GAP_MS) this.wsGaps500++;
      if (gap > this.wsGapMax) this.wsGapMax = gap;
    }
    this.lastMsgAt = now;
    this.burst++;
  }

  /** Frame boundary: closes the current burst. */
  onFrame() {
    if (this.burst > this.burstMax) this.burstMax = this.burst;
    this.burst = 0;
  }

  /** Gateway's {op:'netStats'} reply (counters since its previous request). */
  onGateway(msg) {
    this.gw = { gwGaps500: msg.gaps500 | 0, gwGapMax: Math.round(Number(msg.gapMax) || 0) };
  }

  /** The `extra.net` of this window; resets the window counters. */
  snapshot(now) {
    this.expire(now);
    const n = Math.min(this.rttN, RING);
    let rttMed = null, rttP95 = null, rttMax = null;
    if (n) {
      const s = this.scratch.subarray(0, n);
      s.set(this.rtt.subarray(0, n));
      s.sort();
      rttMed = round1(s[Math.floor((n - 1) / 2)]);
      rttP95 = round1(s[Math.min(n - 1, Math.ceil(n * 0.95) - 1)]);
      rttMax = round1(s[n - 1]);
    }
    const out = {
      rttMed, rttP95, rttMax, pongs: this.pongs, lost: this.lost,
      wsGaps500: this.wsGaps500, wsGapMax: Math.round(this.wsGapMax), burstMax: this.burstMax,
      ...(this.gw || {}),
    };
    this.gw = null;
    this._reset();
    return out;
  }
}

const round1 = (v) => Math.round(v * 10) / 10;
