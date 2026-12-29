// client-log.js — sends what went wrong on a player's device to the asset
// server (POST /client-log, one line in its log). Added 2026-12-18 after a
// phone froze under autofarm and nothing on the server said why.
//
// Reports: uncaught errors and rejections, an exception inside a frame (the
// frame loop now survives it), a stall (the page was frozen for seconds while
// visible) and a loading curtain that stays up too long. Each distinct message
// is sent at most once a minute, and a session sends at most MAX_REPORTS.

export const CLIENT_LOG_PATH = '/client-log';
export const MAX_REPORTS = 30;
export const REPEAT_MS = 60_000;
export const STALL_MS = 3000;          // a visible frame gap this long is reported
export const CURTAIN_STUCK_MS = 45_000;
export const RAGE_TAPS = 6;            // this many taps ...
export const RAGE_WINDOW_MS = 4000;    // ... within this window = "nothing responds"

/** Repeated-tap detector: call tap(nowMs); returns true once per burst. */
export function createRageTapWatch({ taps = RAGE_TAPS, windowMs = RAGE_WINDOW_MS } = {}) {
  const times = [];
  let quietUntil = 0;
  return {
    tap(t) {
      times.push(t);
      while (times.length && t - times[0] > windowMs) times.shift();
      if (times.length < taps || t < quietUntil) return false;
      quietUntil = t + windowMs;
      times.length = 0;
      return true;
    },
  };
}

/** What sits under a screen point, top first: id/class, z-index, pointer-events. */
export function describePoint(doc, x, y, max = 4) {
  const els = doc.elementsFromPoint ? doc.elementsFromPoint(x, y) : [];
  return els.slice(0, max).map((el) => {
    const cs = doc.defaultView?.getComputedStyle?.(el);
    const cls = typeof el.className === 'string' ? el.className.split(/\s+/).slice(0, 2).join('.') : '';
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls : ''}`
      + `[z=${cs?.zIndex ?? '?'},pe=${cs?.pointerEvents ?? '?'},op=${cs?.opacity ?? '?'}]`;
  }).join(' > ');
}

const cut = (v, n) => (v == null ? null : String(v).slice(0, n));

/**
 * deps: post(path, body) -> void, now() -> ms, context() -> object (game state
 * snapshot, small), release: string
 */
export function createClientLog({ post, now = () => Date.now(), context = () => ({}), release = null } = {}) {
  const lastSent = new Map();   // key -> ms
  let sent = 0;
  function report(kind, data = {}) {
    const key = `${kind}|${cut(data.msg, 160)}`;
    const t = now();
    const prev = lastSent.get(key);
    if (prev != null && t - prev < REPEAT_MS) return false;
    if (sent >= MAX_REPORTS) return false;
    lastSent.set(key, t);
    sent++;
    let ctx = null;
    try { ctx = context(); } catch (e) { ctx = { contextError: cut(e?.message, 120) }; }
    const body = {
      kind: cut(kind, 24), msg: cut(data.msg, 400), stack: cut(data.stack, 1500),
      ms: Number.isFinite(data.ms) ? Math.round(data.ms) : null, release, ctx,
    };
    try { post(CLIENT_LOG_PATH, body); } catch { /* reporting must never throw */ }
    return true;
  }
  return {
    report,
    error(kind, err) {
      return report(kind, { msg: err?.message ?? String(err), stack: err?.stack ?? null });
    },
    get sent() { return sent; },
  };
}

/** Frame-gap watchdog: call frame(nowMs, visible) once per frame. */
export function createStallWatch({ onStall, stallMs = STALL_MS }) {
  let last = null;
  let wasHidden = false;
  return {
    frame(t, visible) {
      if (!visible) { wasHidden = true; last = null; return; }
      if (last != null && !wasHidden && t - last >= stallMs) onStall(t - last);
      wasHidden = false;
      last = t;
    },
  };
}

/** Browser transport: sendBeacon, else fetch keepalive. */
export function beaconPost(path, body) {
  const text = JSON.stringify(body);
  if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
    if (navigator.sendBeacon(path, new Blob([text], { type: 'application/json' }))) return;
  }
  if (typeof fetch === 'function') {
    fetch(path, { method: 'POST', body: text, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => {});
  }
}
