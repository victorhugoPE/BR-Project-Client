// Mapa do mundo — busca e teclado, como métodos misturados em WorldMapWnd. `this` é a janela.

import { searchPois, typeInfo, nameText, levelText } from './worldmap-poi.js';
import { iconElement, iconOf } from './worldmap-icons.js';

const PICK_PPU = 0.014;      // zoom mínimo ao escolher um resultado
const ARROW_PX = 90;         // passo das setas do teclado

function el(tag, cls, text) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** Linha da lista: ícone do mapa, nome, nível e, à direita, a cidade ou o tipo. */
function resultRow(p, i) {
  const row = el('div', `wm-res${i === 0 ? ' is-hi' : ''}`);
  row.dataset.i = String(i);
  row.append(iconElement(iconOf(p)), el('span', 'wm-res-n', nameText(p)));
  const lv = levelText(p);
  if (lv) row.append(el('span', 'wm-res-lv', lv));
  row.append(el('span', 'wm-res-t', p.town || typeInfo(p.type).label));
  return row;
}

export const searchMethods = {

_wireSearch() {
  const u = this.ui;
  u.input.addEventListener('input', () => this._search());
  u.input.addEventListener('focus', () => this._search());
  u.clear.addEventListener('pointerdown', (e) => e.preventDefault());   // o campo não perde o foco
  u.clear.addEventListener('click', () => { this._clearSearch(); u.input.focus(); });
  u.results.addEventListener('pointerdown', (e) => e.preventDefault());
  u.results.addEventListener('click', (e) => {
    const row = e.target.closest('[data-i]');
    if (row) this._pick(this._found[+row.dataset.i]);
  });
},

_search() {
  const u = this.ui, typed = u.input.value.trim();
  this._found = searchPois(this.pois, typed);
  this._hi = 0;
  u.clear.hidden = !u.input.value;
  const rows = this._found.map(resultRow);
  if (!rows.length && typed.length > 1) rows.push(el('div', 'wm-res-none', 'Nenhum lugar encontrado'));
  u.results.replaceChildren(...rows);
  u.results.hidden = !rows.length;
},

_clearSearch() { this.ui.input.value = ''; this._search(); },

_pick(p) {
  if (!p) return;
  this._clearSearch();
  this.ui.input.blur();
  this.flyTo(p.x, p.y, Math.max(PICK_PPU, this.view.ppu));
  this._select(p);
},

_moveHi(d) {
  if (!this._found?.length) return;
  const rows = this.ui.results.children;
  rows[this._hi]?.classList.remove('is-hi');
  this._hi = (this._hi + d + rows.length) % rows.length;
  rows[this._hi].classList.add('is-hi');
  rows[this._hi].scrollIntoView({ block: 'nearest' });
},

/** Só fica com as teclas que o mapa usa; o resto (WASD, atalhos) segue para o jogo. */
_onKey(e) {
  const typing = e.target === this.ui.input;
  const mapKey = e.key === 'Escape' || e.key === '+' || e.key === '=' || e.key === '-'
    || e.key.startsWith('Arrow') || e.code === 'KeyM';
  // Enter/espaço/Tab num botão do mapa agem no botão, não no chat nem no inventário
  if (e.target.closest?.('button, label') && ['Enter', ' ', 'Tab'].includes(e.key)) { e.stopPropagation(); return; }
  if (!typing && !mapKey) return;
  e.stopPropagation();
  if (/^F\d+$/.test(e.key)) { e.preventDefault(); return; }   // F5 na busca não recarrega o jogo
  if (e.key === 'Escape') { e.preventDefault(); this._escape(typing); }
  else if (typing) this._typingKey(e);
  else if (e.code === 'KeyM') { e.preventDefault(); this.hide(); }
  else this._viewKey(e);
},

_escape(typing) {
  if (!this.ui.pop.hidden) this._showLayers(false);
  else if (typing && (this.ui.input.value || !this.ui.results.hidden)) this._clearSearch();
  else this.hide();
},

_typingKey(e) {
  if (e.key === 'Enter') this._pick(this._found?.[this._hi]);
  else if (e.key === 'ArrowDown') { e.preventDefault(); this._moveHi(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); this._moveHi(-1); }
},

_viewKey(e) {
  if (e.key === '-') { this._zoomButton(0.5); return; }
  if (!e.key.startsWith('Arrow')) { this._zoomButton(2); return; }
  e.preventDefault();
  this.follow = false;
  const dir = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  this._pan(dir[0] * ARROW_PX, dir[1] * ARROW_PX);
},
};
