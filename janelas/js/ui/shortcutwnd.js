// ClientSkin runtime — ShortcutWnd, the retail shortcut bar.
//
// Slot types: EShortCutItemType {NONE, ITEM, SKILL, ACTION, MACRO, RECIPE}.
// ITEM, SKILL, ACTION and RECIPE are wired; RECIPE opens make-info (AE).
// MACRO and other-owner records are retained but remain inert. Assignments
// and removals use server requests; localStorage is not
// a source of game bindings.
//
// WHAT WAS WRONG (measured 2026-08-08, before/after shots in the report):
// the bar painted NO background in its default orientation, so the twelve
// mined slot origins sat on nothing and the port drew a CSS box per slot to
// compensate — the same "flat coloured stripe" failure the status gauges had.
// Two separate causes, both in what is painted, not where:
//
// So the slots no longer draw a box: the retail plate already paints the
// well, exactly as InventoryWnd's cells stopped doing (see style.css).

import { Layout } from './layout.js';
import { Skin } from './skin.js';
import { Font } from './font.js';
import { WndMgr } from './wndmgr.js';
import { defaultWindowPosition, windowCornerInside } from './windowposition.js';
import { skillMeta, skillInfo, itemMeta, itemInfo, actionMeta, actionInfo,
  shotMeta, isShot, potionMeta, isPotion } from '../gamedata.js';
import { applyWndStandard } from './wnd-standard.js';
import { installToggleFx } from './toggle-fx.js';
import { POTION_KINDS, pickPotion, potionKindOf } from '../auto-potions.js';
import { skillType } from './skillwnd.js';
import { activeInventory } from './inventorywnd.js';
import { CoolTimeArt, createCoolTimeState, END_SOUND as COOLTIME_END_SOUND,
  OVERLAY_SIZE as COOLTIME_OVERLAY_SIZE } from './cooltime.js';

/** An item shortcut stores the inventory OBJECT id, not the item id.
 *  InventoryWnd's drag payload and its right-click assign both send
 * `{type:'item', id: it.objectId}` (inventorywnd.js), server stores the same
 *  thing (`character_shortcuts.id` is the objectId — ShortcutList.addShortcut
 *  looks it up with getItemByObjectId), and useItem is addressed by objectId
 *  too. Everything that needs the ITEM id — the icon, the name, the shot
 *  mark — has to go through the live inventory to get it. Returns null when
 *  the inventory has no such object (an item consumed to zero, or a bar
 *  restored before the first itemList lands). */
function itemIdOf(objectId) {
  const inv = activeInventory();
  const it = inv && inv.items && inv.items.get(objectId);
  return it ? it.itemId : null;
}

const MAX_PAGE = 10;          // ShortcutWnd.uc:3
const SLOTS_PER_PAGE = 12;    // ShortcutWnd.uc:4

// Slot positions: EXACT, from the xdat's nested slot records
// — all 12 slots are declared as variants
// inside Shortcut1's span; earlier notes said only Shortcut1 exists, which
// the deeper decode disproved):
//   slot  1   2   3   4  |  5    6    7    8  |  9    10   11   12
//   pos  32  69  106 143 | 185  222  259  296 | 338  375  412  449
// pitch 37 (36px slot + 1px) with a +5px separator after slots 4 and 8,
// grouping the bar 4|4|4. Vertical mirrors: (5,32) first slot.

const ALLOWED_TYPES = new Set(['skill', 'item', 'action', 'recipe', 'macro']);
// Original NWindow skill/item registration callers supply literal1 for the
// player (see. Pet dispatch is still separate.
const PLAYER_CHARACTER_TYPE = 1;
const RECEIVED_TYPES = new Set(ALLOWED_TYPES);
const positionValid = (page, slot) => Number.isInteger(page) && page >= 0 && page < MAX_PAGE
  && Number.isInteger(slot) && slot >= 0 && slot < SLOTS_PER_PAGE;
const receivedValid = s => s && positionValid(s.page, s.slot) && RECEIVED_TYPES.has(s.type)
  && Number.isInteger(s.id) && s.id >= (s.type === 'action' ? 0 : 1) && Number.isInteger(s.characterType);
// Browser request bookkeeping only, not a game timing value. A silent rejection
// must not reserve an empty slot forever; no game state is changed on expiry.
const REQUEST_RESERVATION_MS = 10000;

// Page-number colour: the client's own, read off PageNumTextBox's record
// (all eight ShortcutWnd sub-windows store #DCDCDC — the same default grey
// original client pushes for unclassified text,.
// This replaces an authored gold #c9a959. The constant is only the fallback
// for when the decode is unavailable.
const PAGE_COLOR_FALLBACK = '#DCDCDC';

// The bar may only hold castable skills — passives are rejected at every
// entry point (MagicSkillWnd.uc keeps them in a separate pane for exactly
// this reason; the old invented hotbar enforced the same rule). Actions
// carry no such restriction (ActionWnd.uc hands every cell to DoAction).
// Availability is checked against the received SkillList inside assign();
// a static classification must not override a current server-active row.
const acceptable = s => s && ALLOWED_TYPES.has(s.type);

// WndMgr makes the WHOLE bar the drag handle; an unclaimed pointerdown on
// a slot/button would capture the pointer and retarget the click to the
// bar root, silently eating real-mouse clicks. Interactive children claim
// the press with stopPropagation (NOT preventDefault — the buttons' art
// swap listens to the compatibility mousedown, which preventDefault would
// suppress). Dragging the bar from empty frame space still works.
const claimPress = (e) => e.stopPropagation();

// Linha de consumíveis (5 slots acima da barra, lado esquerdo), preenchida
// com o que o jogador tem na bag: 2 shots | 3 potions. Mesma matemática da
// barra: posições = origens dos slots 1-5 da arte, com o mesmo separador de
// 5px agrupando 2|3, e a linha empilhada como mais uma barra (46px).
const CONSUMABLE_SHOTS = 2;
const CONSUMABLE_POTIONS = 3;
// Consumíveis são slots compactos: 20px com 5px de vão, alinhados à direita.
const CONSUMABLE_CELL = 20;
const CONSUMABLE_GAP = 5;
const CONSUMABLE_PITCH = CONSUMABLE_CELL + CONSUMABLE_GAP;
// Linha de consumíveis: 1 clique liga/desliga a auto-poção, 2 abrem a janela de
// porcentagens. Barra de atalhos: 1 clique usa a poção, 2 ligam/desligam a
// auto-poção. O clique simples espera este tempo para ver se vem outro.
const POTION_DOUBLE_TAP_MS = 280;

// Barra de EXP (desktop) sob a fileira principal: do slot 1 ao slot 12.
// Controles laterais (setas/página à esquerda, expand/rotate/lock à direita)
// ficam à mesma distância dos slots 1 e 12.
const CTRL_GAP = 6;
const ARROW_SIZE = 14;
const PAGE_NUM_W = 20;

const EXP_BAR_THICKNESS = 4;   // cabe o texto da % no meio
const EXP_BAR_GAP = 6;

// Espaçamento cliente: todos os slots com o mesmo passo (o 1º passo da arte,
// 37px = slot 34 + 3), sem o separador 4|4|4; fileiras a cada 42px (era 46).
const ROW_PITCH = 42;
const slotAlong = (art, i) => art.slotOrigins[0] + i * (art.slotOrigins[1] - art.slotOrigins[0]);

// Tooltip de hover dos slots: nome (+ Lv. da skill, comandos da action, qtd. do item).
let _tipEl = null;
function showSlotTip(el) {
  const lines = el._tipLines;
  if (!lines || !lines.length) return;
  if (!_tipEl) {
    _tipEl = document.createElement('div');
    _tipEl.id = 'l2-shortcut-tip';
    document.body.appendChild(_tipEl);
  }
  _tipEl.replaceChildren(...lines.map((text, i) => {
    const line = document.createElement('div');
    line.className = i === 0 ? 'tip-name' : 'tip-sub';
    line.textContent = text;
    return line;
  }));
  _tipEl.style.display = 'block';
  const r = el.getBoundingClientRect();
  const t = _tipEl.getBoundingClientRect();
  const left = Math.max(4, Math.min(window.innerWidth - t.width - 4, r.left + r.width / 2 - t.width / 2));
  const top = r.top - t.height - 6 >= 4 ? r.top - t.height - 6 : r.bottom + 6;
  _tipEl.style.left = `${left}px`;
  _tipEl.style.top = `${top}px`;
}
function hideSlotTip() { if (_tipEl) _tipEl.style.display = 'none'; }
function bindSlotTip(el) {
  el.addEventListener('pointerenter', () => showSlotTip(el));
  el.addEventListener('pointerleave', hideSlotTip);
  el.addEventListener('pointerdown', hideSlotTip);
}
// "(/sit, /stand)" no fim da descrição da action → "/sit, /stand"
const actionCommands = desc => (String(desc || '').match(/\((\/[^)]*)\)\s*$/) || [])[1] || '';

export class ShortcutWnd {
  constructor(parent = document.body, { onUseSkill, onUseItem, onUseAction, onUseRecipe,
    getRecipe, canAssignRecipe, getMacro, onUseMacro, onRegister, onDelete, onNote, onPotionToggle, onPotionOpen } = {}) {
    this.onUseSkill = onUseSkill || (() => {});
    this.onUseItem = onUseItem || (() => {});
    this.onPotionToggle = onPotionToggle || (() => {});
    this.onPotionOpen = onPotionOpen || (() => {});
    this._potionTap = null;            // {key, single, timer}: 1º clique esperando o 2º
    this.onUseAction = onUseAction || (() => {});
    this.onUseRecipe = onUseRecipe || (() => false);
    this.getRecipe = getRecipe || (() => null);
    this.getMacro = getMacro || (() => null);
    this.onUseMacro = onUseMacro || (() => {});
    this.canAssignRecipe = canAssignRecipe || (() => false);
    this.onNote = onNote || (() => {});
    this.onRegister = onRegister || (() => false);
    this.onDelete = onDelete || (() => false);
    this.page = 0;
    this.page2 = 1;          // independent CurrentShortcutPage2..5 (Silent Dark 5-bar expansion)
    this.page3 = 2;
    this.page4 = 3;
    this.page5 = 4;
    this.expanded = 0;        // até 4 barras extras (5 no total) no padrão Silent Dark
    this.vertical = false;    // Option.ini default
    this.locked = false;      // Option.ini default (not locked)
    this.ready = false;       // only the server's ShortCutInit opens assignment
    this._pendingSlots = new Map();
    this.data = {};           // page -> slot -> complete received record
    this._skills = new Map(); // current server SkillList; never persisted
    this._activeToggles = new Set();   // skill ids with a live toggle buff
    this._weaponGate = null;           // WeaponGate (js/weapongate.js)

    const H = 'ShortcutWnd';
    this.H = H;
    const def = Layout.sizeOf(H, 'ShortcutWndHorizontal');
    this.w = def.w; this.h = def.h;
    const vdef = Layout.sizeOf(H, 'ShortcutWndVertical');
    this.vw = vdef.w; this.vh = vdef.h;
    this.defaultPositionRule = Layout.windowDefault('ShortcutWnd.ShortcutWndVertical');
    this.artH = Layout.shortcutArt('ShortcutWndHorizontal');
    this.artV = Layout.shortcutArt('ShortcutWndVertical');
    const root = document.createElement('div');
    root.id = 'l2-shortcutwnd';
    const isMobile = document.body.classList.contains('mobile-mode') || ('ontouchstart' in window) || (window.innerWidth <= 900) || (location.search.includes('mobile=1'));
    root.style.cssText = `position:fixed;z-index:12;pointer-events:auto;${isMobile ? 'display:none!important;' : ''}`;
    this.root = applyWndStandard(root);
    root.classList.add('brpc-wnd--bare'); // padrão cliente: sem painel, opacidade em repouso
    parent.appendChild(root);

    // Mobile (dono, 2026-12-13): os mesmos 5 consumíveis da barra do desktop
    // (2 shots | 3 potions da bag) numa fileira no meio, embaixo. Some quando
    // o chat está aberto ali (CSS: body.chat-panel-open).
    if (isMobile) {
      const row = document.createElement('div');
      row.id = 'mobile-consumables';
      applyWndStandard(row);
      row.classList.add('brpc-wnd--bare');
      parent.appendChild(row);
      this.mobileRow = row;
    }

    installToggleFx();   // brilho original dos atalhos ativados (soulshot/potion/toggle)
    this.render();
    // shots.json / potions.json chegam assíncronos: redesenha a linha de consumíveis.
    Promise.all([shotMeta(), potionMeta()]).then(() => this.render());
    this._initialPosition();
    // WndMgr restores the player's position after source creation/saved INI
    // placement, then checks it against the current viewport.
    WndMgr.register('ShortcutWnd', this);
    this._arrangePosition();
  }

  // -- server snapshots -----------------------------------------------------

  setShortcuts(shortcuts) {
    if (!Array.isArray(shortcuts) || !shortcuts.every(receivedValid)) return false;
    const data = {};
    for (const s of shortcuts) {
      if (data[s.page]?.[s.slot]) return false;
      (data[s.page] ||= {})[s.slot] = { ...s };
    }
    this.data = data;
    this.ready = true;
    this._pendingSlots.clear();
    this.render();
    return true;
  }

  registerShortcut(shortcut) {
    if (!receivedValid(shortcut)) return false;
    const { page, slot } = shortcut;
    (this.data[page] ||= {})[slot] = { ...shortcut };
    this._pendingSlots.delete(page * SLOTS_PER_PAGE + slot);
    this.render();
    return true;
  }

  deleteShortcut(page, slot) {
    if (!positionValid(page, slot)) return false;
    if (this.data[page]) delete this.data[page][slot];
    this._pendingSlots.delete(page * SLOTS_PER_PAGE + slot);
    this.render();
    return true;
  }

  refreshItems() { this.render(); }

  /** SkillList is a complete snapshot, including removals and disabled rows.
   *  Saved shortcuts retain their IDs; level and availability come only
   *  from this session's server snapshot. */
  setSkills(skills) {
    this._skills = new Map(skills.map(s => [s.id, s]));
    this.render();
  }

  reset() {
    this.data = {};
    this._skills.clear();
    this._activeToggles.clear();
    this._activeShots = new Set();
    this._activeShotItems = new Set();
    this._activePotionItems = new Set();
    this.ready = false;
    this._pendingSlots.clear();
    this.render();
  }

  // -- slot model ------------------------------------------------------------

  _pending(page, index) {
    const key = page * SLOTS_PER_PAGE + index;
    if ((this._pendingSlots.get(key) || 0) > performance.now()) return true;
    this._pendingSlots.delete(key);
    return false;
  }

  assign(page, index, slot) {
    if (!positionValid(page, index)) return false;
    if (slot) {
      if (!acceptable(slot) || !Number.isInteger(slot.id) || slot.id < (slot.type === 'action' ? 0 : 1)) return false;
      const learned = slot.type === 'skill' ? this._skills.get(slot.id) : null;
      if (slot.type === 'skill' && (!learned || learned.passive || learned.disabled)) return false;
      if (slot.type === 'item' && itemIdOf(slot.id) == null) return false;
      if (slot.type === 'recipe' && (!this.getRecipe(slot.id) || !this.canAssignRecipe(slot.id))) return false;
      if (slot.type === 'macro' && !this.getMacro?.(slot.id)) return false;
      (this.data[page] ||= {})[index] = { ...slot };
      this._pendingSlots.delete(page * SLOTS_PER_PAGE + index);
      this.render();
      if (typeof this.onRegister === 'function') {
        this.onRegister({ page, slot: index, type: slot.type, id: slot.id, characterType: PLAYER_CHARACTER_TYPE });
      }
    } else {
      // Remoção Imediata: apaga no cliente e renderiza na hora
      if (this.data[page]) {
        delete this.data[page][index];
      }
      this._pendingSlots.delete(page * SLOTS_PER_PAGE + index);
      this.render();
      if (typeof this.onDelete === 'function') {
        this.onDelete({ page, slot: index });
      }
    }
    return true;
  }

  assignFirstFree(slot) {
    if (!this.ready || !acceptable(slot)) return -1;
    for (let p = 0; p < MAX_PAGE; p++) {
      for (let i = 0; i < SLOTS_PER_PAGE; i++) {
        if (!this.data[p]?.[i] && !this._pending(p, i)) {
          return this.assign(p, i, slot) ? p * SLOTS_PER_PAGE + i : -1;
        }
      }
    }
    return -1;
  }

  trigger(page, index) {
    const s = this.data[page] && this.data[page][index];
    if (!this.ready || !s || s.characterType !== PLAYER_CHARACTER_TYPE || !ALLOWED_TYPES.has(s.type)) return;
    if (s.type === 'item' && itemIdOf(s.id) == null) return;
    if (s.type === 'skill') {
      const learned = this._skills.get(s.id);
      if (!learned || learned.disabled || skillType(s.id, learned.passive) === 'PASSIVE') return;
    }
    // weapon condition (server weaponsAllowed): a mismatching skill is inert —
    // the click is swallowed client-side, nothing is sent (retail behavior;
    // the server would reject it anyway)
    if (s.type === 'skill' && this._weaponGate && !this._weaponGate.allows(s.id)) {
      this.onNote('That skill cannot be used with the equipped weapon.');
      return;
    }
    if (s.type === 'skill') this.onUseSkill(s.id);
    else if (s.type === 'item') this.onUseItem(s.id);
    else if (s.type === 'action') this.onUseAction(s.id);
    else if (s.type === 'recipe' && this.getRecipe(s.id)) this.onUseRecipe(s.id);
    else if (s.type === 'macro' && this.getMacro?.(s.id)) this.onUseMacro(s.id);
  }

  triggerF(i) {
    // F1..F12 trigger the CURRENT page's slots (retail behavior)
    if (i >= 0 && i < SLOTS_PER_PAGE) this.trigger(this.page, i);
  }

  flipPage(d, row = 0) {
    // Each original Prev/Next pair wraps its own selected page. Duplicates
    // are permitted: received bindings update every view of the same page.
    if (![0, 1, 2, 3, 4].includes(row)) return;
    const key = ['page', 'page2', 'page3', 'page4', 'page5'][row];
    this[key] = (this[key] + d + MAX_PAGE) % MAX_PAGE;
    this.render();
  }

  // Silent Dark: ciclo de expansão de até 4 barras extras (5 barras no total).
  // Clique 1→2 barras, 2→3, 3→4, 4→5, 5→reduz para 1 (OnClickExpandShortcutButton).
  toggleExpand() { this.expanded = (this.expanded + 1) % 5; this.render(); }
  toggleRotate() {
    const old = this._positionRect();
    this.vertical = !this.vertical;
    this.render();
    // ShortcutWnd.OnRotateBtn attaches the newly active bar's BottomRight
    // to the old bar's BottomRight, then clears that active anchor.
    const current = this._positionRect();
    this._setSourcePosition(old.x + old.width - current.width,
      old.y + old.height - current.height);
  }
  toggleLock() { this.locked = !this.locked; this.render(); }

  // -- rendering ---------------------------------------------------------------

  // xdat name collisions: PrevBtn/NextBtn/LockBtn/JoypadBtn/ExpandButton
  // are declared PER sub-window (horizontal, vertical, joypad variants).
  // Layout's flat index is last-wins (the joypad record) — the slash-path
  // lookup ('Sub/Control') reaches the record inside OUR
  // orientation's sub-window instead.
  _ctrlPos(subName, ctrlName) {
    const isVert = subName && subName.includes('Vertical');
    // Eixo longo: controles a CTRL_GAP dos slots 1 (esquerda/topo) e 12
    // (direita/rodapé). Eixo curto: setas/número compactados em 4..44 para
    // caber no passo de 42px entre fileiras; expand/rotate/lock empilhados.
    const art = this._art(isVert);
    const firstSlot = art ? slotAlong(art, 0) + art.iconInset : 33;
    const lastEnd = art ? slotAlong(art, SLOTS_PER_PAGE - 1) + art.iconInset + art.iconCell : 472;
    const arrows = firstSlot - CTRL_GAP - ARROW_SIZE;
    const right = lastEnd + CTRL_GAP;
    const at = (along, across) => (isVert ? { x: across, y: along } : { x: along, y: across });
    if (ctrlName === 'ExpandButton' || ctrlName === 'ReduceButton') return at(right, 2);
    if (ctrlName === 'RotateBtn') return at(right, 16);
    if (ctrlName === 'LockBtn' || ctrlName === 'UnlockBtn') return at(right, 30);
    if (ctrlName.startsWith('NextBtn')) return at(arrows, 4);
    if (ctrlName.startsWith('PrevBtn')) return at(arrows, 30);
    if (ctrlName === 'PageNumTextBox') return at(arrows + (ARROW_SIZE - PAGE_NUM_W) / 2, 17);

    const node = Layout.find(this.H, `${subName}/${ctrlName}`);
    const parent = Layout.find(this.H, subName), p = node?.position;
    if (!parent || !p || p.target || ![p.selfAnchor, p.targetAnchor].every(a => a >= 1 && a <= 9)) {
      return (node && node.x != null && node.y != null)
        ? { x: node.x, y: node.y } : null;
    }
    const own = p.selfAnchor - 1, target = p.targetAnchor - 1;
    return {
      x: Math.trunc(parent.width * (target % 3) / 2)
        - Math.trunc(node.width * (own % 3) / 2) + p.offsetX,
      y: Math.trunc(parent.height * Math.floor(target / 3) / 2)
        - Math.trunc(node.height * Math.floor(own / 3) / 2) + p.offsetY,
    };
  }

  /** Same last-wins hazard as _ctrlPos, for the size and texture lookups:
   *  ExpandButton exists in BOTH orientations with DIFFERENT art
   *  (shortcut_expand vs shortcut_expandv), and the flat index returns
   *  whichever record the file happens to hold last. Resolve only by path. */
  _ctrl(subName, ctrlName, fn) {
    return fn(this.H, subName ? `${subName}/${ctrlName}` : ctrlName);
  }

  _btn(ctrlName, onClick, subName) {
    const size = this._ctrl(subName, ctrlName, Layout.size);
    const pos = subName ? this._ctrlPos(subName, ctrlName)
      : Layout.pos(this.H, ctrlName);
    const tex = this._ctrl(subName, ctrlName, Layout.tex)
      .filter(r => Skin.sprite(r));
    if (!size || !pos || !tex[0]) return null;
    const el = document.createElement('div');
    el.className = 'shortcut-btn';
    el.dataset.control = ctrlName;
    el.style.cssText = `position:absolute;left:${Skin.px(pos.x)}px;`
      + `top:${Skin.px(pos.y)}px;width:${Skin.px(size.w)}px;`
      + `height:${Skin.px(size.h)}px;cursor:pointer;`;
    Skin.apply(el, tex[0]);
    el.addEventListener('pointerdown', claimPress);
    if (tex[1]) {
      el.addEventListener('mousedown', () => Skin.apply(el, tex[1]));
      el.addEventListener('mouseup', () => Skin.apply(el, tex[0]));
    }
    el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return el;
  }

  async _slotContent(el, s) {
    if (!ALLOWED_TYPES.has(s.type) || s.characterType !== PLAYER_CHARACTER_TYPE) {
      el._tipLines = [`${s.type} #${s.id} — unavailable`];
      return;
    }
    if (s.type === 'macro') {
      const info = this.getMacro?.(s.id);
      if (!info) { el._tipLines = [`Macro #${s.id}`]; return; }
      el._tipLines = [info.name];
      const img = document.createElement('img'); img.src = info.icon; img.alt = ''; img.draggable = false;
      img.style.cssText = 'width:100%;height:100%;display:block;pointer-events:none;';
      const short = document.createElement('span');
      short.style.cssText = 'position:absolute;left:0;right:0;bottom:0;font:700 9px sans-serif;color:#fff;'
        + 'text-align:center;text-shadow:0 1px 2px #000;pointer-events:none;';
      short.textContent = info.acronym;
      el.append(img, short);
      return;
    }
    if (s.type === 'recipe') {
      const info = this.getRecipe(s.id);
      if (!info) { el._tipLines = [`Recipe #${s.id} — original metadata unavailable`]; return; }
      el._tipLines = [info.name];
      const img = document.createElement('img'); img.src = info.icon; img.alt = '';
      el.appendChild(img); return;
    }
    if (s.type === 'action') {
      const am = await actionMeta();
      const info = actionInfo(am, s.id);
      const cmds = actionCommands(info.desc);
      el._tipLines = cmds ? [info.name, cmds] : [info.name];
      // action icons were not mined (only action102.png exists) — label
      // first, icon layered on top only if the png resolves (same degrade
      // as ActionWnd's cells)
      const label = document.createElement('div');
      // AUTHORED size and colour: same case as ActionWnd's cells -- retail
      // drew the action ICON here and never any text, so nothing in the
      // client governs a label's font or colour.
      label.style.cssText = 'position:absolute;inset:0;font:8px sans-serif;'
        + 'color:#d8cba6;text-align:center;line-height:9px;overflow:hidden;'
        + 'display:flex;align-items:center;justify-content:center;'
        + 'text-shadow:0 1px 1px #000;pointer-events:none;';
      label.textContent = info.name;
      el.appendChild(label);
      if (info.icon) {
        const img = document.createElement('img');
        img.src = info.icon;
        img.draggable = false;
        img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none;-webkit-user-drag:none;';
        img.addEventListener('load', () => {
          img.style.display = 'block';
          label.style.display = 'none';
        });
        img.addEventListener('error', () => img.remove());
        el.appendChild(img);
      }
      return;
    }
    const [sm, im] = await Promise.all([skillMeta(), itemMeta()]);
    // MEASURED 2026-08-08: this used to call itemInfo(im, s.id) with s.id =
    // the OBJECT id, so every item shortcut missed the item table outright and
    // drew the "?" fallback with the tooltip "Item #268530204". Resolve the
    // object id through the inventory first (itemIdOf); with no inventory yet
    // there is genuinely no answer, and the "?" fallback stands.
    const itemId = s.type === 'item' ? itemIdOf(s.id) : null;
    const learned = s.type === 'skill' ? this._skills.get(s.id) : null;
    const info = s.type === 'skill' ? skillInfo(sm, s.id, learned?.level ?? null)
      : (itemId != null ? itemInfo(im, itemId) : { name: `Item #${s.id}`, icon: null });
    const count = itemId != null ? activeInventory()?.items?.get(s.id)?.count : null;
    el._tipLines = [info.name,
      ...(learned ? [`Lv. ${learned.level}`] : []),
      ...(count > 1 ? [`x${count}`] : [])];
    if (info.icon) {
      const img = document.createElement('img');
      img.src = info.icon;
      img.draggable = false;
      img.style.cssText = 'width:100%;height:100%;display:block;pointer-events:none;-webkit-user-drag:none;';
      el.prepend(img);
    } else {
      const fallback = document.createElement('div');
      fallback.className = 'icon-fallback';
      fallback.textContent = '?';
      fallback.style.pointerEvents = 'none';
      el.prepend(fallback);
    }
  }

  /** The mined art record for an orientation, or null. */
  _art(vertical) { return vertical ? this.artV : this.artH; }

  _renderRow(host, page, vertical, subName) {
    const slots = this.data[page] || {};
    const art = this._art(vertical);
    if (!art) return;
    const inset = art.iconInset;
    const cell = art.iconCell;
    // Shortcut1's constant short-axis origin: y horizontal, x vertical. The
    // art gives the same number for both, which is why one field covers both.
    const short = art.slotShort;
    // Rótulos 1..12 só na primeira fileira (barra principal); as extras ficam sem.
    const baseSub = vertical ? 'ShortcutWndVertical' : 'ShortcutWndHorizontal';
    const fSub = subName;
    const fArts = subName === baseSub
      ? this._ctrl(subName, 'F1Tex', Layout.tex).filter(r => Skin.sprite(r)) : [];
    for (let i = 0; i < SLOTS_PER_PAGE; i++) {
      const el = document.createElement('div');
      el.className = 'shortcut-slot' + (slots[i] ? '' : ' empty');
      el.dataset.page = page;
      el.dataset.slot = i;
      if (slots[i]) { el.dataset.stype = slots[i].type; el.dataset.sid = slots[i].id; }
      const x = vertical ? short : slotAlong(art, i);
      const y = vertical ? slotAlong(art, i) : short;
      el.style.cssText = `position:absolute;left:${Skin.px(x + inset)}px;`
        + `top:${Skin.px(y + inset)}px;`
        + `width:${Skin.px(cell)}px;height:${Skin.px(cell)}px;`;
      // F-key badge. Size AND placement are the xdat's, not chosen: F1Tex is
      // 16x16 at (32,4) horizontal against Shortcut1 (32,5), and (4,32)
      // vertical against (5,32) — i.e. the badge sits one pixel outside the
      // slot rect on the bar's SHORT axis and flush with it on the long one.
      // The badge is a child of the icon box, which is itself inset into the
      // slot rect, so the delta carries that inset back out.
      const fArt = fArts[i];
      const fSize = this._ctrl(fSub, 'F1Tex', Layout.size);
      const fPos = this._ctrlPos(fSub, 'F1Tex');
      const sPos = this._ctrlPos(fSub, 'Shortcut1');
      if (fArt && fSize && fPos && sPos) {
        const f = document.createElement('div');
        f.style.cssText = 'position:absolute;pointer-events:none;z-index:1;'
          + `left:${Skin.px(fPos.x - sPos.x - inset)}px;`
          + `top:${Skin.px(fPos.y - sPos.y - inset)}px;`
          + `width:${Skin.px(fSize.w)}px;height:${Skin.px(fSize.h)}px;`;
        // Draw the badge 1:1, NOT scaled to the control rect.
        //
        // Skin.apply defaults to blowing a sprite's measured content up until
        // it fills the element, which is right when the xdat rect IS the art
        // (shortcut_nextv: rect 14x14, content 14x14) and wrong here: F1Tex's
        // rect is 16x16, exactly the PADDED export size, while the digits are
        // 6x10 (f01) through 15x10 (f10, f12). Scaling each into 16x16 makes
        // "1" and "12" the same width and 60% taller than authored — it
        // destroys the per-digit widths the art deliberately carries. Passing
        // the FILE size as the content rect gives backgroundSize 100%, i.e.
        // the export drawn at native size with its padding intact, which is
        // what a rect equal to the padded size asks for.
        const sp = Skin.sprite(fArt);
        Skin.apply(f, fArt, (sp && sp.w === fSize.w && sp.h === fSize.h)
          ? { content: { w: sp.w, h: sp.h } } : {});
        el.appendChild(f);
      }
      el.addEventListener('click', () => {
        const s = this.data[page]?.[i];
        this._slotClick(page, i, s?.type === 'item' ? potionKindOf(itemIdOf(s.id)) : null);
      });
      el.addEventListener('pointerdown', claimPress);
      bindSlotTip(el);
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (this.locked) { this.onNote('Shortcut bar is locked — unlock it to remove bindings'); return; }
        this.assign(page, i, null);   // right-click clears (retail)
      });
      // Remoção Imediata: arrastar o ícone para fora da barra apaga o item na hora
      if (slots[i]) {
        el.draggable = !this.locked;
        let dragStarted = false;
        let startX = 0, startY = 0;

        // 1. Suporte a Drag HTML5 nativo
        el.addEventListener('dragstart', (e) => {
          if (this.locked) { e.preventDefault(); return; }
          dragStarted = true;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-brpc-shortcut-src', JSON.stringify({ page, slot: i }));
          e.dataTransfer.setData('application/x-brpc', JSON.stringify(slots[i]));
        });
        el.addEventListener('dragend', (e) => {
          e.stopPropagation();
          // Se soltou fora de outro slot ou na tela do jogo: apaga de imediato!
          if (e.dataTransfer.dropEffect === 'none' || !e.dataTransfer.dropEffect) {
            this.assign(page, i, null);
          }
          dragStarted = false;
        });

        // 2. Fallback de Pointer/Mouse Drag imediato (garante que funciona no Canvas Three.js)
        el.addEventListener('pointerdown', (e) => {
          if (this.locked || e.button !== 0) return;
          startX = e.clientX;
          startY = e.clientY;
          dragStarted = false;

          const onPointerMove = (me) => {
            const dist = Math.hypot(me.clientX - startX, me.clientY - startY);
            if (dist > 15) {
              dragStarted = true;
            }
          };

          const onPointerUp = (ue) => {
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            if (dragStarted) {
              // Verifica se o ponto onde soltou está fora da barra de atalhos
              const rect = this.root.getBoundingClientRect();
              const inside = ue.clientX >= rect.left && ue.clientX <= rect.right &&
                             ue.clientY >= rect.top && ue.clientY <= rect.bottom;
              if (!inside) {
                this.assign(page, i, null); // Apaga de imediato!
              }
            }
          };

          window.addEventListener('pointermove', onPointerMove);
          window.addEventListener('pointerup', onPointerUp);
        });
      }

      const acceptBindingDrag = e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = e.dataTransfer.types.includes('application/x-brpc-shortcut-src') ? 'move' : 'copy';
      };
      el.addEventListener('dragenter', acceptBindingDrag);
      el.addEventListener('dragover', acceptBindingDrag);
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        if (this.locked) { this.onNote('Shortcut bar is locked — unlock it to assign bindings'); return; }
        try {
          const srcData = e.dataTransfer.getData('application/x-brpc-shortcut-src');
          if (srcData) {
            const src = JSON.parse(srcData);
            if (src.page === page && src.slot === i) return;
            const itemData = this.data[src.page]?.[src.slot];
            if (itemData) {
              this.assign(src.page, src.slot, null);
              this.assign(page, i, itemData);
            }
            return;
          }
          const data = JSON.parse(e.dataTransfer.getData('application/x-brpc'));
          if (!acceptable(data)) {
            this.onNote(`shortcut: ${data.type} slots are not supported yet`);
            return;
          }
          this.assign(page, i, data);
        } catch { /* not ours */ }
      });
      if (slots[i]) this._slotContent(el, slots[i]);
      host.appendChild(el);
    }
  }

  _renderBar({ vertical, page, row = 0, subName, x = 0, y = 0 }) {
    const bar = document.createElement('div');
    bar.className = 'shortcut-page';
    bar.dataset.row = row;
    bar.dataset.page = page;

    // Aplica classes de sombra limpa sem sobrepor slots de barras adjacentes
    if (this.expanded === 0) {
      bar.classList.add('bar-single');
    } else if (row === 0) {
      bar.classList.add('bar-bottom');
    } else if (row === this.expanded) {
      bar.classList.add('bar-top');
    } else {
      bar.classList.add('bar-middle');
    }

    bar.style.cssText = `position:absolute;left:${Skin.px(x)}px;top:${Skin.px(y)}px;`
      + `width:${Skin.px(vertical ? this.vw : this.w)}px;`
      + `height:${Skin.px(vertical ? this.vh : this.h)}px;overflow:visible;`;

    this._renderRow(bar, page, vertical, subName);

    {
      // Garante que todas as 5 barras expandidas (inclusive rows 3, 4) tenham paginação completa
      const baseSub = vertical ? 'ShortcutWndVertical' : 'ShortcutWndHorizontal';
      const ppos = this._ctrlPos(subName, 'PageNumTextBox') || this._ctrlPos(baseSub, 'PageNumTextBox');
      const pSize = this._ctrl(subName, 'PageNumTextBox', Layout.size) || this._ctrl(baseSub, 'PageNumTextBox', Layout.size) || { w: 18, h: 14 };
      if (ppos && pSize) {
        const pnum = document.createElement('div');
        pnum.dataset.control = 'PageNumTextBox';
        pnum.setAttribute('aria-label', String(page + 1));
        pnum.style.cssText = 'position:absolute;pointer-events:none;'
          + `left:${Skin.px(ppos.x)}px;top:${Skin.px(ppos.y)}px;`
          + `width:${Skin.px(pSize.w)}px;height:${Skin.px(pSize.h)}px;`
          + 'display:flex;align-items:center;justify-content:center;font-weight:700;font-size:10px;';
        pnum.style.textAlign = 'center';
        Font.set(pnum, String(page + 1), {
          color: Layout.color(this.H, `${subName}/PageNumTextBox`)
            || Layout.color(this.H, `${baseSub}/PageNumTextBox`)
            || PAGE_COLOR_FALLBACK,
        });
        bar.appendChild(pnum);
      }

      const suffix = row ? String(row + 1) : '';
      const controls = [
        [`NextBtn${suffix}`, () => this.flipPage(1, row)],
        [`PrevBtn${suffix}`, () => this.flipPage(-1, row)],
      ];
      if (row === 0) controls.push(
        [this.expanded === 4 ? 'ReduceButton' : 'ExpandButton', () => this.toggleExpand()],
        ['RotateBtn', () => this.toggleRotate()],
        [this.locked ? 'LockBtn' : 'UnlockBtn', () => this.toggleLock()],
      );
      for (const [ctrl, fn] of controls) {
        // Fallback para o botão base caso o xdat não tenha sub-registro específico para a row
        let b = this._btn(ctrl, fn, subName);
        if (!b && row > 0) {
          const baseCtrl = ctrl.startsWith('NextBtn') ? 'NextBtn' : (ctrl.startsWith('PrevBtn') ? 'PrevBtn' : ctrl);
          b = this._btn(baseCtrl, fn, baseSub);
          if (b) {
            // Reatribui o listener para a row correta
            b.onclick = (e) => { e.stopPropagation(); fn(); };
          }
        }
        if (b) bar.appendChild(b);
      }

      // Original ArrangeWnd hides JoypadBtn until EV_ShortcutJoypad enables
      // it. That separate controller lifecycle is not ported; an authored
      // disabled icon must not cover the ordinary expansion control.
    }
    return bar;
  }

  /** Bag → [shot, shot, HP, MP, CP] (null = slot vazio). Shots em ordem
   *  estável por item id; cada slot de poção mostra a poção mais forte do seu
   *  tipo (a mesma que a auto-poção usa — js/auto-potions.js). */
  _consumables() {
    const inv = activeInventory();
    const shots = [], potions = [];
    for (const it of inv?.items?.values?.() || []) {
      if (!(it.count > 0)) continue;
      if (isShot(it.itemId)) shots.push(it);
      else if (isPotion(it.itemId)) potions.push(it);
    }
    shots.sort((a, b) => a.itemId - b.itemId);
    const pick = (list, n) => Array.from({ length: n }, (_, i) => list[i] || null);
    return [...pick(shots, CONSUMABLE_SHOTS), ...POTION_KINDS.map(kind => pickPotion(kind, potions))];
  }

  /** Clique num slot de consumível. Shot: usa já (liga/desliga o auto-shot).
   *  Poção: espera POTION_DOUBLE_TAP_MS; um clique liga/desliga a auto-poção,
   *  dois abrem a janela. O estado fica na janela, não no elemento, porque a
   *  linha é redesenhada a cada InventoryUpdate (a própria poção sendo gasta). */
  _consumableClick(index, it) {
    const kind = index >= CONSUMABLE_SHOTS ? POTION_KINDS[index - CONSUMABLE_SHOTS] : null;
    if (!kind) { this.onUseItem(it.objectId); return; }
    this._tapOrDouble(kind, () => this.onPotionToggle(kind), () => this.onPotionOpen(kind));
  }

  /** Clique do mouse num atalho; kind = tipo da poção do atalho, ou null. As
   *  teclas F1..F12 e a roda do celular chamam trigger() direto, sem espera. */
  _slotClick(page, index, kind) {
    if (!kind) { this.trigger(page, index); return; }
    this._tapOrDouble(`${page}/${index}`, () => this.trigger(page, index), () => this.onPotionToggle(kind));
  }

  _tapOrDouble(key, single, double) {
    const tap = this._potionTap;
    if (tap) {
      clearTimeout(tap.timer);
      this._potionTap = null;
      if (tap.key === key) { double(); return; }
      tap.single();
    }
    this._potionTap = {
      key, single,
      timer: setTimeout(() => { this._potionTap = null; single(); }, POTION_DOUBLE_TAP_MS),
    };
  }

  /** Linha de consumíveis empilhada como mais uma barra, acima (horizontal) ou
   *  à esquerda (vertical) da última barra visível em (lastX, lastY). */
  _renderConsumables(vertical, lastX, lastY) {
    const art = this._art(vertical);
    if (!art) return;
    // Encostada acima (horizontal) / à esquerda (vertical) dos slots da última
    // fileira, no canto direito (fim da barra), com o mesmo vão entre fileiras.
    const gap = ROW_PITCH - (art.slot || 34);
    // Alinhada pelo fim: a borda do último consumível = a do slot 12.
    const count = CONSUMABLE_SHOTS + CONSUMABLE_POTIONS;
    const lastEnd = slotAlong(art, SLOTS_PER_PAGE - 1) + art.iconInset + art.iconCell;
    const start = lastEnd - (count * CONSUMABLE_CELL + (count - 1) * CONSUMABLE_GAP);
    const edge = art.slotShort - gap - CONSUMABLE_CELL;
    const row = document.createElement('div');
    row.className = 'shortcut-consumables';
    row.style.cssText = 'position:absolute;'
      + `left:${Skin.px(lastX + (vertical ? edge : start))}px;`
      + `top:${Skin.px(lastY + (vertical ? start : edge))}px;`;
    const items = this._consumables();
    items.forEach((it, i) => {
      const along = i * CONSUMABLE_PITCH;
      const el = document.createElement('div');
      el.className = 'shortcut-slot consumable-slot' + (it ? '' : ' empty');
      el.style.cssText = `position:absolute;left:${Skin.px(vertical ? 0 : along)}px;`
        + `top:${Skin.px(vertical ? along : 0)}px;`
        + `width:${Skin.px(CONSUMABLE_CELL)}px;height:${Skin.px(CONSUMABLE_CELL)}px;`;
      el.addEventListener('pointerdown', claimPress);
      bindSlotTip(el);
      if (it) {
        el.dataset.stype = 'item';
        el.dataset.sid = it.objectId;
        el.addEventListener('click', () => this._consumableClick(i, it));
        const count = document.createElement('span');
        count.className = 'consumable-count';
        count.textContent = String(it.count);
        el.appendChild(count);
        itemMeta().then((im) => {
          const info = itemInfo(im, it.itemId);
          el._tipLines = [info.name, `x${it.count}`];
          if (!info.icon) return;
          const img = document.createElement('img');
          img.src = info.icon;
          img.draggable = false;
          img.style.cssText = 'width:100%;height:100%;display:block;pointer-events:none;-webkit-user-drag:none;';
          el.prepend(img);
        });
      }
      row.appendChild(el);
    });
    this.root.appendChild(row);
  }

  /** Mobile: os 5 consumíveis (mesma lista e mesmo toque do desktop). */
  _renderMobileConsumables() {
    const row = this.mobileRow;
    row.replaceChildren();
    this._consumables().forEach((it, i) => {
      const el = document.createElement('div');
      el.className = 'mc-slot' + (it ? '' : ' empty');
      if (it) {
        el.dataset.stype = 'item';
        el.dataset.sid = it.objectId;
        el.addEventListener('click', () => this._consumableClick(i, it));
        const count = document.createElement('span');
        count.className = 'mc-count';
        count.textContent = String(it.count);
        el.appendChild(count);
        itemMeta().then((im) => {
          const info = itemInfo(im, it.itemId);
          if (!info.icon) return;
          const img = document.createElement('img');
          img.src = info.icon;
          img.draggable = false;
          el.prepend(img);
        });
      }
      row.appendChild(el);
    });
    this._applyShotMarks();
  }

  render() {
    this.root.innerHTML = '';
    const vertical = this.vertical;
    const sub = vertical ? 'ShortcutWndVertical' : 'ShortcutWndHorizontal';
    const bar = this._renderBar({ vertical, page: this.page, subName: sub });
    this.root.appendChild(bar);

    // Expansão de até 5 barras: cada barra extra empilha ROW_PITCH acima
    // (horizontal) ou à esquerda (vertical) da anterior.
    let x = 0, y = 0;
    const pages = [this.page, this.page2, this.page3, this.page4, this.page5];
    if (this.expanded) {
      for (let r = 1; r <= this.expanded; r++) {
        const subName = `${sub}_${r}`;
        // Mesmo passo para todas as fileiras (42px), acima (horizontal) ou à esquerda (vertical).
        if (vertical) { x = -r * ROW_PITCH; y = 0; }
        else { x = 0; y = -r * ROW_PITCH; }
        const row = this._renderBar({ vertical, page: pages[r] ?? r, row: r, subName, x, y });
        this.root.appendChild(row);
      }
    }
    this._renderConsumables(vertical, x, y);
    if (this.mobileRow) this._renderMobileConsumables();
    this._renderExpBar(vertical);

    const totalW = vertical ? this.vw : this.w;
    const totalH = vertical ? this.vh : this.h;
    this.root.style.width = `${Skin.px(totalW)}px`;
    this.root.style.height = `${Skin.px(totalH)}px`;
    // Original Expand1/Expand2/Reduce show/hide other windows; they do not
    // move the main bar. Extra browser rows have their own local positions.
    this.root.style.marginTop = '0';
    this._applyToggleMarks();
    window.__world?.mobileControls?.syncSkillWheel?.();
  }

  /** Active-toggle marker — same sourced-signal / AUTHORED-visual split as
   *  SkillWnd.setActiveToggles (see there): a -1-duration buff marks the
   *  toggle active; neither ShortcutWnd.uc nor MagicSkillWnd.uc draws that
   *  state (both checked), so a border stands in. Clicking the slot again
   * re-sends useSkill and server stops the effect (PlayerCast.doToggleCast). */
  /** Fração de EXP do nível atual (0..1) ou null quando desconhecida. */
  setExp(fraction) {
    this._expFrac = fraction;
    this._paintExp();
    return this;
  }

  _paintExp() {
    const bar = this._expBar;
    if (!bar) return;
    const f = this._expFrac;
    const pct = f == null ? null : (f * 100).toFixed(2);
    bar.fill.style[this.vertical ? 'height' : 'width'] = `${pct ?? 0}%`;
    bar.label.textContent = pct == null ? '' : `${pct}%`;
    bar.el._tipLines = ['EXP', pct == null ? '—' : `${pct}%`];
  }

  /** Barra verde de EXP colada sob (horizontal) / à direita (vertical) da
   *  fileira principal, exatamente na extensão dos slots 1..12. */
  _renderExpBar(vertical) {
    const art = this._art(vertical);
    if (!art) return;
    const start = slotAlong(art, 0) + art.iconInset;
    const end = slotAlong(art, SLOTS_PER_PAGE - 1) + art.iconInset + art.iconCell;
    const across = art.slotShort + (art.slot || 34) + EXP_BAR_GAP;
    const el = document.createElement('div');
    el.className = 'shortcut-exp-bar';
    el.style.cssText = 'position:absolute;'
      + `left:${Skin.px(vertical ? across : start)}px;`
      + `top:${Skin.px(vertical ? start : across)}px;`
      + `width:${Skin.px(vertical ? EXP_BAR_THICKNESS : end - start)}px;`
      + `height:${Skin.px(vertical ? end - start : EXP_BAR_THICKNESS)}px;`;
    const fill = document.createElement('div');
    fill.className = 'shortcut-exp-fill';
    fill.style.cssText = vertical ? 'position:absolute;left:0;right:0;bottom:0;height:0%;'
      : 'position:absolute;left:0;top:0;bottom:0;width:0%;';
    el.appendChild(fill);
    const label = document.createElement('span');
    label.className = 'shortcut-exp-label' + (vertical ? ' is-vertical' : '');
    el.appendChild(label);
    el.addEventListener('pointerdown', claimPress);
    bindSlotTip(el);
    this.root.appendChild(el);
    this._expBar = { el, fill, label };
    this._paintExp();
  }

  setActiveToggles(ids) {
    this._activeToggles = ids || new Set();
    this._applyToggleMarks();
    return this;
  }

  /** Sentar/Levantar (acao 0) marcado enquanto o personagem esta sentado. */
  setSitting(on) {
    this._sitting = !!on;
    this._applySitMark();
    return this;
  }

  _applySitMark() {
    for (const el of this.root.querySelectorAll('.shortcut-slot[data-stype="action"][data-sid="0"]'))
      el.classList.toggle('l2-toggle-active', !!this._sitting);
  }

  _applyToggleMarks() {
    this._applySitMark();
    const ids = this._activeToggles || new Set();
    for (const el of this.root.querySelectorAll('.shortcut-slot[data-stype="skill"]')) {
      const id = +el.dataset.sid;
      el.classList.toggle('l2-toggle-active',
        ids.has(id) && skillType(id) === 'TOGGLE');
    }
    this._applyWeaponMarks();
    this._applyShotMarks();
  }

  /** Soulshot/spiritshot automatic use. Same standing-state problem as a
   *  toggle skill, but shots sit in ITEM slots, so the toggle query above
   *  never reaches them. Driven by ExAutoSoulShot, which the server sends
   *  only when the toggle actually took — never from the click.
   *
   * server keys the state by ITEM id (Player._activeSoulShots is a Set<Integer>
   *  of item ids, and ExAutoSoulShot carries the item id), while main.js hands
   *  this method the OBJECT ids that currently carry those item ids. Both are
   *  kept: the object-id set is the literal argument, and the item-id set
   *  derived from it is what the marks actually match on, so a slot stays
   *  marked when a stack is consumed and re-created under a new object id —
   *  an InventoryUpdate that main.js does not re-derive the object ids for.
   *  With no inventory available (unit tests, pre-boot) the object-id set is
   *  the only comparison, exactly as before. */
  setActiveShots(ids) {
    this._activeShots = ids || new Set();
    this._activeShotItems = new Set();
    for (const oid of this._activeShots) {
      const itemId = itemIdOf(oid);
      if (itemId != null) this._activeShotItems.add(itemId);
    }
    this._applyShotMarks();
    return this;
  }

  /** Auto-poção ligada: o slot da poção ganha o mesmo brilho do soulshot.
   *  Recebe item ids (auto-potions.js activeItemIds). */
  setActivePotions(itemIds) {
    this._activePotionItems = itemIds || new Set();
    this._applyShotMarks();
    return this;
  }

  _applyShotMarks() {
    const oids = this._activeShots || new Set();
    const itemIds = new Set([...(this._activeShotItems || []), ...(this._activePotionItems || [])]);
    const slots = [...this.root.querySelectorAll('.shortcut-slot[data-stype="item"]'),
      ...(this.mobileRow?.querySelectorAll('.mc-slot[data-stype="item"]') || [])];
    for (const el of slots) {
      const oid = +el.dataset.sid;
      const itemId = itemIdOf(oid);
      el.classList.toggle('l2-toggle-active',
        oids.has(oid) || (itemId != null && itemIds.has(itemId)));
    }
  }

  /** Weapon-condition gray-out — the SIGNAL is sourced (server weaponsAllowed
   *  via the WeaponGate); the VISUAL mirrors the skill window's own inert
   *  treatment (opacity 0.4, the same as its Lock-flag cells). */
  setWeaponGate(gate) {
    this._weaponGate = gate || null;
    this._applyWeaponMarks();
    return this;
  }

  _applyWeaponMarks() {
    const gate = this._weaponGate;
    for (const el of this.root.querySelectorAll('.shortcut-slot[data-stype="skill"]')) {
      const id = +el.dataset.sid, learned = this._skills.get(id);
      const blocked = !!(gate && !gate.allows(id));
      const unavailable = !learned || learned.disabled || skillType(id, learned.passive) === 'PASSIVE';
      el.classList.toggle('l2-weapon-mismatch', blocked);
      el.style.opacity = blocked || unavailable ? '0.4' : '';
    }
  }

  /** Native reuse overlay (NCCoolTimeIcon, see cooltime.js for the
   *  evidence): l2_skilltime rotation frame by elapsed fraction, then the
   *  0.5 s CooltimeEnd flash with IFST_COOLTIME_END. TIMING comes from
   *  skillBar.reuse (skillCoolTime / the cast lock). State is per skill id,
   *  like the native per-item cool time shared by every slot showing it. */
  tickCooldowns(skillBar, sound = null) {
    const now = performance.now();
    const states = (this._coolStates ||= new Map());
    const frames = new Map();
    for (const el of this.root.querySelectorAll('.shortcut-slot[data-stype="skill"]')) {
      const id = +el.dataset.sid;
      if (!frames.has(id)) {
        const reuse = skillBar.reuseLeft(id, now);
        let st = states.get(id);
        if (!st && reuse) states.set(id, st = createCoolTimeState());
        const draw = st ? st.update(now, reuse) : null;
        if (st && !draw && !reuse) states.delete(id);
        if (draw?.sound) sound?.play2D?.(COOLTIME_END_SOUND, { bus: 'ui' });
        frames.set(id, draw);
      }
      this._paintCoolTime(el, frames.get(id));
    }
  }

  _paintCoolTime(el, draw) {
    let ov = el.querySelector('.l2-cool-overlay');
    if (!draw) { if (ov) ov.remove(); return; }
    const art = (this._coolArt ||= new CoolTimeArt());
    if (!ov) {
      ov = document.createElement('canvas');
      ov.className = 'l2-cool-overlay';
      ov.width = ov.height = COOLTIME_OVERLAY_SIZE;
      ov.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;'
        + `width:${Skin.px(COOLTIME_OVERLAY_SIZE)}px;height:${Skin.px(COOLTIME_OVERLAY_SIZE)}px;`;
      el.appendChild(ov);
    }
    const key = `${draw.kind}:${draw.frame}`;
    if (ov.dataset.frame === key || !art.meta) return;
    ov.dataset.frame = key;
    art.draw(ov, draw);
  }

  _positionRect() {
    const x = parseFloat(this.root.style.left) / Skin.scale;
    const y = parseFloat(this.root.style.top) / Skin.scale;
    const rendered = this.root.getBoundingClientRect();
    // The native test is against the active main bar, not its extra pages.
    return { x: Number.isFinite(x) ? x : rendered.left / Skin.scale,
      y: Number.isFinite(y) ? y : rendered.top / Skin.scale,
      width: this.vertical ? this.vw : this.w, height: this.vertical ? this.vh : this.h };
  }

  _parentRect() {
    return { x: 0, y: 0, width: window.innerWidth / Skin.scale,
      height: window.innerHeight / Skin.scale };
  }

  _setSourcePosition(x, y) {
    this.root.style.right = 'auto';
    this.root.style.bottom = 'auto';
    this.root.style.left = `${Skin.px(x)}px`;
    this.root.style.top = `${Skin.px(y)}px`;
  }

  _arrangePosition() {
    // Clamping nos 4 cantos da viewport para nunca sumir da tela
    const rect = this._positionRect();
    const parent = this._parentRect();
    let x = rect.x, y = rect.y;

    const maxW = parent.width - (this.vertical ? this.vw : this.w);
    const maxH = parent.height - (this.vertical ? this.vh : this.h);

    if (x < 0) x = 0;
    else if (x > maxW) x = Math.max(0, maxW);

    if (y < 0) y = 0;
    else if (y > maxH) y = Math.max(0, maxH);

    this._setSourcePosition(x, y);
  }

  _initialPosition() {
    // WindowsInfo contains saved absolute positions, not reset defaults.
    const saved = Layout.dock(this.vertical ? 'ShortcutWndVertical' : 'ShortcutWndHorizontal');
    if (saved && [saved.x, saved.y].every(Number.isFinite)) {
      this._setSourcePosition(saved.x, saved.y);
      return;
    }
    // Original XDAT creates Vertical at CenterRight and Horizontal at the
    // Vertical bar's BottomRight. The qualified reset record has that same
    // vertical anchor; no numeric screen coordinates are substituted.
    const vertical = defaultWindowPosition(this.defaultPositionRule,
      { x: 0, y: 0, width: this.vw, height: this.vh }, this._parentRect());
    if (!vertical) return;
    this._setSourcePosition(this.vertical ? vertical.x : vertical.x + this.vw - this.w,
      this.vertical ? vertical.y : vertical.y + this.vh - this.h);
  }

  /** Original full reset: collapse, select Vertical and reset page numbers.
   *  The browser merges native sub-windows, so offscreen repair explicitly
   *  invokes this script reset. This does not claim the native Horizontal
   * missing-default fallback (see. */
  onDefaultPosition() {
    this.expanded = 0;
    this.vertical = true;
    this.page = 0;
    this.page2 = 1;
    this.page3 = 2;
    this.render();
    const resolved = defaultWindowPosition(this.defaultPositionRule,
      this._positionRect(), this._parentRect());
    if (resolved) this._setSourcePosition(resolved.x, resolved.y);
    this._arrangePosition();
  }

  repairPosition() {
    if (this.defaultPositionRule && !windowCornerInside(this._positionRect(), this._parentRect())) {
      this.onDefaultPosition();
    }
  }

  place(o = {}) {
    const el = this.root;
    if (o.left != null) el.style.left = `${o.left}px`;
    if (o.top != null) el.style.top = `${o.top}px`;
    if (o.right != null) el.style.right = `${o.right}px`;
    if (o.bottom != null) el.style.bottom = `${o.bottom}px`;
    return this;
  }
}
