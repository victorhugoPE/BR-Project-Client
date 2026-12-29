// gameclock.js — the world's game clock (hora do jogo).
//
// RULES, verified from the retail client):
//   * Env.int [EnvSetup] IsClock=true, StartTime=12, TimeRatio=6: the client
//     starts at noon and 1 real hour = 6 game hours (a game day = 4 real h).
//   * The server corrects it with 0xEC ClientSetTime (D minutes, D ratio),
//     sent at EnterWorld and at every day<->night switch; between packets
//     the client advances on its own at that ratio. `sync()` is that entry.
//
// STABLE API (other modules — night lights, world audio — import this):
//   gameClock.hour()                 current game hour, float 0..24
//   gameClock.setHour(h, opts?)      jump; opts.smooth eases over opts.duration ms
//   gameClock.setTimeScale(s)        game hours per real hour (6 = retail)
//   gameClock.setFrozen(b)           stop / resume the clock
//   gameClock.sync(minutes, ratio)   server packet 0xEC
//   gameClock.on(event, fn)          'tick' (once per game minute), 'hour'
//                                    (once per game hour), 'change' (any
//                                    user/server rebase). Returns unsubscribe.
//
// COST. hour() is a handful of float ops and allocates nothing. Events fire
// from update(), which main.js calls once per frame; a 1 s interval also
// drives it so subscribers keep working on a page that does not render.
//
// URL overrides: ?hour=<0..24> sets the start hour, ?timescale=<n> the ratio
// (0 freezes the clock).

export const MINUTES_PER_DAY = 1440;
export const RETAIL_START_HOUR = 12;   // Env.int StartTime
export const RETAIL_TIME_RATIO = 6;    // Env.int TimeRatio
export const DEFAULT_TRANSITION_MS = 3000;

const wrapMinutes = (m) => ((m % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
const wrapHour = (h) => ((h % 24) + 24) % 24;

// Shortest signed distance from hour a to hour b, in (-12, 12].
export function hourDelta(a, b) {
  let d = wrapHour(b) - wrapHour(a);
  if (d > 12) d -= 24;
  if (d <= -12) d += 24;
  return d;
}

const smoothstep = (t) => t * t * (3 - 2 * t);

export function createGameClock({
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  startHour = RETAIL_START_HOUR,
  ratio = RETAIL_TIME_RATIO,
  frozen = false,
} = {}) {
  let baseMinutes = wrapMinutes(startHour * 60);
  let baseReal = now();
  let timeRatio = ratio;
  let isFrozen = frozen;
  // Smooth jump: the shown hour eases from `fromHour` onto the running clock.
  let transition = null;   // { fromHour, t0, duration }
  const listeners = { tick: new Set(), hour: new Set(), change: new Set() };
  let lastMinute = -1;
  let lastHour = -1;

  function clockMinutes(t = now()) {
    if (isFrozen) return baseMinutes;
    return wrapMinutes(baseMinutes + ((t - baseReal) / 60000) * timeRatio);
  }

  function hour(t = now()) {
    const target = clockMinutes(t) / 60;
    if (!transition) return target;
    const k = (t - transition.t0) / transition.duration;
    if (k >= 1) { transition = null; return target; }
    return wrapHour(transition.fromHour + hourDelta(transition.fromHour, target) * smoothstep(Math.max(0, k)));
  }

  function rebase(minutes, t = now()) {
    baseMinutes = wrapMinutes(minutes);
    baseReal = t;
  }

  function emit(event, value) {
    for (const fn of listeners[event]) {
      try { fn(value, api); } catch (err) { console.warn(`[gameclock] ${event} listener failed:`, err); }
    }
  }

  function changed() {
    emit('change', hour());
    update();
  }

  function update(t = now()) {
    const h = hour(t);
    const minute = Math.floor(h * 60);
    if (minute !== lastMinute) {
      lastMinute = minute;
      emit('tick', h);
    }
    const whole = Math.floor(h);
    if (whole !== lastHour) {
      lastHour = whole;
      emit('hour', whole);
    }
    return h;
  }

  const api = {
    hour: () => hour(),
    minutes: () => hour() * 60,
    timeScale: () => timeRatio,
    frozen: () => isFrozen,
    transitioning: () => !!transition && (now() - transition.t0) < transition.duration,
    setHour(h, { smooth = false, duration = DEFAULT_TRANSITION_MS } = {}) {
      if (!Number.isFinite(h)) return;
      const t = now();
      const fromHour = hour(t);
      rebase(h * 60, t);
      transition = smooth && duration > 0 ? { fromHour, t0: t, duration } : null;
      changed();
    },
    setTimeScale(s) {
      if (!Number.isFinite(s) || s < 0) return;
      const t = now();
      rebase(clockMinutes(t), t);
      timeRatio = s;
      changed();
    },
    setFrozen(b) {
      const t = now();
      rebase(clockMinutes(t), t);
      isFrozen = !!b;
      changed();
    },
    // 0xEC ClientSetTime: game minutes since midnight + ratio. A ratio of 0
    // (or missing) keeps the current one. Eased so the sky never pops.
    sync(minutes, syncRatio, { smooth = true } = {}) {
      if (!Number.isFinite(minutes)) return;
      if (Number.isFinite(syncRatio) && syncRatio > 0) timeRatio = syncRatio;
      api.setHour(wrapMinutes(minutes) / 60, { smooth });
    },
    on(event, fn) {
      const set = listeners[event];
      if (!set || typeof fn !== 'function') return () => {};
      set.add(fn);
      return () => set.delete(fn);
    },
    off(event, fn) { listeners[event]?.delete(fn); },
    update,
  };
  return api;
}

function urlOverrides() {
  if (typeof location === 'undefined') return {};
  const q = new URLSearchParams(location.search);
  const out = {};
  const h = Number.parseFloat(q.get('hour') ?? '');
  if (Number.isFinite(h)) out.startHour = wrapHour(h);
  const s = Number.parseFloat(q.get('timescale') ?? '');
  if (Number.isFinite(s) && s >= 0) {
    if (s === 0) out.frozen = true;
    else out.ratio = s;
  }
  return out;
}

export const gameClock = createGameClock(urlOverrides());

if (typeof window !== 'undefined' && typeof setInterval === 'function') {
  setInterval(() => gameClock.update(), 1000);
  window.__gameClock = gameClock;
}
