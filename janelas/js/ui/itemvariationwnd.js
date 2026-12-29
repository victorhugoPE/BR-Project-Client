// ItemVariationWnd — refino (augment) e remoção do refino. O servidor abre a
// janela, confirma cada etapa e diz quantas gemas cobra.

import { el, button, itemRow, makeForgeWindow, keepOnScreen } from './itemenchantwnd.js';
import { itemMeta, itemInfo, skillMeta, skillInfo } from '../gamedata.js';
import { confirmDialog } from './confirm-dialog.js';
import { fmtInt } from './kit-cliente.js';

// AbstractRefinePacket: 10 Life Stones em cada um dos 4 graus
const FIRST_STONE = 8723, LAST_STONE = 8762;
const WEAPON = 0;
const REFINABLE = new Set(['C', 'B', 'A', 'S']);
const STAT_NAMES = {
  pDef: 'Defesa física', mDef: 'Defesa mágica', maxHp: 'HP máximo', maxMp: 'MP máximo', maxCp: 'CP máximo',
  pAtk: 'Ataque físico', mAtk: 'Ataque mágico', regHp: 'Regeneração de HP', regMp: 'Regeneração de MP',
  regCp: 'Regeneração de CP', rEvas: 'Evasão', accCombat: 'Precisão', rCrit: 'Taxa de crítico',
  STR: 'STR', CON: 'CON', INT: 'INT', MEN: 'MEN',
};

export function refineWeapons(items, meta) {
  return items.filter(it => it.type2 === WEAPON && !it.augmented && REFINABLE.has(meta?.[it.itemId]?.grade));
}
export const lifeStones = items => items.filter(it => it.itemId >= FIRST_STONE && it.itemId <= LAST_STONE);
export const augmentedWeapons = items => items.filter(it => it.type2 === WEAPON && it.augmented);

export function augmentLines({ stats = [], skill = null }, skills) {
  // as duas metades do augment podem trazer o mesmo atributo; o servidor soma
  const total = new Map();
  for (const { stat, value } of stats) total.set(stat, (total.get(stat) ?? 0) + value);
  const lines = [...total].map(([stat, value]) =>
    `${STAT_NAMES[stat] ?? stat} +${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}`);
  if (skill) lines.push(`Habilidade: ${skillInfo(skills, skill.id, skill.level).name} (nível ${skill.level})`);
  return lines;
}

export class ItemVariationWnd {
  constructor(parent = document.body, { send = () => {}, getItems = () => [], loadItems = itemMeta,
    loadSkills = skillMeta, confirm = confirmDialog } = {}) {
    this.send = send;
    this.getItems = getItems;
    this.loadItems = loadItems;
    this.loadSkills = loadSkills;
    this.ask = confirm;
    this.meta = null;
    this.skills = null;
    this.mode = null;        // make | cancel
    this._clear();
    this.win = makeForgeWindow(parent, { title: 'Refinar arma', id: 'l2-variationwnd' });
    this.root = this.win.root;
  }

  _clear() {
    this.weapon = this.stone = this.gems = this.cancel = this.done = null;
    this.busy = false;
  }

  async open(mode) {
    this.mode = mode;
    this._clear();
    this.win.titleEl.textContent = mode === 'cancel' ? 'Remover refino' : 'Refinar arma';
    this.win.show();
    this.render();
    [this.meta, this.skills] = await Promise.all([this.loadItems(), this.loadSkills()]);
    this.render();
  }

  show() { return this.open(this.mode || 'make'); }
  hide() { this.win.hide(); return this; }
  toggle(force) { return (force ?? !this.win.visible) ? this.show() : this.hide(); }
  reset() { this.mode = null; this._clear(); this.win.hide(); }

  _find(objectId) { return this.getItems().find(i => i.objectId === objectId) ?? null; }

  pickWeapon(objectId) {
    this.send(this.mode === 'cancel' ? 'refineCancelTarget' : 'refineTarget', { objectId });
  }

  pickStone(objectId) {
    if (this.weapon) this.send('refineStone', { targetId: this.weapon.objectId, stoneId: objectId });
  }

  onTarget({ objectId }) {
    if (this.mode !== 'make') return;
    this._clear();
    this.weapon = this._find(objectId);
    this.render();
  }

  onStone({ objectId, itemId, gemItemId, gemCount }) {
    if (!this.weapon) return;
    this.stone = { objectId, itemId };
    this.gems = { itemId: gemItemId, count: gemCount };
    this.busy = false;
    this.render();
  }

  gemStack() { return this.getItems().find(i => i.itemId === this.gems?.itemId) ?? null; }

  _refineFields(gemId, count) {
    return { targetId: this.weapon.objectId, stoneId: this.stone.objectId, gemId, count };
  }

  // Etapa 3 do cliente original: o servidor confere as gemas e só então refina.
  refine() {
    const stack = this.gemStack();
    if (this.busy || !this.stone || !stack || stack.count < this.gems.count) return;
    this.busy = true;
    this.send('refineGem', this._refineFields(stack.objectId, this.gems.count));
    this.render();
  }

  onGem({ objectId, count }) {
    if (!this.busy || !this.stone || !this.win.visible) return;
    this.send('refine', this._refineFields(objectId, count));
  }

  onResult({ success, stats, skill }) {
    if (this.mode !== 'make' || !this.busy) return;
    this.busy = false;
    this.done = { success, stats, skill };
    this.render();
  }

  onCancelTarget({ objectId, itemId, price, stats, skill }) {
    if (this.mode !== 'cancel') return;
    this._clear();
    this.cancel = { objectId, itemId, price, stats, skill };
    this.render();
  }

  async remove() {
    const item = this.cancel;
    if (!item || this.busy) return;
    const ok = await this.ask({ title: 'Remover refino', confirmLabel: 'Remover',
      text: `O refino será perdido. Custa ${fmtInt(item.price)} de adena.` });
    if (!ok || this.cancel !== item || !this.win.visible) return;
    this.busy = true;
    this.send('refineCancel', { objectId: item.objectId });
    this.render();
  }

  onCancelResult({ success }) {
    if (this.mode !== 'cancel' || !this.cancel) return;
    this.busy = false;
    this.done = { success };
    this.render();
  }

  onItems() {
    if (this.mode && this.win.visible) this.render();
  }

  _attributes(body, data) {
    for (const line of augmentLines(data, this.skills)) body.appendChild(el('div', 'ar-forge-attr', line));
  }

  _list(body, title, items, empty, onClick, note = () => '') {
    body.appendChild(el('div', 'ew-sec', title));
    const list = el('div', 'ar-forge-list');
    body.appendChild(list);
    if (!items.length) list.appendChild(el('div', 'ar-forge-msg', empty));
    for (const it of items) itemRow(list, this.meta, it, { item: it, note: note(it), onClick: () => onClick(it.objectId) });
  }

  render() {
    this._draw();
    keepOnScreen(this.win);
  }

  _draw() {
    const body = this.win.body;
    body.replaceChildren();
    if (!this.mode) return;
    if (!this.meta) { body.appendChild(el('div', 'ar-forge-msg', 'Carregando...')); return; }
    if (this.done) return this._renderDone(body);
    if (this.mode === 'cancel') return this._renderCancel(body);

    if (!this.weapon) {
      this._list(body, '1. Escolha a arma', refineWeapons(this.getItems(), this.meta),
        'Nenhuma arma de grau C ou maior sem refino.', id => this.pickWeapon(id), it => (it.equipped ? 'equipada' : ''));
      return;
    }
    itemRow(body, this.meta, this.weapon, { item: this.weapon, selected: true });
    if (!this.stone) {
      this._list(body, '2. Escolha a Life Stone', lifeStones(this.getItems()), 'Você não tem Life Stone.',
        id => this.pickStone(id), it => `você tem ${fmtInt(it.count)}`);
    } else {
      itemRow(body, this.meta, this.stone, { selected: true });
      body.appendChild(el('div', 'ew-sec', '3. Gemas'));
      const owned = this.gemStack()?.count ?? 0;
      itemRow(body, this.meta, { itemId: this.gems.itemId },
        { note: `precisa de ${fmtInt(this.gems.count)}, você tem ${fmtInt(owned)}` });
      if (this.weapon.equipped) body.appendChild(el('div', 'ar-forge-msg', 'A arma será desequipada.'));
      const ok = button(body, this.busy ? 'Refinando...' : 'Refinar', () => this.refine(), 'ar-forge-btn--main');
      ok.disabled = this.busy || owned < this.gems.count;
    }
    button(body, 'Trocar arma', () => { this._clear(); this.render(); });
  }

  _renderDone(body) {
    const { success } = this.done;
    const item = this.weapon ?? this.cancel;
    if (item) itemRow(body, this.meta, item);
    const text = this.mode === 'cancel'
      ? (success ? 'Refino removido.' : 'Não foi possível remover o refino.')
      : (success ? 'Refino concluído!' : 'O refino falhou.');
    body.appendChild(el('div', `ar-forge-msg ar-forge-msg--${success ? 'ok' : 'bad'}`, text));
    if (this.mode === 'make' && success) this._attributes(body, this.done);
    button(body, 'Voltar', () => { this._clear(); this.render(); });
  }

  _renderCancel(body) {
    if (!this.cancel) {
      this._list(body, 'Escolha a arma refinada', augmentedWeapons(this.getItems()),
        'Nenhuma arma refinada no inventário.', id => this.pickWeapon(id), it => (it.equipped ? 'equipada' : ''));
      return;
    }
    itemRow(body, this.meta, this.cancel);
    this._attributes(body, this.cancel);
    body.appendChild(el('div', 'ar-forge-msg', `Preço: ${fmtInt(this.cancel.price)} ${itemInfo(this.meta, 57).name}`));
    const ok = button(body, 'Remover refino', () => this.remove(), 'ar-forge-btn--main');
    ok.disabled = this.busy;
    button(body, 'Trocar arma', () => { this._clear(); this.render(); });
  }
}
