// PetStatusWnd — compact HUD of the own pet / servitor: bars, buffs and orders.
// Shows itself while there is a summon (render) and hides when it is gone.

import { ewBar } from './kit-cliente.js';
import { skillMeta, skillInfo } from '../gamedata.js';
import { PET, orderIds, fedLabel, expFraction } from './pet-model.js';

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const ORDERS = [['attack', 'Atacar'], ['stop', 'Parar'], ['follow', 'Seguir'], ['pickup', 'Pegar']];

export class PetStatusWnd {
  constructor(parent = document.body, { onTarget, onAction, onOpen } = {}) {
    this.onTarget = onTarget || (() => {});
    this.onAction = onAction || (() => {});
    this.pet = null;
    this.buffKey = '';

    const root = el('div', 'ar-pets-hud');
    root.id = 'l2-petstatuswnd';
    this.root = root;

    const head = el('div', 'ar-pets-head');
    this.nameEl = el('span', 'ar-pets-name');
    this.levelEl = el('span', 'ar-pets-level');
    const open = el('button', 'ar-pets-open', '≡');
    open.type = 'button';
    open.setAttribute('aria-label', 'Abrir janela do mascote');
    open.addEventListener('pointerdown', (e) => e.stopPropagation());
    open.addEventListener('click', () => onOpen?.());
    head.append(this.nameEl, this.levelEl, open);
    this.handle = head;

    const bars = el('div', 'ar-pets-bars');
    bars.addEventListener('pointerdown', (e) => e.stopPropagation());
    bars.addEventListener('click', () => { if (this.pet) this.onTarget(this.pet.id); });
    this.hp = ewBar(bars, 'hp');
    this.mp = ewBar(bars, 'mp');
    this.fed = ewBar(bars, 'cp');
    this.exp = ewBar(bars, 'exp');

    this.buffs = el('div', 'ar-pets-buffs');

    const orders = el('div', 'ar-pets-orders');
    this.orderBtns = new Map(ORDERS.map(([key, label]) => {
      const button = el('button', 'ar-pets-order', label);
      button.type = 'button';
      button.addEventListener('pointerdown', (e) => e.stopPropagation());
      button.addEventListener('click', () => { if (this.pet) this.onAction(orderIds(this.pet.summonType)[key]); });
      orders.appendChild(button);
      return [key, button];
    }));

    root.append(head, bars, this.buffs, orders);
    parent.appendChild(root);
  }

  get visible() { return this.root.classList.contains('ar-pets-on'); }
  show() { this.root.classList.add('ar-pets-on'); return this; }
  hide() { this.root.classList.remove('ar-pets-on'); return this; }
  place({ left, top } = {}) {
    if (left != null) this.root.style.left = `${left}px`;
    if (top != null) this.root.style.top = `${top}px`;
    return this;
  }

  render(pet, buffs = []) {
    const appeared = pet && pet.id !== this.pet?.id;
    this.pet = pet;
    if (!pet) return this.hide();
    this.nameEl.textContent = pet.name || (pet.summonType === PET ? 'Mascote' : 'Invocação');
    this.levelEl.textContent = `Nv ${pet.level}`;
    this.hp.setFrac(pet.hp / pet.maxHp, `${pet.hp}/${pet.maxHp}`);
    this.mp.setFrac(pet.mp / pet.maxMp, `${pet.mp}/${pet.maxMp}`);
    this.fed.setFrac(pet.fed / pet.maxFed, fedLabel(pet));
    this.fed.root.hidden = !pet.maxFed;
    const exp = expFraction(pet);
    this.exp.setFrac(exp, `Exp ${(exp * 100).toFixed(2).replace('.', ',')}%`);
    this.exp.root.hidden = pet.summonType !== PET;
    this.orderBtns.get('pickup').hidden = pet.summonType !== PET;
    this._renderBuffs(buffs);
    // appearing is automatic; a player who closed nothing sees it every time
    if (appeared) this.show();
    return this;
  }

  async _renderBuffs(effects) {
    const key = effects.map(e => `${e.skillId}:${e.level}`).join(',');
    if (key === this.buffKey) return;
    this.buffKey = key;
    const meta = await skillMeta();
    if (key !== this.buffKey) return;
    this.buffs.replaceChildren(...effects.map((e) => {
      const info = skillInfo(meta, e.skillId, e.level);
      const img = el('img', 'ar-pets-buff');
      if (info.icon) img.src = info.icon;
      img.alt = info.name;
      img.title = `${info.name} (Nv ${e.level})`;
      img.draggable = false;
      return img;
    }));
  }
}
