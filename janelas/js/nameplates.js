// Overhead nameplates — the SCREEN-SPACE layer retail actually draws.
//
// WHAT THE CLIENT DOES, and how that was established
// --------------------------------------------------
// The name over a pawn is not a world object in Interlude. original client exports
//
// So a retail nameplate is: project one world point, then blit a bitmap-font
// string at a fixed pixel size. `Engine/Canvas.uc:68  var font m_L2Font[3];`
// is the script-side view of the same three fonts.
//
// That kills the model this port used until 2026-08: labels.js built a
// world-space THREE.Sprite scaled by `0.0055 * worldScale`, so a name grew as
// the camera approached and a single Adena two metres away wrote
// "Adena (46)" across a third of the frame.
//
//   * WHICH of the three L2FontType values a nameplate uses is UNKNOWN.
//   * The Alt gate on ground-item names is UNKNOWN: it is not in Interface.u,
//     NWindow.u, Engine.u, GamePlay.u, l2.ini, user.ini, Option.ini,
//     Interface.xdat, sysstring-e.dat, systemmsg-e.dat or gametip-e.dat.
//     (All searched; the only "Alt+" strings in the client name WINDOWS —
//     Alt+X, Alt+T, Alt+V ... — never item names.)
//
// Both are marked AUTHORED at their sites below with that reason.
//
//     Interface/TargetStatusWnd.uc:193
//         TargetNameColor = class'UIDATA_TARGET'.static
//                           .GetTargetNameColor(m_TargetLevel);
//     Interface/TargetStatusWnd.uc:266
//         class'UIAPI_NAMECTRL'.static.SetNameWithColor(
//             "TargetStatusWnd.UserName", Name, NCT_Normal, TA_Center,
//             TargetNameColor);
//
// It is narrower still even inside that window. TargetStatusWnd.uc:245-266
// reaches SetNameWithColor only for
//     (bNpc && !bPet && bCanBeAttacked) || self || own pet || IsHPShowableNPC
// and NOT IsAllWhiteID(classID) (:617-635, seven event ids). Every other
// target — non-attackable NPCs (traders, gatekeepers, guards), other PCs
// (:293), static objects (:205) — takes plain SetName, i.e. the default.
//
// So: no floating name is con-tinted, and even the target window leaves
// merchants and other players at the default colour.

// The client's declared name colour. DECODED, two independent sites, both in
// original client (plain PE32; file offset ==, asserted by the checker):
//
// Both push it as the colour argument to the same shared setter
// (call dword ptr []) that execSetNameWithColor feeds with the
// script-supplied colour instead. In other words: this is literally the value
// the client uses when script does not name a colour, which is the majority
// of every name it draws. AARRGGBB 0xFFDCDCDC -> opaque #DCDCDC.
//
// Cross-checks that it is the client's text default rather than a one-off:
// native_colors.json already carries #DCDCDC twice from unrelated sites —
// `textBoxDefault` and `itemSlotCount` — and it is also the
// conColor ladder's own centre rung (maxDiff 2), i.e. the colour retail shows
// for a same-level target.
//
// HONEST LIMIT: this is the NCNameCtrl/UIAPI_NAMECTRL default, and a floating
// plate is drawn by UCanvas::DrawTargetName, not by a NameCtrl. Applying it to
// the plate is an INFERENCE from a decoded value — flagged as such — not a
// second measurement. It is the only name colour this client declares
// anywhere, and the alternative in the tree was a ladder proven to belong to a
// different widget.
export const NAME_COLOR = '#dcdcdc';

// Therefore these classes are drawn at NAME_COLOR and are listed as UNSOURCED
// rather than guessed: PK players, flagged/PvP players, clan members, party
// members, GMs, and ground-drop names. Nothing in this repo may invent a hex
// for them.
//
// This module owns no policy of its own: labels.js decides what a plate says
// and this one decides where on screen it lands.

import { L2_TO_M } from './coords.js';
import { relationOf, paintRelationIcons } from './relation-icons.js';
import { plateExtraOf, paintCrests } from './ui/clanplates.js';
import { viewSize } from './view-size.js';

// Name range in L2 world units, measured from the PLAYER, not the camera.
// Owner decision (2026-12-24, side by side with Royale): every nearby monster
// shows its name. Retail's l2.ini [CharacterDisplay] ships Dist=1000, which
// named only the 10 m around the player. Phones get a shorter range: each name
// is a DOM element.
export const NAME_DIST_L2 = 3500;
export const NAME_DIST_MOBILE_L2 = 2000;
let _distM = NAME_DIST_L2 * L2_TO_M;

// Gap between the anchor (head height, nameplate-anchor.js) and the text.
// Retail draws the TOP of the name a fixed 15 px above the anchor on screens
// ~768 px tall, so a gap stays under the letters at any zoom. Ours put the text
// box ON the anchor and the name touched the head from afar; this is the gap
// measured on the owner's Royale print (same spot, same zoom).
const NAME_LIFT_PX = 7;

// Owner decision (2026-12-18): names, titles and level lines use Inter (SIL
// OFL, ui/fonts/OFL.txt; @font-face in style.css) as browser text instead of
// the client's SmallFont bitmap sheet. The dark outline the bitmap carried is
// redrawn with text-shadow so the text stays readable over bright ground.
export const PLATE_FONT = 'Inter';
const PLATE_TEXT_CSS = `font-family:'${PLATE_FONT}',system-ui,sans-serif;font-style:normal;`
  + 'line-height:1.15;text-align:center;'
  + 'text-shadow:-1px 0 #000,1px 0 #000,0 -1px #000,0 1px #000,0 0 3px rgba(0,0,0,0.85);';
const NAME_PX = 13;
const NAME_WEIGHT = 400;
const TITLE_PX = 12;
const TITLE_WEIGHT = 400;

/** Write one plate line as browser text (cheap no-op when unchanged). */
function setPlateText(el, text, color) {
  if (el.textContent !== text) el.textContent = text;
  if (el.style.color !== color) el.style.color = color;
}

/** Name and title lines of one plate; the title row hides when empty. */
function paintPlate(p, text, color, title, tcolor) {
  setPlateText(p.nameEl, text, color);
  if (title) {
    setPlateText(p.titleEl, title, tcolor);
    p.titleEl.style.display = 'block';
  } else {
    p.titleEl.style.display = 'none';
  }
  // `.nameplate.__l2text` is the handle verify_nameplates.js uses to tell one
  // plate from another.
  p.el.__l2text = text;
}

// SOURCED Option.ini [Game], the six name checkboxes plus the drop one, at the
// values the client ships. OptionWnd.uc:579-614 and :675 bind each of these to
// a checkbox; `GroupName` is the master that enables the other three PC rows.
export const options = {
  MyName: true,
  NPCName: true,
  GroupName: true,
  PledgeMemberName: true,
  PartyMemberName: true,
  OtherPCName: true,
  HideDropItem: false,
};

// AUTHORED gate. Retail shows ground-item names while Alt is held; that
// behaviour is not recoverable from any file this client ships (see header),
// so it is implemented as a HOLD — press and release, no toggle — and flagged
// here rather than presented as decoded. Everything else about a drop plate
// (its text, its font, its distance cut) is sourced.
let _alt = false;

const plates = new Map();       // anchor Object3D -> {el, key, orphan}
const anchors = new Set();
let _container = null;
let _running = false;
let _driven = false;            // true: the main loop calls Nameplates.tick(); no own rAF
let _altBound = false;
let _frame = 0;                 // lite mode: tick counter for the staggered far re-check
let _slotSeq = 0;               // lite mode: next plate's far re-check slot (0..3)

// Partly MIT code: see CREDITOS.md.
// Lite mode (phones since 2026-12, desktop too since the longer name range): distance pre-cut before any matrix work, dirty-only style
// writes, and the screen-margin cull.
const LITE_CUT_MARGIN_M = 2;      // pre-cut slack over the name range (anchor sits above the group origin)
const LITE_RECHECK_FRAMES = 4;    // a pre-cut plate is re-evaluated once every N ticks
const LITE_MARGIN_X = 90, LITE_MARGIN_TOP = 40, LITE_MARGIN_BOTTOM = 80;

/** `?plateLite=0` turns lite mode (and driven mode, see P5 wiring) off. */
export function plateLiteEnabledFromSearch(search) {
  return new URLSearchParams(search || '').get('plateLite') !== '0';
}

function container() {
  if (_container && _container.isConnected) return _container;
  let el = document.getElementById('nameplates');
  if (!el) {
    el = document.createElement('div');
    el.id = 'nameplates';
    // Same layer as #overlays (style.css:113) so plates sit with the HP bars,
    // over the 3D canvas and under every retail window.
    el.style.cssText = 'position:fixed;inset:0;z-index:11;pointer-events:none;';
    document.body.appendChild(el);
  }
  _container = el;
  return el;
}

/** The nearest ancestor (or self) that an EntityManager tagged, plus the
 *  entity record itself when the manager still holds it. */
function ownerOf(anchor) {
  const w = typeof window !== 'undefined' && window.__world;
  let n = anchor;
  while (n) {
    const id = n.userData && n.userData.entityId;
    if (id != null) {
      const mgr = w && w.entities;
      const e = mgr && mgr.entities ? mgr.entities.get(id) : null;
      return { id, entity: e || null };
    }
    n = n.parent;
  }
  return { id: null, entity: null };
}

/** SOURCED original client FDynamicActor::Render: the CharacterDisplay Dist test
 *  (l2.ini, default 1000) sits only on the branch for pawns
 *  that are NOT the player's current target — the selected target's name is
 *  drawn at any distance. Null when nothing is targeted. */
function targetOf(w) {
  const id = w && w.combat ? w.combat.targetId : null;
  return id == null ? null : id;
}

/** Root of the anchor's chain — used to notice a detached entity. */
function rootOf(anchor) {
  let n = anchor;
  while (n.parent) n = n.parent;
  return n;
}

function chainVisible(anchor) {
  let n = anchor;
  while (n) {
    if (n.visible === false) return false;
    n = n.parent;
  }
  return true;
}

/** Which Option.ini gate governs this plate. Party/pledge membership is not
 *  bridged, so a remote PC falls to OtherPCName — the row retail also uses for
 *  a stranger. GroupName is the master switch OptionWnd.uc enforces. */
function gateFor(kind) {
  if (kind === 'self') return options.MyName;
  if (kind === 'drop') return !options.HideDropItem;
  if (kind === 'npc') return options.NPCName;
  if (kind === 'player') return options.GroupName && options.OtherPCName;
  return true;
}

/** Colour of the NAME line.
 *
 *  There is no per-class branch here on purpose, and removing the one that
 *  used to be here is this wave's fix. See the header: the conColor ladder
 *  belongs to TargetStatusWnd's name control, and every other selection the
 *  engine makes is inside code that cannot be read. NAME_COLOR is the only name
 *  colour this client declares, so it is the only one drawn.
 *
 *  `spec.color` is honoured when a caller genuinely has a decoded colour for
 *  that entity; entities.js passes NAME_COLOR for all four classes today.
 */
function colourFor(spec) {
  return spec.color || NAME_COLOR;
}

function plateFor(anchor) {
  let p = plates.get(anchor);
  if (!p) {
    const el = document.createElement('div');
    el.className = 'nameplate';
    // No plate, no padding, no border-radius: the retail name is bare text
    // over the scene. The glyph sheets carry their own dark outline
    // (ui/font.js tintedSheet), which is what makes it readable.
    // line-height:0 / font-size:0 so the box is EXACTLY the glyph canvas: an
    // inline box would add the browser's own leading and the plate would no
    // longer measure the retail text height.
    el.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;'
      + 'pointer-events:none;will-change:transform;line-height:0;font-size:0;'
    // The title stacks ABOVE the name and both centre on the anchor, so the
    // plate is a two-row column (retail L2 standard: <Title> on top, Name on bottom).
    el.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;'
      + 'pointer-events:none;will-change:transform;line-height:0;font-size:0;'
      + 'display:flex;flex-direction:column;align-items:center;text-align:center;';
    const titleEl = document.createElement('div');
    titleEl.className = 'nameplate-title';
    titleEl.style.cssText = `${PLATE_TEXT_CSS}font-size:${TITLE_PX}px;font-weight:${TITLE_WEIGHT};display:none;`;
    const nameEl = document.createElement('div');
    nameEl.className = 'nameplate-name';
    nameEl.style.cssText = `${PLATE_TEXT_CSS}font-size:${NAME_PX}px;font-weight:${NAME_WEIGHT};`;
    // RelationChanged siege/war icons sit at the left of the name (UCanvas::DrawTargetName)
    const nameRow = document.createElement('div');
    nameRow.style.cssText = 'position:relative;line-height:0;font-size:0;';
    const iconEl = document.createElement('div');
    iconEl.className = 'nameplate-relation';
    iconEl.style.cssText = 'position:absolute;right:100%;top:50%;margin-top:-6px;margin-right:2px;width:16px;height:12px;';
    nameRow.appendChild(nameEl);
    nameRow.appendChild(iconEl);
    el.appendChild(titleEl);
    el.appendChild(nameRow);
    container().appendChild(el);
    p = { el, nameEl, titleEl, iconEl, iconKey: '', key: null, orphan: 0 };
    plates.set(anchor, p);
  }
  return p;
}

function drop(anchor) {
  const p = plates.get(anchor);
  if (p) { p.el.remove(); plates.delete(anchor); }
  anchors.delete(anchor);
}

const _v = { x: 0, y: 0, z: 0 };

/** One pass: project every live anchor and lay its plate over the scene. */
function updateClassic() {
  const w = typeof window !== 'undefined' && window.__world;
  if (!w || !w.camera || !w.renderer) return;
  const cam = w.camera;
  const canvas = w.renderer.domElement;
  const cw = canvas.clientWidth, chh = canvas.clientHeight;

  // The viewer for the distance cut: the player's own model when there is
  // one, the camera otherwise (free-fly / pre-spawn).
  const self = w.character && w.character.group ? w.character.group.position : null;
  const from = self || cam.position;
  const targetId = targetOf(w);

  for (const anchor of [...anchors]) {
    const spec = anchor.userData && anchor.userData.nameplate;
    if (!spec) { drop(anchor); continue; }
    // setLabel() detaches the old anchor from its group: that is the retire
    // signal and it is immediate.
    if (!anchor.parent) { drop(anchor); continue; }

    const p = plateFor(anchor);
    // An entity whose group left the scene is gone, but a freshly built one
    // is legitimately unparented for the rest of its constructor — so a plate
    // is only retired after the chain has failed to reach the scene twice.
    if (rootOf(anchor) !== w.scene) {
      p.el.style.display = 'none';
      if (++p.orphan > 1) drop(anchor);
      continue;
    }
    p.orphan = 0;
    const { id: ownerId, entity } = ownerOf(anchor);
    const kind = (entity && entity.kind) || spec.kind || null;

    let show = chainVisible(anchor) && gateFor(kind);
    if (show && kind === 'drop' && !_alt) show = false;
    // Line of sight (line-of-sight.js): a hidden actor loses its name too.
    if (show && (entity?._losHidden || entity?._losNameHidden)) show = false;

    anchor.updateWorldMatrix(true, false);
    const m = anchor.matrixWorld.elements;
    const wx = m[12], wy = m[13], wz = m[14];

    if (show && (targetId == null || ownerId !== targetId)) {
      const dx = wx - from.x, dy = wy - from.y, dz = wz - from.z;
      if (dx * dx + dy * dy + dz * dz > _distM * _distM) show = false;
    }

    if (show) {
      _v.x = wx; _v.y = wy; _v.z = wz;
      const q = project(_v, cam, cw, chh);
      if (!q) show = false;
      else {
        const color = colourFor(spec);
        const extra = plateExtraOf(ownerId, kind === 'self');
        const title = (extra ? extra.title : spec.title) || '';
        const tcolor = spec.titleColor || (extra ? '#facc15' : color);
        const key = `${spec.text}|${color}|${title}|${tcolor}`;
        if (p.key !== key) {
          paintPlate(p, spec.text, color, title, tcolor);
          p.key = key;
        }
        const relation = ownerId != null ? relationOf(ownerId) : 0;
        if (p.iconRel !== relation || p.iconKey === null) {
          const drawn = paintRelationIcons(p.iconEl, relation);
          p.iconKey = drawn;                 // null = atlas still loading: retry next pass
          if (drawn !== null) p.iconRel = relation;
        }
        paintCrests(p, extra, relation);
        // Centre on the anchor, sitting just above it: the same anchoring the
        // sprite used (center 0.5, bottom), now in screen space where it
        // cannot change size.
        placePlate(p, q.x, q.y - NAME_LIFT_PX, true);
      }
    }
    p.el.style.display = show ? 'block' : 'none';
  }
}

// Posição do nome na tela (dono, 2026-12-21: os nomes trepidavam ao andar).
// Arredondar para px inteiro fazia o nome pular de 1 em 1 px. Em movimento ele
// anda em passos de 1/4 px (o texto é uma camada composta, desliza liso); parado
// por STILL_FRAMES encaixa no pixel físico, para o texto ficar nítido. Oscilação
// menor que um passo não mexe o nome. Sem filtro no tempo: não atrasa.
const MOVE_STEP_PX = 0.25;
const STILL_FRAMES = 8;
function writePlate(p, x, y, always = false) {
  if (!always && x === p.tx && y === p.ty) return;
  p.tx = x; p.ty = y;
  p.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
}
// always: o passo clássico reescreve o estilo a cada quadro, como sempre fez
function placePlate(p, x, y, always = false) {
  if (p.mx === undefined || Math.abs(x - p.mx) >= MOVE_STEP_PX || Math.abs(y - p.my) >= MOVE_STEP_PX) {
    p.mx = Math.round(x / MOVE_STEP_PX) * MOVE_STEP_PX;
    p.my = Math.round(y / MOVE_STEP_PX) * MOVE_STEP_PX;
    p.still = 0;
    writePlate(p, p.mx, p.my, always);
  } else if (p.still < STILL_FRAMES && ++p.still === STILL_FRAMES) {
    const dpr = globalThis.window?.devicePixelRatio || 1;
    writePlate(p, Math.round(p.mx * dpr) / dpr, Math.round(p.my * dpr) / dpr, always);
  } else if (always) {
    writePlate(p, p.tx, p.ty, true);
  }
}

const _dirtyShow = (p, show) => {
  if (p.shown !== show) { p.el.style.display = show ? 'block' : 'none'; p.shown = show; }
};

/** Lite pass: same output as updateClassic(), far fewer DOM writes and no
 *  per-frame allocations. Anchors are walked straight off the Set (deleting the
 *  current element while iterating a Set is safe). */
function updateLite() {
  const w = typeof window !== 'undefined' && window.__world;
  if (!w || !w.camera || !w.renderer) return;
  const cam = w.camera;
  // Driven tick runs after followCam moved the camera but before the render
  // refreshes its matrices: without this, names trail one frame behind the
  // scene whenever the camera turns (prod bug 2026-12-16).
  cam.updateMatrixWorld();
  const { w: cw, h: chh } = viewSize(w.renderer.domElement);
  const mgr = w.entities && w.entities.entities ? w.entities.entities : null;
  const self = w.character && w.character.group ? w.character.group.position : null;
  const from = self || cam.position;
  const cutM = _distM + LITE_CUT_MARGIN_M;
  const cut2 = cutM * cutM, dist2 = _distM * _distM;
  const frame = ++_frame;
  const targetId = targetOf(w);

  for (const anchor of anchors) {
    const spec = anchor.userData && anchor.userData.nameplate;
    if (!spec) { drop(anchor); continue; }
    if (!anchor.parent) { drop(anchor); continue; }

    const p = plateFor(anchor);
    if (p.slot === undefined) p.slot = _slotSeq++ & (LITE_RECHECK_FRAMES - 1);

    // Owner id is resolved once; per frame it is only a Map lookup.
    if (p.ownerId == null) p.ownerId = ownerOf(anchor).id;
    const ownerId = p.ownerId;
    const entity = ownerId != null && mgr ? (mgr.get(ownerId) || null) : null;

    // Distance pre-cut on the owner group, before any matrix work. A cut
    // plate is only re-evaluated on its own slot of every 4th tick.
    const isTarget = targetId != null && ownerId === targetId;
    const g = entity && entity.group;
    if (g && !isTarget) {
      if (p.far && ((frame + p.slot) & (LITE_RECHECK_FRAMES - 1)) !== 0) continue;
      const gp = g.position;
      const dx = gp.x - from.x, dy = gp.y - from.y, dz = gp.z - from.z;
      if (dx * dx + dy * dy + dz * dz > cut2) {
        p.far = true;
        _dirtyShow(p, false);
        continue;
      }
      p.far = false;
    }

    if (rootOf(anchor) !== w.scene) {
      _dirtyShow(p, false);
      if (++p.orphan > 1) drop(anchor);
      continue;
    }
    p.orphan = 0;
    const kind = (entity && entity.kind) || spec.kind || null;

    let show = chainVisible(anchor) && gateFor(kind);
    if (show && kind === 'drop' && !_alt) show = false;
    if (show && (entity?._losHidden || entity?._losNameHidden)) show = false;

    if (show) {
      // Compose the chain up from the owner group: the last render's matrices
      // are a frame old for an NPC that moved this frame. Frozen groups
      // (anim-lod) keep their flags, so they are not recomputed.
      anchor.updateWorldMatrix(true, false);
      const m = anchor.matrixWorld.elements;
      const wx = m[12], wy = m[13], wz = m[14];
      const dx = wx - from.x, dy = wy - from.y, dz = wz - from.z;
      if (!isTarget && dx * dx + dy * dy + dz * dz > dist2) show = false;
      else {
        _v.x = wx; _v.y = wy; _v.z = wz;
        const q = project(_v, cam, cw, chh);
        if (!q || q.x < -LITE_MARGIN_X || q.x > cw + LITE_MARGIN_X
            || q.y < -LITE_MARGIN_TOP || q.y > chh + LITE_MARGIN_BOTTOM) show = false;
        else {
          const color = colourFor(spec);
          const extra = plateExtraOf(ownerId, kind === 'self');
          const title = (extra ? extra.title : spec.title) || '';
          const tcolor = spec.titleColor || (extra ? '#facc15' : color);
          const key = `${spec.text}|${color}|${title}|${tcolor}`;
          if (p.key !== key) {
            paintPlate(p, spec.text, color, title, tcolor);
            p.key = key;
          }
          const relation = ownerId != null ? relationOf(ownerId) : 0;
          if (p.iconRel !== relation || p.iconKey === null) {
            const drawn = paintRelationIcons(p.iconEl, relation);
            p.iconKey = drawn;
            if (drawn !== null) p.iconRel = relation;
          }
          paintCrests(p, extra, relation);
          placePlate(p, q.x, q.y - NAME_LIFT_PX);
        }
      }
    }
    _dirtyShow(p, show);
  }
}

/** One pass: project every live anchor and lay its plate over the scene. */
function update() {
  if (Nameplates.lite) updateLite(); else updateClassic();
}

function project(v, cam, cw, ch) {
  // three's Vector3.project without allocating: world -> NDC -> pixels.
  const e = cam.matrixWorldInverse.elements, pm = cam.projectionMatrix.elements;
  const x = v.x, y = v.y, z = v.z;
  const vx = e[0] * x + e[4] * y + e[8] * z + e[12];
  const vy = e[1] * x + e[5] * y + e[9] * z + e[13];
  const vz = e[2] * x + e[6] * y + e[10] * z + e[14];
  const cwp = pm[3] * vx + pm[7] * vy + pm[11] * vz + pm[15];
  if (cwp === 0) return null;
  const ndcx = (pm[0] * vx + pm[4] * vy + pm[8] * vz + pm[12]) / cwp;
  const ndcy = (pm[1] * vx + pm[5] * vy + pm[9] * vz + pm[13]) / cwp;
  const ndcz = (pm[2] * vx + pm[6] * vy + pm[10] * vz + pm[14]) / cwp;
  if (ndcz > 1 || ndcz < -1) return null;      // behind the eye / past far
  return { x: (-ndcx + 1) / 2 * cw, y: (-ndcy + 1) / 2 * ch };
}

function loop() {
  if (!_running) return;
  try { update(); } catch (e) { /* one bad frame must not stop the layer */ }
  requestAnimationFrame(loop);
}

function bindAlt() {
  if (typeof window === 'undefined' || _altBound) return;
  _altBound = true;
  const sync = (e) => { _alt = !!e.altKey; };
  // keydown/keyup carry altKey for every key, so the flag stays right even if
  // the Alt press itself is swallowed by the browser's menu handling.
  window.addEventListener('keydown', sync, true);
  window.addEventListener('keyup', sync, true);
  window.addEventListener('blur', () => { _alt = false; });
}

export const Nameplates = {
  /** Add an anchor. `anchor.userData.nameplate` must hold {text, color}. */
  register(anchor) {
    anchors.add(anchor);
    if (_driven) { bindAlt(); return; }
    if (!_running && typeof requestAnimationFrame === 'function') {
      _running = true;
      bindAlt();
      requestAnimationFrame(loop);
    }
  },
  /** Driven mode: the main loop calls Nameplates.tick() once per frame and the
   *  private rAF loop never runs (it would sit outside the perf probe). */
  setDriven(on) {
    _driven = !!on;
    if (_driven) { _running = false; bindAlt(); return; }
    if (!_running && anchors.size && typeof requestAnimationFrame === 'function') {
      _running = true;
      bindAlt();
      requestAnimationFrame(loop);
    }
  },
  get driven() { return _driven; },
  /** Lite mode: see updateLite(). Off = exactly the classic pass. */
  lite: false,
  unregister(anchor) { drop(anchor); },

  // -- verification surface ------------------------------------------------
  get altHeld() { return _alt; },
  set altHeld(v) { _alt = !!v; },
  get count() { return anchors.size; },
  get shown() {
    let n = 0;
    for (const p of plates.values()) if (p.el.style.display !== 'none') n++;
    return n;
  },
  options,
  /** Name range, L2 units (world.js picks the phone one). */
  get distL2() { return Math.round(_distM / L2_TO_M); },
  set distL2(v) { _distM = v * L2_TO_M; },
  font: PLATE_FONT,
  nameColor: NAME_COLOR,

  /** Per-plate colour report, for verify_nameplate_color.js.
   *
   *  Reads the colour the layer RESOLVED for each live anchor — not the one
   *  entities.js asked for — so a ladder creeping back into colourFor() would
   *  show up here even if the caller still passed NAME_COLOR.
   */
  probe() {
    const out = [];
    for (const anchor of anchors) {
      const spec = anchor.userData && anchor.userData.nameplate;
      if (!spec) continue;
      const p = plates.get(anchor);
      const { entity } = ownerOf(anchor);
      out.push({
        kind: (entity && entity.kind) || spec.kind || null,
        name: spec.text,
        color: colourFor(spec),
        title: spec.title || null,
        titleColor: spec.titleColor || null,
        level: (entity && entity.level) ?? null,
        npcId: (entity && entity.npcId) ?? null,
        shown: !!(p && p.el.style.display !== 'none'),
      });
    }
    return out;
  },
  /** Run one projection pass now (tests should not race the rAF loop). In
   *  driven mode this is the per-frame entry point: one bad frame must not
   *  break the main loop, same as the private loop's guard. */
  tick() {
    if (!_driven) { update(); return; }
    try { update(); } catch (e) { /* keep the main loop alive */ }
  },
};

if (typeof window !== 'undefined') window.__nameplates = Nameplates;
