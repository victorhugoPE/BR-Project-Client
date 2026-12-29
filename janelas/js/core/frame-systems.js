// frame-systems.js — runs the systems of one frame in a fixed order, each one
// isolated: a system that throws is reported by name and the next ones still
// run, so the picture never freezes because of a side effect (2026-12-23;
// before, one exception skipped the rest of the frame, drawing included).
//
// An OPTIONAL system that fails FAILS_TO_DISABLE frames in a row is switched
// off, retried after RETRY_MS, and stays off after MAX_RETRIES. Essential
// systems are never switched off.

export const FAILS_TO_DISABLE = 30;
export const RETRY_MS = 10_000;
export const MAX_RETRIES = 3;
const LOG_EVERY = 300;   // console: the first failure, then one in 300 (about 5 s)

/**
 * @param {{ report?: (name: string, error: unknown, info: object) => void, now?: () => number,
 *           log?: (...args: unknown[]) => void }} deps
 */
export function createFrameSystems({ report = () => {}, now = () => performance.now(), log = console.error } = {}) {
  const systems = [];

  function fail(s, error) {
    s.fails++;
    s.total++;
    if (s.total === 1 || s.total % LOG_EVERY === 0) log(`[frame:${s.name}]`, error);
    // Reporting must never be the thing that breaks the frame.
    try { report(s.name, error, { fails: s.fails, disabled: false }); } catch { /* see above */ }
    if (!s.optional || s.fails < FAILS_TO_DISABLE) return;
    s.offUntil = s.retries < MAX_RETRIES ? now() + RETRY_MS : Infinity;
    s.retries++;
    s.fails = 0;
    log(`[frame:${s.name}] switched off${s.offUntil === Infinity ? '' : `, retry in ${RETRY_MS / 1000} s`}`);
    try { report(s.name, error, { fails: FAILS_TO_DISABLE, disabled: true }); } catch { /* see above */ }
  }

  return {
    /** Adds a system at the end of the order. `run(frame)`; `reset()` runs before a retry. */
    add(name, run, { optional = false, reset = null } = {}) {
      if (systems.some(s => s.name === name)) throw new Error(`frame system "${name}" already exists`);
      systems.push({ name, run, optional, reset, fails: 0, total: 0, retries: 0, offUntil: 0 });
    },
    run(frame) {
      for (let i = 0; i < systems.length; i++) {
        const s = systems[i];
        try {
          if (s.offUntil !== 0) {
            if (now() < s.offUntil) continue;
            s.offUntil = 0;
            s.reset?.();
          }
          s.run(frame);
          s.fails = 0;
        } catch (error) {
          fail(s, error);
        }
      }
    },
    /** A new session starts clean: every system gets its chances back. */
    reset() { for (const s of systems) { s.fails = 0; s.retries = 0; s.offUntil = 0; } },
    get names() { return systems.map(s => s.name); },
    /** Systems that failed at least once: [{ name, total, off }]. */
    get failures() {
      return systems.filter(s => s.total).map(s => ({ name: s.name, total: s.total, off: s.offUntil !== 0 }));
    },
  };
}
