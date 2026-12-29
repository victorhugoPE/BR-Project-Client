// Line of sight from the player's eye to hideable actors, over loaded geodata.
//
// Owner rule: a player must not see monsters or other players standing behind
// a wall. NPCs that are not attackable (townsfolk, guards) keep their names and
// models as today. The test is a faithful simplification of server/server
// GeoEngine.canSee (GeoEngine.java ~302): walk the line from the player's eye
// to the actor's eye, sampling along it, and block when
//   - the ray passes under the terrain (every floor layer of a sampled cell is
//     above the eye line: a hill or cliff in the way), or
//   - the walk crosses a cell edge whose NSWE exit flags are closed (a wall).
// Geodata frame: floor z = server z - SERVER_Z_SHIFT (geodata.js). A cell with
// no geodata is unknown and counts as visible (never hide what we cannot test).
//
// Pure functions plus a small scheduler: at most LOS_TESTS_PER_FRAME traces per
// frame, round-robin over the candidates, each actor re-tested at most every
// LOS_TEST_INTERVAL_MS. Hidden state needs LOS_HIDE_AFTER consecutive blocked
// tests and clears on the first clear test. Geodata cells are coarse (a low rock,
// a trunk or a slope reads as a wall), so it only names the suspects: the actor
// goes when the DRAWN scene covers it too (`bodyCovered`).

import { serverZToFloorZ } from './geodata.js';

export const LOS_HIDE_DIST_L2 = 1000;        // out to here a wall hides the actor itself
export const LOS_EYE_FALLBACK_L2 = 64;       // eye above feet when collisionHeight is unknown
export const LOS_STEP_L2 = 8;                // sample spacing along the line (half a geodata cell)
export const LOS_HILL_TOL_L2 = 8;            // ray this far under the lowest floor still clears
export const LOS_TESTS_PER_FRAME = 8;
export const LOS_TEST_INTERVAL_MS = 200;     // ~5 Hz per actor
export const LOS_NAME_TESTS_PER_FRAME = 1;   // against the drawn scene: dearer than geodata
export const LOS_NAME_INTERVAL_MS = 400;
export const LOS_BODY_TESTS_PER_FRAME = 1;   // same scene, up to three traces each
export const LOS_BODY_INTERVAL_MS = 400;
export const LOS_HIDE_AFTER = 5;          // ~1 s: shorter blocks blinked monsters
// A hidden actor stays hidden up to distL2 x this: no reappearing just by
// drifting over the name range.
export const LOS_RELEASE_RATIO = 1.1;
// server GeoEngine.canSeeTarget eye = z + colHeight + 64 (both ends).
export const LOS_EYE_EXTRA_L2 = 64;
// Never hide this close (melee range and a margin): a false block here is a
// monster vanishing next to the player.
export const LOS_NEVER_HIDE_L2 = 300;
// A mover whose destination lies this close to the player is charging at him
// (server monsters chase with CharMoveToLocation to the player's position).
export const LOS_PURSUIT_DEST_L2 = 300;
// GeoEngine.canSeeWallCheck: a closed edge with a floor step (> -MaxZDiff,
// != 0) is a slope, not a wall. geodata.properties MaxZDiff = 64.
const LOS_MAX_Z_DIFF_L2 = 64;
const LOS_DRAWN_TO_GEODATA_L2 = 32;          // geodata.js DRAWN_TO_GEODATA_L2 (drawn surface sits below the floor)
const L2_PER_M = 100;                        // coords.js L2_TO_M = 0.01
const CELL = 16;                             // geodata cellSize

/** Normalise NpcInfo.isAttackable (wire int 0/1, or boolean). null when absent. */
export function normalizeAttackable(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return v !== 0;
  return null;
}

/** Attackable NPC: the parsed NpcInfo flag, else the datapack type fallback. */
export function isAttackableNpc(e) {
  const flag = normalizeAttackable(e.isAttackable);
  if (flag != null) return flag;
  return e.npcType === 'Monster';
}

/** Hideable = a player, or an attackable NPC; never the current target. */
export function isHideable(e, targetId = null) {
  if (!e || e.kind === 'self' || e.kind === 'drop') return false;
  if (targetId != null && e.id === targetId) return false;
  if (e.kind === 'player') return true;
  if (e.kind === 'npc') return isAttackableNpc(e);
  return false;
}

/** Server-frame L2 position of an entity (group is three.js, serverZ in metres).
 *  Returns the GEODATA-frame floor (x, y, z) or null. An entity without serverZ
 *  (the self character) falls back to its drawn height, and so does a MOVING
 *  one: entities.move() stores the leg's DESTINATION z in serverZ while the
 *  body is still on its way (a monster running down a hill had its eye at the
 *  player's height, under the hill: false 'terrain' block). */
export function entityFloorL2(e) {
  const p = e && e.group && e.group.position;
  if (!p) return null;
  const x = Math.round(p.x * L2_PER_M);
  const y = Math.round(-p.z * L2_PER_M);
  const moving = !!(e.target || e.targetPawn);
  const z = e.serverZ != null && !moving
    ? serverZToFloorZ(Math.round(e.serverZ * L2_PER_M))
    : Math.round(p.y * L2_PER_M) + LOS_DRAWN_TO_GEODATA_L2;
  return { x, y, z };
}

/** Eye point (geodata frame) of an actor standing at floor point `floor`. */
export function eyeOf(floor, collisionHeight) {
  const h = collisionHeight > 0 ? collisionHeight : LOS_EYE_FALLBACK_L2;
  return { x: floor.x, y: floor.y, z: floor.z + h + LOS_EYE_EXTRA_L2 };
}

const CLEAR = Object.freeze({ visible: true, known: true, reason: 'clear' });
const UNKNOWN = Object.freeze({ visible: true, known: false, reason: 'no-geodata' });
const blocked = reason => ({ visible: false, known: true, reason });

/** Trace the line from eye `from` to eye `to` (geodata frame). `geoAt(x, y)`
 *  returns the Geodata covering a world point, or null when unloaded. */
export function traceLos(geoAt, from, to) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const span = Math.max(Math.abs(dx), Math.abs(dy));
  if (span === 0) return CLEAR;
  const steps = Math.ceil(span / LOS_STEP_L2);
  let prev = null, prevGeo = null, prevCx = null, prevCy = null;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + dx * t, y = from.y + dy * t, rz = from.z + dz * t;
    const geo = geoAt(x, y);
    if (!geo) return UNKNOWN;
    const lowest = geo.heightAt(x, y);
    if (lowest == null) return UNKNOWN;
    // No floor under the eye line here: the terrain rises past the ray.
    if (lowest > rz + LOS_HILL_TOL_L2) return blocked('terrain');
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    if (prev && (cx !== prevCx || cy !== prevCy)) {
      // A closed exit flag on the cell we leave is a wall between the two,
      // unless the floor steps there (canSeeWallCheck): a steep slope.
      if (!prevGeo.passable(prev.x, prev.y, x, y, prev.z)) {
        const step = geo.heightAt(x, y, rz) - prevGeo.heightAt(prev.x, prev.y, prev.z);
        if (!(step > -LOS_MAX_Z_DIFF_L2 && step !== 0)) return blocked('wall');
      }
    }
    prev = { x, y, z: rz }; prevGeo = geo; prevCx = cx; prevCy = cy;
  }
  return CLEAR;
}

/** Entity-level test used by the scheduler (exported for direct checks). */
export function lineOfSight(geoAt, playerFloor, playerCollision, actorFloor, actorCollision) {
  return traceLos(geoAt, eyeOf(playerFloor, playerCollision), eyeOf(actorFloor, actorCollision));
}

/** Points of an actor that must all be covered to hide it: the head, then both
 *  sides of the body across the line from `from`. Scene metres, Y up. */
export function bodyPoints(from, feet, height, radius) {
  const dx = feet.x - from.x, dz = feet.z - from.z;
  const d = Math.hypot(dx, dz) || 1;
  const sx = -dz / d * radius, sz = dx / d * radius, y = feet.y + height / 2;
  return [
    { x: feet.x, y: feet.y + height, z: feet.z },
    { x: feet.x + sx, y, z: feet.z + sz },
    { x: feet.x - sx, y, z: feet.z - sz },
  ];
}

/** Engaged with the player: pursuing him (MoveToPawn) or moving to a point
 *  next to him (a CharMoveToLocation chase). Never hidden. */
export function isEngagedWith(e, player, pFloor) {
  if (!player) return false;
  if (e.targetPawn && e.targetPawn === player) return true;
  // Set by main.js when this entity attacks us (ranged attackers may stand still).
  if (e._engagedUntil && e._engagedUntil > performance.now()) return true;
  const t = e.target;
  if (!t || !pFloor) return false;
  const dx = Math.round(t.x * L2_PER_M) - pFloor.x, dy = Math.round(-t.z * L2_PER_M) - pFloor.y;
  return dx * dx + dy * dy <= LOS_PURSUIT_DEST_L2 * LOS_PURSUIT_DEST_L2;
}

/** Scheduler. Out to `distL2` a blocked actor is hidden (e._losHidden) when
 *  `bodyCovered(e)` says the drawn scene covers it from the player's eye. From
 *  there to `nameDistL2()` only its NAME goes (e._losNameHidden), when
 *  `nameBlocked(e)` says the scene covers the actor on screen: names are drawn
 *  over the scene, so nothing else would cover them. Townsfolk and guards are
 *  never hidden, but their far names follow the same rule.
 *  `entities` is any iterable of entity records (or a Map's values).
 *  `player` is the self character (group + optional collisionHeight). */
export function createLosScheduler({
  geoAt,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  getTargetId = () => null,
  distL2 = LOS_HIDE_DIST_L2,
  nameDistL2 = () => distL2,
  nameBlocked = () => false,
  bodyCovered = () => true,
  testsPerFrame = LOS_TESTS_PER_FRAME,
  testIntervalMs = LOS_TEST_INTERVAL_MS,
  hideAfter = LOS_HIDE_AFTER,
} = {}) {
  const state = new WeakMap();   // entity -> { blocked, lastTest, lastBody }
  let cursor = 0;
  let last = { candidates: 0, tests: 0, hidden: 0 };

  const stateOf = e => {
    let s = state.get(e);
    if (!s) { s = { blocked: 0, lastTest: null, lastBody: null }; state.set(e, s); }
    return s;
  };

  function setHidden(e, hidden) {
    if (!!e._losHidden === hidden && (e.group ? e.group.visible === !hidden : true)) return;
    e._losHidden = hidden;
    if (e.group) e.group.visible = !hidden;
  }

  function release(e) {
    state.delete(e);
    setHidden(e, false);
    e._losNameHidden = false;
  }

  return {
    /** One frame. Returns the stats of this frame (also kept as `lastStats`). */
    tick(player, entities) {
      const targetId = getTargetId();
      const pFloor = player ? entityFloorL2(player) : null;
      const pCollision = player ? player.collisionHeight : 0;
      const candidates = [];
      const nameRange = Math.max(distL2, nameDistL2());
      for (const e of entities) {
        const hideable = isHideable(e, targetId);
        if (!hideable && (e.kind !== 'npc' || e.id === targetId)) { release(e); continue; }
        const a = entityFloorL2(e);
        if (!pFloor || !a) { release(e); continue; }
        const dx = a.x - pFloor.x, dy = a.y - pFloor.y, dz = a.z - pFloor.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const range = e._losHidden ? distL2 * LOS_RELEASE_RATIO : distL2;
        const nameOnly = d2 > range * range;
        if (nameOnly ? d2 > nameRange * nameRange : !hideable) { release(e); continue; }
        // Close by, or charging/pursuing the player: never hidden.
        if (d2 < LOS_NEVER_HIDE_L2 * LOS_NEVER_HIDE_L2 || isEngagedWith(e, player, pFloor)) {
          release(e); continue;
        }
        const s = stateOf(e);
        if (s.nameOnly !== nameOnly) {   // crossed the hide range: the count starts over
          s.nameOnly = nameOnly; s.blocked = 0;
          if (nameOnly) setHidden(e, false); else e._losNameHidden = false;
        }
        candidates.push(e);
      }
      let tests = 0, nameTests = 0, bodyTests = 0;
      const n = candidates.length;
      if (n > 0 && pFloor) {
        const t = now();
        const start = cursor % n;
        for (let k = 0; k < n && tests < testsPerFrame; k++) {
          const idx = (start + k) % n;
          const e = candidates[idx];
          const s = stateOf(e);
          if (s.nameOnly && nameTests >= LOS_NAME_TESTS_PER_FRAME) continue;
          if (s.lastTest != null && t - s.lastTest < (s.nameOnly ? LOS_NAME_INTERVAL_MS : testIntervalMs)) continue;
          s.lastTest = t;
          tests++;
          cursor = idx + 1;
          if (s.nameOnly) { nameTests++; e._losNameHidden = nameBlocked(e); continue; }
          const res = lineOfSight(geoAt, pFloor, pCollision, entityFloorL2(e), e.collisionHeight);
          if (res.visible) {
            s.blocked = 0;
            setHidden(e, false);
          } else {
            s.blocked += 1;
            if (s.blocked < hideAfter) continue;
            if (s.lastBody != null && t - s.lastBody < LOS_BODY_INTERVAL_MS) continue;
            if (bodyTests >= LOS_BODY_TESTS_PER_FRAME) { s.lastTest = null; continue; }   // next frame
            bodyTests++;
            s.lastBody = t;
            setHidden(e, bodyCovered(e));
          }
        }
      }
      let hidden = 0;
      for (const e of candidates) if (e._losHidden) hidden++;
      last = { candidates: n, tests, hidden };
      return last;
    },
    /** Forget every actor's state and restore visibility of the given entities. */
    reset(entities) {
      for (const e of entities) release(e);
      cursor = 0;
    },
    get lastStats() { return last; },
  };
}
