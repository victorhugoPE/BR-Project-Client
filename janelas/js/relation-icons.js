// Siege / war icons next to a name (RelationChanged 0xCE).
//
// UCanvas::DrawTargetName (engine D/00001.c:20025-20090, the crest-less branch)
// reads the pawn's relation dword (pawn+0x294) and blits one or two L2UI_CH3.Pledge
// textures at the left of the name (16 wide x 12 tall window of the 16x16 sprite).
// Bits are server RelationChanged.RELATION_*; texture slots are the fields
// UGameEngine/UCanvas load in D/00008.c:14200-14340 (+0xc8 war_single, +0xd0 blueshield,
// +0xd4 bluesword, +0xd8 war_double, +0xe0 redshield, +0xe4 redsword, +0xe8 blueattleader,
// +0xec blueleader, +0xf0 redattleader, +0xf4 redleader).
//
// UNCONFIRMED: the original client has a second branch (taken when a clan crest is drawn,
// condition on bits 0x80/0x100); only the crest-less branch is ported because this client
// draws no crest beside the name.
//
// Art: tools/ui/build_pledge_icons.py -> /ui/native/l2ui_ch3/pledge.ktx2 (KTX2-only atlas).

export const REL = Object.freeze({
  LEADER: 0x80, INSIEGE: 0x200, ATTACKER: 0x400, ALLY: 0x800, ENEMY: 0x1000,
  MUTUAL_WAR: 0x8000, ONE_SIDED_WAR: 0x10000,
});

/** Icon layers (draw order, later on top) for a relation dword. */
export function relationIconLayers(relation) {
  const r = relation | 0;
  const siege = !!(r & REL.INSIEGE);
  const attacker = !!(r & REL.ATTACKER);
  const leader = !!(r & REL.LEADER);
  if (r & REL.ALLY) {
    if (!siege) return [];
    return attacker
      ? ['bluesword', ...(leader ? ['blueattleader'] : [])]
      : ['blueshield', ...(leader ? ['blueleader'] : [])];
  }
  if (r & REL.ENEMY) {
    if (!siege) return [];
    return attacker
      ? ['redsword', ...(leader ? ['redattleader'] : [])]
      : ['redshield', ...(leader ? ['redleader'] : [])];
  }
  if (r & REL.ONE_SIDED_WAR) return [(r & REL.MUTUAL_WAR) ? 'war_double' : 'war_single'];
  return [];
}

const ATLAS_URL = '/ui/native/l2ui_ch3/pledge.json';
export const ICON_W = 16;
export const ICON_H = 12;       // drawn height; the sprite is 16x16
const relations = new Map();    // objectId -> relation dword
let atlasPromise = null;
let atlas = null;               // { canvas, order, icon: [w, h] }

/** RelationChanged: remember the dword for the nameplate layer. */
export function setRelation(id, relation) {
  if (relation) relations.set(id, relation | 0); else relations.delete(id);
}
export const relationOf = (id) => relations.get(id) | 0;
export const forgetRelation = (id) => { relations.delete(id); };

function loadAtlas() {
  if (!atlasPromise && typeof document !== 'undefined') {
    atlasPromise = fetch(globalThis.__brpcAssetUrl?.(ATLAS_URL) ?? ATLAS_URL)
      .then(r => r.json())
      .then(async (meta) => {
        const { loadKtx2Canvas } = await import('./ui/ktx2-rgba.js');
        const canvas = await loadKtx2Canvas(globalThis.__brpcAssetUrl?.(meta.image) ?? meta.image);
        atlas = { canvas, order: meta.order, icon: meta.icon };
        return atlas;
      })
      .catch((e) => { console.warn('[relation-icons] atlas unavailable', e); return null; });
  }
  return atlasPromise;
}

/**
 * Fill `el` (an absolutely positioned container) with the icon layers of a
 * relation. Returns the layer key drawn ('' = none, null = atlas not ready yet).
 */
export function paintRelationIcons(el, relation) {
  const layers = relationIconLayers(relation);
  if (!layers.length) { el.replaceChildren(); return ''; }
  if (!atlas) { loadAtlas(); return null; }
  const canvases = layers.map((name) => {
    const slot = atlas.order.indexOf(name);
    const c = document.createElement('canvas');
    c.width = ICON_W; c.height = ICON_H;
    c.style.cssText = 'position:absolute;left:0;top:0;image-rendering:pixelated;';
    if (slot >= 0) c.getContext('2d').drawImage(atlas.canvas, slot * atlas.icon[0], 0, ICON_W, ICON_H, 0, 0, ICON_W, ICON_H);
    return c;
  });
  el.replaceChildren(...canvases);
  return layers.join('+');
}
