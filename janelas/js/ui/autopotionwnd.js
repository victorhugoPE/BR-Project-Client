// AutoPotionWnd — janelinha "Auto Poção": uma linha por tipo (HP, MP, CP) com o
// ícone da poção, a barra dourada da porcentagem e o valor. Com HP em 50%, a
// poção de HP é usada sempre que o HP estiver em 50% ou menos (auto-potions.js).
//
// Fica fechada; abre com dois cliques (desktop) ou dois toques (mobile) num
// slot de poção da linha de consumíveis da ShortcutWnd. Fecha no ✕ ou ao
// clicar/tocar fora dela. Visual "cliente ouro" (makeClientWindow).
import { itemMeta, itemInfo } from '../gamedata.js';
import { makeClientWindow } from './kit-cliente.js';
import { WndMgr } from './wndmgr.js';
import { POTION_KINDS, AUTO_POTIONS, MIN_PCT, MAX_PCT } from '../auto-potions.js';

const WND = 'AutoPotionWnd';
const LABEL = { hp: 'HP', mp: 'MP', cp: 'CP' };
const PCT_STEP = 5;

export class AutoPotionWnd {
  /** getThreshold(kind) → %, onThreshold(kind, pct), getPotion(kind) → item
   *  da bolsa (ou null), isEnabled(kind) → bool. */
  constructor(parent = document.body, { getThreshold, onThreshold, getPotion, isEnabled } = {}) {
    this.getThreshold = getThreshold || (() => 50);
    this.onThreshold = onThreshold || (() => {});
    this.getPotion = getPotion || (() => null);
    this.isEnabled = isEnabled || (() => true);

    this.wnd = makeClientWindow({ title: 'Auto Poção', width: 220, id: 'l2-autopotionwnd' });
    this.wnd.root.__wnd = this;
    parent.appendChild(this.wnd.root);
    this.rows = {};
    for (const kind of POTION_KINDS) this.rows[kind] = this._row(kind);

    // clicar/tocar fora fecha (captura: antes de a câmera/joystick pegarem o toque)
    this._outside = (e) => {
      if (this.visible && !this.wnd.root.contains(e.target)) this.hide();
    };
    document.addEventListener('pointerdown', this._outside, true);

    this.onDefaultPosition();
    WndMgr.register(WND, this, { handle: this.wnd.bar });
    this.hide();
  }

  get root() { return this.wnd.root; }
  get visible() { return this.wnd.visible; }

  _row(kind) {
    const row = document.createElement('div');
    row.className = 'ap-row';
    row.dataset.kind = kind;
    row.innerHTML = `
      <span class="ap-icon"><img alt="" draggable="false"></span>
      <span class="ap-label">${LABEL[kind]}</span>
      <input class="ap-range" type="range" min="${MIN_PCT}" max="${MAX_PCT}" step="${PCT_STEP}">
      <span class="ap-pct"></span>`;
    const input = row.querySelector('.ap-range');
    const pct = row.querySelector('.ap-pct');
    input.addEventListener('input', () => {
      pct.textContent = `${input.value}%`;
      this._paintFill(input);
      this.onThreshold(kind, Number(input.value));
    });
    // arrastar a barra não move a janela (WndMgr) nem a câmera
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.wnd.body.appendChild(row);
    return { row, input, pct, img: row.querySelector('img') };
  }

  _paintFill(input) {
    const frac = (Number(input.value) - MIN_PCT) / (MAX_PCT - MIN_PCT);
    input.style.setProperty('--ap-fill', `${Math.round(frac * 100)}%`);
  }

  async render() {
    for (const kind of POTION_KINDS) {
      const r = this.rows[kind];
      r.input.value = String(this.getThreshold(kind));
      r.pct.textContent = `${r.input.value}%`;
      this._paintFill(r.input);
      r.row.classList.toggle('is-off', !this.isEnabled(kind));
    }
    const im = await itemMeta();
    for (const kind of POTION_KINDS) {
      const r = this.rows[kind];
      const owned = this.getPotion(kind);
      const info = itemInfo(im, owned ? owned.itemId : AUTO_POTIONS[kind][0].id);
      r.row.classList.toggle('is-empty', !owned);
      r.img.title = info.name || '';
      if (info.icon) r.img.src = info.icon;
    }
  }

  open() { this.render(); this.wnd.show(); return this; }
  show() { return this.open(); }
  hide() { this.wnd.hide(); return this; }
  toggle(force) { return (force ?? !this.visible) ? this.open() : this.hide(); }

  onDefaultPosition() {
    // perto da linha de consumíveis, acima da barra de atalhos
    this.wnd.place({ right: 120, bottom: 140 });
  }
}
