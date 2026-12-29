//   Z = feet + 2*CH*MeshScale.X
//       dead (or posture 2) : - 0.65*2CH + DeadNameOffset
//       sitting (posture 0)  : - 0.60*2CH
//       chair   (posture 4)  : - 0.20*2CH
//       + NameOffset (+8 strider, +28 wyvern)
//
// CH = CollisionHeight in UU (from the server), NameOffset/DeadNameOffset are
// Engine.Pawn defaults of the NPC's class and MeshScale.X its mesh's, both from
// gamedata/nameplate.json (tools/dat/export_nameplate_offsets.py). DrawScale
// does not enter. Result in metres above the pawn's feet; `fallbackY` until
// the server sends CollisionHeight. PrePivot (monster race only) and the
// big-head abnormal state are not ported.
const UU_TO_M = 0.01;
const SIT_SHARE = 0.6, CHAIR_SHARE = 0.2, DEAD_SHARE = 0.65;
const MOUNT_LIFT_UU = { 1: 8, 2: 28 };
export const NAMEPLATE_FORMAT = 'l2-interlude-nameplate-v1';

export function nameplateAnchorY(collisionHeightUU, fallbackY, adjust = {}) {
  if (!(Number.isFinite(collisionHeightUU) && collisionHeightUU > 0)) return fallbackY;
  const { nameOffset = 0, deadNameOffset = 0, meshScale = 1, posture = 'stand', mountType = 0 } = adjust;
  const full = 2 * collisionHeightUU;
  let uu = full * meshScale;
  if (posture === 'dead') uu += deadNameOffset - full * DEAD_SHARE;
  else if (posture === 'sit') uu -= full * SIT_SHARE;
  else if (posture === 'chair') uu -= full * CHAIR_SHARE;
  uu += nameOffset + (MOUNT_LIFT_UU[mountType] || 0);
  return uu * UU_TO_M;
}

/** Anchor inputs for one entity: its class row (if any) plus its live state. */
export function nameplateAdjust(catalog, entity) {
  const row = catalog?.format === NAMEPLATE_FORMAT && entity?.npcId != null
    ? catalog.npcs?.[String(entity.npcId)] : null;
  let posture = 'stand';
  if (entity?.dead) posture = 'dead';
  else if (entity?.waitType === 0) posture = 'sit';
  return {
    nameOffset: Number.isFinite(row?.o) ? row.o : 0,
    deadNameOffset: Number.isFinite(row?.d) ? row.d : 0,
    meshScale: Number.isFinite(row?.s) && row.s > 0 ? row.s : 1,
    posture,
    mountType: entity?.mountType === 1 || entity?.mountType === 2 ? entity.mountType : 0,
  };
}

let pending = null;
/** gamedata/nameplate.json, fetched once; null when missing (rule falls back to 2*CH). */
export function nameplateMeta() {
  if (!pending) {
    pending = typeof fetch === 'function'
      ? fetch('/gamedata/nameplate.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
      : Promise.resolve(null);
  }
  return pending;
}

// Class rows for the live anchor; null until nameplate.json arrives (or if it
// is missing), and the anchor stays at 2*CH meanwhile.
let _catalog = null;
let _catalogAsked = false;

/** The actor's name anchor: NpcEntity.label, else the group child that carries
 *  a nameplate (remote PCs), cached until it leaves the group. */
export function plateOf(e) {
  if (e?.label?.userData?.nameplate) return e.label;
  if (e?._plate && e._plate.parent === e.group) return e._plate;
  if (!e) return null;
  e._plate = e.group?.children?.find(c => c.userData?.nameplate) || null;
  return e._plate;
}

/** Keeps a name anchor on the retail rule as the actor's state changes: death,
 *  sit/stand, mount, CollisionHeight or the catalog arriving. Called every
 *  frame; writes only when one of those inputs moved. */
export function syncNameplateAnchor(e, plate = e?.label) {
  if (!plate || !plate.userData?.nameplate) return;
  if (!_catalogAsked) { _catalogAsked = true; nameplateMeta().then(c => { _catalog = c; }); }
  const u = plate.userData;
  const ch = e.collisionHeight, dead = !!e.dead, wait = e.waitType, mount = e.mount?.current?.type | 0;
  if (u.anchorCh === ch && u.anchorDead === dead && u.anchorWait === wait
      && u.anchorMount === mount && u.anchorCatalog === _catalog) return;
  u.anchorCh = ch; u.anchorDead = dead; u.anchorWait = wait; u.anchorMount = mount; u.anchorCatalog = _catalog;
  if (u.anchorFallbackY == null) u.anchorFallbackY = plate.position.y;
  plate.position.y = nameplateAnchorY(ch, u.anchorFallbackY,
    nameplateAdjust(_catalog, { npcId: e.npcId, dead, waitType: wait, mountType: mount }));
}

/** Test hook: install a catalog without fetching. */
export function setNameplateCatalogForTest(catalog) { _catalog = catalog; _catalogAsked = true; }
