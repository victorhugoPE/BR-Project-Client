// ClientSkin runtime — InventoryWnd, the retail inventory window.

import { Layout } from './layout.js';
import { Skin } from './skin.js';
import { Font } from './font.js';
import { makeGlassWindow, GLASS } from './kit-silent.js';
import { WndMgr } from './wndmgr.js';
import { sharedDialogBox } from './dialogbox.js';
import { defaultWindowPosition, windowCornerInside } from './windowposition.js';
import {
  loadTooltipData, itemTipData, attachItemTooltip, setItemNameSource, itemTypeOf,
} from './tooltip.js';
import { itemMeta, itemInfo, skillMeta, skillInfo, sysMsgMeta, renderSysMsg } from '../gamedata.js';

// Baús Start Pack da Loja Valliance (servidor 9306-9308): no popup do mobile o
// botão vira "Abrir baú" com a animação do botão Entrar do login.
const START_PACK_CHESTS = new Set([9306, 9307, 9308]);
import { inventoryHenna } from '../henna.js';
import { COLUNAS, comPontos, CORPO, FILEIRAS, paraOComeco, paraOFim } from '../ponte/inventario.js';
import { CharacterShowcaseViewport } from './character-showcase-viewport.js';

const WND = 'InventoryWnd';
const TITLEBAR_H = 20;   // BackTexture y=20 is the titlebar

// Rótulos descritivos dos slots do paperdoll (quando desequipados)
const DOLL_LABELS = {
  head: 'Head', hair: 'Hair', hair2: 'Face', underwear: 'Shirt', neck: 'Neck',
  rhand: 'Weapon', chest: 'Chest', lhand: 'Shield', rear: 'R.Ear', lear: 'L.Ear',
  gloves: 'Gloves', legs: 'Legs', feet: 'Boots', rfinger: 'R.Ring', lfinger: 'L.Ring',
};

// server slot bitmask (tier 4: server/server Item.java SLOT_* constants) ->
// paperdoll key. LR_* variants occupy both slots of the pair.
const SLOT_BITS = [
  ['hair', 0x040000], ['head', 0x0040], ['hair2', 0x080000],
  ['rear', 0x0002], ['neck', 0x0008], ['lear', 0x0004],
  ['rfinger', 0x0010], ['lfinger', 0x0020],
  ['rhand', 0x0080], ['lhand', 0x0100],
  ['gloves', 0x0200], ['chest', 0x0400], ['legs', 0x0800], ['feet', 0x1000],
  ['underwear', 0x0001],
];
/** InventoryWnd.uc EarItemUpdate/FingerItemUpdate and IsLOrREar/Finger
 * distinguish object identities, not template IDs or allowed bodyPart bits.
 * Missing UserInfo stays unresolved rather than displaying one item twice. */
export function inventoryEquipSlots(item, objects) {
  if (!item.equipped) return [];
  if ([2, 4, 6].includes(item.slot)) {
    if (objects?.lear === item.objectId) return ['lear'];
    if (objects?.rear === item.objectId) return ['rear'];
    return [];
  }
  if ([16, 32, 48].includes(item.slot)) {
    if (objects?.lfinger === item.objectId) return ['lfinger'];
    if (objects?.rfinger === item.objectId) return ['rfinger'];
    return [];
  }
  if (item.slot === 0x4000) return ['rhand'];
  return SLOT_BITS.filter(([, bit]) => item.slot & bit).map(([key]) => key);
}

// Paperdoll slot names, in InventoryWnd.uc's EQUIPITEM_* order. Positions
// come from Layout.wells() (measured); this list only fixes which keys must
// exist, so a missing well shows as an absent slot rather than a guessed one.
const DOLL_KEYS = [
  'underwear', 'head', 'hair', 'hair2', 'neck', 'rhand', 'chest', 'lhand',
  'rear', 'lear', 'gloves', 'legs', 'feet', 'rfinger', 'lfinger',
];

const ADENA_ID = 57;      // server PcInventory.ADENA_ID (tier 4)
const TYPE2_QUEST = 3;    // server Item.TYPE2_QUEST — InventoryWnd.uc's ITEM_QUESTITEM

function itemCategory(it, meta) {
  if (!it) return 'etc';
  if (it.type2 === TYPE2_QUEST) return 'quest';
  const info = meta?.[it.itemId];
  const slot = it.slot || info?.slot || 0;
  if (slot === 0x0080 || slot === 0x4000) return 'weapon';
  if ([0x0002, 0x0004, 0x0008, 0x0010, 0x0020].some(b => slot & b)) return 'jewelry';
  if ([0x0001, 0x0040, 0x0200, 0x0400, 0x0800, 0x1000].some(b => slot & b)) return 'armor';
  return 'etc';
}

// The live InventoryWnd, registered at construction. Same escape hatch (and
// same reason) as skills.js `activeSkillFx()`: ShortcutWnd has to turn an
// item shortcut's objectId into an itemId to draw its icon and to mark it as
// a charged shot, and main.js — which owns every constructor wiring — is
// another worker's file. A module-level accessor keeps that dependency inside
// the two files this worker owns instead of adding a constructor option.
let _activeInventory = null;

/** The InventoryWnd main.js created, or null before boot / in unit tests. */
export function activeInventory() { return _activeInventory; }

export class InventoryWnd {
  constructor(parent = document.body, {
    onUse, onDestroy, onCrystallize, onDrop, getItems, getCharSheet, getHenna, getHennaData,
    followCam = null, getCharacter = null, getShortcutWnd = null,
  } = {}) {
    _activeInventory = this;
    this.onUse = onUse || (() => {});
    this.onDrop = onDrop || (() => {});
    this.onDestroy = onDestroy || (() => {});
    this.onCrystallize = onCrystallize || (() => {});
    this.getItems = getItems || (() => []);
    this.getCharSheet = getCharSheet || (() => null);
    this.getHenna = getHenna || (() => null);
    this.getHennaData = getHennaData || (() => null);
    this.followCam = followCam || window.__world?.followCam || null;
    this.getCharacter = getCharacter || (() => window.__world?.character);
    this.getShortcutWnd = getShortcutWnd || (() => window.__world?.shortcutWnd);
    this.tab = 'inventory';
    this.mobileCategory = 'all'; // 'all' | 'weapon' | 'armor' | 'jewelry' | 'etc' | 'quest'
    this.mobileSearchQuery = '';
    this.mobileShortcutPage = 0;
    this.order = [];           // client-side reorder state (objectIds)
    this.items = new Map();
    this.sessionRevision = 0;
    this.useDialog = sharedDialogBox(parent);
    this.pendingUse = null;
    this.wells = Layout.wells(WND);

    const def = Layout.window(WND);
    const backSize = Layout.size(WND, 'BackTexture');
    const wndSize = Layout.windowSize(WND);
    const w = backSize ? backSize.w : wndSize.w;
    const h = backSize ? backSize.h : wndSize.h - TITLEBAR_H;

    const win = makeGlassWindow({
      title: 'Inventory', width: w, height: h + 24, id: 'l2-inventorywnd', closable: true,
    });
    win.width = w;
    win.height = h;
    win.barH = 24;
    this.win = win;
    this.root = win.root;
    const body = win.body;
    body.style.overflow = 'hidden';

    // --- tab strip (inventory | quest), panes share the mined rect -------
    const tabPos = P(WND, 'InventoryTab') || { x: 12, y: 139 };
    const tabSize = Layout.size(WND, 'InventoryTab') || { w: 232, h: 24 };
    this.tabs = document.createElement('div');
    this.tabs.style.cssText = 'position:absolute;display:flex;border-bottom:1px solid rgba(201,165,90,0.2);';
    place(this.tabs, tabPos.x, tabPos.y, tabSize.w, tabSize.h);
    body.appendChild(this.tabs);
    for (const [key, label] of [['inventory', 'Inventory'], ['quest', 'Quest']]) {
      const t = document.createElement('div');
      t.dataset.tab = key;
      t.style.cssText = 'flex:1;display:flex;align-items:center;'
        + 'justify-content:center;cursor:pointer;font-size:11px;transition:all 0.15s;';
      t.textContent = label;
      t.addEventListener('click', () => { this.tab = key; this.render(); });
      this.tabs.appendChild(t);
    }
    // the tab art the xdat names: [unselected, selected]
    this.tabTex = Layout.tex(WND, 'InventoryTab').filter(r => Skin.sprite(r));

    // --- item grid: cells at the measured wells ---------------------------
    const panePos = P(WND, 'InventoryItem') || { x: 9, y: 168 };
    const paneSize = Layout.size(WND, 'InventoryItem') || { w: 238, h: 145 };
    const g = Layout.grid(WND, 'InventoryItem');
    const gw = this.wells && this.wells.grid;
    // pitch and well size are the same number from two independent sources;
    // prefer the measured well (it carries the 34px frame the xdat's 32px
    // cell sits inside), fall back to the xdat's cell+gap.
    this.pitch = gw ? { x: gw.pitchX, y: gw.pitchY }
      : (g ? { x: g.cellX + g.gapX, y: g.cellY + g.gapY } : null);
    this.well = gw ? gw.well : (g ? g.cellX : null);
    this.icon = gw ? gw.icon : (g ? g.cellX : null);
    this.cols = gw ? gw.cols
      : (this.pitch && paneSize ? Math.floor(paneSize.w / this.pitch.x) : 0);

    this.grid = document.createElement('div');
    this.grid.style.cssText = 'position:absolute;overflow-y:auto;overflow-x:hidden;'
      + 'pointer-events:auto;';
    place(this.grid, panePos.x, panePos.y, paneSize.w, paneSize.h);
    body.appendChild(this.grid);
    this.gridInner = document.createElement('div');
    this.gridInner.style.cssText = 'position:relative;width:100%;';
    this.grid.appendChild(this.gridInner);
    this.grid.addEventListener('dragover', (e) => e.preventDefault());
    this.grid.addEventListener('drop', (e) => this._dropOnGrid(e));

    // --- paperdoll: one cell per measured well ----------------------------
    this.doll = {};
    for (const key of DOLL_KEYS) {
      const r = this.wells && this.wells.doll && this.wells.doll[key];
      if (!r) continue;               // no measured well: draw nothing
      const el = this._dollSlot(key, r);
      body.appendChild(el);
      this.doll[key] = el;
    }
    // HennaItem uses original class-step rows and server snapshot order.
    // Exact NCItemWnd inactive tint and hover rendering remain parity work.
    const hennaPos = P(WND, 'HennaItem') || { x: 223, y: 16 };
    const hennaSize = Layout.size(WND, 'HennaItem') || { w: 26, h: 84 };
    if (hennaPos && hennaSize) {
      const el = document.createElement('div');
      el.className = 'doll-slot henna';
      el.style.cssText = 'position:absolute;border:1px solid rgba(201,165,90,0.2);border-radius:4px;';
      el.setAttribute('aria-label', 'Henna');
      place(el, hennaPos.x, hennaPos.y, hennaSize.w, hennaSize.h);
      body.appendChild(el);
      this.hennaSlots = el;
    }

    // --- bottom row: crystallize / trash / adena / weight ------------------
    // Drop targets, per InventoryWnd.uc OnDropItem (uc:305 TrashButton,
    // uc:332 CrystallizeButton) — not click buttons.
    this._dropButton(body, 'CrystallizeButton', 'crystallize');
    this._dropButton(body, 'TrashButton', 'destroy');
    if (this.CrystallizeButtonEl) this.CrystallizeButtonEl.style.display = 'none';

    const adenaIconPos = P(WND, 'AdenaIcon') || { x: 98, y: 334 };
    const adenaIconSize = Layout.size(WND, 'AdenaIcon') || { w: 16, h: 14 };
    const adenaTex = Layout.tex0(WND, 'AdenaIcon');
    const adenaIconEl = document.createElement('div');
    adenaIconEl.style.cssText = 'position:absolute;pointer-events:none;display:flex;align-items:center;justify-content:center;';
    place(adenaIconEl, adenaIconPos.x, adenaIconPos.y, adenaIconSize.w, adenaIconSize.h);
    if (adenaTex && Skin.sprite(adenaTex)) {
      Skin.apply(adenaIconEl, adenaTex);
    } else {
      adenaIconEl.innerHTML = '<span style="font-size:11px;">🪙</span>';
    }
    body.appendChild(adenaIconEl);

    // AdenaText is a TextBox; right-aligned in the currency well
    const adenaPos = P(WND, 'AdenaText') || { x: 116, y: 332 };
    const adenaSize = Layout.size(WND, 'AdenaText') || { w: 86, h: 16 };
    this.adenaEl = document.createElement('div');
    this.adenaEl.style.cssText = 'position:absolute;pointer-events:none;'
      + 'display:flex;justify-content:flex-end;align-items:center;'
      + 'font-family:-apple-system,"Segoe UI",sans-serif;font-size:11px;font-weight:600;'
      + `color:${GLASS.gold};text-shadow:0 0 6px rgba(250,204,21,0.3);`;
    place(this.adenaEl, adenaPos.x, adenaPos.y, adenaSize.w, null);
    body.appendChild(this.adenaEl);

    // InvenWeight: gauge modernizado Silent Dark
    const weightPos = P(WND, 'InvenWeight') || { x: 116, y: 352 };
    const weightSize = Layout.size(WND, 'InvenWeight') || { w: 86, h: 12 };
    this.weightEl = document.createElement('div');
    this.weightEl.style.cssText = 'position:absolute;pointer-events:none;display:none;'
      + 'background:rgba(12,11,9,0.85);border:1px solid rgba(201,165,90,0.3);'
      + 'border-radius:3px;overflow:hidden;box-sizing:border-box;';
    place(this.weightEl, weightPos.x, weightPos.y, weightSize.w, weightSize.h);

    this.weightBarFill = document.createElement('div');
    this.weightBarFill.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:0%;'
      + 'background:linear-gradient(90deg,#10b981,#c9a55a);transition:width 0.2s,background 0.2s;';
    this.weightEl.appendChild(this.weightBarFill);

    this.weightBarText = document.createElement('div');
    this.weightBarText.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;'
      + 'justify-content:center;font-size:8px;font-weight:700;color:#fff;'
      + 'text-shadow:0 0 2px #000;line-height:1;font-family:-apple-system,"Segoe UI",sans-serif;';
    this.weightEl.appendChild(this.weightBarText);
    body.appendChild(this.weightEl);

    parent.appendChild(win.root);
    const dock = Layout.dock('InventoryWnd');
    this.defaultPlace = dock ? { left: dock.x, top: dock.y } : null;
    this.defaultPositionRule = Layout.windowDefault(WND);
    if (this.defaultPlace) this.place(this.defaultPlace);
    // Apply the source default before restoring the player's saved position.
    // Otherwise every new client instance discards the completed drag.
    WndMgr.register('InventoryWnd', this, { handle: win.bar });

    win.bar.classList.add('desktop-only-ui');
    win.body.classList.add('desktop-only-ui');
    win.onClose = () => this.hide();
    this._setupMobileShowcaseDOM();
  }

  // -- pieces ----------------------------------------------------------------

  /** A bottom-row control that accepts a dropped item, with the retail
   *  confirmation text (systemmsg-e.dat, the same id the .uc passes to
   *  DialogShow). */
  _dropButton(body, ctrl, action) {
    const pos = P(WND, ctrl) || (ctrl === 'TrashButton' ? { x: 208, y: 351 - TITLEBAR_H } : { x: 14, y: 351 - TITLEBAR_H });
    const size = Layout.size(WND, ctrl) || { w: 34, h: 34 };
    const tex = (Layout.tex(WND, ctrl) || []).filter(r => Skin.sprite(r));
    if (!pos || !size) return;
    const el = document.createElement('div');
    el.className = 'inv-bottom-btn';
    el.dataset.ctrl = ctrl;
    el.title = action === 'destroy' ? 'Trash (Drop item here to destroy)' : 'Crystallize (Drop item here to crystallize)';
    el.style.cssText = 'position:absolute;cursor:pointer;';
    place(el, pos.x, pos.y, size.w, size.h);
    if (tex?.[0]) {
      Skin.apply(el, tex[0], { content: size });
    } else {
      el.innerHTML = action === 'destroy'
        ? '<span style="font-size:15px;pointer-events:none;line-height:1;">🗑️</span>'
        : '<span style="font-size:15px;pointer-events:none;line-height:1;">💎</span>';
    }
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('over');
      // the pressed/drag art the xdat names second
      if (tex?.[1]) Skin.apply(el, tex[0], { content: size });
      const data = readDrag(e);
      if (!data) return;
      this.requestItemAction(action, data.id, { source: data.from,
        allItemCount: data.allItemCount ?? 0 });
    });
    body.appendChild(el);
    this[`${ctrl}El`] = el;
  }

  _dollSlot(key, r) {
    const el = document.createElement('div');
    el.className = 'doll-slot';
    el.dataset.slot = key;
    el.title = DOLL_LABELS[key] || key;
    el.style.cssText = 'position:absolute;';
    place(el, r.x, r.y, r.w, r.h);
    el.innerHTML = `<span class="doll-slot-hint">${DOLL_LABELS[key] || key}</span>`;
    // The well is created once and its occupant changes with every render,
    // so the tooltip reads the CURRENT dataset.oid rather than closing over
    // an item — equip/unequip under the cursor repaints instead of lying.
    attachItemTooltip(el, () => (el.dataset.oid
      ? this._tipModel(Number(el.dataset.oid)) : null));
    el.addEventListener('dragover', (e) => e.preventDefault());
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      const data = readDrag(e);
      // uc:291-303 — *->EquipItem equips, EquipItem->EquipItem does nothing
      if (data && data.from !== 'equip') this.onUse(data.id);
    });
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
      const oid = el.dataset.oid;
      if (!oid) { e.preventDefault(); return; }
      // DragSrcName = EquipItem* (uc): dragging out of the doll UNEQUIPS —
      // server UseItem on an equipped item unequips (UseItem.java:128).
      e.dataTransfer.setData('application/x-brpc',
        JSON.stringify({ type: 'item', id: Number(oid), from: 'equip' }));
    });
    el.addEventListener('dblclick', () => {
      if (el.dataset.oid) this.useItem(Number(el.dataset.oid));
    });
    // InventoryWnd.uc OnRClickItemWithHandle invokes the same UseItem path
    // as double-click, including equipped slots. Shortcut assignment is drag.
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (el.dataset.oid) this.useItem(Number(el.dataset.oid));
    });
    return el;
  }

  _dropOnGrid(e) {
    e.preventDefault();
    const data = readDrag(e);
    if (!data) return;
    if (data.from === 'equip') {
      this.onUse(data.id);   // unequip path (uc:227 RequestUnequipItem)
      return;
    }
    // reorder: client-side only, exactly like InventoryWnd.uc OnDropItem
    // (SwapItems, no packet)
    const to = e.target.closest('.inv-cell');
    if (!to?.dataset.oid) {
      this.order = paraOFim(this.order, data.id);
      this.guardarOrdem?.();
      this.render();
      return;
    }
    if (to && to.dataset.oid && Number(to.dataset.oid) !== data.id) {
      const from = this.order.indexOf(data.id);
      const ti = this.order.indexOf(Number(to.dataset.oid));
      if (from >= 0 && ti >= 0) {
        this.order.splice(ti, 0, ...this.order.splice(from, 1));
        this.guardarOrdem?.();
        this.render();
      }
    }
  }

  // -- data ------------------------------------------------------------------

  /** InventoryWnd.OnDropItem and HandleDialogOK: the count branch belongs
   * to the action, not a generic dialog clamp. Unknown source fields fail. */
  async requestItemAction(action, objectId, { source, allItemCount = 0 } = {}) {
    const item = this.items.get(objectId), revision = this.sessionRevision;
    if (!item || this.pendingUse || !['destroy', 'crystallize'].includes(action)
        || !['inventory', 'quest', 'equip', 'pet'].includes(source)) return;
    if (!this.meta) this.meta = await itemMeta();
    if (revision !== this.sessionRevision || this.items.get(objectId)?.itemId !== item.itemId) return;
    const meta = this.meta?.[item.itemId];
    if (!meta?.name || !Number.isInteger(item.count) || item.count < 1 || item.count > 0x7fffffff) return;
    let messageId, type = 'warning', count = 1;
    if (action === 'crystallize') {
      const ability = this.getCharSheet()?.crystallizeAbility;
      if (!['inventory', 'equip'].includes(source) || !Number.isInteger(ability) || ability === 0
          || !Number.isInteger(meta.crystallizable) || meta.crystallizable === 0) return;
      messageId = 336;
    } else {
      if (!Number.isInteger(meta.consumeType) || !Number.isInteger(allItemCount)
          || allItemCount < 0 || allItemCount > 0x7fffffff) return;
      messageId = 74;
      if ([1, 2, 3].includes(meta.consumeType) && item.count > 1) {
        if (allItemCount > 0) count = allItemCount;
        else { type = 'number'; messageId = 73; }
      }
    }
    if (this.pendingUse) return;
    const token = { objectId, itemId: item.itemId, revision, action };
    this.pendingUse = token;
    try {
      if (!this.sysMsg) this.sysMsg = await sysMsgMeta();
      if (!this._useStillCurrent(token)) return;
      const message = renderSysMsg(this.sysMsg, messageId, [meta.name]);
      if (!message || /^sysmsg /.test(message)) return;
      const result = await this.useDialog.request({ type, message, context: token, owner: this,
        ...(type === 'number' ? { parameter: item.count } : {}) });
      if (!result.accepted || !this._useStillCurrent(token)) return;
      if (type === 'number') {
        // Original int("") is zero; destroy forwards it unchanged. The
        // native overflow conversion is not certified, so refuse that range.
        if (typeof result.value !== 'string' || !/^\d*$/.test(result.value)) return;
        count = Number(result.value);
        if (!Number.isSafeInteger(count) || count > 0x7fffffff) return;
      }
      if (action === 'destroy') this.onDestroy(objectId, count);
      else this.onCrystallize(objectId, count);
    } finally { if (this.pendingUse === token) this.pendingUse = null; }
  }

  /** Original UseItem: recipe Warning798 takes precedence over PopMsgNum;
   * both retain the requested ServerID until this dialog's explicit OK. */
  async useItem(objectId) {
    const item = this.items.get(objectId), revision = this.sessionRevision;
    if (!item) return;
    if (!this.meta) this.meta = await itemMeta();
    if (revision !== this.sessionRevision || this.items.get(objectId)?.itemId !== item.itemId) return;
    const meta = this.meta?.[item.itemId];
    if (typeof meta?.isRecipe !== 'boolean' || (!meta.isRecipe && !Number.isInteger(meta.popMsgNum))) {
      console.warn('[InventoryWnd] Original item-use metadata unavailable:', item.itemId);
      return;
    }
    const messageId = meta.isRecipe ? 798 : meta.popMsgNum > 0 ? meta.popMsgNum : null;
    if (messageId === null) { this.onUse(objectId); return; }
    if (this.pendingUse) return;
    const token = { objectId, itemId: item.itemId, revision };
    this.pendingUse = token;
    try {
      if (!this.sysMsg) this.sysMsg = await sysMsgMeta();
      if (!this._useStillCurrent(token)) return;
      const message = renderSysMsg(this.sysMsg, messageId, []);
      if (!message || /^sysmsg /.test(message)) return;
      const result = await this.useDialog.request({ type: 'warning', message, context: token, owner: this });
      if (result.accepted && this._useStillCurrent(token)) this.onUse(objectId);
    } finally { if (this.pendingUse === token) this.pendingUse = null; }
  }

  _useStillCurrent(token) {
    return this.pendingUse === token && this.sessionRevision === token.revision
      && this.items.get(token.objectId)?.itemId === token.itemId;
  }

  _retireMissingUse() {
    if (this.pendingUse && !this._useStillCurrent(this.pendingUse)) {
      this.pendingUse = null;
      this.useDialog.reset(this);
    }
  }

  resetSession() {
    this.sessionRevision++;
    this.pendingUse = null;
    this.useDialog.reset(this);
    this.items.clear(); this.order = [];
    this.limite = null;
    this.win.hide();
  }

  /** Inventory object ids holding a given item type. Shortcut slots key on
   *  objectId, but the server talks about shots by itemId (ExAutoSoulShot,
   *  RequestAutoSoulShot both use getItemByItemId), so something has to
   *  bridge the two. Returns a list: a stack can legitimately be split. */
  objectIdsForItem(itemId) {
    const out = [];
    for (const [oid, it] of this.items) {
      if (it.itemId === itemId) out.push(oid);
    }
    return out;
  }

  /** The hover tooltip's view of one inventory row. Everything per-instance
   *  (count, enchant, category, slot) is the SERVER's; the stat lines are
   *  looked up from the client's own grp tables inside tooltip.js. */
  _tipModel(objectId) {
    const it = this.items.get(objectId);
    if (!it || !this.meta) return null;
    return {
      itemId: it.itemId,
      name: itemInfo(this.meta, it.itemId).name,
      count: it.count | 0,
      enchant: it.enchant | 0,
      itemType: itemTypeOf(it),
      slotBit: it.slot | 0,
    };
  }

  async setItems(items) {
    const revision = this.sessionRevision;
    // Preserve packet arrival order. Only presentation may wait for metadata;
    // a later InventoryUpdate must never be overwritten by this snapshot.
    const primeira = !this.order.length;
    this.items.clear();
    for (const it of items) {
      this.items.set(it.objectId, it);
      if (!this.order.includes(it.objectId)) this.order.push(it.objectId);
    }
    this.order = this.order.filter(oid => this.items.has(oid));
    if (primeira) this.ordemAoChegar?.();
    else this.ordemMudou?.();
    this._retireMissingUse();
    if (!this.meta) this.meta = await itemMeta();
    if (!this.sysMsg) this.sysMsg = await sysMsgMeta();
    if (revision !== this.sessionRevision) return;
    setItemNameSource((id) => itemInfo(this.meta, id).name);
    loadTooltipData();
    this.render();
  }

  async applyUpdate(updated) {
    const revision = this.sessionRevision;
    // InventoryUpdate's per-item change code, straight from the packet:
    // server writes 1=ADDED, 2=MODIFIED, 3=REMOVED (ItemInfo/InventoryUpdate).
    const CHANGE = { 1: 'add', 2: 'modify', 3: 'remove' };
    for (const u of updated) {
      const change = CHANGE[u.change] || u.change;
      if (change === 'remove') {
        this.items.delete(u.objectId);
        this.order = this.order.filter(oid => oid !== u.objectId);
      } else {
        const antes = this.items.get(u.objectId);
        this.items.set(u.objectId, { ...(antes || {}), ...u });
        if (!antes || (antes.equipped && !this.items.get(u.objectId).equipped)) this.order = paraOComeco(this.order, u.objectId);
      }
    }
    this.ordemMudou?.();
    this._retireMissingUse();
    if (!this.meta) this.meta = await itemMeta();
    if (revision !== this.sessionRevision) return;
    this.render();
  }

  _isMobile() {
    return document.body.classList.contains('mobile-mode')
      || window.innerWidth <= 900
      || ('ontouchstart' in window);
  }

  preloadMobileShowcase(character) {
    if (!this._isMobile() || !character) return;
    this._setupMobileShowcaseDOM();
    const viewportContainer = this.mobileShowcaseEl?.querySelector('.showcase-character-viewport');
    if (viewportContainer && !this.charViewport) {
      this.charViewport = new CharacterShowcaseViewport(viewportContainer);
      const paperdoll = this.getCharSheet()?.paperdoll;
      this.charViewport.syncFromPlayer(character, paperdoll);
    }
  }

  show() {
    this.render();
    this.win.show();

    if (this._isMobile()) {
      this.root.classList.add('mobile-fullscreen-active');
      // Oculta 100% dos elementos e corpo da janela desktop antiga no mobile
      this.win.bar.style.setProperty('display', 'none', 'important');
      this.win.body.style.setProperty('display', 'none', 'important');

      this._setupMobileShowcaseDOM();
      const viewportContainer = this.mobileShowcaseEl?.querySelector('.showcase-character-viewport');
      if (viewportContainer) {
        if (!this.charViewport) {
          this.charViewport = new CharacterShowcaseViewport(viewportContainer);
        } else {
          this.charViewport.canvas.style.display = 'block';
        }
        const ch = (typeof this.getCharacter === 'function' ? this.getCharacter() : null) || window.__world?.character;
        const paperdoll = this.getCharSheet()?.paperdoll;
        this.charViewport.syncFromPlayer(ch, paperdoll);
        this.charViewport.start();
      }
      this._renderMobileShowcase();
    }
  }

  hide() {
    if (this.charViewport) {
      this.charViewport.stop();
      if (this.charViewport.canvas) this.charViewport.canvas.style.display = 'none';
    }
    if (this.root.classList.contains('mobile-fullscreen-active')) {
      this.root.classList.remove('mobile-fullscreen-active');
      this.win.bar.style.removeProperty('display');
      this.win.body.style.removeProperty('display');
    }
    this.win.hide();
  }

  toggle(force) {
    const isVisible = this.win.root.style.display !== 'none';
    const show = force ?? !isVisible;
    if (show) this.show();
    else this.hide();
  }

  _positionRect() {
    // Fixed CSS positions persist in browser pixels; source rectangles are
    // unscaled client pixels. Hidden windows have a zero DOM bounding rect.
    const x = parseFloat(this.root.style.left) / Skin.scale;
    const y = parseFloat(this.root.style.top) / Skin.scale;
    const rendered = this.root.getBoundingClientRect();
    return { x: Number.isFinite(x) ? x : rendered.left / Skin.scale,
      y: Number.isFinite(y) ? y : rendered.top / Skin.scale,
      width: this.win.width, height: this.win.height + this.win.barH };
  }

  _parentRect() {
    return { x: 0, y: 0, width: window.innerWidth / Skin.scale, height: window.innerHeight / Skin.scale };
  }

  place(o) {
    if (o) this.win.place(o);
    else if (this.defaultPositionRule) {
      const resolved = defaultWindowPosition(this.defaultPositionRule, this._positionRect(), this._parentRect());
      if (resolved) this.win.place({ left: resolved.x, top: resolved.y });
    } else if (this.defaultPlace) this.win.place(this.defaultPlace);
    return this;
  }

  repairPosition() {
    if (this.defaultPositionRule && !windowCornerInside(this._positionRect(), this._parentRect())) this.place();
  }

  onDefaultPosition() { this.place(); }

  renderHenna() {
    if (!this.hennaSlots) return;
    this.hennaSlots.replaceChildren();
    const data = this.getHennaData();
    const grid = data?.inventorySlot?.grid;
    if (!grid) return;
    const state = inventoryHenna(this.getHenna(), this.getCharSheet()?.classId, data);
    this.hennaSlots.dataset.rows = String(state.rows);
    for (const [index, item] of state.items.entries()) {
      const file = data.icons?.[item.source.icon]?.file;
      if (!file) break;
      const icon = document.createElement('img');
      icon.src = `/gamedata/${file}`;
      icon.alt = `${item.source.name}: ${item.source.text1}`;
      icon.draggable = false;
      icon.dataset.symbolId = String(item.symbolId);
      icon.setAttribute('aria-disabled', String(item.disabled));
      // Source cell dimensions/spacing; the native ItemWindow inset, slot
      // mark and inactive pixel tint remain unresolved. Do not invent them.
      icon.style.cssText = 'position:absolute;';
      place(icon, 0, index * (grid.cellY + grid.gapY), grid.cellX, grid.cellY);
      this.hennaSlots.appendChild(icon);
    }
  }

  // -- render ------------------------------------------------------------------

  /** InventoryWnd.uc HandleAddItem: equipped -> paperdoll, quest -> quest
   *  pane, everything else -> the grid. Each item lands in exactly one. */
  _paneOf(it) {
    if (it.equipped) return 'equip';
    // type2 is ItemList's item-type field; the gateway forwards it as
    // `type2` when present. Without it every item reads as non-quest, which
    // is why the quest tab is empty on a build whose bridge predates it.
    return it.type2 === TYPE2_QUEST ? 'quest' : 'inventory';
  }

  definirLimite(limite) {
    if (!Number.isInteger(limite) || limite <= 0) return;
    this.limite = limite;
    this.render();
  }

  _pintarContagem() {
    if (!this.contagemEl) {
      const p = P(WND, 'ItemCount') || { x: 241, y: 142 };
      this.contagemEl = document.createElement('div');
      this.contagemEl.className = 'ponte-contagem';
      this.contagemEl.style.cssText = 'position:absolute;pointer-events:none;text-align:right;white-space:nowrap;width:80px;'
        + 'font:600 10px/12px -apple-system,"Segoe UI",sans-serif;color:#cfc6b2;'
        + `left:${Skin.px(p.x + 10) - 80}px;top:${Skin.px(p.y)}px;`;
      this.win.body.appendChild(this.contagemEl);
    }
    this.contagemEl.textContent = `(${this.items.size}${this.limite ? `/${this.limite}` : ''})`;
  }

  render() {
    this._pintarContagem();
    if (this._isMobile() && this.mobileShowcaseEl) {
      this._renderMobileShowcase();
    }
    this.renderHenna();
    const ability = this.getCharSheet()?.crystallizeAbility;
    if (this.CrystallizeButtonEl) {
      this.CrystallizeButtonEl.style.display = Number.isInteger(ability) && ability !== 0 ? '' : 'none';
    }
    if (!this.meta) return;
    this.gridInner.innerHTML = '';
    if (!this.pitch || !this.well) return;

    const listed = this.order
      .map(oid => this.items.get(oid))
      .filter(it => it && this._paneOf(it) === this.tab);

    // extension: grade com slots vazios visíveis (mínimo de 48 slots / 6 fileiras de 8)
    const totalSlots = Math.max(COLUNAS * FILEIRAS, Math.ceil((listed.length || 1) / this.cols) * this.cols);
    const rowsTotal = Math.ceil(totalSlots / this.cols);
    this.gridInner.style.height = `${Skin.px(rowsTotal * this.pitch.y)}px`;

    for (let i = 0; i < totalSlots; i++) {
      const col = i % this.cols, row = Math.floor(i / this.cols);
      const it = listed[i];
      const el = document.createElement('div');
      el.className = 'inv-cell' + (it ? '' : ' empty');
      el.style.cssText = 'position:absolute;box-sizing:border-box;border-radius:3px;'
        + (it ? '' : 'background:rgba(14,12,10,0.45);border:1px solid rgba(201,165,90,0.12);pointer-events:none;');
      place(el, col * this.pitch.x, row * this.pitch.y, this.well, this.well);

      if (!it) {
        this.gridInner.appendChild(el);
        continue;
      }

      const info = itemInfo(this.meta, it.itemId);
      el.dataset.oid = it.objectId;
      const enchant = it.enchant ? ` +${it.enchant}` : '';
      el.title = `${info.name}${enchant}`;
      const inset = Math.round((this.well - this.icon) / 2);
      const enchantBadge = it.enchant ? `<span class="enchant">+${it.enchant}</span>` : '';
      el.innerHTML = (info.icon
        ? `<img src="${info.icon}" alt="" style="position:absolute;`
          + `left:${Skin.px(inset)}px;top:${Skin.px(inset)}px;`
          + `width:${Skin.px(this.icon)}px;height:${Skin.px(this.icon)}px">${enchantBadge}`
        : `<div class="icon-fallback">?</div>${enchantBadge}`);
      if (it.count > 1) {
        const c = document.createElement('span');
        c.className = 'count';
        c.textContent = String(it.count);
        Font.set(c, String(it.count), { color: Layout.native('itemSlotCount') });
        el.appendChild(c);
      }
      el.draggable = true;
      el.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('application/x-brpc',
          JSON.stringify({ type: 'item', id: it.objectId, from: this._paneOf(it), allItemCount: e.altKey && it.count > 1 ? it.count : 0 }));
      });
      el.addEventListener('dblclick', () => this.useItem(it.objectId));
      // Tooltip.uc's "Inventory" tooltip type — the retail hover panel.
      attachItemTooltip(el, () => this._tipModel(it.objectId));
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.useItem(it.objectId);
      });
      this.gridInner.appendChild(el);
    }
    // exact content height: (rows-1)*pitch + well, so the mined 4 rows fill
    // the mined 139px pane with no scrollbar and a 5th row starts one
    const rows = Math.max(1, Math.ceil(listed.length / this.cols));
    this.gridInner.style.height =
      `${Skin.px((rows - 1) * this.pitch.y + this.well)}px`;

    // paperdoll: slot bitmask -> item (server SLOT_* tier 4)
    for (const [key, el] of Object.entries(this.doll)) {
      delete el.dataset.oid;
      el.innerHTML = `<span class="doll-slot-hint">${DOLL_LABELS[key] || key}</span>`;
      el.classList.remove('filled');
      el.title = DOLL_LABELS[key] || el.dataset.slot;
    }
    for (const it of this.items.values()) {
      if (!it.equipped) continue;
      const keys = inventoryEquipSlots(it, this.getCharSheet()?.paperdollObjectIds);
      const info = itemInfo(this.meta, it.itemId);
      for (const key of keys) {
        const el = this.doll[key];
        if (!el || el.dataset.oid) continue;
        el.dataset.oid = it.objectId;
        el.classList.add('filled');
        el.title = `${info.name}${it.enchant ? ' +' + it.enchant : ''} (equipped)`;
        const cell = (this.wells && this.wells.dollCell) || 34;
        const iconSize = this.icon || 32;
        const inset = Math.round((cell - iconSize) / 2);
        const enchantBadge = it.enchant ? `<span class="enchant">+${it.enchant}</span>` : '';
        el.innerHTML = info.icon
          ? `<img src="${info.icon}" alt="" style="position:absolute;`
            + `left:${Skin.px(inset)}px;top:${Skin.px(inset)}px;`
            + `width:${Skin.px(iconSize)}px;`
            + `height:${Skin.px(iconSize)}px">${enchantBadge}`
          : `<div class="icon-fallback">?</div>${enchantBadge}`;
      }
    }

    // adena
    const adena = [...this.items.values()].find(it => it.itemId === ADENA_ID);
    const adenaVal = comPontos(adena ? adena.count : 0);
    this.adenaEl.textContent = adenaVal;
    Font.set(this.adenaEl, adenaVal, { color: Layout.textColor(WND, 'AdenaText') });
    this.adenaEl.title = adena ? `Adena: ${Number(adena.count).toLocaleString()}` : 'Adena: 0';

    // weight gauge — needs BOTH ends of the load, and now has both. UserInfo
    // carries getCurrentWeight() immediately before getWeightLimit()
    // (gameclient.js:1547-1548) and the bridge forwards the pair onto the
    // charSheet op as curLoad/maxLoad (bridge.js:794-795). The guard below
    // stays: if a payload ever arrives without them the gauge hides rather
    // than drawing an invented fill.
    const cs = this.getCharSheet();
    const hasLoad = cs && cs.maxLoad > 0 && cs.curLoad != null;
    this.weightEl.style.display = hasLoad ? '' : 'none';
    if (hasLoad) {
      const frac = Math.max(0, Math.min(1, cs.curLoad / cs.maxLoad));
      this.weightEl.title = `${cs.curLoad} / ${cs.maxLoad} (${Math.round(frac * 100)}%)`;
      if (this.weightBarFill) {
        this.weightBarFill.style.width = `${frac * 100}%`;
        this.weightBarFill.style.background = frac > 0.8
          ? 'linear-gradient(90deg, #ef4444, #dc2626)'
          : (frac > 0.5 ? 'linear-gradient(90deg, #f59e0b, #eab308)' : 'linear-gradient(90deg, #10b981, #c9a55a)');
      }
      if (this.weightBarText) {
        this.weightBarText.textContent = `${Math.round(frac * 100)}%`;
      }
    }

    // tab strip: estilizado no padrão Silent Dark glass
    for (const t of this.tabs.children) {
      const on = t.dataset.tab === this.tab;
      const ref = this.tabTex[on ? 1 : 0] || this.tabTex[0];
      if (ref) Skin.apply(t, ref, { content: Skin.content(ref) });
      t.style.color = on ? GLASS.text : GLASS.textDim;
      t.style.background = on ? 'rgba(201,165,90,0.14)' : 'transparent';
      t.style.borderBottom = on ? `2px solid ${GLASS.accent}` : '2px solid transparent';
      t.style.fontWeight = on ? '600' : '500';
      t.style.fontSize = '11px';
      t.style.borderRadius = '4px 4px 0 0';
      Font.set(t, t.dataset.tab === 'quest' ? 'Quest' : 'Inventory',
        { color: Layout.native('buttonLabel') });
    }

    // Renderiza a visualização moderna dos 3 quadrantes no Mobile Fullscreen
    if (this._isMobile() && this.mobileShowcaseEl) {
      this._renderMobileShowcase();
    }
  }

  // ==========================================================================
  // Mobile Showcase em 3 Quadrantes (Padrão Disruptivo Fullscreen)
  // Quadrante 1 (Esquerda): Boneco 3D transparente + Paperdoll emoldurado
  // Quadrante 2 (Centro): Bag com abas modernas, busca, grid e footer (Adena+Peso+Trash)
  // Quadrante 3 (Direita): Slots de atalhos onde o jogador pode soltar itens da Bag
  // ==========================================================================

  _setupMobileShowcaseDOM() {
    if (this.mobileShowcaseEl) return;
    const sc = document.createElement('div');
    sc.className = 'mobile-inventory-showcase';
    sc.innerHTML = `
      <!-- Barra de título (mesmo padrão da janela Personagem do mobile) -->
      <div class="sc-head"><span class="sc-title">Inventário</span>
        <button type="button" class="sc-close-btn" title="Fechar Inventário" aria-label="Fechar">✕</button></div>
      <!-- Quadrante 1 (Esquerda ~33%): Boneco 3D + Paperdoll -->
      <div class="showcase-col-character">
        <div class="ponte-corpo sc-corpo">${CORPO.map(([l, c]) => `<div class="sc-doll-slot" data-slot="${l}" style="grid-column:${c} / span 2"></div>`).join('')}</div>
      </div>

      <!-- Quadrante 2 (Centro ~39%): Bag + Categorias + Grid + Footer -->
      <div class="showcase-col-bag">
        <div class="sc-bag-header">
          <button type="button" class="sc-tab-btn active" data-category="all">Inventory</button>
          <button type="button" class="sc-tab-btn" data-category="quest">Quest</button>
          <span class="sc-items-count"></span>
        </div>
        <div class="sc-grid-container">
          <div class="sc-grid-inner"></div>
        </div>
        <!-- Popup de Detalhes do Item no Mobile (Nome + Descrição completa ao dar 1 toque) -->
        <div class="sc-item-detail-popup" style="display:none;"></div>
        <div class="sc-bag-footer">
          <div class="sc-economy">
            <span class="sc-adena-icon">🪙</span>
            <span class="sc-adena-val">0</span>
          </div>
          <div class="sc-weight-box">
            <span class="sc-weight-icon">🎒</span>
            <div class="sc-weight-bar">
              <div class="sc-weight-fill"></div>
              <span class="sc-weight-text">0%</span>
            </div>
          </div>
          <div class="sc-trash-btn" title="Drop item here to destroy">
            <span>🗑️</span>
          </div>
        </div>
      </div>

      <!-- Quadrante 3 (Direita ~27%): Palco transparente para a Roda de Ações e Skills oficiais -->
      <div class="showcase-col-shortcuts">
        <div class="sc-shortcuts-header">
          <span class="sc-shortcuts-title">Roda de Ações</span>
        </div>
        <div class="sc-shortcuts-hint">Arraste um item da bag diretamente para os slots da roda:</div>
      </div>
    `;
    this.win.root.appendChild(sc);
    this.mobileShowcaseEl = sc;

    // Listeners das Abas de Categoria
    sc.querySelectorAll('.sc-tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        sc.querySelectorAll('.sc-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.mobileCategory = btn.dataset.category || 'all';
        this._renderMobileShowcase();
      });
    });

    // Input de busca em tempo real
    const searchInp = sc.querySelector('.sc-search-input');
    searchInp?.addEventListener('input', (e) => {
      this.mobileSearchQuery = (e.target.value || '').trim().toLowerCase();
      this._renderMobileShowcase();
    });

    // Botão de fechar (✕)
    sc.querySelector('.sc-close-btn')?.addEventListener('click', () => this.hide());

    // Paginação de Atalhos
    const prevBtn = sc.querySelector('.sc-flip-btn.prev');
    const nextBtn = sc.querySelector('.sc-flip-btn.next');
    const pageNumEl = sc.querySelector('.sc-page-num');
    prevBtn?.addEventListener('click', () => {
      this.mobileShortcutPage = Math.max(0, this.mobileShortcutPage - 1);
      if (pageNumEl) pageNumEl.textContent = `Pág ${this.mobileShortcutPage + 1}`;
      this._renderMobileShowcase();
    });
    nextBtn?.addEventListener('click', () => {
      this.mobileShortcutPage = Math.min(9, this.mobileShortcutPage + 1);
      if (pageNumEl) pageNumEl.textContent = `Pág ${this.mobileShortcutPage + 1}`;
      this._renderMobileShowcase();
    });

    // Gestos de toque no 1º quadrante: arrasto gira 360° e pinch/zoom viaja em direção ao busto
    const viewportContainer = sc.querySelector('.showcase-character-viewport');
    if (viewportContainer && !viewportContainer.__boundGestures) {
      viewportContainer.__boundGestures = true;
      let lastX = 0;
      let activePointers = new Map();
      let initialDist = 0;

      viewportContainer.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        try { viewportContainer.setPointerCapture?.(e.pointerId); } catch (_) {}
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activePointers.size === 1) lastX = e.clientX;
        else if (activePointers.size === 2) {
          const [p1, p2] = Array.from(activePointers.values());
          initialDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        }
      });

      viewportContainer.addEventListener('pointermove', (e) => {
        if (!activePointers.has(e.pointerId)) return;
        e.preventDefault();
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activePointers.size === 1) {
          const dx = e.clientX - lastX;
          lastX = e.clientX;
          window.__world?.rotateInventoryShowcase?.(dx);
        } else if (activePointers.size >= 2) {
          const [p1, p2] = Array.from(activePointers.values());
          const curDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          const delta = (initialDist - curDist) * 0.005;
          initialDist = curDist;
          window.__world?.zoomInventoryShowcase?.(delta);
        }
      });

      const endPointer = (e) => {
        activePointers.delete(e.pointerId);
        try { viewportContainer.releasePointerCapture?.(e.pointerId); } catch (_) {}
      };
      viewportContainer.addEventListener('pointerup', endPointer);
      viewportContainer.addEventListener('pointercancel', endPointer);

      viewportContainer.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = Math.sign(e.deltaY) * 0.12;
        window.__world?.zoomInventoryShowcase?.(delta);
      }, { passive: false });
    }

    // Paperdoll Slots: 1 toque = detalhes; 2 toques = desequipar
    sc.querySelectorAll('.sc-doll-slot').forEach(slotEl => {
      let dollLastTap = 0;
      let dollTapTimer = null;
      slotEl.addEventListener('click', (e) => {
        const oid = slotEl.dataset.oid;
        if (!oid) return;
        const now = performance.now();
        if (now - dollLastTap <= 340) {
          if (dollTapTimer) { clearTimeout(dollTapTimer); dollTapTimer = null; }
          dollLastTap = 0;
          this.useItem(Number(oid));
          this._hideItemDetailPopup();
          return;
        }
        dollLastTap = now;
        dollTapTimer = setTimeout(() => {
          const it = this.items.get(Number(oid));
          if (it) this._showItemDetailPopup(slotEl, it);
        }, 340);
      });
      slotEl.addEventListener('dragover', (e) => e.preventDefault());
      slotEl.addEventListener('drop', (e) => {
        e.preventDefault();
        const data = readDrag(e);
        if (data && data.from !== 'equip') this.onUse(data.id);
      });
    });

    // Lixeira para destruir itens arrastados
    const trashEl = sc.querySelector('.sc-trash-btn');
    trashEl?.addEventListener('dragover', (e) => e.preventDefault());
    trashEl?.addEventListener('drop', (e) => {
      e.preventDefault();
      const data = readDrag(e);
      if (data) this.requestItemAction('destroy', data.id, { source: data.from, allItemCount: data.allItemCount ?? 0 });
    });
  }

  _renderMobileShowcase() {
    const sc = this.mobileShowcaseEl;
    if (!sc) return;

    // 1. Atualiza os Slots de Paperdoll (Coluna 1)
    const dollSlots = sc.querySelectorAll('.sc-doll-slot');
    dollSlots.forEach(el => {
      delete el.dataset.oid;
      el.classList.remove('filled');
      const slotName = el.dataset.slot;
      el.innerHTML = `<span>${DOLL_LABELS[slotName] || slotName}</span>`;
    });

    for (const it of this.items.values()) {
      if (!it.equipped) continue;
      const keys = inventoryEquipSlots(it, this.getCharSheet()?.paperdollObjectIds);
      const info = this.meta ? itemInfo(this.meta, it.itemId) : { name: 'Item', icon: null };
      for (const key of keys) {
        const el = sc.querySelector(`.sc-doll-slot[data-slot="${key}"]`);
        if (!el || el.dataset.oid) continue;
        el.dataset.oid = String(it.objectId);
        el.classList.add('filled');
        el.title = `${info.name}${it.enchant ? ' +' + it.enchant : ''} (equipped)`;
        const enchantBadge = it.enchant ? `<span class="sc-enchant">+${it.enchant}</span>` : '';
        el.innerHTML = info.icon
          ? `<img src="${info.icon}" alt="">${enchantBadge}`
          : `<div class="icon-fallback">?</div>${enchantBadge}`;
      }
    }

    // 2. Filtra os Itens da Bag para a Grade (Coluna 2)
    const listed = this.order
      .map(oid => this.items.get(oid))
      .filter(it => {
        if (!it || it.equipped) return false;
        if (this.mobileCategory === 'quest') return it.type2 === TYPE2_QUEST;
        if (it.type2 === TYPE2_QUEST) return false;
        if (this.mobileCategory !== 'all') {
          const cat = this.meta ? itemCategory(it, this.meta) : 'etc';
          if (cat !== this.mobileCategory) return false;
        }
        if (this.mobileSearchQuery) {
          const info = this.meta ? itemInfo(this.meta, it.itemId) : { name: '' };
          if (!info.name.toLowerCase().includes(this.mobileSearchQuery)) return false;
        }
        return true;
      });

    const countEl = sc.querySelector('.sc-items-count');
    if (countEl) countEl.textContent = `(${this.items.size}${this.limite ? `/${this.limite}` : ''})`;

    const gridInner = sc.querySelector('.sc-grid-inner');
    if (gridInner) {
      gridInner.innerHTML = '';
      // Grade contínua com slots vazios visíveis (mínimo de 42 slots / 6 fileiras de 7 como no desktop)
      const totalSlots = Math.max(COLUNAS * FILEIRAS, Math.ceil(listed.length / COLUNAS) * COLUNAS);
      for (let i = 0; i < totalSlots; i++) {
        const it = listed[i];
        const cell = document.createElement('div');
        cell.className = 'sc-item-cell' + (it ? '' : ' empty');
        if (!it) {
          gridInner.appendChild(cell);
          continue;
        }

        const info = this.meta ? itemInfo(this.meta, it.itemId) : { name: 'Item', icon: null };
        cell.dataset.oid = String(it.objectId);
        cell.draggable = true;
        const enchantBadge = it.enchant ? `<span class="sc-enchant">+${it.enchant}</span>` : '';
        const countBadge = it.count > 1 ? `<span class="sc-count">${it.count > 9999 ? '9999+' : it.count}</span>` : '';
        cell.innerHTML = `
          <img src="${info.icon || '/ui/icons/action001.png'}" alt="${info.name}">
          ${enchantBadge}
          ${countBadge}
        `;
        cell.title = `${info.name}${it.enchant ? ' +' + it.enchant : ''}`;

        cell.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('application/x-brpc',
            JSON.stringify({ type: 'item', id: it.objectId, from: 'inventory', allItemCount: it.count }));
        });

        // 1 toque = exibe nome e descrição; 2 toques rápidos = equipar/usar
        let cellLastTap = 0;
        let cellTapTimer = null;
        cell.addEventListener('click', (e) => {
          e.preventDefault();
          const now = performance.now();
          if (now - cellLastTap <= 340) {
            if (cellTapTimer) { clearTimeout(cellTapTimer); cellTapTimer = null; }
            cellLastTap = 0;
            this.useItem(it.objectId);
            this._hideItemDetailPopup();
            return;
          }
          cellLastTap = now;
          cellTapTimer = setTimeout(() => {
            this._showItemDetailPopup(cell, it);
          }, 340);
        });

        gridInner.appendChild(cell);
      }
    }

    // 3. Economia e Carga / Peso no Footer da Coluna 2
    const adena = [...this.items.values()].find(it => it.itemId === ADENA_ID);
    const adenaVal = comPontos(adena ? adena.count : 0);
    const adenaEl = sc.querySelector('.sc-adena-val');
    if (adenaEl) adenaEl.textContent = adenaVal;

    const cs = this.getCharSheet();
    const hasLoad = cs && cs.maxLoad > 0 && cs.curLoad != null;
    const weightFill = sc.querySelector('.sc-weight-fill');
    const weightText = sc.querySelector('.sc-weight-text');
    if (weightFill && weightText) {
      if (hasLoad) {
        const frac = Math.max(0, Math.min(1, cs.curLoad / cs.maxLoad));
        weightFill.style.width = `${frac * 100}%`;
        weightFill.style.background = frac > 0.8
          ? 'linear-gradient(90deg, #ef4444, #dc2626)'
          : (frac > 0.5 ? 'linear-gradient(90deg, #f59e0b, #eab308)' : 'linear-gradient(90deg, #10b981, #c9a55a)');
        weightText.textContent = `${(frac * 100).toFixed(1)}%`;
      } else {
        weightFill.style.width = '0%';
        weightText.textContent = '0%';
      }
    }
  }

  _showItemDetailPopup(targetEl, item) {
    const sc = this.mobileShowcaseEl;
    if (!sc) return;
    const popup = sc.querySelector('.sc-item-detail-popup');
    if (!popup) return;

    const info = this.meta ? itemInfo(this.meta, item.itemId) : { name: 'Item', icon: null };
    const enchant = item.enchant ? ` +${item.enchant}` : '';
    const isChest = START_PACK_CHESTS.has(item.itemId);
    const tipDesc = itemTipData(item.itemId)?.d;
    const desc = info.desc || info.description || tipDesc || 'Item clássico de Lineage II Interlude.';
    const cat = this.meta ? itemCategory(item, this.meta) : 'ITEM';
    const actionLabel = item.equipped ? 'Desequipar' : (isChest ? 'Abrir' : 'Equipar / Usar');

    popup.innerHTML = `
      <div class="sc-popup-header">
        <img src="${info.icon || '/ui/icons/action001.png'}" alt="">
        <div class="sc-popup-title-box">
          <div class="sc-popup-name">${info.name}${enchant}</div>
          <div class="sc-popup-type">${cat.toUpperCase()}</div>
        </div>
        <button type="button" class="sc-popup-close">✕</button>
      </div>
      <div class="sc-popup-body">${desc}</div>
      <div class="sc-popup-footer">
        <button type="button" class="sc-popup-action-btn${isChest ? ' is-chest' : ''}">${actionLabel}</button>
        <button type="button" class="sc-popup-action-btn sc-popup-drop-btn ar-player-state-drop">Largar</button>
        <button type="button" class="sc-popup-action-btn sc-popup-destroy-btn ar-player-state-drop">Destruir</button>
        ${this._podeCristalizar(item) ? '<button type="button" class="sc-popup-action-btn sc-popup-crystal-btn">Cristalizar</button>' : ''}
      </div>
    `;
    popup.style.display = 'flex';
    popup.querySelector('.sc-popup-footer').style.cssText = 'flex-wrap:wrap;gap:6px;';
    for (const [classe, acao] of [['.sc-popup-destroy-btn', 'destroy'], ['.sc-popup-crystal-btn', 'crystallize']]) {
      popup.querySelector(classe)?.addEventListener('click', (e) => {
        e.stopPropagation();
        popup.style.display = 'none';
        this.requestItemAction(acao, item.objectId, { source: item.equipped ? 'equip' : this._paneOf(item) });
      });
    }
    // descrição do itemtip.json (baús, tickets…): carrega uma vez e redesenha
    if (!tipDesc) loadTooltipData().then(() => {
      const d = itemTipData(item.itemId)?.d;
      const body = popup.querySelector('.sc-popup-body');
      if (d && body && popup.style.display !== 'none') body.textContent = d;
    }).catch(() => {});

    popup.querySelector('.sc-popup-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      popup.style.display = 'none';
    });
    popup.querySelector('.sc-popup-drop-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onDrop(item.objectId);
      popup.style.display = 'none';
    });
    popup.querySelector('.sc-popup-action-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.useItem(item.objectId);
      popup.style.display = 'none';
    });
  }

  /** As mesmas condições de requestItemAction. */
  _podeCristalizar(item) {
    const skill = this.getCharSheet()?.crystallizeAbility;
    const meta = this.meta?.[item.itemId];
    return Number.isInteger(skill) && skill !== 0 && Number.isInteger(meta?.crystallizable) && meta.crystallizable !== 0
      && (item.equipped || this._paneOf(item) === 'inventory');
  }

  _hideItemDetailPopup() {
    const sc = this.mobileShowcaseEl;
    const popup = sc?.querySelector('.sc-item-detail-popup');
    if (popup) popup.style.display = 'none';
  }

}

// -- helpers ----------------------------------------------------------------

/** Control position in BODY space: the xdat's y minus the titlebar. */
function P(win, ctrl) {
  const p = Layout.pos(win, ctrl);
  return p ? { x: p.x, y: p.y - TITLEBAR_H } : null;
}

/** Place an element at retail-pixel coordinates. */
function place(el, x, y, w, h) {
  el.style.left = `${Skin.px(x)}px`;
  el.style.top = `${Skin.px(y)}px`;
  if (w != null) el.style.width = `${Skin.px(w)}px`;
  if (h != null) el.style.height = `${Skin.px(h)}px`;
}

function readDrag(e) {
  try {
    const d = JSON.parse(e.dataTransfer.getData('application/x-brpc'));
    return d && d.type === 'item' ? d : null;
  } catch { return null; }
}
