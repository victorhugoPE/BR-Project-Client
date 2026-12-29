// frame-stats.js — pure helpers for the ?perf=1 capture (no DOM, no three).

export const LONG_FRAME_MS = 50;

/** q-quantile of an array of numbers (sorted copy; nearest-rank). null when empty. */
export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
}

const round = (v, d = 2) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);

/**
 * One sample row from a window of frames.
 *   intervals: ms between consecutive frame starts (what the player feels)
 *   cpu:       ms of the whole animation callback
 *   render:    ms of renderer.render / post pass (CPU submit)
 *   gpu:       ms of GPU time for the frames whose timer query resolved
 *   windowMs:  wall time the window covered
 */
export function summarizeWindow({ intervals, cpu, render, gpu, windowMs }) {
  const frames = intervals.length;
  return {
    frames,
    fps: round(windowMs > 0 ? (frames * 1000) / windowMs : 0, 1),
    frame_p50_ms: round(quantile(intervals, 0.5)),
    frame_p95_ms: round(quantile(intervals, 0.95)),
    frame_p99_ms: round(quantile(intervals, 0.99)),
    frame_max_ms: round(frames ? Math.max(...intervals) : null),
    long_frames: intervals.filter(v => v > LONG_FRAME_MS).length,
    cpu_avg_ms: round(mean(cpu)),
    render_avg_ms: round(mean(render)),
    // only trust GPU timing when most frames of the window got a result
    gpu_avg_ms: gpu.length >= frames * 0.5 && gpu.length > 0 ? round(mean(gpu)) : null,
  };
}

/** Stable label for the active ablation switches: 'base' or 'lights=0,scale=0.6'. */
export function variantName(switches) {
  const parts = Object.keys(switches).sort()
    .filter(k => switches[k] !== undefined && switches[k] !== null)
    .map(k => `${k}=${switches[k]}`);
  return parts.length ? parts.join(',').slice(0, 96) : 'base';
}
