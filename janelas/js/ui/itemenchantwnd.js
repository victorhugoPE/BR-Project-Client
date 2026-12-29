// ItemEnchantWnd — encantar item. O servidor abre (ChooseInventoryItem) e decide
// tudo: aqui só se escolhe o alvo, confirma e mostra o resultado.
// Também guarda o pouco que as três janelas de forja repartem.

import { makeClientWindow } from './kit-cliente.js';
import { itemMeta, itemInfo } from '../gamedata.js';
import { attachItemTooltip } from './tooltip.js';

export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

export function button(parent, label, onClick, cls = '') {
  const b = el('button', `ar-forge-btn${cls ? ` ${cls}` : ''}`, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  parent.appendChild(b);
  return b;
}

/** Linha com ícone, nome e nota; `item` (do inventário) ganha a dica do cliente. */
export function itemRow(parent, meta, { itemId, enchant = 0 }, { note = '', onClick = null, item = null, selected = false } = {}) {
  const info = itemInfo(meta, itemId);
  const row = el(onClick ? 'button' : 'div', `ar-forge-row${selected ? ' ar-forge-row--on' : ''}`);
  if (onClick) { row.type = 'button'; row.addEventListener('click', onClick); }
  const icon = el('img', 'ar-forge-icon');
  if (info.icon) icon.src = info.icon;
  icon.alt = '';
  const text = el('span', 'ar-forge-text');
  text.appendChild(el('span', 'ar-forge-name', `${enchant > 0 ? `+${enchant} ` : ''}${info.name}`));
  if (note) text.appendChild(el('span', 'ar-forge-note', note));
  row.append(icon, text);
  if (item) attachItemTooltip(row, () => ({ ...item, name: info.name, slotBit: item.slot }));
  parent.appendChild(row);
  return row;
}

export function makeForgeWindow(parent, { title, id, onClose }) {
  const win = makeClientWindow({ title, width: 290, id, onClose });
  win.root.classList.add('ar-forge');
  win.place({ left: Math.max(8, Math.round((window.innerWidth - 290) / 2)), top: Math.max(8, Math.round(window.innerHeight * 0.08)) });
  parent.appendChild(win.root);
  return win;
}

// O celular centraliza a janela ao abrir; ela cresce depois e não pode sair da tela.
export function keepOnScreen(win) {
  const rect = win.root.getBoundingClientRect?.();
  if (rect && rect.bottom > window.innerHeight - 8)
    win.root.style.top = `${Math.max(8, window.innerHeight - rect.height - 8)}px`;
}

const WEAPON = 0, ARMOR = 1, ACCESSORY = 2;

/** EnchantScroll.isValid: mesmo grau e tipo, abaixo do teto. Sem os dados do
 *  pergaminho mostra todo equipamento; quem recusa é o servidor. */
export function enchantTargets(items, meta, scroll) {
  return items.filter(it => [WEAPON, ARMOR, ACCESSORY].includes(it.type2)
    && (!scroll || ((meta?.[it.itemId]?.grade ?? 'NG') === scroll.grade
      && (it.type2 === WEAPON) === scroll.isWeapon && (it.enchant || 0) < scroll.max)));
}

export function enchantRisk(scroll, enchant) {
  if (!scroll) return '';
  if (enchant < scroll.safe) return 'Sem risco neste nível.';
  if (scroll.crystallize) return 'Se falhar, o item quebra e vira cristais.';
  if (scroll.returnOnFail >= 0) return `Se falhar, o item volta para +${scroll.returnOnFail}.`;
  return 'Se falhar, o item não muda.';
}

// EnchantResult
const SUCCESS = 0, BROKEN = 1, CANCELLED = 2, FAILED = 3, GONE = 4;

export class ItemEnchantWnd {
  constructor(parent = document.body, { send = () => {}, getItems = () => [], loadItems = itemMeta } = {}) {
    this.send = send;
    this.getItems = getItems;
    this.loadItems = loadItems;
    this.meta = null;
    this.state = null;       // null | pick | wait | done
    this.scroll = null;
    this.scrollItemId = 0;
    this.target = null;      // cópia do item escolhido
    this.result = '';
    this.win = makeForgeWindow(parent, { title: 'Encantar item', id: 'l2-enchantwnd', onClose: () => this._abandon() });
    this.root = this.win.root;
  }

  async open({ scrollItemId, scroll = null }) {
    this.state = 'pick';
    this.scrollItemId = scrollItemId;
    this.scroll = scroll;
    this.target = null;
    this.result = '';
    this.win.show();
    this.render();
    this.meta = await this.loadItems();
    this.render();
  }

  onResult({ result }) {
    if (this.state !== 'pick' && this.state !== 'wait') return;
    this.state = 'done';
    this.result = result;
    this.render();
  }

  /** ItemList/InventoryUpdate: o nível final do alvo vem do servidor. */
  onItems(items) {
    const it = this.target && items.find(i => i.objectId === this.target.objectId);
    if (it && it.change !== 'remove') this.target.enchant = it.enchant;
    if (this.state && this.win.visible) this.render();
  }

  select(objectId) {
    const it = this.getItems().find(i => i.objectId === objectId);
    if (this.state !== 'pick' || !it) return;
    this.target = { ...it };
    this.render();
  }

  confirm() {
    if (this.state !== 'pick' || !this.target) return;
    this.state = 'wait';
    this.send('enchantItem', { objectId: this.target.objectId });
    this.render();
  }

  // Sem resposta o servidor segue com o pergaminho ativo e recusa sair do jogo.
  _abandon() {
    if (this.state === 'pick' || this.state === 'wait') this.send('enchantCancel');
    this.state = null;
  }

  hide() {
    this._abandon();
    this.win.hide();
    return this;
  }

  reset() {
    this.state = null;
    this.win.hide();
  }

  toggle(force) { return (force ?? !this.win.visible) ? this.win.show() : this.hide(); }

  resultText() {
    const level = this.target ? `+${this.target.enchant || 0}` : '';
    return {
      [SUCCESS]: `Sucesso! O item agora está ${level}.`,
      [BROKEN]: 'Falhou: o item quebrou e virou cristais.',
      [GONE]: 'Falhou: o item quebrou.',
      [FAILED]: `Falhou. O item está ${level}.`,
      [CANCELLED]: 'Encantamento cancelado.',
    }[this.result] ?? '';
  }

  render() {
    this._draw();
    keepOnScreen(this.win);
  }

  _draw() {
    const body = this.win.body;
    body.replaceChildren();
    if (!this.state) return;
    itemRow(body, this.meta, { itemId: this.scrollItemId });
    if (this.state === 'done') {
      const broke = this.result === BROKEN || this.result === GONE;
      if (this.target && !broke && this.result !== CANCELLED) itemRow(body, this.meta, this.target);
      body.appendChild(el('div', `ar-forge-msg ar-forge-msg--${this.result === SUCCESS ? 'ok' : 'bad'}`, this.resultText()));
      button(body, 'Fechar', () => this.hide());
      return;
    }
    if (this.target) {
      const enchant = this.target.enchant || 0;
      itemRow(body, this.meta, this.target, { note: `+${enchant} para tentar subir`, item: this.target, selected: true });
      body.appendChild(el('div', 'ar-forge-msg', enchantRisk(this.scroll, enchant)));
    }
    const ok = button(body, this.state === 'wait' ? 'Encantando...' : 'Encantar', () => this.confirm(), 'ar-forge-btn--main');
    ok.disabled = !this.target || this.state === 'wait';
    if (this.state === 'wait') return;
    body.appendChild(el('div', 'ew-sec', 'Escolha o item'));
    const list = el('div', 'ar-forge-list');
    body.appendChild(list);
    if (!this.meta) { list.appendChild(el('div', 'ar-forge-msg', 'Carregando...')); return; }
    const targets = enchantTargets(this.getItems(), this.meta, this.scroll);
    if (!targets.length) list.appendChild(el('div', 'ar-forge-msg', 'Nenhum item compatível no inventário.'));
    for (const it of targets) {
      itemRow(list, this.meta, it, { note: it.equipped ? 'equipado' : '', item: it,
        onClick: () => this.select(it.objectId), selected: it.objectId === this.target?.objectId });
    }
  }
}
