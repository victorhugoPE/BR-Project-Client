// shopextrawnd.js — pieces shared by the area's windows, the try-on list and the freight.
// Everything shown comes from the server packets and the item metadata.

import { makeClientWindow, fmtInt } from './kit-cliente.js';
import { WndMgr } from './wndmgr.js';
import { confirmDialog, RESEND_MS } from './confirm-dialog.js';
import { attachItemTooltip, loadTooltipData } from './tooltip.js';
import { itemMeta, itemInfo } from '../gamedata.js';

export const FREIGHT_PRICE = 1000;   // server players.properties, per item sent
const MAX_SEND = 100;

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function button(text, onClick, cls = '') {
  const b = el('button', `ar-shop-extra-btn ${cls}`.trim(), text);
  b.type = 'button';
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/** A number field that does not leak its keys to the game. */
export function field(type, value, label) {
  const input = el('input', 'ar-shop-extra-input');
  input.type = 'text';
  if (type === 'number') input.inputMode = 'numeric';
  input.value = value;
  input.setAttribute('aria-label', label);
  input.addEventListener('keydown', (e) => e.stopPropagation());
  input.addEventListener('click', (e) => e.stopPropagation());
  return input;
}

/** Whole number in 0..max, or null. */
export function amount(text, max) {
  const s = String(text ?? '').trim();
  const n = /^\d+$/.test(s) ? Number(s) : NaN;
  return n <= max ? n : null;
}

/** Window shell: scrolling body, fixed footer, item metadata. */
export class ShopExtraBase {
  constructor(parent, { name, id, title, width, getItems = () => [] }) {
    this.getItems = getItems;
    this.meta = null;
    this.win = makeClientWindow({ title, width, id });
    this.win.root.classList.add('ar-shop-extra');
    this.foot = el('div', 'ar-shop-extra-foot');
    this.win.root.appendChild(this.foot);
    parent.appendChild(this.win.root);
    WndMgr.register(name, this.win, { handle: this.win.bar });
    this.ready = Promise.resolve(itemMeta()).then((meta) => {
      this.meta = meta || {};
      if (!this.win.visible) return;
      this.render();
      this.center();   // the height is only known now
    });
    loadTooltipData();
  }

  get visible() { return this.win.visible; }

  open() {
    const fresh = !this.win.visible;
    if (fresh) this.win.show();
    this.render();
    // a longer page must not push the buttons off the screen
    if (fresh || this.win.root.getBoundingClientRect().bottom > window.innerHeight) this.center();
  }

  center() {
    // the phone's top buttons are drawn over the windows: the header stays below them
    const top = document.body.classList.contains('mobile-mode') ? 52 : 4;
    this.win.place({ left: Math.max(4, (window.innerWidth - this.win.width) / 2),
      top: Math.max(top, (window.innerHeight - this.win.root.offsetHeight) / 2) });
  }

  hide() { this.win.hide(); }

  /** Redraw after a bag change: a field being typed in stays, and with it the phone keyboard. */
  refresh() {
    const active = document.activeElement;
    if (active?.tagName === 'INPUT' && this.win.root.contains(active)) this.renderFoot?.();
    else this.render();
  }

  /** A request that pays: no second one until the answer (release) or the timeout. */
  lock() {
    this.release();
    this.busy = true;
    this.lockTimer = setTimeout(() => { this.release(); if (this.visible) this.refresh(); }, RESEND_MS);
    this.render();
  }

  release() {
    clearTimeout(this.lockTimer);
    this.busy = false;
  }

  count(itemId) {
    return this.getItems().reduce((n, i) => (i.itemId === itemId && !i.equipped ? n + i.count : n), 0);
  }

  itemName(itemId) { return itemInfo(this.meta, itemId).name; }

  /** icon + name (+ second line) + whatever goes on the right */
  row(itemId, { name, sub = '', right = null, enchant = 0, count = 1, onClick = null } = {}) {
    const row = el('div', 'ar-shop-extra-row');
    const info = itemInfo(this.meta, itemId);
    const icon = el('div', 'ar-shop-extra-icon');
    if (info.icon) {
      const img = el('img');
      img.src = info.icon;
      img.alt = '';
      icon.appendChild(img);
    }
    attachItemTooltip(icon, () => ({ itemId, name: info.name, count, enchant }));
    const text = el('div', 'ar-shop-extra-text');
    text.appendChild(el('span', 'ar-shop-extra-name', name ?? `${enchant ? `+${enchant} ` : ''}${info.name}`));
    if (sub) text.appendChild(el('span', 'ar-shop-extra-sub', sub));
    row.append(icon, text);
    if (right) row.appendChild(right);
    if (onClick) {
      row.classList.add('is-pick');
      row.addEventListener('click', onClick);
    }
    return row;
  }

  line(label, value, cls = '') {
    const line = el('div', `ew-row ${cls}`.trim());
    line.append(el('span', 'ew-lbl', label), el('span', 'ew-val', value));
    return line;
  }
}

/** The equipment on screen while trying on: the server's pieces over my own. */
export function previewPaperdoll(mine, shown) {
  const out = { ...mine };
  for (const [slot, id] of Object.entries(shown)) if (id > 0 && slot !== 'under') out[slot] = id;
  return out;
}

// slots that the server folds into one paperdoll place
const tryGroup = (slot) => (slot === 0x4000 ? 0x80 : slot === 0x8000 ? 0x400 : slot);

export class PreviewWnd extends ShopExtraBase {
  constructor(parent, { onTry, getItems } = {}) {
    super(parent, { name: 'ShopPreviewWnd', id: 'brpc-preview', title: 'Provador', width: 290, getItems });
    this.onTry = onTry;
    this.list = null;
    this.picked = new Set();
  }

  show(msg) {
    this.list = msg;
    this.picked.clear();
    this.open();
  }

  toggle(item) {
    if (this.picked.delete(item.itemId)) return this.render();
    for (const other of this.list.items) {
      if (tryGroup(other.slot) === tryGroup(item.slot)) this.picked.delete(other.itemId);
    }
    this.picked.add(item.itemId);
    return this.render();
  }

  total() {
    return this.list.items.reduce((n, i) => (this.picked.has(i.itemId) ? n + i.price : n), 0);
  }

  render() {
    if (!this.meta || !this.list) return;
    const scroll = this.win.body.scrollTop;
    this.win.body.replaceChildren(...this.list.items.map((item) => {
      const row = this.row(item.itemId, { sub: `${fmtInt(item.price)} adena`, onClick: () => this.toggle(item) });
      row.classList.toggle('is-on', this.picked.has(item.itemId));
      row.setAttribute('aria-pressed', String(this.picked.has(item.itemId)));
      return row;
    }));
    if (!this.list.items.length) this.win.body.appendChild(el('div', 'ar-shop-extra-empty', 'Nada para provar aqui.'));
    this.win.body.scrollTop = scroll;
    const total = this.total();
    const adena = this.count(57);
    const go = button('Provar', () => {
      if (this.busy) return;
      this.onTry(this.list.listId, [...this.picked]);
      this.lock();
    }, 'is-main');
    go.disabled = this.busy || !this.picked.size || total > adena;
    this.foot.replaceChildren(this.line('Sua adena', fmtInt(adena)),
      this.line('Preço da prova', fmtInt(total), total > adena ? 'is-short' : ''), go);
  }
}

export class FreightWnd extends ShopExtraBase {
  constructor(parent, { onPick, onSend, getItems } = {}) {
    super(parent, { name: 'FreightSendWnd', id: 'brpc-freight', title: 'Enviar por frete', width: 290, getItems });
    this.onPick = onPick;
    this.onSend = onSend;
    this.chars = [];
    this.pack = null;
    this.picked = new Map();   // objectId -> count
  }

  showChars(msg) {
    this.chars = msg.chars;
    this.pack = null;
    this.open();
  }

  showItems(msg) {
    this.pack = msg;
    this.picked.clear();
    this.open();
  }

  toggle(item) {
    if (!this.picked.delete(item.objectId) && this.picked.size < MAX_SEND) this.picked.set(item.objectId, item.count);
    this.render();
  }

  fee() { return this.picked.size * FREIGHT_PRICE; }

  /** null when it can be sent, else the reason */
  problem() {
    if (!this.picked.size) return 'Escolha os itens.';
    let need = this.fee();
    for (const item of this.pack.items) {
      if (!this.picked.has(item.objectId)) continue;
      const count = this.picked.get(item.objectId);
      if (!count || count > item.count) return 'Quantidade inválida.';
      if (item.itemId === 57) need += count;
    }
    return need > this.pack.adena ? 'Adena insuficiente para a taxa.' : null;
  }

  name() { return this.chars.find((c) => c.id === this.pack.objectId)?.name ?? ''; }

  async send() {
    const pack = this.pack;
    const items = [...this.picked].map(([objectId, count]) => ({ objectId, count }));
    const ok = await confirmDialog({ title: 'Frete', confirmLabel: 'Enviar',
      text: `Enviar ${items.length} item(ns) para ${this.name()}? Taxa: ${fmtInt(this.fee())} adena.` });
    if (!ok || this.pack !== pack) return;
    this.onSend(pack.objectId, items);
    this.hide();
  }

  render() {
    if (!this.meta) return;
    const scroll = this.win.body.scrollTop;
    if (!this.pack) {
      this.win.body.replaceChildren(el('div', 'ew-sec', 'Para qual personagem?'),
        ...this.chars.map((c) => button(c.name, () => this.onPick(c.id), 'is-wide')));
      this.foot.replaceChildren();
      return;
    }
    const rows = this.pack.items.map((item) => {
      let input = null;
      if (item.count > 1 && this.picked.has(item.objectId)) {
        input = field('number', String(this.picked.get(item.objectId)), 'Quantidade');
        input.addEventListener('input', () => {
          this.picked.set(item.objectId, amount(input.value, item.count) ?? 0);
          this.renderFoot();
        });
      }
      const row = this.row(item.itemId, { enchant: item.enchant, count: item.count, right: input,
        sub: item.count > 1 ? `Você tem ${fmtInt(item.count)}` : '', onClick: () => this.toggle(item) });
      row.classList.toggle('is-on', this.picked.has(item.objectId));
      row.setAttribute('aria-pressed', String(this.picked.has(item.objectId)));
      return row;
    });
    if (!rows.length) rows.push(el('div', 'ar-shop-extra-empty', 'Nenhum item pode ser enviado.'));
    this.win.body.replaceChildren(el('div', 'ew-sec', `Para ${this.name()}`), ...rows);
    this.win.body.scrollTop = scroll;
    this.renderFoot();
  }

  renderFoot() {
    const why = this.problem();
    const go = button('Enviar', () => this.send(), 'is-main');
    go.disabled = !!why;
    this.foot.replaceChildren(this.line('Sua adena', fmtInt(this.pack.adena)),
      this.line('Taxa', `${fmtInt(this.fee())} adena`),
      el('div', 'ar-shop-extra-why', why && this.picked.size ? why : ''), go);
  }
}
