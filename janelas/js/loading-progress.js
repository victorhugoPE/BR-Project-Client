// loading-progress.js — what the single loading screen shows (owner request
// 2026-12-18: one screen with the key art, "Carregando o mundo…" and a bar;
// the player does not need to know what is being fetched).
//
// main.js keeps reporting its technical stages ("loading 20_22: buildings…");
// this maps them to a friendly line and a bar position. The bar never moves
// backwards inside one curtain session (reset() when the curtain goes up).

export const LOADING_TEXT = 'Carregando o mundo…';

// terrain.js ctx.stage() names, then main.js's own gates, in load order
const STAGE_PCT = [
  ['terrain source', 15],
  ['walkable surfaces', 25],
  ['geodata unavailable', 25],
  ['terrain textures', 40],
  ['buildings', 55],
  ['world objects', 70],
  ['world', 80],
  ['characters', 92],
];

/** Technical message -> { text, pct } (pct null = keep the bar where it is). */
export function loadingStage(message) {
  const msg = String(message ?? '');
  if (!msg.startsWith('loading')) return { text: msg, pct: null };   // errors stay readable
  const stage = msg.match(/^loading [^:]+: (.+?)…?$/)?.[1];
  if (stage) {
    for (const [name, pct] of STAGE_PCT) if (stage.startsWith(name)) return { text: LOADING_TEXT, pct };
    return { text: LOADING_TEXT, pct: null };
  }
  if (/^loading scene /.test(msg)) return { text: LOADING_TEXT, pct: 5 };
  return { text: LOADING_TEXT, pct: null };   // "loading <model>…", "loading…"
}

/** Bar state for one curtain session. */
export function createLoadingBar() {
  let pct = 0;
  return {
    get pct() { return pct; },
    reset() { pct = 0; return pct; },
    advance(next) {
      if (Number.isFinite(next)) pct = Math.max(pct, Math.min(100, next));
      return pct;
    },
    finish() { pct = 100; return pct; },
  };
}
