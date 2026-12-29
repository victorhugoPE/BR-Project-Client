// ManorWnd — the manor screens of the castle's manor manager and chamberlain,
// one window: buy seeds, sell crops, seed/crop status, basic data and the
// lord's setup. Navigation goes back to the server as manor_menu_select bypasses.

import { makeClientWindow } from './kit-cliente.js';
import { confirmDialog, RESEND_MS } from './confirm-dialog.js';
import { attachItemTooltip } from './tooltip.js';
import { itemMeta, itemInfo } from '../gamedata.js';
import {
  CASTLE_IDS, castleName, fmt, parseQty, buyTotal, sellTotal, settingError, manorBypass, MAX_D,
} from './castle-math.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(label, onClick) {
  const b = el('button', 'ar-castles-btn', label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function select(options, value, onChange) {
  const s = el('select', 'ar-castles-select');
  for (const [v, label] of options) {
    const o = el('option', null, label);
    o.value = String(v);
    s.appendChild(o);
  }
  s.value = String(value);
  s.addEventListener('change', () => onChange(Number(s.value)));
  return s;
}

/** Numeric field; `onValue` receives the number typed, clamped to max. */
function field(label, value, max, onValue) {
  const wrap = el('label', 'ar-castles-field');
  wrap.appendChild(el('span', null, label));
  const input = el('input', 'ar-castles-input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.maxLength = 10;
  input.value = String(value);
  input.addEventListener('input', () => {
    const n = parseQty(input.value, max);
    if (input.value !== '') input.value = String(n);
    onValue(n);
  });
  wrap.appendChild(input);
  return { wrap, input };
}

export class ManorWnd {
  constructor(parent = document.body, { send = () => {} } = {}) {
    this.send = send;
    this.msg = null;
    this.meta = null;
    this.offers = new Map();     // cropId -> ExShowProcureCropDetail castles
    this.chosen = new Map();     // objectId -> {manorId, price, reward, amount, qty}
    this.period = 0;

    const win = makeClientWindow({ title: 'Mansão', width: 420, id: 'l2-manorwnd' });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-castles');
    win.place({ left: Math.max(0, Math.round((window.innerWidth - 420) / 2)), top: 80 });
    this.bar = el('div', 'ar-castles-top');
    this.list = el('div', 'ar-castles-list ar-castles-tall');
    this.note = el('div', 'ar-castles-note');
    this.foot = el('div', 'ar-castles-foot');
    win.body.append(this.bar, this.list, this.note, this.foot);
    parent.appendChild(this.root);
    itemMeta().then((meta) => { this.meta = meta; if (this.msg && this.win.visible) this._render(); });
  }

  _bypass(ask, state, time) { this.send('bypass', { command: manorBypass(ask, state, time) }); }

  _name(itemId) { return itemInfo(this.meta, itemId).name; }

  /** A screen sent by the server (op name = mode). */
  open(msg) {
    const same = this.msg?.op === msg.op && this.win.visible;
    this.msg = msg;
    this._free();
    if (msg.op === 'sellCropList') {
      this.offers.clear();
      this.chosen.clear();
      for (const it of msg.items) this.chosen.set(it.objectId, { ...(it.castle || {}), qty: 0 });
    }
    const top = this.list.scrollTop;
    this._render();
    this.list.scrollTop = same ? top : 0;
    this.win.show();
  }

  // bought or sold: nothing else goes out until the new screen (open) or the timeout
  _hold(update) {
    this.busy = setTimeout(() => { this.busy = null; update(); }, RESEND_MS);
    update();
  }

  _free() {
    clearTimeout(this.busy);
    this.busy = null;
  }

  offersFor(msg) {
    this.offers.set(msg.cropId, msg.castles);
    if (this.msg?.op === 'sellCropList') this._render();
  }

  reset() {
    this._free();
    this.msg = null;
    this.offers.clear();
    this.chosen.clear();
    this.win.hide();
  }

  _render() {
    const titles = {
      buyListSeed: 'Comprar sementes', sellCropList: 'Vender colheita', seedInfo: 'Produção de sementes',
      cropInfo: 'Compra de colheita', manorDefault: 'Dados da mansão', seedSetting: 'Venda de sementes',
      cropSetting: 'Compra de colheita',
    };
    this.win.titleEl.textContent = titles[this.msg.op];
    this.bar.replaceChildren();
    this.list.replaceChildren();
    this.foot.replaceChildren();
    this.note.textContent = '';
    if (!this.msg.items.length) this.list.appendChild(el('div', 'ar-castles-empty', 'Nada disponível agora.'));
    this[`_${this.msg.op}`](this.msg);
  }

  _item(itemId, lines) {
    const info = itemInfo(this.meta, itemId);
    const row = el('div', 'ar-castles-item');
    const icon = el('div', 'ar-castles-icon');
    if (info.icon) {
      const img = el('img');
      img.src = info.icon;
      img.alt = '';
      icon.appendChild(img);
    }
    attachItemTooltip(icon, () => ({ itemId, name: info.name, count: 1 }));
    const text = el('div', 'ar-castles-grow');
    text.appendChild(el('div', 'ar-castles-name', info.name));
    for (const line of lines) text.appendChild(el('div', 'ar-castles-sub', line));
    row.append(icon, text);
    this.list.appendChild(row);
    return { row, text };
  }

  _rewards(it) { return `Recompensas: 1) ${this._name(it.reward1)}  2) ${this._name(it.reward2)}`; }

  _buyListSeed(msg) {
    const rows = msg.items.map((it) => ({ ...it, qty: 0 }));
    const buy = button('Comprar', async () => {
      const items = rows.filter((r) => r.qty).map((r) => ({ itemId: r.itemId, count: r.qty }));
      const { total } = buyTotal(rows, msg.money);
      if (!items.length || !await confirmDialog({ title: 'Sementes', text: `Comprar por ${fmt(total)} de adena?` })) return;
      if (this.busy) return;
      this.send('seedBuy', { manorId: msg.manorId, items });
      this._hold(update);
      this._bypass(1);
    });
    const update = () => {
      const { total, error } = buyTotal(rows, msg.money);
      this.note.textContent = error || `Total: ${fmt(total)} · Adena: ${fmt(msg.money)}`;
      buy.disabled = !!this.busy || !!error || !total;
    };
    for (const r of rows) {
      const { row } = this._item(r.itemId, [`Disponível: ${fmt(r.count)} · Preço: ${fmt(r.price)}`]);
      row.appendChild(field('Qtd.', 0, r.count, (n) => { r.qty = n; update(); }).wrap);
    }
    this.foot.appendChild(buy);
    update();
  }

  _sellCropList(msg) {
    const picked = () => msg.items
      .map((it) => ({ ...this.chosen.get(it.objectId), objectId: it.objectId, itemId: it.itemId }))
      .filter((r) => r.qty && r.manorId);
    const sell = button('Vender', async () => {
      const items = picked().map((r) => ({ objectId: r.objectId, itemId: r.itemId, manorId: r.manorId, count: r.qty }));
      if (!items.length || !await confirmDialog({ title: 'Colheita', text: 'Vender a colheita escolhida?' })) return;
      if (this.busy) return;
      this.send('cropSell', { items });
      this._hold(update);
      this._bypass(2);
    });
    const update = () => {
      const { value, fee } = sellTotal(picked(), msg.manorId);
      this.note.textContent = `Valor: ${fmt(value)} · Taxa: ${fmt(fee)} (5% fora de ${castleName(msg.manorId)})`;
      sell.disabled = !!this.busy || !value;
    };
    for (const it of msg.items) {
      const offer = this.chosen.get(it.objectId);
      const max = () => Math.min(it.count, offer.amount || 0);
      const where = offer.manorId
        ? `${castleName(offer.manorId)}: ${fmt(offer.price)} cada, compra até ${fmt(offer.amount)} · recompensa ${offer.reward}`
        : 'Este castelo não compra. Veja outros castelos.';
      const { row, text } = this._item(it.itemId, [`Na mochila: ${fmt(it.count)}`, where, this._rewards(it)]);
      const offers = this.offers.get(it.itemId);
      if (!offers) text.appendChild(button('Outros castelos', () => this._bypass(9, it.itemId)));
      else if (offers.length) {
        const options = offers.map((o) => [o.manorId, `${castleName(o.manorId)}: ${fmt(o.price)} (${fmt(o.amount)})`]);
        text.appendChild(select([[0, 'Escolha o castelo'], ...options], offer.manorId || 0, (id) => {
          const o = offers.find((x) => x.manorId === id);
          this.chosen.set(it.objectId, { ...(o || {}), qty: 0 });
          this._render();
        }));
      } else text.appendChild(el('div', 'ar-castles-sub', 'Nenhum castelo está comprando.'));
      const qty = field('Qtd.', offer.qty, max(), (n) => { offer.qty = Math.min(n, max()); update(); });
      qty.input.disabled = !offer.manorId;
      row.appendChild(qty.wrap);
    }
    this.foot.appendChild(sell);
    update();
  }

  _statusBar(ask, manorId) {
    const go = (id, time) => { this.period = time; this._bypass(ask, id, time); };
    this.bar.append(
      select(CASTLE_IDS.map((id) => [id, castleName(id)]), manorId, (id) => go(id, this.period)),
      select([[0, 'Período atual'], [1, 'Próximo período']], this.period, (time) => go(manorId, time)),
    );
  }

  _seedInfo(msg) {
    this._statusBar(3, msg.manorId);
    for (const it of msg.items) {
      this._item(it.seedId, [
        `Restam ${fmt(it.amount)} de ${fmt(it.startAmount)} · Preço: ${fmt(it.price)} · Nível ${it.level}`,
        this._rewards(it),
      ]);
    }
  }

  _cropInfo(msg) {
    this._statusBar(4, msg.manorId);
    for (const it of msg.items) {
      this._item(it.cropId, [
        `Falta comprar ${fmt(it.amount)} de ${fmt(it.startAmount)} · Paga: ${fmt(it.price)} · Recompensa ${it.reward}`,
        this._rewards(it),
      ]);
    }
  }

  _manorDefault(msg) {
    for (const it of msg.items) {
      this._item(it.cropId, [
        `Nível ${it.level} · Semente: ${fmt(it.seedPrice)} · Colheita: ${fmt(it.cropPrice)}`,
        this._rewards(it),
      ]);
    }
  }

  _seedSetting(msg) { this._setting(msg, false); }

  _cropSetting(msg) { this._setting(msg, true); }

  // The lord's next period: the server replaces the whole list, so every row is sent.
  _setting(msg, crops) {
    const rows = msg.items.map((it) => ({
      ...it, sales: it.next.amount, price: it.next.price, reward: it.next.reward || 1,
    }));
    const save = button('Salvar próximo período', async () => {
      const items = rows.map((r) => ({
        itemId: crops ? r.cropId : r.seedId, sales: r.sales, price: r.sales ? r.price : 0,
        ...(crops && { reward: r.reward }),
      }));
      if (!await confirmDialog({ title: 'Mansão', text: 'Salvar para o próximo período?' })) return;
      this.send(crops ? 'cropSet' : 'seedSet', { manorId: msg.manorId, items });
      this._bypass(crops ? 8 : 7);
    });
    const update = () => {
      const bad = rows.find((r) => settingError(r, r));
      // RequestSetCrop with nothing to buy is ignored by the server
      const empty = crops && !rows.some((r) => r.sales);
      this.note.textContent = bad ? `${this._name(crops ? bad.cropId : bad.seedId)}: ${settingError(bad, bad)}` : '';
      save.disabled = !!bad || empty || !rows.length;
    };
    for (const r of rows) {
      const { text } = this._item(crops ? r.cropId : r.seedId, [
        `Atual: ${fmt(r.current.amount)} a ${fmt(r.current.price)}`,
        `Máx. ${fmt(r.limit)} · Preço de ${fmt(r.minPrice)} a ${fmt(r.maxPrice)}`,
        this._rewards(r),
      ]);
      const form = el('div', 'ar-castles-form');
      form.append(
        field('Qtd.', r.sales, MAX_D, (n) => { r.sales = n; update(); }).wrap,
        field('Preço', r.price, MAX_D, (n) => { r.price = n; update(); }).wrap,
      );
      if (crops) form.appendChild(select([[1, 'Recompensa 1'], [2, 'Recompensa 2']], r.reward, (v) => { r.reward = v; }));
      text.appendChild(form);
    }
    this.foot.appendChild(save);
    update();
  }
}
