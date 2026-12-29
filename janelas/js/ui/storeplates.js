// storeplates.js — Balões Flutuantes de Lojas Pessoais (Private Store Overhead Signs)
// Renderiza a plaqueta 3D sobre a cabeça dos jogadores que abrem loja na praça (Sell / Buy / Craft).

import * as THREE from 'three';

const _screen = { x: 0, y: 0 };   // reused result: consumed immediately by update()
function projectToScreen(worldPos, camera, canvas) {
  const v = _tmp.copy(worldPos).project(camera);
  if (v.z > 1 || v.z < -1) return null;
  _screen.x = (-v.x * 0.5 + 0.5) * canvas.clientWidth;
  _screen.y = (-(v.y * 0.5) + 0.5) * canvas.clientHeight;
  return _screen;
}
const _tmp = new THREE.Vector3();

// the title is written by a player: text nodes only
function label(el, tag, color, title) {
  const mark = document.createElement('span');
  mark.style.cssText = `color:${color};margin-right:4px;`;
  mark.textContent = `[${tag}]`;
  el.replaceChildren(mark, document.createTextNode(title));
}

export class StorePlatesManager {
  constructor(parent = document.getElementById('overlays') || document.body, { onSelectStore } = {}) {
    this.parent = parent;
    this.onSelectStore = onSelectStore || (() => {});
    this.plates = new Map(); // id -> { el, title, type, getPos }
    this._v = new THREE.Vector3();
  }

  setStore(id, type, title, getPos) {
    if (!title || !type) {
      this.removeStore(id);
      return;
    }
    let p = this.plates.get(id);
    if (!p) {
      const el = document.createElement('div');
      el.className = 'store-plate';
      el.style.cssText = 'position:absolute;z-index:15;pointer-events:auto;cursor:pointer;white-space:nowrap;'
        + 'display:none;padding:2px 8px;border-radius:4px;font-size:10px;font-weight:700;'
        + 'box-shadow:0 2px 8px rgba(0,0,0,0.6);backdrop-filter:blur(3px);transform:translate(-50%, -100%);'
        + 'user-select:none;transition:transform 0.1s, border-color 0.1s;';

      el.addEventListener('mouseenter', () => {
        el.style.transform = 'translate(-50%, -105%) scale(1.05)';
      });
      el.addEventListener('mouseleave', () => {
        el.style.transform = 'translate(-50%, -100%) scale(1.0)';
      });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onSelectStore(id, type);
      });

      this.parent.appendChild(el);
      p = { el, getPos };
      this.plates.set(id, p);
    }

    p.type = type;
    p.title = title;
    p.getPos = getPos;

    const isBuy = type.includes('buy');
    const isCraft = type.includes('package') || type.includes('craft');

    // Padrão de cores Silent Dark Glass por tipo de loja
    if (isBuy) {
      p.el.style.background = 'rgba(12, 74, 96, 0.85)';
      p.el.style.border = '1px solid #38bdf8';
      p.el.style.color = '#7dd3fc';
      label(p.el, 'BUY', '#bae6fd', title);
    } else if (isCraft) {
      p.el.style.background = 'rgba(49, 46, 129, 0.85)';
      p.el.style.border = '1px solid #818cf8';
      p.el.style.color = '#c7d2fe';
      label(p.el, 'CRAFT', '#e0e7ff', title);
    } else {
      p.el.style.background = 'rgba(120, 53, 15, 0.85)';
      p.el.style.border = '1px solid #f59e0b';
      p.el.style.color = '#fde68a';
      label(p.el, 'SELL', '#fef3c7', title);
    }
  }

  removeStore(id) {
    const p = this.plates.get(id);
    if (p) {
      p.el.remove();
      this.plates.delete(id);
    }
  }

  clear() {
    for (const p of this.plates.values()) {
      p.el.remove();
    }
    this.plates.clear();
  }

  update(camera, canvas) {
    if (!this.plates.size) return;
    for (const [id, p] of this.plates) {
      const pos = p.getPos ? p.getPos() : null;
      if (!pos) {
        if (p.shown !== false) { p.el.style.display = 'none'; p.shown = false; }
        continue;
      }
      // Posiciona o balão logo acima da cabeça do avatar (offset vertical de 2.0m)
      this._v.copy(pos);
      this._v.y += 2.1;

      const screenPos = projectToScreen(this._v, camera, canvas);
      if (!screenPos) {
        if (p.shown !== false) { p.el.style.display = 'none'; p.shown = false; }
        continue;
      }

      if (p.shown !== true) { p.el.style.display = 'block'; p.shown = true; }
      if (screenPos.x !== p.sx) { p.sx = screenPos.x; p.el.style.left = `${screenPos.x}px`; }
      if (screenPos.y !== p.sy) { p.sy = screenPos.y; p.el.style.top = `${screenPos.y}px`; }
    }
  }
}
