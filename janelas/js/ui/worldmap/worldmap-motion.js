// Mapa do mundo — movimento da vista (arrastar, zoom, voo, inércia) como métodos
// misturados em WorldMapWnd. `this` é a janela: view, goal, size, dpr, pyr, follow.

import { clampPpu, clampCentre, screenToWorld, worldToScreen, OPEN_PPU } from './worldmap-math.js';
import { pickHit } from './worldmap-labels.js';
import { setMarker } from '../map-marker.js';

const NEAR_PLAYER_PX = 60;       // roda perto do jogador continua centrada nele
// folga em volta do ícone e do nome: dedo erra mais que mouse
const HIT_PAD = { mouse: { iconPad: 4, labelPad: 2 }, touch: { iconPad: 8, labelPad: 6 } };

export const motionMethods = {
// ---------- movimento da vista ----------

stopMotion() { this._fling = null; this.goal = null; },

_setGoal(g) {
  if (!this.pyr) return;
  const ppu = clampPpu(this.pyr, g.ppu ?? this.view.ppu, this.size.w, this.size.h, this.dpr);
  if (g.anchor) this.goal = { ppu, anchor: g.anchor };
  else {
    const c = clampCentre(this.pyr, g.cx, g.cy, ppu, this.size.w, this.size.h);
    this.goal = { ppu, cx: c.cx, cy: c.cy };
  }
  this._dirty = true;
},

flyTo(x, y, ppu = Math.max(this.view.ppu, OPEN_PPU)) {
  this.follow = false;
  this._fling = null;
  this._setGoal({ cx: x, cy: y, ppu });
},

centerOnPlayer() {
  if (!this.player) return;
  this.follow = true;
  this._fling = null;
  this._setGoal({ cx: this.player.x, cy: this.player.y, ppu: this.view.ppu });
},

_zoomAt(f, sx, sy) {
  if (!this.pyr) return;
  const base = this.goal?.anchor ? this.goal.ppu : this.view.ppu;
  this._setGoal({ ppu: base * f, anchor: { sx, sy, w: this.size.w, h: this.size.h } });
},

_zoomButton(f) { this._zoomAt(f, this.size.w / 2, this.size.h / 2); },

/** Roda: no lugar do cursor. Só perto do jogador, com o seguimento ligado, o centro continua nele. */
_wheelZoom(f, sx, sy) {
  if (this.follow && this.player) {
    const p = worldToScreen(this.view, this.size, this.player.x, this.player.y);
    if (Math.hypot(p.x - sx, p.y - sy) > NEAR_PLAYER_PX) this.follow = false;
  }
  if (this.follow) this._zoomButton(f); else this._zoomAt(f, sx, sy);
},

_pan(dx, dy) {
  const v = this.view;
  v.cx -= dx / v.ppu; v.cy -= dy / v.ppu;
  this._clampView();
  this._dirty = true;
},

_zoomNow(f, sx, sy) {
  const v = this.view, old = v.ppu;
  v.ppu = clampPpu(this.pyr, old * f, this.size.w, this.size.h, this.dpr);
  v.cx += (sx - this.size.w / 2) * (1 / old - 1 / v.ppu);
  v.cy += (sy - this.size.h / 2) * (1 / old - 1 / v.ppu);
  this._clampView();
  this._dirty = true;
},

_inputHandlers() {
  return {
    stopMotion: () => this.stopMotion(),
    dragStart: () => { this.follow = false; },
    pan: (dx, dy) => this.pyr && this._pan(dx, dy),
    fling: (vx, vy) => { if (Math.hypot(vx, vy) > 0.05) this._fling = { vx, vy }; },
    pinch: (f, sx, sy, dx, dy) => {
      if (!this.pyr) return;
      this.follow = false;
      this._zoomNow(f, sx, sy);
      this._pan(dx, dy);
    },
    wheel: (f, sx, sy) => this._wheelZoom(f, sx, sy),
    doubleTap: (sx, sy) => { this.follow = false; this._setGoal({ ppu: this.view.ppu * 2.2, anchor: { sx, sy, w: this.size.w, h: this.size.h } }); },
    tap: (sx, sy) => this._tap(sx, sy),
    hover: (sx, sy) => { this._mouse = sx == null ? null : { x: sx, y: sy }; this._syncHover(); },
  };
},

_hitAt(sx, sy) { return pickHit(this.hits, sx, sy, this.mobile ? HIT_PAD.touch : HIT_PAD.mouse); },

/** Ponto sob o mouse: mão de clique e nome. Repetido a cada desenho, pois o mapa anda sob o mouse parado. */
_syncHover() {
  const poi = this._mouse ? this._hitAt(this._mouse.x, this._mouse.y) : null;
  if (poi === this.hover) return;
  this.hover = poi;
  this.ui.canvas.classList.toggle('is-point', !!poi);
  this._dirty = true;
},

/** Toque: num ponto abre o cartão; fora, fecha o cartão aberto; sem cartão, põe o marcador. */
_tap(sx, sy) {
  if (!this.pyr) return;
  if (this._dismissed) { this._dismissed = false; return; }   // o toque só fechou um menu
  const poi = this._hitAt(sx, sy);
  if (poi || this.selected) { this._select(poi); return; }
  const w = screenToWorld(this.view, this.size, sx, sy);
  setMarker({ x: Math.round(w.x), y: Math.round(w.y), name: '' });
},
};
