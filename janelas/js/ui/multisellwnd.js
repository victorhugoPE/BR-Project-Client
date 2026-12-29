// M15 — MultiSellWnd, the NPC multisell (item exchange) window.
//
// Structure and behaviour come from the client, not from guesswork:
//
//   Interface.xdat   MultiSellWnd 512x401: ItemList 240x314 at (9,48) —
//                    the entry grid, 32px cells at the standard 37x35
//                    pitch (decoded grid params); ItemInfo 244x150 at
//                    (262,45) (products of the selected entry) and
//                    NeededItem 244x150 at (262,217) (its ingredients);
//                    Text1 (11,32) / Text2 (267,32) / Text3 (267,203) /
//                    Text4 (110,378) static labels; OKButton (307,372),
//                    CancelButton (387,372), ItemCountEdit (165,374).
//   MultiSellWnd.uc  the LEFT grid holds ONE icon per entry (the first
//                    product, uc:305-315 ShowItemList adds ItemInfoList[0]);
//                    clicking an entry fills ItemInfo (products) and
//                    NeededItem (ingredients) on the right (uc:86-142);
//                    the count edit is enabled only for stackable-type
//                    entries, fixed "1" otherwise (uc:120-129); OK asks a
//                    warning dialog then sends RequestMultiSellChoose
//                    (uc:317-350); Cancel just hides (uc:81-83). When the
//                    list arrives the INVENTORY window is hidden
//                    (uc:289-303, HandleItemListEnd).
// server the server sends the prepared list on the merchant
//                    bypass (inventoryOnly for Newbie_ lists — only entries
//                    whose ingredients you own show up); there is NO close
//                    packet, and the list may be re-sent after an exchange.
//
// Contract (frozen ops): multisellList{listId,items:[{entryId,products:
// [{itemId,count,enchant}],ingredients:[{itemId,count,enchant}]}]} opens /
// refills the window; listId is the Java String.hashCode of the XML name
// and entryId is 1-based into the server-side PREPARED list — both pass
// back verbatim in multisellChoose{listId,entryId,count}. Results arrive
// ONLY via invUpdate/itemList (server truth; failures are sysMsg lines in
// chat — the window never assumes success).
//
// Gaps marked AUTHORED/DEVIATION: pane labels/title ('Exchange', 'Select',
// 'You receive', 'Required', 'Amount:') are English — retail uses system
// strings, not extracted. The left pane is a list (icon + name + price)
// instead of retail's bare icon grid (owner request, 2026-12-23). Every entry
// can be selected, so the player sees what is missing; only OK is refused
// while an ingredient is short, and the server validates again. The amount is
// typed in the window's own ItemCountEdit and is fixed at 1 for equipment
// (uc:120-129). The .uc's warning dialog before OK is skipped.

import { Skin } from './skin.js';
import { Font } from './font.js';
import { Layout } from './layout.js';
import { L2Window } from './window.js';
import { itemMeta, itemInfo } from '../gamedata.js';

const WND = 'MultiSellWnd';
// Text colour is never typed here: it resolves through
// Layout.textColor(WND, <record>). MultiSellWnd declares four TextBox
// records, Text1..Text4, all #DCDCDC. The port used to paint them #b09b79 on
// the strength of QuestTreeWnd.uc:570, which governs a different control in
// a different window.
// server pays with negative "items" too; the packet carries them as H.
const SPECIAL = { 65336: 'Clan Reputation', 65436: 'PC Bang Points' };
const MAX_AMOUNT = 9999;

const displayName = (info, enchant) => (enchant ? `+${enchant} ` : '') + info.name;
const fmt = (n) => Number(n).toLocaleString('en-US');

function div(cls, text) {
  const e = document.createElement('div');
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export class MultiSellWnd {
  constructor(parent = document.body, { onChoose, getOwned } = {}) {
    this.onChoose = onChoose || (() => {});
    // owned count per itemId, from the local inventory state (server truth
    // mirrored client-side); equipped gear does not count toward exchange
    // ingredients (server inventoryOnly lists skip it)
    this.getOwned = getOwned || (() => 0);
    this.listId = 0;
    this.items = [];           // server entries (verbatim)
    this.selected = -1;        // index into this.items

    const def = Layout.windowSize(WND);
    this.w = def.w;
    this.h = def.h;

    const win = new L2Window({
      title: 'Exchange', width: this.w, height: this.h, closable: true,
      winName: WND,
    });
    win.root.id = 'l2-multisellwnd';
    win.onClose = () => this.hide();   // no close packet exists (servidor)
    this.win = win;
    this.root = win.root;

    // -- left: the entry grid (ItemList, one first-product icon per entry) --
    {
      const pos = Layout.posOf(WND, 'ItemList');
      const size = Layout.sizeOf(WND, 'ItemList');
      const el = document.createElement('div');
      el.className = 'l2-multisell-list';
      el.style.cssText = 'position:absolute;overflow-y:auto;overflow-x:hidden;'
        + 'pointer-events:auto;'
        + `left:${Skin.px(pos.x)}px;top:${Skin.px(pos.y)}px;`
        + `width:${Skin.px(size.w)}px;height:${Skin.px(size.h)}px;`;
      win.body.appendChild(el);
      this.listEl = el;
    }

    // -- right: product detail (ItemInfo) and ingredient detail (NeededItem) --
    for (const [key, ctrl] of [['products', 'ItemInfo'], ['needed', 'NeededItem']]) {
      const pos = Layout.posOf(WND, ctrl);
      const size = Layout.sizeOf(WND, ctrl);
      const el = document.createElement('div');
      el.className = `l2-multisell-${key}`;
      el.style.cssText = 'position:absolute;overflow-y:auto;overflow-x:hidden;'
        + 'pointer-events:auto;'
        + `left:${Skin.px(pos.x)}px;top:${Skin.px(pos.y)}px;`
        + `width:${Skin.px(size.w)}px;height:${Skin.px(size.h)}px;`;
      win.body.appendChild(el);
      this[key + 'El'] = el;
    }

    // pane labels at their mined rects — AUTHORED English (retail: system
    // strings on Text1..Text4, not extracted)
    this.labels = {};
    const labelText = { Text1: 'Select', Text2: 'You receive', Text3: 'Required', Text4: 'Amount:' };
    for (const ctrl of ['Text1', 'Text2', 'Text3', 'Text4']) {
      const pos = Layout.pos(WND, ctrl);
      if (!pos) continue;
      const el = document.createElement('div');
      el.style.cssText = 'position:absolute;pointer-events:none;'
        + `left:${Skin.px(pos.x)}px;top:${Skin.px(pos.y)}px;`;
      Font.set(el, labelText[ctrl], { color: Layout.textColor(WND, ctrl) });
      win.body.appendChild(el);
      this.labels[ctrl] = el;
    }

    this._buildAmount();
    this.okBtn = this._ctrlBtn('OKButton', () => this._ok(), 'OK');
    this._ctrlBtn('CancelButton', () => this.hide(), 'Cancel');

    parent.appendChild(win.root);
    // Dock READ from WindowsInfo.ini [MultiSellWnd] via Layout.dock(). The
    // comment this replaced said "WindowsInfo.ini not mined for this window"
    // and typed {right:12, top:60}; the client's file has had a [MultiSellWnd]
    // section all along.
    const dock = Layout.dock('MultiSellWnd');
    this.defaultPlace = dock ? { left: dock.x, top: dock.y } : null;
  }

  _ctrlBtn(ctrl, onClick, label = null) {
    const pos = Layout.pos(WND, ctrl);
    const size = Layout.sizeOf(WND, ctrl);
    if (!pos) return null;
    const b = document.createElement('div');
    b.className = 'l2-multisell-btn';
    b.dataset.id = ctrl;
    b.style.cssText = `position:absolute;left:${Skin.px(pos.x)}px;`
      + `top:${Skin.px(pos.y)}px;width:${Skin.px(size.w)}px;`
      + `height:${Skin.px(size.h)}px;cursor:pointer;display:flex;`
      + 'align-items:center;justify-content:center;';
    const tex = Layout.tex(WND, ctrl).filter(r => Skin.sprite(r));
    if (tex[0]) Skin.apply(b, tex[0], { stretch: true });
    // Button labels carry no colour in the xdat (352 Button records, none
    // coloured); NCButton picks it per draw. SOURCED original client.
    if (label) Font.set(b, label, { color: Layout.native('buttonLabel') });
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    this.win.body.appendChild(b);
    return b;
  }

  // -- open / refresh -----------------------------------------------------------

  /** multisellList opens the window; a re-sent list replaces the content
   * (server may re-send after an exchange — selection is kept by entryId
   *  when the entry survives the refresh). */
  openList(listId, items) {
    const prevEntryId = this.selected >= 0 && this.items[this.selected]
      ? this.items[this.selected].entryId : null;
    this.listId = listId;
    this.items = items || [];
    this.selected = prevEntryId != null
      ? this.items.findIndex(e => e.entryId === prevEntryId) : -1;
    if (this.selected < 0 && this.items.length === 1) this.selected = 0;
    if (prevEntryId == null) this.listEl.scrollTop = 0;
    this._render();
    this.show();
  }

  // -- affordability (display only — the server validates again) -----------------

  _owned(itemId) { return SPECIAL[itemId] ? Infinity : this.getOwned(itemId); }

  /** max exchanges the local inventory state supports. */
  _maxAmount(entry) {
    let max = MAX_AMOUNT;
    for (const ing of entry.ingredients || []) {
      max = Math.min(max, Math.floor(this._owned(ing.itemId) / (ing.count || 1)));
    }
    return Math.max(0, max);
  }

  _affordable(entry) { return this._maxAmount(entry) > 0; }

  _stackable(entry) {
    return (entry.products || []).every(p => [1, 2, 3].includes(this.meta?.[p.itemId]?.consumeType));
  }

  // -- choose --------------------------------------------------------------------

  _ok() {
    const entry = this.items[this.selected];
    if (!entry || !this._affordable(entry)) return;
    // entryId/listId pass back VERBATIM (a mismatch nukes the list server-side);
    // the result arrives via invUpdate + sysMsg — never assume success here
    this.onChoose(this.listId, entry.entryId, this._amount(entry));
  }

  _amount(entry) {
    if (!this._stackable(entry)) return 1;
    const n = parseInt(this.amountInput.value, 10) || 1;
    return Math.max(1, Math.min(n, this._maxAmount(entry) || 1));
  }

  _buildAmount() {
    const pos = Layout.posOf(WND, 'ItemCountEdit');
    const size = Layout.sizeOf(WND, 'ItemCountEdit');
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.value = '1';
    input.className = 'l2-multisell-amount';
    input.setAttribute('aria-label', 'Amount');
    input.style.cssText = `left:${Skin.px(pos.x)}px;top:${Skin.px(pos.y)}px;`
      + `width:${Skin.px(size.w)}px;height:${Skin.px(size.h)}px;`;
    input.addEventListener('input', () => this._renderDetail());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();   // digits must not fire the shortcut bar
      if (e.key === 'Enter') this._ok();
    });
    this.win.body.appendChild(input);
    this.amountInput = input;
  }

  // -- rendering -------------------------------------------------------------------

  _info(itemId) {
    return SPECIAL[itemId] ? { name: SPECIAL[itemId], icon: null } : itemInfo(this.meta, itemId);
  }

  _icon(info) {
    const box = div('l2-multisell-icon');
    if (info.icon) {
      const img = document.createElement('img');
      img.src = info.icon;
      img.alt = '';
      img.draggable = false;
      box.appendChild(img);
    }
    return box;
  }

  _row(item, sub, subCls = '') {
    const info = this._info(item.itemId);
    const row = div('l2-multisell-row');
    const text = div('l2-multisell-text');
    text.appendChild(div('l2-multisell-name', displayName(info, item.enchant)
      + (item.count > 1 && !sub ? ` x${fmt(item.count)}` : '')));
    if (sub) text.appendChild(div(`l2-multisell-sub ${subCls}`, sub));
    row.appendChild(this._icon(info));
    row.appendChild(text);
    row.title = displayName(info, item.enchant);
    return row;
  }

  _entryRow(entry, index) {
    const products = entry.products || [];
    const price = (entry.ingredients || [])
      .map(i => `${fmt(i.count)} ${this._info(i.itemId).name}`).join(' + ');
    const first = products[0] || { itemId: 0, count: 1 };
    const row = this._row(first, price || 'Free');
    if (first.count > 1 || products.length > 1) {
      row.querySelector('.l2-multisell-name').textContent += (first.count > 1 ? ` x${fmt(first.count)}` : '')
        + (products.length > 1 ? ` (+${products.length - 1})` : '');
    }
    row.classList.add('is-entry');
    row.classList.toggle('is-short', !this._affordable(entry));
    row.classList.toggle('is-selected', index === this.selected);
    row.dataset.entryId = String(entry.entryId);
    row.addEventListener('click', () => {
      if (this.selected !== index) this.amountInput.value = '1';
      this.selected = index;
      [...this.listEl.children].forEach((c, i) => c.classList.toggle('is-selected', i === index));
      this._renderDetail();
    });
    return row;
  }

  _renderDetail() {
    this.productsEl.replaceChildren();
    this.neededEl.replaceChildren();
    const entry = this.items[this.selected];
    const ready = !!entry && this._affordable(entry);
    this.okBtn?.classList.toggle('is-disabled', !ready);
    this.okBtn?.setAttribute('aria-disabled', String(!ready));
    this.amountInput.disabled = !ready || !this._stackable(entry);
    if (!entry) return;
    if (this.amountInput.disabled) this.amountInput.value = '1';
    const n = this._amount(entry);
    for (const p of entry.products || []) {
      this.productsEl.appendChild(this._row({ ...p, count: p.count * n }));
    }
    for (const ing of entry.ingredients || []) {
      const need = ing.count * n, owned = this._owned(ing.itemId);
      this.neededEl.appendChild(this._row(ing,
        owned === Infinity ? fmt(need) : `${fmt(need)}  (you have ${fmt(owned)})`,
        owned < need ? 'is-missing' : 'is-enough'));
    }
  }

  async _render() {
    this.meta = this.meta || await itemMeta();
    // one synchronous pass: two overlapping refreshes must not append twice
    const top = this.listEl.scrollTop;
    this.listEl.replaceChildren(...this.items.map((e, i) => this._entryRow(e, i)));
    this.listEl.scrollTop = top;
    this._renderDetail();
  }

  /** Owned counts follow the inventory (server truth via invUpdate /
   *  itemList): re-tint grayed entries and the ingredient rows. */
  onInvUpdate() {
    if (this.visible) this._render();
  }

  place(o = {}) { this.win.place(o); return this; }
  show() { this.win.show(); return this; }
  hide() { this.win.hide(); return this; }
  get visible() { return this.win.visible; }
  toggle(force) { this.win.toggle(force); return this; }

  onDefaultPosition() {
    if (this.defaultPlace) this.place(this.defaultPlace);
  }
}
