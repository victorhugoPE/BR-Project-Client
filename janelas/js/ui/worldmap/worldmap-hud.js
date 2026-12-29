// Mapa do mundo — chip do marcador, cartão, escala, camadas e o espaço que esses painéis
// ocupam no mapa, como métodos misturados em WorldMapWnd. `this` é a janela.

import { getMarker, setMarker, clearMarker } from '../map-marker.js';
import { typeInfo, labelText } from './worldmap-poi.js';
import { scaleBar, distM, fmtDist } from './worldmap-math.js';

const SCALE_MAX = { desktop: 140, mobile: 100 };   // largura da barra de escala
const SCALE_BOX = { side: 20, height: 40 };        // canto da escala: margem lateral e altura
const PANEL_GAP = 4;

export const hudMethods = {

_wireHud() {
  const { chip, card } = this.ui;
  chip.see.addEventListener('click', () => { const m = getMarker(); if (m) this.flyTo(m.x, m.y); });
  chip.stop.addEventListener('click', () => clearMarker());
  card.x.addEventListener('click', () => this._select(null));
  card.mark.addEventListener('click', () => {
    const p = this.selected;
    if (p) { setMarker({ x: p.x, y: p.y, name: p.role ? `${p.role} · ${p.town || p.name}` : p.name }); this._select(null); }
  });
},

_showLayers(on) {
  this.ui.pop.hidden = !on;
  this.ui.btns.layers.setAttribute('aria-expanded', String(on));
  this._panelsMoved();
},

_syncLayers() {
  for (const [id, cb] of Object.entries(this.ui.checks)) cb.checked = this.layers[id] !== false;
},

/** Troca o texto só quando mudou; outro comprimento muda a largura do painel. */
_setHudText(key, el, text) {
  const old = this._hud[key];
  if (old === text) return;
  this._hud[key] = text;
  el.textContent = text;
  if (old?.length !== text.length) this._panelsMoved();
},

_distText(p) { return this.player ? ` · ${fmtDist(distM(this.player, p))}` : ''; },

_syncChip() {
  const m = getMarker(), c = this.ui.chip;
  if (c.chip.hidden !== !m) { c.chip.hidden = !m; this._panelsMoved(); }
  if (m) this._setHudText('chip', c.txt, `${m.name || 'Marcador'}${this._distText(m)}`);
},

_select(poi) {
  this.selected = poi;
  const c = this.ui.card;
  c.card.hidden = !poi;
  if (poi) {
    c.name.textContent = labelText(poi);
    this._syncCard();
  }
  this._panelsMoved();
},

_syncCard() {
  const p = this.selected;
  if (!p) return;
  const who = p.role ? [p.name, p.town] : [typeInfo(p.type).label];
  this._setHudText('card', this.ui.card.meta, `${who.filter(Boolean).join(' · ')}${this._distText(p)}`);
},

_syncScale() {
  const s = scaleBar(this.view.ppu, this.mobile ? SCALE_MAX.mobile : SCALE_MAX.desktop);
  const key = `${s.label}|${Math.round(s.px)}`;
  if (this._hud.scale === key) return;
  this._hud.scale = key;
  this.ui.scaleBar.style.width = `${Math.round(s.px)}px`;
  this.ui.scaleLbl.textContent = s.label;
},

/** Um painel abriu, fechou ou mudou de tamanho: mede de novo no próximo desenho. */
_panelsMoved() { this._reserved = null; this._dirty = true; },

/** Retângulos em que nenhum ícone ou nome entra. Guardados: medir o DOM a cada quadro custa caro. */
_reservedAreas() {
  if (this._reserved) return this._reserved;
  const { w, h } = this.size, u = this.ui, stage = u.stage.getBoundingClientRect();
  const scaleW = (this.mobile ? SCALE_MAX.mobile : SCALE_MAX.desktop) + SCALE_BOX.side;
  const out = [{ x0: w - scaleW, y0: h - SCALE_BOX.height, x1: w, y1: h }];
  for (const el of [u.btnBox, u.chip.chip, u.card.card, u.pop]) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    out.push({ x0: r.left - stage.left - PANEL_GAP, y0: r.top - stage.top - PANEL_GAP,
      x1: r.right - stage.left + PANEL_GAP, y1: r.bottom - stage.top + PANEL_GAP });
  }
  return (this._reserved = out);
},
};
