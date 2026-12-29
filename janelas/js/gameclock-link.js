// Late binding to the game clock (js/gameclock.js, the day/night core).
//
// Night lights and night sounds only need `hour()`. The clock module is built
// in parallel, so it is imported dynamically: when it is present its
// `gameClock` is used; when it is absent (or fails to load) a fixed fallback
// answers instead — `?hour=` from the page URL, else 12 (midday, the world as
// it looked before the clock existed). Readers call `clockHour()` each time,
// so the switch to the real clock needs no re-wiring.

const DEFAULT_HOUR = 12;

function fallbackHour() {
  try {
    const raw = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('hour') : null;
    const h = raw == null ? NaN : Number(raw);
    return Number.isFinite(h) ? ((h % 24) + 24) % 24 : DEFAULT_HOUR;
  } catch {
    return DEFAULT_HOUR;
  }
}

const FALLBACK_HOUR = fallbackHour();
let clock = null;

export const clockReady = import('./gameclock.js')
  .then(m => { if (m?.gameClock && typeof m.gameClock.hour === 'function') clock = m.gameClock; })
  .catch(() => { /* clock not built yet: the fallback hour stands */ });

// Current game hour in [0, 24).
export function clockHour() {
  if (clock) {
    const h = Number(clock.hour());
    if (Number.isFinite(h)) return h;
  }
  return FALLBACK_HOUR;
}

export function hasGameClock() { return clock !== null; }
