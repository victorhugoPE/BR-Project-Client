// link-meter.js — the radar's "FPS · ms (ping) · DC" line and, once a minute of
// online visible play, one link report for the client log. frame() runs every
// drawn frame and only allocates on the 1 s / 2 s / 60 s ticks.
import { NetStats } from './net-stats.js';

export const PING_MS = 2000;
export const REPORT_MS = 60_000;
const DRAW_MS = 1000;
const SLOW_FRAME_MS = 100;

/**
 * deps: net (on/send), els {fps, ms, dc}, now() (performance.now clock, the ping
 * token), online(), visible(), externalPing() (?perf=1 already pings),
 * drawCalls(), counters() -> running totals, report({msg, ms})
 */
export function createLinkMeter({ net, els, now = () => performance.now(), online, visible,
  externalPing = () => false, drawCalls, counters, report }) {
  const stats = new NetStats();
  let last = null, ping = null, hiddenAt = -1;
  let frames = 0, drawnAt = now(), pingedAt = -Infinity;
  let onlineMs = 0, frameMax = 0, slow = 0, totals = counters();

  net.on('pong', (m) => {
    const t = Number(m?.t), at = now();
    if (!(t > hiddenAt && t <= at)) return;   // a pong that waited out a hidden tab
    if (externalPing()) stats.onPing(t);
    const before = stats.pongs;
    stats.onPong(t, at);
    if (stats.pongs !== before) ping = at - t;
  });

  function send() {
    const s = stats.snapshot(now()), next = counters();
    const d = (k) => (next[k] || 0) - (totals[k] || 0);
    report({ ms: frameMax, msg: `net-minute rtt_p50=${s.rttMed} rtt_p95=${s.rttP95}`
      + ` frame_max=${Math.round(frameMax)} over100=${slow} snaps_self=${d('selfSnaps')} snaps_mob=${d('mobSnaps')}`
      + ` moves_kept=${d('movesKept')} applied=${d('movesApplied')} lost=${s.lost}` });
    totals = next;
    onlineMs = frameMax = slow = 0;
  }

  return {
    /** The tab was hidden: the gap up to the next frame is not a slow frame. */
    skip() { last = null; hiddenAt = now(); ping = null; },
    frame() {
      const t = now(), gap = last == null ? 0 : t - last;
      last = t;
      frames++;
      if (t - drawnAt >= DRAW_MS) {
        els.fps.textContent = String(Math.round(frames * 1000 / (t - drawnAt)));
        els.ms.textContent = online() && ping != null ? String(Math.round(ping)) : '--';
        els.dc.textContent = String(drawCalls());
        frames = 0;
        drawnAt = t;
      }
      if (!online() || !visible()) return;
      if (t - pingedAt >= PING_MS) {
        pingedAt = t;
        if (!externalPing() && net.send('ping', { t })) stats.onPing(t);
      }
      if (gap > frameMax) frameMax = gap;
      if (gap > SLOW_FRAME_MS) slow++;
      onlineMs += gap;
      if (onlineMs >= REPORT_MS) send();
    },
  };
}
