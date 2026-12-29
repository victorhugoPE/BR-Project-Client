// WarehouseWnd — Janela de Armazém e Depósito (Silent Dark Glass Edition)
//
// Baseada na arquitetura canônica da WarehouseWnd.uc + Interface.xdat do Lineage 2 Interlude,
// totalmente repaginada com o design system Silent Dark Glass (kit-silent.js).
//
// Preserva integralmente o protocolo do gateway (M16) e os contratos:
//   - openDeposit(msg) / openWithdraw(msg)
//   - whDepositItems / whWithdrawItems
//   - Taxa de custódia KEEPING_PRICE (30 Adena por item depositado)
//   - Transferência de itens stackables e unstackables com prompt de quantidade

import { makeGlassWindow, GLASS, applyGlassScrollbar, makeGlassButton } from './kit-silent.js';
import { itemMeta, itemInfo } from '../gamedata.js';

const W = 280;
const H = 430;
const KEEPING_PRICE = 30;

function costString(n) {
  return Math.round(n || 0).toLocaleString('en-US');
}

export class WarehouseWnd {
  constructor(parent = document.body, { onDeposit, onWithdraw, getAdena } = {}) {
    this.onDeposit = onDeposit || (() => {});
    this.onWithdraw = onWithdraw || (() => {});
    this.getAdena = getAdena || (() => 0);
    this.mode = null;          // 'deposit' | 'withdraw'
    this.whType = 1;           // 1 private, 2 clan, 3 castle, 4 freight
    this.topItems = [];
    this.cart = new Map();
    this.selected = null;      // { pane, index }
    this.w = W;
    this.h = H;

    const win = makeGlassWindow({
      title: 'Warehouse',
      width: W,
      height: H,
      id: 'l2-warehousewnd',
      closable: true,
      onClose: () => this.hide(),
    });
    this.win = win;
    this.root = win.root;

    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;padding:8px;gap:6px;box-sizing:border-box;overflow:hidden;';

    // --- Painel Superior (Itens de Origem) ---
    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
    const topHead = document.createElement('span');
    topHead.style.cssText = `font-size:10px;font-weight:700;letter-spacing:0.06em;color:${GLASS.accent};text-transform:uppercase;`;
    topHead.textContent = 'Inventory';
    topRow.appendChild(topHead);
    this.topHead = topHead;
    const topCount = document.createElement('span');
    topCount.style.cssText = `font-size:10px;color:${GLASS.textDim};`;
    topRow.appendChild(topCount);
    this.topCount = topCount;
    body.appendChild(topRow);

    const topPane = document.createElement('div');
    topPane.style.cssText = `height:130px;background:rgba(12,11,9,0.55);border:1px solid ${GLASS.borderSoft};`
      + 'border-radius:4px;padding:4px;overflow-y:auto;overflow-x:hidden;'
      + 'display:grid;grid-template-columns:repeat(6,36px);grid-auto-rows:36px;gap:4px;align-content:start;';
    applyGlassScrollbar(topPane);
    body.appendChild(topPane);

    // --- Barra de Transferência Central ---
    const transferBar = document.createElement('div');
    transferBar.style.cssText = 'display:flex;justify-content:center;gap:12px;align-items:center;padding:2px 0;';

    const downBtn = document.createElement('button');
    downBtn.style.cssText = `background:linear-gradient(180deg,rgba(40,34,26,0.9),rgba(12,11,9,0.95));`
      + `border:1px solid ${GLASS.borderSoft};color:${GLASS.accent};border-radius:4px;cursor:pointer;`
      + 'padding:2px 14px;font-size:11px;font-weight:bold;transition:all 0.15s;';
    downBtn.innerHTML = '&#9660; Select';
    downBtn.onclick = (e) => { e.stopPropagation(); this._moveSelected('top'); };
    transferBar.appendChild(downBtn);

    const upBtn = document.createElement('button');
    upBtn.style.cssText = `background:linear-gradient(180deg,rgba(40,34,26,0.9),rgba(12,11,9,0.95));`
      + `border:1px solid ${GLASS.borderSoft};color:${GLASS.textDim};border-radius:4px;cursor:pointer;`
      + 'padding:2px 14px;font-size:11px;font-weight:bold;transition:all 0.15s;';
    upBtn.innerHTML = '&#9650; Return';
    upBtn.onclick = (e) => { e.stopPropagation(); this._moveSelected('bottom'); };
    transferBar.appendChild(upBtn);
    body.appendChild(transferBar);

    // --- Painel Inferior (Itens no Carrinho / Selecionados) ---
    const bottomRow = document.createElement('div');
    bottomRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
    const bottomHead = document.createElement('span');
    bottomHead.style.cssText = `font-size:10px;font-weight:700;letter-spacing:0.06em;color:${GLASS.accent};text-transform:uppercase;`;
    bottomHead.textContent = 'Items to Transfer';
    bottomRow.appendChild(bottomHead);
    this.bottomHead = bottomHead;
    const bottomCount = document.createElement('span');
    bottomCount.style.cssText = `font-size:10px;color:${GLASS.textDim};`;
    bottomRow.appendChild(bottomCount);
    this.bottomCount = bottomCount;
    body.appendChild(bottomRow);

    const bottomPane = document.createElement('div');
    bottomPane.style.cssText = `height:100px;background:rgba(12,11,9,0.55);border:1px solid ${GLASS.borderSoft};`
      + 'border-radius:4px;padding:4px;overflow-y:auto;overflow-x:hidden;'
      + 'display:grid;grid-template-columns:repeat(6,36px);grid-auto-rows:36px;gap:4px;align-content:start;';
    applyGlassScrollbar(bottomPane);
    body.appendChild(bottomPane);

    this.panes = {
      top: { el: topPane },
      bottom: { el: bottomPane },
    };

    // --- Rodapé: Taxa e Adena ---
    const footer = document.createElement('div');
    footer.style.cssText = `margin-top:auto;background:rgba(10,14,20,0.85);border:1px solid ${GLASS.borderSoft};`
      + 'border-radius:4px;padding:6px 10px;display:flex;flex-direction:column;gap:3px;font-size:11px;';

    const feeRow = document.createElement('div');
    feeRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
    const feeLabel = document.createElement('span');
    feeLabel.style.color = GLASS.textDim;
    feeLabel.textContent = 'Storage Fee:';
    feeRow.appendChild(feeLabel);
    const feeVal = document.createElement('span');
    feeVal.style.cssText = `font-weight:700;color:${GLASS.gold};`;
    feeVal.textContent = '0';
    this.priceEl = feeVal;
    feeRow.appendChild(feeVal);
    footer.appendChild(feeRow);

    const adenaRow = document.createElement('div');
    adenaRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
    const adenaLabel = document.createElement('span');
    adenaLabel.style.color = GLASS.textDim;
    adenaLabel.textContent = 'Adena:';
    adenaRow.appendChild(adenaLabel);
    const adenaVal = document.createElement('span');
    adenaVal.style.cssText = 'font-weight:700;color:#fef08a;';
    adenaVal.textContent = '0';
    this.adenaEl = adenaVal;
    adenaRow.appendChild(adenaVal);
    footer.appendChild(adenaRow);

    body.appendChild(footer);

    // --- Botões Finais ---
    const actionsRow = document.createElement('div');
    actionsRow.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;padding-top:2px;';

    this.okBtn = makeGlassButton('Confirm', () => this._ok(), { primary: true });
    this.okBtn.style.padding = '4px 18px';
    this.okBtn.style.fontSize = '11px';
    actionsRow.appendChild(this.okBtn);

    this.cancelBtn = makeGlassButton('Cancel', () => this.hide());
    this.cancelBtn.style.padding = '4px 14px';
    this.cancelBtn.style.fontSize = '11px';
    actionsRow.appendChild(this.cancelBtn);

    body.appendChild(actionsRow);
    parent.appendChild(win.root);

    this.defaultPlace = { right: 20, top: 100 };
    this._buildAmountPrompt(parent);
  }

  _buildAmountPrompt(parent) {
    const win = makeGlassWindow({
      title: 'Amount',
      width: 200,
      height: 105,
      id: 'l2-wh-amount',
      closable: false,
    });
    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;padding:8px 10px;gap:6px;box-sizing:border-box;';

    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.value = '1';
    input.style.cssText = `background:rgba(12,11,9,0.85);border:1px solid ${GLASS.borderSoft};border-radius:4px;`
      + `color:#fff;font-size:12px;font-weight:600;padding:4px 8px;outline:none;text-align:right;`;
    body.appendChild(input);

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:6px;';

    const ok = makeGlassButton('OK', () => {
      const max = this.amountMax;
      const n = Math.max(1, Math.min(max, parseInt(input.value, 10) || 1));
      win.hide();
      const cb = this.amountCb;
      this.amountCb = null;
      if (cb) cb(n);
    }, { primary: true });
    ok.style.padding = '2px 14px';
    btnRow.appendChild(ok);

    const cancel = makeGlassButton('Cancel', () => {
      win.hide();
      this.amountCb = null;
    });
    cancel.style.padding = '2px 10px';
    btnRow.appendChild(cancel);

    body.appendChild(btnRow);
    parent.appendChild(win.root);

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') ok.click();
      e.stopPropagation();
    });

    this.amountWin = win;
    this.amountInput = input;
  }

  _askAmount(max, cb) {
    this.amountMax = max;
    this.amountCb = cb;
    this.amountInput.value = '1';
    this.amountInput.max = String(max);
    this.amountWin.place({
      left: window.innerWidth / 2 - 100,
      top: window.innerHeight / 2 - 50,
    });
    this.amountWin.show();
    this.amountInput.focus();
    this.amountInput.select();
  }

  openDeposit(msg) { this._open('deposit', msg); }
  openWithdraw(msg) { this._open('withdraw', msg); }

  _open(mode, msg) {
    this.mode = mode;
    this.whType = (msg && msg.whType) || 1;
    this.topItems = (msg?.items || []).map(i => ({ ...i }));
    this.cart.clear();
    this.selected = null;

    const isDep = mode === 'deposit';
    this.win.setTitle(isDep ? 'Warehouse — Deposit' : 'Warehouse — Withdraw');
    this.topHead.textContent = isDep ? 'Inventory Items' : 'Stored Items';
    this.bottomHead.textContent = isDep ? 'Items to Deposit' : 'Items to Withdraw';
    this.okBtn.textContent = isDep ? 'Deposit' : 'Withdraw';

    this._render();
    this.show();
  }

  _cartKey(item) {
    return this._stackable(item) ? `i${item.itemId}` : `o${item.objectId}`;
  }

  _stackable(item) {
    return item.count > 1 || item.itemId === 57;
  }

  _moveToCart(item, count) {
    const add = Math.min(count, item.count);
    if (add <= 0) return;
    const key = this._cartKey(item);
    const existing = this.cart.get(key);
    const stack = this._stackable(item);

    if (existing) existing.count += add;
    else {
      this.cart.set(key, {
        objectId: item.objectId, itemId: item.itemId, stack,
        count: add, enchant: item.enchant, name: item.name, icon: item.icon,
      });
    }
    item.count -= add;
    if (item.count <= 0) this.topItems.splice(this.topItems.indexOf(item), 1);
    this.selected = null;
    this._render();
  }

  _moveBack(entry, count) {
    const add = Math.min(count, entry.count);
    if (add <= 0) return;
    entry.count -= add;
    if (entry.count <= 0) this.cart.delete(this._cartKey(entry));
    if (entry.stack) {
      const back = this.topItems.find(t => t.itemId === entry.itemId);
      if (back) {
        back.count += add;
        this.selected = null;
        this._render();
        return;
      }
    }
    this.topItems.push({
      objectId: entry.objectId, itemId: entry.itemId,
      count: add, enchant: entry.enchant, name: entry.name, icon: entry.icon,
    });
    this.selected = null;
    this._render();
  }

  _moveSelected(pane) {
    if (!this.selected || this.selected.pane !== pane) return;
    const pool = pane === 'top' ? this.topItems : [...this.cart.values()];
    const entry = pool[this.selected.index];
    if (entry) this._offerMove(entry, pane);
  }

  _offerMove(entry, pane) {
    const toCart = pane === 'top';
    if (this._stackable(entry)) {
      this._askAmount(entry.count, (n) => {
        toCart ? this._moveToCart(entry, n) : this._moveBack(entry, n);
      });
    } else {
      toCart ? this._moveToCart(entry, 1) : this._moveBack(entry, 1);
    }
  }

  _cell(entry, pane, index) {
    const cell = document.createElement('div');
    cell.className = 'l2-wh-cell';
    const isSel = this.selected && this.selected.pane === pane && this.selected.index === index;

    cell.style.cssText = 'position:relative;width:34px;height:34px;overflow:hidden;border-radius:3px;'
      + 'cursor:pointer;background:rgba(40,34,26,0.4);'
      + `border:1px solid ${isSel ? '#e3c47e' : 'rgba(201,165,90,0.2)'};`
      + (isSel ? 'box-shadow:0 0 6px rgba(201,165,90,0.6);' : '')
      + 'transition:all 0.15s;';

    cell.title = `${entry.enchant ? '+' + entry.enchant + ' ' : ''}${entry.name || 'Item'} (${entry.count})`;

    const img = document.createElement('img');
    img.src = entry.icon || '/library/icons/etc_question_mark_i00.png';
    img.style.cssText = 'width:32px;height:32px;display:block;margin:1px auto;border-radius:2px;';
    img.draggable = false;
    cell.appendChild(img);

    if (entry.count > 1) {
      const c = document.createElement('div');
      c.style.cssText = 'position:absolute;right:2px;bottom:0;pointer-events:none;'
        + 'font-size:9px;font-weight:700;color:#fff;text-shadow:0 1px 2px #000;';
      c.textContent = entry.count > 999999 ? `${Math.floor(entry.count / 1000)}k` : String(entry.count);
      cell.appendChild(c);
    }

    cell.onclick = (e) => {
      e.stopPropagation();
      this._select(pane, index);
    };
    cell.ondblclick = (e) => {
      e.stopPropagation();
      this._offerMove(entry, pane);
    };
    return cell;
  }

  _select(pane, index) {
    if (this.selected && this.selected.pane === pane && this.selected.index === index) {
      this.selected = null;
    } else {
      this.selected = { pane, index };
    }
    this._renderSelection();
  }

  _renderSelection() {
    for (const [paneKey, pane] of Object.entries(this.panes)) {
      const cells = pane.el.children;
      for (let i = 0; i < cells.length; i++) {
        const isSel = this.selected && this.selected.pane === paneKey && this.selected.index === i;
        cells[i].style.borderColor = isSel ? '#e3c47e' : 'rgba(201,165,90,0.2)';
        cells[i].style.boxShadow = isSel ? '0 0 6px rgba(201,165,90,0.6)' : 'none';
      }
    }
  }

  _render() {
    const top = this.panes.top.el;
    const bottom = this.panes.bottom.el;
    top.replaceChildren();
    bottom.replaceChildren();

    for (let i = 0; i < this.topItems.length; i++) {
      top.appendChild(this._cell(this.topItems[i], 'top', i));
    }
    const cartItems = [...this.cart.values()];
    for (let i = 0; i < cartItems.length; i++) {
      bottom.appendChild(this._cell(cartItems[i], 'bottom', i));
    }

    this.topCount.textContent = String(this.topItems.length);
    this.bottomCount.textContent = String(cartItems.length);

    const fee = this.mode === 'deposit' ? cartItems.length * KEEPING_PRICE : 0;
    this.priceEl.textContent = costString(fee);
    this.adenaEl.textContent = costString(this.getAdena());
  }

  _ok() {
    if (!this.visible || !['deposit', 'withdraw'].includes(this.mode)) return;
    const items = [...this.cart.values()];
    if (items.length === 0) return;

    if (this.mode === 'deposit') {
      this.onDeposit(items.map(i => ({ objectId: i.objectId, count: i.count })));
    } else {
      this.onWithdraw(items.map(i => ({ objectId: i.objectId, count: i.count })));
    }
    this.hide();
  }

  place(o) {
    if (o) this.win.place(o);
    else this.win.place(this.defaultPlace);
    return this;
  }

  show() {
    this.win.show();
    return this;
  }

  hide() {
    this.win.hide();
    this.amountWin?.hide();
    return this;
  }

  get visible() {
    return this.win.visible;
  }

  toggle(force) {
    if (force === false || this.visible) this.hide();
    else if (this.mode) this.show();
    return this;
  }
}
