// TargetAgressionWnd — Janela de Rastreamento de Agressão de Alvos (Silent Dark)
//
// Paridade canônica com TargetAgressionWnd do OptionWnd.uc da Silent Dark R2.
// Monitora monstros agressivos e jogadores hostis/PKs que estão com foco ou atacando o player.
// Atalho Mac: Cmd + K (ou Alt + K).

import { makeGlassWindow, GLASS, makeGlassButton } from './kit-silent.js';

const W = 250;
const H = 280;

export class TargetAgressionWnd {
  constructor(parent = document.body, { onSelectAggressor = () => {} } = {}) {
    this.onSelectAggressor = onSelectAggressor;
    this.aggressors = new Map(); // id -> { id, name, level, kind, distance, lastSeen }

    const win = makeGlassWindow({
      title: 'Target Aggression',
      width: W,
      height: H,
      id: 'l2-targetagressionwnd',
      closable: true,
      onClose: () => this.hide(),
    });
    this.win = win;
    this.root = win.root;

    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;padding:8px;gap:6px;box-sizing:border-box;overflow:hidden;';

    // Top alert banner
    const alertBanner = document.createElement('div');
    alertBanner.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:4px 8px;' +
      'background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.4);border-radius:4px;';
    alertBanner.innerHTML = '<span style="font-size:10px;font-weight:700;color:#f87171;">THREAT DETECTOR</span>' +
      '<span id="threat-count" style="font-size:10px;font-weight:700;color:#f87171;">0 Threats</span>';
    this.alertBanner = alertBanner;
    body.appendChild(alertBanner);

    // Aggressor list container
    const listEl = document.createElement('div');
    listEl.style.cssText = 'flex-grow:1;overflow-y:auto;display:flex;flex-direction:column;gap:4px;padding-right:2px;';
    this.listEl = listEl;
    body.appendChild(listEl);

    // Clear button
    const btnBox = document.createElement('div');
    btnBox.style.cssText = 'display:flex;justify-content:flex-end;margin-top:auto;';
    const btnClear = makeGlassButton({ label: 'Clear Targets', width: 90, height: 22 });
    btnClear.style.fontSize = '10px';
    btnClear.onclick = () => this.clear();
    btnBox.appendChild(btnClear);
    body.appendChild(btnBox);

    parent.appendChild(this.root);
    this._drawWhenOpened();
  }

  // Closed (almost always), the list is only marked: rebuilding it on every blow of every
  // attacker cost more than the blow. It is drawn when the window appears, whoever opens it.
  _drawWhenOpened() {
    this._stale = false;
    this._drawsOnOpen = typeof MutationObserver === 'function';
    if (!this._drawsOnOpen) return;
    new MutationObserver(() => { if (this._stale && this.win.visible) this._render(); })
      .observe(this.root, { attributes: true, attributeFilter: ['style'] });
  }

  addAggressor({ id, name, level = null, kind = 'npc', distance = null }) {
    this.aggressors.set(id, {
      id,
      name: name || `#${id}`,
      level,
      kind,
      distance: distance != null ? Math.round(distance) : null,
      lastSeen: performance.now(),
    });
    this._render();
  }

  removeAggressor(id) {
    if (this.aggressors.delete(id)) this._render();
  }

  clear() {
    this.aggressors.clear();
    this._render();
  }

  _render() {
    this._stale = this._drawsOnOpen && !this.win.visible;
    if (!this._stale) this._drawList();
  }

  _drawList() {
    const count = this.aggressors.size;
    const threatEl = this.alertBanner.querySelector('#threat-count');
    if (threatEl) threatEl.textContent = `${count} Threat${count === 1 ? '' : 's'}`;

    this.listEl.innerHTML = '';
    if (count === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = `font-size:10px;color:${GLASS.textDim};text-align:center;margin-top:20px;`;
      empty.textContent = 'No aggressive targets detected.';
      this.listEl.appendChild(empty);
      return;
    }

    for (const a of this.aggressors.values()) {
      const row = document.createElement('div');
      row.style.cssText = `display:flex;align-items:center;justify-content:space-between;padding:4px 6px;` +
        'background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);border-radius:3px;cursor:pointer;' +
        'transition:background 0.2s;';
      row.onmouseenter = () => { row.style.background = 'rgba(239,68,68,0.25)'; };
      row.onmouseleave = () => { row.style.background = 'rgba(239,68,68,0.1)'; };
      row.onclick = () => this.onSelectAggressor(a);

      const left = document.createElement('div');
      left.style.cssText = 'display:flex;flex-direction:column;gap:1px;overflow:hidden;';

      const name = document.createElement('span');
      name.style.cssText = 'font-size:10px;font-weight:700;color:#f87171;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      name.textContent = `${a.name}${a.level ? ` (Lv ${a.level})` : ''}`;
      left.appendChild(name);

      row.appendChild(left);

      if (a.distance != null) {
        const dist = document.createElement('span');
        dist.style.cssText = `font-size:9px;color:${GLASS.textDim};`;
        dist.textContent = `${a.distance}m`;
        row.appendChild(dist);
      }

      this.listEl.appendChild(row);
    }
  }

  show() { this.win.show(); }
  hide() { this.win.hide(); }
  toggle() { this.win.toggle(); }
}
