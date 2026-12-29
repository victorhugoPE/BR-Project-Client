// recipeshopwnd.js — manufacture store: my own (set up) and someone else's (order).
// The recipe data (product, materials, MP, chance) comes along with each list.

import { fmtInt } from './kit-cliente.js';
import { ShopExtraBase, el, button, field, amount } from './shopextrawnd.js';

const MAX_RECIPES = 20;
const MAX_PRICE = 2147483647;

export class RecipeShopManageWnd extends ShopExtraBase {
  constructor(parent, { onOpen, onQuit, getItems } = {}) {
    super(parent, { name: 'RecipeShopManageWnd', id: 'brpc-recipeshop-manage', title: 'Loja de Fabricação', width: 300, getItems });
    this.onOpen = onOpen;
    this.onQuit = onQuit;
    this.data = null;
    this.prices = new Map();   // recipeId -> price text, for the chosen ones
    this.title = '';
    this.editing = false;
    // however it closes (✕, Esc), the server has to leave the set-up state
    const hide = this.win.hide;
    this.win.hide = () => {
      hide();
      if (this.editing) { this.editing = false; this.onQuit(); }
      return this.win;
    };
  }

  show(msg) {
    this.data = msg;
    if (msg.items.length) this.prices = new Map(msg.items.map((i) => [i.recipeId, String(i.price)]));
    const offered = new Set(msg.recipes.map((r) => r.recipeId));
    for (const id of this.prices.keys()) if (!offered.has(id)) this.prices.delete(id);
    this.editing = true;
    this.open();
  }

  toggle(recipeId) {
    if (!this.prices.delete(recipeId) && this.prices.size < MAX_RECIPES) this.prices.set(recipeId, '0');
    this.render();
  }

  items() {
    return [...this.prices].map(([recipeId, price]) => ({ recipeId, price: amount(price, MAX_PRICE) }));
  }

  submit() {
    const items = this.items();
    if (!items.length || items.some((i) => i.price == null)) return;
    this.editing = false;
    this.onOpen(this.title, items);
    this.hide();
  }

  render() {
    if (!this.meta || !this.data) return;
    const scroll = this.win.body.scrollTop;
    const title = field('text', this.title, 'Título da loja');
    title.maxLength = 29;
    title.placeholder = 'Título da loja';
    title.addEventListener('input', () => { this.title = title.value; });
    const rows = this.data.recipes.map(({ recipeId }) => {
      const info = this.data.info[recipeId];
      const on = this.prices.has(recipeId);
      let price = null;
      if (on) {
        price = field('number', this.prices.get(recipeId), 'Preço em adena');
        price.addEventListener('input', () => { this.prices.set(recipeId, price.value); this.renderFoot(); });
      }
      const row = this.row(info?.productId, { name: info ? `${this.itemName(info.productId)}${info.count > 1 ? ` ×${info.count}` : ''}` : `Receita ${recipeId}`,
        sub: info ? `MP ${info.mp} · ${info.rate}%` : '', right: price, onClick: () => this.toggle(recipeId) });
      row.classList.toggle('is-on', on);
      row.setAttribute('aria-pressed', String(on));
      return row;
    });
    if (!rows.length) rows.push(el('div', 'ar-shop-extra-empty', 'Seu livro não tem receitas deste tipo.'));
    this.win.body.replaceChildren(title,
      el('div', 'ew-sec', this.data.dwarven ? 'Receitas de anão' : 'Receitas comuns'), ...rows);
    this.win.body.scrollTop = scroll;
    this.renderFoot();
  }

  renderFoot() {
    const items = this.items();
    const go = button('Abrir loja', () => this.submit(), 'is-main');
    go.disabled = !items.length || items.some((i) => i.price == null);
    this.foot.replaceChildren(this.line('Escolhidas', `${items.length}/${MAX_RECIPES}`), go);
  }
}

export class RecipeShopWnd extends ShopExtraBase {
  constructor(parent, { onInfo, onMake, onBack, getName = () => '', getItems } = {}) {
    super(parent, { name: 'RecipeShopWnd', id: 'brpc-recipeshop', title: 'Fabricação', width: 300, getItems });
    this.onInfo = onInfo;
    this.onMake = onMake;
    this.onBack = onBack;
    this.getName = getName;
    this.data = null;
    this.selected = null;   // recipeId of the detail page
  }

  show(msg) {
    if (this.data?.id !== msg.id) this.selected = null;
    this.data = msg;
    this.open();
  }

  /** RecipeShopItemInfo: opens the recipe and, after a craft, refreshes the MP. */
  detail(msg) {
    if (this.data?.id !== msg.id) return;
    this.data = { ...this.data, mp: msg.mp, maxMp: msg.maxMp };
    this.selected = msg.recipeId;
    this.release();
    this.open();
  }

  back() {
    this.selected = null;
    this.render();
    this.onBack();
  }

  render() {
    if (!this.meta || !this.data) return;
    const scroll = this.win.body.scrollTop;
    const { mp, maxMp } = this.data;
    this.win.titleEl.textContent = this.getName(this.data.id) || 'Fabricação';
    const head = [this.line('MP do fabricante', `${fmtInt(mp)}/${fmtInt(maxMp)}`),
      this.line('Sua adena', fmtInt(this.count(57)))];
    const entry = this.data.items.find((i) => i.recipeId === this.selected);
    if (!entry) this.renderList(head);
    else this.renderDetail(head, entry);
    this.win.body.scrollTop = scroll;
  }

  renderList(head) {
    const rows = this.data.items.map(({ recipeId, price }) => {
      const info = this.data.info[recipeId];
      return this.row(info?.productId, {
        name: info ? `${this.itemName(info.productId)}${info.count > 1 ? ` ×${info.count}` : ''}` : `Receita ${recipeId}`,
        sub: `${fmtInt(price)} adena${info ? ` · ${info.rate}%` : ''}`,
        onClick: () => this.onInfo(this.data.id, recipeId) });
    });
    if (!rows.length) rows.push(el('div', 'ar-shop-extra-empty', 'Nenhuma receita à venda.'));
    this.win.body.replaceChildren(...head, el('div', 'ew-sec', 'Receitas'), ...rows);
    this.foot.replaceChildren();
  }

  /** null when the order can be placed, else the reason */
  problem(info, price) {
    if (info && info.materials.some((m) => this.count(m.itemId) < m.count)) return 'Faltam materiais.';
    if (info && this.data.mp < info.mp) return 'O fabricante está sem MP.';
    return this.count(57) < price ? 'Adena insuficiente.' : null;
  }

  renderDetail(head, { recipeId, price }) {
    const info = this.data.info[recipeId];
    const nodes = [...head];
    if (info) {
      nodes.push(this.row(info.productId, { sub: `Produz ${info.count}` }),
        this.line('MP gasto', fmtInt(info.mp)), this.line('Chance de sucesso', `${info.rate}%`),
        el('div', 'ew-sec', 'Materiais'),
        ...info.materials.map((m) => {
          const have = this.count(m.itemId);
          const row = this.row(m.itemId, { right: el('span', 'ar-shop-extra-have', `${fmtInt(have)}/${fmtInt(m.count)}`) });
          row.classList.toggle('is-short', have < m.count);
          return row;
        }));
    }
    this.win.body.replaceChildren(...nodes);
    const why = this.problem(info, price);
    const go = button('Fabricar', () => {
      if (this.busy) return;
      this.onMake(this.data.id, recipeId);
      this.lock();
    }, 'is-main');
    go.disabled = this.busy || !!why;
    const buttons = el('div', 'ar-shop-extra-buttons');
    buttons.append(button('Voltar', () => this.back()), go);
    this.foot.replaceChildren(this.line('Preço', `${fmtInt(price)} adena`),
      el('div', 'ar-shop-extra-why', why || ''), buttons);
  }
}
