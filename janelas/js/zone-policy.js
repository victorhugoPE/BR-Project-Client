// Zone (tile) policy: the single source of tile math and border-prefetch
// rules (plan 4.1, 4.3, 4.9, D9). Pure functions + a small stateful tracker.
// No DOM. All positions/velocities are L2 world units: { x, y } and UU/s.

export const TILE_SIZE = 32768;
export const TILE_ORIGIN_X = 20;
export const TILE_ORIGIN_Y = 18;

const MB = 1024 * 1024;

export const ZONE_DEFAULTS = Object.freeze({
  dOn: 8192,                 // start warming a neighbor this close to its tile
  dOff: 12288,               // ...and release it only beyond this distance
  releaseAfterMs: 30000,     // ...for this long
  hCross: 512,               // switch center only this deep inside the new tile
  speedLookaheadSec: 3,      // D_ON += min(speed * 3 s, maxSpeedExtension)
  maxSpeedExtension: 4096,
  mobileDiagonalEdge: 2048,  // mobile: diagonal is a candidate only this close to both edges
});

// Per-device budgets shared by the streaming modules (D9 starting points).
export const DEVICE_BUDGETS = Object.freeze({
  desktop: Object.freeze({ maxWarmNeighbors: 3, chunkRamBytes: 128 * MB, diskBytes: 1024 * MB }),
  mobile: Object.freeze({ maxWarmNeighbors: 1, chunkRamBytes: 48 * MB, diskBytes: 300 * MB }),
});

export function deviceBudget(mobile) {
  return mobile ? DEVICE_BUDGETS.mobile : DEVICE_BUDGETS.desktop;
}

// Same rule as main.js isMobileClient: ?mobile=1 or any touch device.
export function isMobileClient({
  search = globalThis.location?.search || '',
  window = globalThis.window,
  navigator = globalThis.navigator,
} = {}) {
  return new URLSearchParams(search).get('mobile') === '1'
    || Boolean(window && 'ontouchstart' in window)
    || (navigator?.maxTouchPoints > 0);
}

export function tileIndexFor(x, y) {
  return { tx: TILE_ORIGIN_X + Math.floor(x / TILE_SIZE), ty: TILE_ORIGIN_Y + Math.floor(y / TILE_SIZE) };
}

export function tileName(tx, ty) {
  return `${tx}_${ty}`;
}

export function tileNameFor(x, y) {
  const { tx, ty } = tileIndexFor(x, y);
  return tileName(tx, ty);
}

export function parseTile(name) {
  const match = /^(-?\d+)_(-?\d+)$/.exec(String(name ?? ''));
  return match ? { tx: Number(match[1]), ty: Number(match[2]) } : null;
}

// L2 coordinates of the tile's minimum corner.
export function tileOrigin(name) {
  const tile = parseTile(name);
  if (!tile) return null;
  return { x: (tile.tx - TILE_ORIGIN_X) * TILE_SIZE, y: (tile.ty - TILE_ORIGIN_Y) * TILE_SIZE };
}

export function neighborTiles(name) {
  const tile = parseTile(name);
  if (!tile) return [];
  const out = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx || dy) out.push(tileName(tile.tx + dx, tile.ty + dy));
    }
  }
  return out;
}

// Euclidean distance from pos to the tile rectangle (0 inside).
export function distanceToTile(pos, name) {
  const origin = tileOrigin(name);
  if (!origin) return Infinity;
  const gapX = Math.max(origin.x - pos.x, 0, pos.x - (origin.x + TILE_SIZE));
  const gapY = Math.max(origin.y - pos.y, 0, pos.y - (origin.y + TILE_SIZE));
  return Math.hypot(gapX, gapY);
}

// New center once pos is at least hCross past the current center on an axis;
// shallower overshoot on an axis keeps the current index on that axis, so a
// corner crossing switches to the deep axis instead of the diagonal.
export function centerAfterHysteresis(pos, center, hCross = ZONE_DEFAULTS.hCross) {
  const origin = tileOrigin(center);
  const current = parseTile(center);
  if (!origin || !current) return tileNameFor(pos.x, pos.y);
  const axis = (value, min, index, originIndex) => {
    const over = Math.max(min - value, value - (min + TILE_SIZE), 0);
    return over >= hCross ? originIndex + Math.floor(value / TILE_SIZE) : index;
  };
  const tx = axis(pos.x, origin.x, current.tx, TILE_ORIGIN_X);
  const ty = axis(pos.y, origin.y, current.ty, TILE_ORIGIN_Y);
  const next = tileName(tx, ty);
  return next === center ? null : next;
}

function onEnterDistance(vel, params) {
  const speed = vel ? Math.hypot(vel.x || 0, vel.y || 0) : 0;
  return params.dOn + Math.min(speed * params.speedLookaheadSec, params.maxSpeedExtension);
}

// Movement half-plane tier: 0 ahead, 1 sideways/standing, 2 behind.
function movementTier(pos, vel, name) {
  const speed = vel ? Math.hypot(vel.x || 0, vel.y || 0) : 0;
  if (speed < 1) return 1;
  const origin = tileOrigin(name);
  const cx = origin.x + TILE_SIZE / 2 - pos.x;
  const cy = origin.y + TILE_SIZE / 2 - pos.y;
  const length = Math.hypot(cx, cy) || 1;
  const cos = (cx * vel.x + cy * vel.y) / (length * speed);
  if (cos > 0.1) return 0;
  return cos < -0.1 ? 2 : 1;
}

function isDiagonal(center, name) {
  const a = parseTile(center);
  const b = parseTile(name);
  return a && b && a.tx !== b.tx && a.ty !== b.ty;
}

function edgeDistances(pos, center) {
  const origin = tileOrigin(center);
  const lx = pos.x - origin.x;
  const ly = pos.y - origin.y;
  return { lx, ly, dx: Math.min(lx, TILE_SIZE - lx), dy: Math.min(ly, TILE_SIZE - ly) };
}

// Neighbors of `center` that should be warm now, best first:
// [{ tile, distance, tier }]. Options: { mobile, maxWarm, isAvailable, params }.
export function selectPrefetch(pos, vel, center, options = {}) {
  const params = { ...ZONE_DEFAULTS, ...(options.params || {}) };
  const mobile = Boolean(options.mobile);
  const maxWarm = options.maxWarm ?? deviceBudget(mobile).maxWarmNeighbors;
  const isAvailable = options.isAvailable || (() => true);
  const dOn = onEnterDistance(vel, params);
  const edges = edgeDistances(pos, center);
  const mobileDiagonalOk = edges.dx < params.mobileDiagonalEdge && edges.dy < params.mobileDiagonalEdge;
  const candidates = [];
  for (const tile of neighborTiles(center)) {
    const distance = distanceToTile(pos, tile);
    if (distance > dOn || !isAvailable(tile)) continue;
    if (mobile && isDiagonal(center, tile) && !mobileDiagonalOk) continue;
    candidates.push({ tile, distance, tier: movementTier(pos, vel, tile) });
  }
  candidates.sort((a, b) => a.tier - b.tier || a.distance - b.distance || (a.tile < b.tile ? -1 : 1));
  return candidates.slice(0, Math.max(0, maxWarm));
}

// Stateful tracker driven once per frame (or less):
//   update(pos, vel, nowMs) -> { center, switchTo, prefetch, release, warming }
// prefetch: tiles that just started warming; release: tiles to drop now;
// switchTo: new center tile (null if unchanged); warming: current warm set.
export function createZoneTracker({ mobile = false, isAvailable = () => true, params = {}, maxWarm } = {}) {
  const config = { ...ZONE_DEFAULTS, ...params };
  const cap = maxWarm ?? deviceBudget(mobile).maxWarmNeighbors;
  const warming = new Map(); // tile -> { outSince: number|null }
  let center = null;

  function release(tile, out) {
    warming.delete(tile);
    out.push(tile);
  }

  function update(pos, vel = null, nowMs = Date.now()) {
    const result = { center, switchTo: null, prefetch: [], release: [], warming: [] };
    if (!center) {
      center = tileNameFor(pos.x, pos.y);
    } else {
      const next = centerAfterHysteresis(pos, center, config.hCross);
      if (next) {
        result.switchTo = next;
        warming.delete(next);
        center = next;
        for (const tile of [...warming.keys()]) {
          if (distanceToTile(pos, tile) > config.dOff) release(tile, result.release);
        }
      }
    }
    result.center = center;

    const wanted = selectPrefetch(pos, vel, center, { mobile, maxWarm: cap, isAvailable, params: config });
    const wantedSet = new Set(wanted.map(item => item.tile));

    for (const [tile, state] of [...warming]) {
      if (wantedSet.has(tile) || distanceToTile(pos, tile) <= config.dOff) {
        state.outSince = null;
        continue;
      }
      state.outSince ??= nowMs;
      if (nowMs - state.outSince >= config.releaseAfterMs) release(tile, result.release);
    }

    for (const { tile } of wanted) {
      if (warming.has(tile)) continue;
      if (warming.size >= cap) {
        // Make room by dropping a warm tile that is only kept by hysteresis.
        const evictable = [...warming.keys()].find(other => !wantedSet.has(other));
        if (!evictable) break;
        release(evictable, result.release);
      }
      warming.set(tile, { outSince: null });
      result.prefetch.push(tile);
    }
    result.warming = [...warming.keys()];
    return result;
  }

  return {
    update,
    get center() { return center; },
    warmTiles: () => [...warming.keys()],
    // Teleport/scene load decided elsewhere: adopt a new center explicitly.
    reset(newCenter = null) {
      const dropped = [...warming.keys()];
      warming.clear();
      center = newCenter;
      return dropped;
    },
  };
}
