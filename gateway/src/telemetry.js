// Cheap per-session counters behind the gateway's 60 s telemetry line.
// Counts only: no ids, names or addresses leave this module.
'use strict';

const REPORT_EVERY_MS = 60000;
const LAG_TICK_MS = 1000;
const LAG_MIN_MS = 50;        // below this it is ordinary timer jitter
const FAST_REMOVE_MS = 100;
const MAX_TRACKED_ADDS = 4096;

class SessionTelemetry {
  constructor(now = Date.now()) {
    this.addedAt = new Map(); // id -> time of its addNpc
    this.lastTick = now;
    this.reset(now);
  }

  reset(now = Date.now()) {
    this.since = now;
    this.unknown = {};
    this.fastRemoves = 0;
    this.bufferedMax = 0;
    this.lagMax = 0;
    for (const [id, at] of this.addedAt) if (now - at >= FAST_REMOVE_MS) this.addedAt.delete(id);
  }

  unknownId(op) { this.unknown[op] = (this.unknown[op] || 0) + 1; }

  added(id) {
    if (this.addedAt.size >= MAX_TRACKED_ADDS) this.addedAt.clear();
    this.addedAt.set(id, Date.now());
  }

  removed(id) {
    const at = this.addedAt.get(id);
    if (at == null) return;
    if (Date.now() - at < FAST_REMOVE_MS) this.fastRemoves++;
    this.addedAt.delete(id);
  }

  buffered(bytes) { if (bytes > this.bufferedMax) this.bufferedMax = bytes; }

  // Called every LAG_TICK_MS: how late the timer fired is the event loop delay.
  tick(now = Date.now()) {
    const lag = now - this.lastTick - LAG_TICK_MS;
    this.lastTick = now;
    if (lag > this.lagMax) this.lagMax = lag;
  }

  due(now = Date.now()) { return now - this.since >= REPORT_EVERY_MS; }

  // Drains the window (and the unhandled-opcode counts). null = nothing to say.
  report(packetLog, now = Date.now()) {
    const parts = [];
    const unknown = Object.entries(this.unknown).map(([op, n]) => `${op}=${n}`);
    if (unknown.length) parts.push(`idDesconhecido ${unknown.join(' ')}`);
    if (this.fastRemoves) parts.push(`removeRapido=${this.fastRemoves}`);
    if (packetLog && packetLog.size) {
      parts.push(`opcodes ${[...packetLog].map(([op, n]) =>
        `${typeof op === 'number' ? `0x${op.toString(16).padStart(2, '0')}` : op}=${n}`).join(' ')}`);
      packetLog.clear();
    }
    if (this.bufferedMax) parts.push(`bufferedMax=${this.bufferedMax}`);
    if (this.lagMax >= LAG_MIN_MS) parts.push(`loopMax=${this.lagMax}ms`);
    this.reset(now);
    return parts.length ? `telemetria 60s: ${parts.join('; ')}` : null;
  }
}

module.exports = { SessionTelemetry, LAG_TICK_MS };
