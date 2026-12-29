// StatusWnd — Janela de Status do Jogador (modelo cliente).
// Losango de nível à esquerda + barras CP / HP / MP à direita, no padrão de
// janela cliente (applyWndStandard: sombra, opacidade em repouso, ativa ao toque).

import { WndMgr } from './wndmgr.js';
import { applyWndStandard } from './wnd-standard.js';

const WND = 'StatusWnd';

let _expTable = null;
export function loadExpTable() {
  if (_expTable) return Promise.resolve(_expTable);
  return fetch('/gamedata/playerlevels.json')
    .then(r => (r.ok ? r.json() : null))
    .then(d => (_expTable = (d && d.requiredExpToLevelUp) || {}))
    .catch(() => (_expTable = {}));
}

export function expFraction(exp, level) {
  if (!_expTable || exp == null || !level) return null;
  const cur = _expTable[String(level)];
  const next = _expTable[String(level + 1)];
  if (cur == null || next == null || next <= cur) return null;
  return Math.max(0, Math.min(1, (exp - cur) / (next - cur)));
}

// Cores do modelo: preenchimento (topo → base). Valores com fonte e cor únicas (as do CP).
export const GAUGES = {
  cp: { label: 'CP', h: 12, top: '#d9822b', bottom: '#a4550f' },
  hp: { label: 'HP', h: 15, top: '#d42a24', bottom: '#8f1010' },
  mp: { label: 'MP', h: 12, top: '#2f63e0', bottom: '#183c9e' },
};
const VALUE_FONT = 10;
const MAX_COLOR = 'rgba(255,214,170,0.55)';

// Losango dourado com o nível centralizado (não rotacionado).
// Exportado: a tela de seleção de personagem reutiliza o mesmo visual.
export function createLevelBadge(level) {
  const box = document.createElement('div');
  box.style.cssText = 'position:relative;width:44px;height:44px;flex:none;'
    + 'display:flex;align-items:center;justify-content:center;';

  const diamond = document.createElement('div');
  diamond.style.cssText = 'position:absolute;left:50%;top:50%;width:30px;height:30px;'
    + 'transform:translate(-50%,-50%) rotate(45deg);'
    + 'background:radial-gradient(circle at 50% 40%,#2a2c31,#0d0e11 75%);'
    + 'border:1px solid #c9a55a;'
    + 'box-shadow:inset 0 0 0 2px #0d0e11,inset 0 0 0 3px rgba(201,165,90,0.6),0 2px 6px rgba(0,0,0,0.7);';
  box.appendChild(diamond);

  const label = document.createElement('span');
  label.style.cssText = 'position:relative;z-index:1;color:#f5f1e6;'
    + 'font:600 15px/1 Georgia,"Times New Roman",serif;text-shadow:0 1px 2px #000;';
  label.textContent = String(level);
  box.appendChild(label);
  return { box, label };
}

// Uma barra (CP/HP/MP) no padrão da StatusWnd. Exportada junto com setGauge.
export function createGauge(spec) {
  const container = document.createElement('div');
  container.style.cssText = `height:${spec.h}px;position:relative;overflow:hidden;border-radius:2px;`
    + 'background:#07080a;border:1px solid #000;'
    + 'box-shadow:0 0 0 1px rgba(255,255,255,0.06),inset 0 1px 2px rgba(0,0,0,0.8),0 2px 5px rgba(0,0,0,0.6);';

  const fill = document.createElement('div');
  fill.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:0%;'
    + `background:linear-gradient(180deg,${spec.top},${spec.bottom});`
    + 'box-shadow:inset 0 1px 0 rgba(255,255,255,0.22);transition:width 0.15s ease-out;';
  container.appendChild(fill);

  // Rótulo (CP/HP/MP) no início da barra; mesma coluna nas três barras.
  const name = document.createElement('span');
  name.style.cssText = 'position:absolute;left:5px;top:0;bottom:0;display:flex;align-items:center;'
    + `font-size:${VALUE_FONT}px;font-weight:700;line-height:1;color:#fff;letter-spacing:0.04em;`
    + 'text-shadow:0 1px 2px #000,0 0 2px #000;pointer-events:none;';
  name.textContent = spec.label;
  container.appendChild(name);

  const text = document.createElement('span');
  text.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;'
    + `font-size:${VALUE_FONT}px;font-weight:700;line-height:1;color:#fff;`
    + 'text-shadow:0 1px 2px #000,0 0 2px #000;pointer-events:none;letter-spacing:0.02em;';
  const cur = document.createElement('span');
  const max = document.createElement('span');
  max.style.color = MAX_COLOR;
  text.append(cur, max);
  container.appendChild(text);

  return { container, fill, cur, max };
}

export function setGauge(bar, cur, max) {
  const safeMax = Math.max(1, max || 0);
  const safeCur = Math.max(0, Math.min(safeMax, cur || 0));
  bar.fill.style.width = `${(safeCur / safeMax) * 100}%`;
  bar.cur.textContent = String(safeCur);
  bar.max.textContent = max > 0 ? `/${safeMax}` : '';
}

export class StatusWnd {
  constructor(parent = document.body) {
    this.parent = parent;
    this.w = 236;
    this.level = 1;
    this.name = '';
    this.selfClickFn = null;
    this.stats = { cp: 0, maxCp: 0, hp: 0, maxHp: 0, mp: 0, maxMp: 0, exp: 0 };

    this._build();
    WndMgr.register(WND, this);
    this.onDefaultPosition();
  }

  _build() {
    const root = document.createElement('div');
    root.id = 'l2-statuswnd';
    root.style.cssText = `position:fixed;width:${this.w}px;z-index:13;display:none;`
      + 'padding:5px 6px 5px 4px;user-select:none;overflow:visible;'
      + 'font-family:-apple-system,"Segoe UI",sans-serif;';
    this.root = applyWndStandard(root);
    root.classList.add('brpc-wnd--bare'); // HUD sem painel de fundo: só losango + barras

    root.addEventListener('click', () => this.selfClickFn?.());

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;';

    row.appendChild(this._buildLevelBadge());

    const gauges = document.createElement('div');
    gauges.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;';
    this.bars = {};
    for (const key of ['cp', 'hp', 'mp']) {
      this.bars[key] = this._createGauge(GAUGES[key]);
      gauges.appendChild(this.bars[key].container);
    }
    row.appendChild(gauges);

    root.appendChild(row);
    this.parent.appendChild(root);
  }

  _buildLevelBadge() {
    const badge = createLevelBadge(this.level);
    this.levelBadge = badge.label;
    return badge.box;
  }

  _createGauge(spec) {
    return createGauge(spec);
  }

  onSelfTargetClick(fn) {
    this.selfClickFn = fn;
  }

  onDefaultPosition() {
    const el = this.root;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.style.left = '16px';
    el.style.top = '16px';
  }

  place(o = {}) {
    const el = this.root;
    if (o.left != null) el.style.left = `${o.left}px`;
    if (o.top != null) el.style.top = `${o.top}px`;
    return this;
  }

  setName(name) {
    if (name) this.name = name;
  }

  update(msg) {
    if (!msg) return;
    if (msg.name) this.setName(msg.name);
    if (msg.level != null && msg.level > 0) {
      this.level = msg.level;
      this.levelBadge.textContent = String(msg.level);
    }
    for (const key of ['cp', 'hp', 'mp']) {
      const maxKey = `max${key[0].toUpperCase()}${key.slice(1)}`;
      const cur = msg[key] != null ? msg[key] : this.stats[key];
      const max = msg[maxKey] != null ? msg[maxKey] : this.stats[maxKey];
      this.stats = { ...this.stats, [key]: cur, [maxKey]: max };
      this._updateGauge(this.bars[key], cur, max);
    }
    if (msg.exp != null) this.stats = { ...this.stats, exp: msg.exp };
  }

  _updateGauge(bar, cur, max) {
    setGauge(bar, cur, max);
  }

  show() {
    this.root.style.display = 'block';
  }

  hide() {
    this.root.style.display = 'none';
  }

  clear() {
    this.stats = { cp: 0, maxCp: 0, hp: 0, maxHp: 0, mp: 0, maxMp: 0, exp: 0 };
    this.update(this.stats);
  }
}
