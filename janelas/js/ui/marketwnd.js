// MarketWnd — cliente player market paid in Market Tickets (server custom).
//
// Not a retail window: no xdat layout, built on the cliente window standard
// (applyWndStandard + .brpc-wnd). Three tabs: "À venda" (everyone's listings,
// seller always anonymous — the server never sends it), "Meus anúncios"
// (cancel) and "Vender" (pick an item from the bag, quantity, price).
//
// Contract: outbound { op:'market', action, ... } (gateway/src/market.js);
// inbound { op:'market', data:{ t:'state'|'list'|'mine'|'result'|'notice'|'status', ... } }.
// The server is the only authority: every number here is a preview, and the
// bag changes only through the usual invUpdate/itemList.

import { applyWndStandard } from './wnd-standard.js';
import { addGoldFrame } from './kit-cliente.js';
import { itemMeta, itemInfo } from '../gamedata.js';
import { parseCount, feePctFor, saleQuote, unitFromTotal, sellableItems } from './market-math.js';

const MAX_PRICE = 2_000_000_000;
const TABS = [['browse', 'À venda'], ['mine', 'Meus anúncios'], ['sell', 'Vender']];
// Quest items never reach the market (the server refuses them), so there is no quest filter.
const CATEGORIES = [['all', 'Todos os tipos'], ['weapon', 'Armas'], ['armor', 'Armaduras e roupas'],
  ['jewel', 'Joias'], ['potion', 'Poções e ervas'], ['scroll', 'Pergaminhos'], ['material', 'Materiais'],
  ['recipe', 'Receitas'], ['shot', 'Shots e flechas'], ['other', 'Outros']];
const GRADES = [['all', 'Todas as grades'], ['s', 'Grade S'], ['a', 'Grade A'], ['b', 'Grade B'],
  ['c', 'Grade C'], ['d', 'Grade D'], ['none', 'Sem grade']];
const GRADE_LABEL = Object.fromEntries(GRADES);

const fmt = (n) => Number(n || 0).toLocaleString('pt-BR');

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(label, cls, onClick) {
  const b = el('button', `mk-btn ${cls || ''}`.trim(), label);
  b.type = 'button';
  // claim the press: WndMgr drags by the header and would eat the click
  b.addEventListener('pointerdown', (e) => e.preventDefault());
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

export class MarketWnd {
  /**
   * @param {object} opts
   *   send(action, fields)  sends { op:'market', action, ...fields }
   *   getItems()            current inventory items (objectId, itemId, count, enchant, equipped)
   */
  constructor(parent = document.body, { send, getItems } = {}) {
    this.send = send || (() => false);
    this.getItems = getItems || (() => []);
    this.meta = null;
    this.state = { enabled: true, frozen: false, tickets: 0, feePct: 10, feePctHigh: 20,
      highFeeMinEnchant: 5, maxListings: 10, myListings: 0, banned: false, ticketId: 9310, blacklist: [] };
    this.tab = 'browse';
    this.list = { page: 0, pages: 1, total: 0, items: [], sort: 'new', query: '', category: 'all', grade: 'all' };
    this.sellable = null;       // Map objectId -> { feePct, category, grade } from the server
    this.maximized = false;
    this._sellableTimer = 0;
    this.mine = [];
    this.selectedSell = null;   // inventory objectId
    this.pending = null;        // inline confirm panel state

    const root = el('div', 'mk-wnd');
    root.id = 'brpc-marketwnd';
    root.style.display = 'none';
    applyWndStandard(root);
    addGoldFrame(root);   // só as cores do padrão ouro (tamanho próprio)
    root.addEventListener('pointerdown', (e) => e.stopPropagation());
    root.addEventListener('keydown', (e) => e.stopPropagation());

    const head = el('div', 'mk-head');
    head.appendChild(el('span', 'mk-title', '◆ MARKET ◆'));
    this.ticketsEl = el('span', 'mk-tickets');
    head.appendChild(this.ticketsEl);
    this.maxBtn = button('⤢', 'mk-max', () => this.setMaximized(!this.maximized));
    this.maxBtn.title = 'Expandir';
    head.appendChild(this.maxBtn);
    const close = button('×', 'mk-close', () => this.hide());
    close.setAttribute('aria-label', 'Fechar');
    head.appendChild(close);
    root.appendChild(head);
    this.bar = head;

    this.bannerEl = el('div', 'mk-banner');
    root.appendChild(this.bannerEl);

    const tabs = el('div', 'mk-tabs');
    this.tabEls = {};
    for (const [id, label] of TABS) {
      const t = button(label, 'mk-tab', () => this.setTab(id));
      tabs.appendChild(t);
      this.tabEls[id] = t;
    }
    root.appendChild(tabs);

    this.bodyEl = el('div', 'mk-body');
    root.appendChild(this.bodyEl);
    this.msgEl = el('div', 'mk-msg');
    root.appendChild(this.msgEl);

    parent.appendChild(root);
    this.root = root;
    itemMeta().then((m) => { this.meta = m; this.render(); });
  }

  // ---------------------------------------------------------------- window

  isOpen() { return this.root.style.display !== 'none'; }

  toggle(force) {
    const open = force ?? !this.isOpen();
    if (open) this.show(); else this.hide();
  }

  show() {
    this.root.style.display = 'flex';
    this.send('state');
    this.refreshTab();
    this.render();
  }

  hide() {
    this.root.style.display = 'none';
    this.pending = null;
  }

  onDefaultPosition() {
    const r = this.root;
    r.style.left = `${Math.max(8, Math.round((window.innerWidth - 540) / 2))}px`;
    r.style.top = `${Math.max(8, Math.round(window.innerHeight * 0.12))}px`;
    r.style.right = 'auto';
    r.style.bottom = 'auto';
  }

  place(o = {}) {
    if (o.left != null) this.root.style.left = `${o.left}px`;
    if (o.top != null) this.root.style.top = `${o.top}px`;
    return this;
  }

  /** Desktop only: fill the screen, then back to the previous size and place. */
  setMaximized(on) {
    const r = this.root;
    if (on === this.maximized) return;
    if (on) {
      this._restore = { left: r.style.left, top: r.style.top };
      r.classList.add('is-max');
    } else {
      r.classList.remove('is-max');
      if (this._restore) Object.assign(r.style, this._restore);
    }
    this.maximized = on;
    this.maxBtn.textContent = on ? '⤡' : '⤢';
    this.maxBtn.title = on ? 'Voltar ao tamanho original' : 'Expandir';
  }

  setTab(id) {
    this.tab = id;
    this.pending = null;
    this.refreshTab();
    this.render();
  }

  refreshTab() {
    if (this.tab === 'browse') this.requestList(this.list.page);
    else if (this.tab === 'mine') this.send('mine');
    else this.send('sellable');
  }

  requestList(page) {
    const { sort, query, category, grade } = this.list;
    this.send('list', { page, sort, query, category, grade });
  }

  /** Inventory changed (invUpdate/itemList): the sell tab follows the bag. */
  onInvUpdate() {
    if (!this.isOpen() || this.tab !== 'sell') return;
    // the bag changes in bursts: ask the server once it settles
    clearTimeout(this._sellableTimer);
    this._sellableTimer = setTimeout(() => this.send('sellable'), 300);
  }

  // ---------------------------------------------------------------- server data

  onData(d) {
    if (!d || typeof d.t !== 'string') return;
    switch (d.t) {
      case 'state':
        this.state = { ...this.state, ...d };
        break;
      case 'status':
        this.state = { ...this.state, enabled: d.enabled, frozen: d.frozen };
        break;
      case 'list':
        this.list = { page: d.page, pages: d.pages, total: d.total, items: d.items || [],
          sort: d.sort || this.list.sort, query: d.query ?? this.list.query,
          category: d.category || this.list.category, grade: d.grade || this.list.grade };
        break;
      case 'sellable':
        this.sellable = new Map((d.items || []).map(i => [i.objectId, i]));
        break;
      case 'mine':
        this.mine = d.items || [];
        this.state = { ...this.state, myListings: this.mine.length };
        break;
      case 'result':
        this.showMsg(d.msg, d.ok);
        if (d.ok) {
          this.pending = null;
          if (d.op === 'sell') { this.selectedSell = null; this.tab = 'mine'; this.send('mine'); }
          this.send('state');
        }
        break;
      case 'notice':
        this.showMsg(d.msg, true);
        this.send('state');
        if (this.tab === 'mine') this.send('mine');
        break;
      default:
        return;
    }
    if (this.isOpen()) this.render();
  }

  showMsg(text, ok) {
    this.msgEl.textContent = text || '';
    this.msgEl.className = `mk-msg ${ok ? 'is-ok' : 'is-err'}`;
  }

  // ---------------------------------------------------------------- render

  render() {
    const s = this.state;
    this.ticketsEl.textContent = `Tickets: ${fmt(s.tickets)}`;
    let banner = '';
    if (!s.enabled) banner = 'O market está desligado no momento.';
    else if (s.frozen) banner = 'Market congelado pela administração: compras, vendas e cancelamentos estão pausados.';
    else if (s.banned) banner = 'Você está bloqueado de anunciar no market.';
    this.bannerEl.textContent = banner;
    this.bannerEl.style.display = banner ? 'block' : 'none';
    for (const [id] of TABS) this.tabEls[id].classList.toggle('is-on', id === this.tab);
    this.tabEls.mine.textContent = `Meus anúncios (${s.myListings}/${s.maxListings})`;

    this.bodyEl.replaceChildren();
    if (this.tab === 'browse') this.renderBrowse();
    else if (this.tab === 'mine') this.renderMine();
    else this.renderSell();
  }

  itemLine(itemId, enchant, augmented) {
    const info = itemInfo(this.meta, itemId);
    const box = el('div', 'mk-item');
    const ico = el('div', 'mk-ico');
    if (info.icon) {
      const img = el('img');
      img.src = info.icon;
      img.alt = '';
      img.addEventListener('error', () => img.remove());
      ico.appendChild(img);
    }
    box.appendChild(ico);
    const name = el('div', 'mk-name', (enchant > 0 ? `+${enchant} ` : '') + info.name);
    if (augmented) name.appendChild(el('span', 'mk-aug', ' augment'));
    box.appendChild(name);
    return box;
  }

  priceCells(row, unit, count) {
    row.appendChild(el('div', 'mk-num', fmt(count)));
    row.appendChild(el('div', 'mk-num', fmt(unit)));
    row.appendChild(el('div', 'mk-num mk-total', fmt(unit * count)));
  }

  header(cols) {
    const h = el('div', 'mk-row mk-hrow');
    for (const c of cols) h.appendChild(el('div', c[1] || '', c[0]));
    return h;
  }

  renderBrowse() {
    const tools = el('div', 'mk-tools');
    const search = el('input', 'mk-input');
    search.placeholder = 'Buscar item…';
    search.value = this.list.query;
    search.maxLength = 40;
    search.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { this.list.query = search.value.trim(); this.requestList(0); }
    });
    tools.appendChild(search);
    tools.appendChild(button('Buscar', '', () => { this.list.query = search.value.trim(); this.requestList(0); }));
    const sort = el('select', 'mk-input mk-sort');
    for (const [v, label] of [['new', 'Mais novos'], ['price_asc', 'Menor preço'], ['price_desc', 'Maior preço']]) {
      const o = el('option', null, label);
      o.value = v;
      o.selected = v === this.list.sort;
      sort.appendChild(o);
    }
    sort.addEventListener('change', () => { this.list.sort = sort.value; this.requestList(0); });
    tools.appendChild(sort);
    this.bodyEl.appendChild(tools);

    const filters = el('div', 'mk-tools');
    for (const [key, options] of [['category', CATEGORIES], ['grade', GRADES]]) {
      const sel = el('select', 'mk-input mk-filter');
      for (const [v, label] of options) {
        const o = el('option', null, label);
        o.value = v;
        o.selected = v === this.list[key];
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => { this.list[key] = sel.value; this.requestList(0); });
      filters.appendChild(sel);
    }
    this.bodyEl.appendChild(filters);

    const table = el('div', 'mk-table');
    table.appendChild(this.header([['Item', 'mk-item'], ['Qtd', 'mk-num'], ['Unitário', 'mk-num'], ['Total', 'mk-num'], ['', 'mk-act']]));
    let lastGrade = null;
    for (const it of this.list.items) {
      if (it.grade !== lastGrade) {
        table.appendChild(el('div', 'mk-group', GRADE_LABEL[it.grade] || 'Sem grade'));
        lastGrade = it.grade;
      }
      const row = el('div', 'mk-row');
      row.appendChild(this.itemLine(it.itemId, it.enchant, it.augmented));
      this.priceCells(row, it.unitPrice, it.count);
      const act = el('div', 'mk-act');
      if (it.mine) act.appendChild(el('span', 'mk-tag', 'seu'));
      else act.appendChild(button('Comprar', 'mk-primary', () => { this.pending = { kind: 'buy', listing: it }; this.render(); }));
      row.appendChild(act);
      table.appendChild(row);
      if (this.pending?.kind === 'buy' && this.pending.listing.id === it.id) table.appendChild(this.buyPanel(it));
    }
    if (!this.list.items.length) table.appendChild(el('div', 'mk-empty', 'Nenhum item à venda.'));
    this.bodyEl.appendChild(table);

    const pager = el('div', 'mk-pager');
    const prev = button('‹', '', () => this.requestList(this.list.page - 1));
    prev.disabled = this.list.page <= 0;
    const next = button('›', '', () => this.requestList(this.list.page + 1));
    next.disabled = this.list.page >= this.list.pages - 1;
    pager.append(prev, el('span', null, `Página ${this.list.page + 1} de ${this.list.pages} · ${fmt(this.list.total)} anúncios`), next);
    this.bodyEl.appendChild(pager);
  }

  buyPanel(it) {
    const panel = el('div', 'mk-panel');
    const qty = el('input', 'mk-input mk-qty');
    qty.inputMode = 'numeric';
    qty.value = '1';
    qty.disabled = !it.stackable || it.count === 1;
    const sum = el('div', 'mk-sum');
    const ok = button('Confirmar compra', 'mk-primary', () => {
      const n = parseCount(qty.value, it.count);
      if (!n) return this.showMsg(`Quantidade entre 1 e ${it.count}.`, false);
      this.send('buy', { listingId: it.id, count: n, unitPrice: it.unitPrice });
    });
    const update = () => {
      const n = parseCount(qty.value, it.count);
      const total = n ? n * it.unitPrice : 0;
      const enough = total <= this.state.tickets;
      sum.textContent = n
        ? `${fmt(n)} × ${fmt(it.unitPrice)} = ${fmt(total)} tickets · saldo depois: ${fmt(this.state.tickets - total)}`
        : `Quantidade entre 1 e ${fmt(it.count)}`;
      sum.classList.toggle('is-err', !n || !enough);
      ok.disabled = !n || !enough;
    };
    qty.addEventListener('input', update);
    qty.addEventListener('keydown', (e) => e.stopPropagation());
    panel.append(el('span', null, 'Quantidade:'), qty);
    if (it.stackable && it.count > 1) panel.appendChild(button('Máx', '', () => { qty.value = String(it.count); update(); }));
    panel.append(sum, ok, button('Cancelar', '', () => { this.pending = null; this.render(); }));
    update();
    return panel;
  }

  renderMine() {
    const table = el('div', 'mk-table');
    table.appendChild(this.header([['Item', 'mk-item'], ['Restam', 'mk-num'], ['Unitário', 'mk-num'], ['Total', 'mk-num'], ['', 'mk-act']]));
    for (const it of this.mine) {
      const row = el('div', 'mk-row');
      row.appendChild(this.itemLine(it.itemId, it.enchant, it.augmented));
      row.appendChild(el('div', 'mk-num', `${fmt(it.count)}/${fmt(it.countInitial)}`));
      row.appendChild(el('div', 'mk-num', fmt(it.unitPrice)));
      row.appendChild(el('div', 'mk-num mk-total', fmt(it.totalPrice)));
      const act = el('div', 'mk-act');
      act.appendChild(button('Cancelar', 'mk-danger', () => { this.pending = { kind: 'cancel', listing: it }; this.render(); }));
      row.appendChild(act);
      table.appendChild(row);
      if (this.pending?.kind === 'cancel' && this.pending.listing.id === it.id) {
        const p = el('div', 'mk-panel');
        p.append(el('span', null, `Cancelar e devolver ${fmt(it.count)}x para a sua bag?`),
          button('Sim, cancelar', 'mk-danger', () => this.send('cancel', { listingId: it.id })),
          button('Não', '', () => { this.pending = null; this.render(); }));
        table.appendChild(p);
      }
    }
    if (!this.mine.length) table.appendChild(el('div', 'mk-empty', 'Você não tem anúncios ativos.'));
    this.bodyEl.appendChild(table);
    this.bodyEl.appendChild(el('div', 'mk-note',
      `Taxa do servidor: ${this.state.feePct}% (${this.state.feePctHigh}% para equipamento +${this.state.highFeeMinEnchant} ou mais, ou com augment). Ela sai do valor que você recebe.`));
  }

  renderSell() {
    if (!this.sellable) {
      this.bodyEl.appendChild(el('div', 'mk-hint', 'Carregando itens da bag…'));
      return;
    }
    // only what the server would accept (tradeable, droppable, not quest, not equipped, not blacklisted)
    const items = sellableItems(this.getItems(), this.state).filter(i => this.sellable.has(i.objectId));
    const wrap = el('div', 'mk-sell');
    const grid = el('div', 'mk-grid');
    for (const it of items) {
      const info = itemInfo(this.meta, it.itemId);
      const cell = el('div', 'mk-cell');
      cell.title = (it.enchant > 0 ? `+${it.enchant} ` : '') + info.name + (it.count > 1 ? ` (${fmt(it.count)})` : '');
      cell.classList.toggle('is-on', it.objectId === this.selectedSell);
      if (info.icon) {
        const img = el('img');
        img.src = info.icon;
        img.alt = '';
        cell.appendChild(img);
      }
      if (it.count > 1) cell.appendChild(el('span', 'mk-cnt', it.count > 9999 ? '9999+' : String(it.count)));
      if (it.enchant > 0) cell.appendChild(el('span', 'mk-ench', `+${it.enchant}`));
      cell.addEventListener('click', () => { this.selectedSell = it.objectId; this.render(); });
      grid.appendChild(cell);
    }
    if (!items.length) grid.appendChild(el('div', 'mk-empty', 'Nenhum item da bag pode ser anunciado.'));
    wrap.appendChild(grid);
    const chosen = items.find(i => i.objectId === this.selectedSell);
    wrap.appendChild(chosen ? this.sellForm(chosen) : el('div', 'mk-hint', 'Escolha um item da bag para anunciar.'));
    this.bodyEl.appendChild(wrap);
  }

  sellForm(it) {
    const m = this.meta?.[String(it.itemId)] || {};
    const feePct = this.sellable?.get(it.objectId)?.feePct
      ?? feePctFor({ type: m.type, enchant: it.enchant, augmented: !!it.augmented }, this.state);
    const form = el('div', 'mk-form');
    form.appendChild(this.itemLine(it.itemId, it.enchant, it.augmented));
    const stack = it.count > 1;
    const qty = el('input', 'mk-input');
    qty.inputMode = 'numeric';
    qty.value = String(it.count);
    qty.disabled = !stack;
    const unit = el('input', 'mk-input');
    unit.inputMode = 'numeric';
    unit.placeholder = 'tickets';
    const total = el('input', 'mk-input');
    total.inputMode = 'numeric';
    total.placeholder = 'tickets';
    const sum = el('div', 'mk-sum');
    const confirmBox = el('div', 'mk-confirm');
    confirmBox.style.display = 'none';
    const ok = button('Anunciar', 'mk-primary', () => {
      const n = parseCount(qty.value, it.count);
      const u = parseCount(unit.value, MAX_PRICE);
      if (!n || !u) return this.showMsg('Confira quantidade e preço.', false);
      const q = saleQuote(n, u, feePct);
      // the player must see the fee before the item leaves the bag
      confirmBox.replaceChildren(
        el('div', 'mk-warn', `Atenção: o servidor cobra ${feePct}% de taxa sobre cada venda.`),
        el('div', null, `Vendendo tudo: total ${fmt(q.total)}, taxa ${fmt(q.fee)} tickets, você recebe ${fmt(q.net)} tickets.`),
        el('div', null, 'O item sai da sua bag agora e só volta se você cancelar o anúncio.'),
        button('Confirmar anúncio', 'mk-primary', () => this.send('sell', { objectId: it.objectId, count: n, unitPrice: u })),
        button('Voltar', '', () => { confirmBox.style.display = 'none'; ok.style.display = ''; }),
      );
      confirmBox.style.display = 'flex';
      ok.style.display = 'none';
    });
    const update = (from) => {
      const n = parseCount(qty.value, it.count);
      if (from === 'total' && n) {
        const t = parseCount(total.value, MAX_PRICE);
        if (t) unit.value = String(unitFromTotal(t, n));
      }
      const u = parseCount(unit.value, MAX_PRICE);
      if (from !== 'total') total.value = n && u ? String(n * u) : '';
      const valid = n && u && n * u <= MAX_PRICE;
      confirmBox.style.display = 'none';
      ok.style.display = '';
      if (valid) {
        const q = saleQuote(n, u, feePct);
        sum.textContent = `Total ${fmt(q.total)} · taxa ${feePct}% = ${fmt(q.fee)} · você recebe ${fmt(q.net)} tickets`;
      } else {
        sum.textContent = 'Informe a quantidade e o preço.';
      }
      ok.disabled = !valid || !this.state.enabled || this.state.frozen || this.state.banned
        || this.state.myListings >= this.state.maxListings;
    };
    // a typed total that does not divide evenly snaps to the real total on leave
    total.addEventListener('change', () => update('unit'));
    for (const [input, from] of [[qty, 'qty'], [unit, 'unit'], [total, 'total']]) {
      input.addEventListener('input', () => update(from));
      input.addEventListener('keydown', (e) => e.stopPropagation());
    }
    const field = (label, input, extra) => {
      const f = el('label', 'mk-field');
      f.append(el('span', null, label), input);
      if (extra) f.appendChild(extra);
      return f;
    };
    form.appendChild(field(stack ? `Quantidade (máx. ${fmt(it.count)})` : 'Quantidade', qty));
    form.appendChild(field('Preço unitário', unit));
    form.appendChild(field('Preço total', total));
    form.appendChild(el('div', 'mk-feeline', `Taxa do servidor para este item: ${feePct}%`));
    form.append(sum, ok, confirmBox);
    if (this.state.myListings >= this.state.maxListings) {
      form.appendChild(el('div', 'mk-hint is-err', `Limite de ${this.state.maxListings} anúncios atingido.`));
    }
    update('qty');
    return form;
  }
}
