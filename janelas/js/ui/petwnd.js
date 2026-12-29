// PetWnd — actions and inventory of the own pet / servitor.

import { makeClientWindow, ewTabs, ewBar } from './kit-cliente.js';
import { actionMeta, actionInfo, itemMeta, itemInfo } from '../gamedata.js';
import { attachItemTooltip, itemTypeOf } from './tooltip.js';
import { PET, petActions } from './pet-model.js';

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const button = (label, onClick, cls = 'ar-pets-btn') => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', onClick);
  return b;
};

// generic orders in the player's language; summon skills keep the game's names
const ORDER_NAMES = {
  15: 'Seguir', 16: 'Atacar', 17: 'Parar', 18: 'Pegar item', 19: 'Devolver',
  21: 'Seguir', 22: 'Atacar', 23: 'Parar', 52: 'Desfazer', 53: 'Ir ao alvo', 54: 'Ir ao alvo',
};
const MOUNT_ACTION = 38;

export class PetWnd {
  constructor(parent = document.body, { onAction, onRename, onUse, onGive, onTake, getInventory } = {}) {
    this.onAction = onAction || (() => {});
    this.onRename = onRename || (() => {});
    this.onUse = onUse || (() => {});
    this.onGive = onGive || (() => {});
    this.onTake = onTake || (() => {});
    this.getInventory = getInventory || (() => []);
    this.pet = null;
    this.items = [];
    this.selected = null;    // { from: 'pet' | 'player', objectId }
    this.giving = false;

    const win = makeClientWindow({ title: 'Mascote', width: 272, id: 'l2-petwnd', onClose: () => this.hide() });
    this.win = win;
    this.root = win.root;
    win.root.classList.add('ar-pets-wnd');

    this.emptyEl = el('div', 'ar-pets-empty', 'Nenhum mascote invocado.');
    this.main = el('div', 'ar-pets-main');
    win.body.append(this.emptyEl, this.main);

    this.tabs = ewTabs(this.main, ['Ações', 'Inventário']);
    const [actions, inventory] = this.tabs.panels;

    this.renameRow = el('form', 'ar-pets-rename');
    this.nameInput = el('input', 'ar-pets-input');
    this.nameInput.maxLength = 16;
    this.nameInput.placeholder = 'Nome do mascote';
    const save = el('button', 'ar-pets-btn', 'Nomear');
    this.renameRow.append(this.nameInput, save);
    this.renameRow.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = this.nameInput.value.trim();
      if (name) this.onRename(name);
    });
    this.actionGrid = el('div', 'ar-pets-actions');
    actions.append(this.renameRow, this.actionGrid);

    this.weight = ewBar(inventory, 'exp');
    this.grid = el('div', 'ar-pets-grid');
    this.giveBtn = button('Dar item', () => {
      this.giving = !this.giving;
      this.selected = null;
      this._renderItems();
    });
    this.detail = el('div', 'ar-pets-detail');
    inventory.append(this.weight.root, this.grid, this.detail, this.giveBtn);

    parent.appendChild(win.root);
    this.place({ left: 220, top: 90 });
    this.render(null, []);
  }

  place(o) { this.win.place(o); return this; }
  // a closed window draws nothing: everything is brought up to date on opening
  show() { this.win.show(); this.stale = true; return this._draw(); }
  hide() { this.win.hide(); return this; }
  get visible() { return this.win.visible; }
  toggle(force) { return (force ?? !this.visible) ? this.show() : this.hide(); }

  render(pet, items = []) {
    const changed = pet?.id !== this.pet?.id;
    if (changed || items !== this.items) this.stale = true;
    this.pet = pet;
    this.items = items;
    if (changed || !pet) { this.selected = null; this.giving = false; }
    if (changed && pet) this.tabs.select(0);
    return this.visible ? this._draw() : this;
  }

  refreshBag() {
    if (this.giving && this.visible && this.pet) this._renderItems();
  }

  _draw() {
    const pet = this.pet;
    this.emptyEl.hidden = !!pet;
    this.main.hidden = !pet;
    if (!pet) { this.win.titleEl.textContent = 'Mascote'; return this; }
    const isPet = pet.summonType === PET;
    this.win.titleEl.textContent = pet.name || (isPet ? 'Mascote' : 'Invocação');
    this.tabs.tabs[1].hidden = !isPet;
    // the server names a pet only once
    this.renameRow.hidden = !isPet || !!pet.name;
    this.weight.setFrac(pet.weight / pet.maxWeight, `Peso ${pet.weight}/${pet.maxWeight}`);
    this._renderActions();
    if (isPet && this.stale) { this.stale = false; this._renderItems(); }
    return this;
  }

  async _renderActions() {
    const { id, npcId, summonType, mountable } = this.pet;
    const key = `${id}:${npcId}:${summonType}:${mountable}`;
    if (key === this.actionKey) return;
    this.actionKey = key;
    const meta = await actionMeta();
    if (key !== this.actionKey) return;
    const rows = petActions(meta.list, { npcId, summonType });
    if (mountable) rows.push(meta.list.find(a => a.id === MOUNT_ACTION) || { id: MOUNT_ACTION });
    this.actionGrid.replaceChildren(...rows.map((a) => {
      const info = actionInfo(meta, a.id);
      const label = a.id === MOUNT_ACTION ? 'Montar' : (ORDER_NAMES[a.id] || info.name);
      const b = button('', (e) => this.onAction(a.id, e), 'ar-pets-action');
      b.dataset.actionId = a.id;
      b.title = label;
      if (info.icon) {
        const img = el('img');
        img.src = info.icon;
        img.alt = '';
        img.draggable = false;
        b.appendChild(img);
      }
      b.appendChild(el('span', null, label));
      return b;
    }));
  }

  async _renderItems() {
    const meta = this.meta || (this.meta = await itemMeta());
    const list = this.giving ? this.getInventory().filter(i => !i.equipped) : this.items;
    const from = this.giving ? 'player' : 'pet';
    this.giveBtn.textContent = this.giving ? 'Voltar ao mascote' : 'Dar item';
    this.grid.classList.toggle('ar-pets-grid--give', this.giving);
    const cells = list.map((item) => {
      const info = itemInfo(meta, item.itemId);
      const cell = button('', () => { this.selected = { from, objectId: item.objectId }; this._renderItems(); }, 'ar-pets-cell');
      cell.dataset.objectId = item.objectId;
      cell.setAttribute('aria-label', info.name);
      if (this.selected?.objectId === item.objectId) cell.classList.add('is-on');
      if (info.icon) {
        const img = el('img');
        img.src = info.icon;
        img.alt = '';
        img.draggable = false;
        cell.appendChild(img);
      }
      if (item.count > 1) cell.appendChild(el('span', 'ar-pets-count', String(item.count)));
      if (item.enchant) cell.appendChild(el('span', 'ar-pets-enchant', `+${item.enchant}`));
      if (item.equipped) cell.appendChild(el('span', 'ar-pets-equipped', 'E'));
      attachItemTooltip(cell, () => ({ itemId: item.itemId, name: info.name, count: item.count,
        enchant: item.enchant, itemType: itemTypeOf(item), slotBit: item.slot }));
      return cell;
    });
    if (!cells.length) cells.push(el('div', 'ar-pets-empty', this.giving ? 'Sua bolsa está vazia.' : 'O mascote não carrega nada.'));
    this.grid.replaceChildren(...cells);
    this._renderDetail(meta, list.find(i => i.objectId === this.selected?.objectId));
  }

  /** Name, quantity and what can be done with the selected item. */
  _renderDetail(meta, item) {
    if (!item) { this.detail.replaceChildren(); this.detailKey = null; return; }
    const { from } = this.selected;
    // a server update must not wipe the quantity being typed
    const key = `${from}:${item.objectId}:${item.count}:${item.equipped}`;
    if (key === this.detailKey && this.detail.firstChild) return;
    this.detailKey = key;
    const name = el('div', 'ar-pets-item', itemInfo(meta, item.itemId).name);
    const row = el('div', 'ar-pets-row');
    let amount = null;
    if (item.count > 1) {
      amount = el('input', 'ar-pets-input ar-pets-amount');
      amount.type = 'number';
      amount.min = '1';
      amount.max = String(item.count);
      amount.value = String(item.count);
      amount.setAttribute('aria-label', 'Quantidade');
      row.appendChild(amount);
    }
    const count = () => Math.max(1, Math.min(item.count, Math.trunc(Number(amount?.value)) || 1));
    if (from === 'player') row.appendChild(button('Dar', () => this.onGive(item.objectId, count())));
    else {
      row.appendChild(button(item.equipped ? 'Tirar' : 'Usar', () => this.onUse(item.objectId)));
      row.appendChild(button('Pegar', () => this.onTake(item.objectId, count())));
    }
    this.detail.replaceChildren(name, row);
  }
}
