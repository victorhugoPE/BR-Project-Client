// RaidBossInfoWnd — the player's raid boss points (ExGetBossRecord) and where the
// cursed weapons are (ExCursedWeaponList / ExCursedWeaponLocation).

import { makeClientWindow, ewRow, ewSection, ewTabs, fmtInt } from './kit-cliente.js';

const WIDTH = 300;
const HEIGHT = 380;

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

export class RaidBossInfoWnd {
  constructor(parent = document.body, { onRequest = () => {}, onMark = () => {} } = {}) {
    this.onRequest = onRequest;
    this.onMark = onMark;
    this.tab = 0;
    const win = makeClientWindow({ title: 'Chefes e armas', width: WIDTH, height: HEIGHT, id: 'l2-raidbossinfownd' });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-stadium', 'ar-stadium-wnd');
    this.tabs = ewTabs(win.body, ['Meus chefes', 'Armas amaldiçoadas'], i => { this.tab = i; if (this.tabs) this._ask(); });
    for (const p of this.tabs.panels) p.appendChild(el('p', 'ar-stadium-empty', 'Aguardando o servidor.'));
    parent.appendChild(this.root);
  }

  _ask() { this.onRequest(this.tab === 0 ? 'boss' : 'cursed'); }

  show() { this.win.show(); this._ask(); }
  hide() { this.win.hide(); }
  toggle(force) { if (force ?? !this.win.visible) this.show(); else this.hide(); }

  /** record: { rank, points, bosses: [{ name, points }] } */
  renderBosses(record) {
    const panel = this.tabs.panels[0];
    panel.replaceChildren();
    ewRow(panel, 'Posição no ranking').textContent = record.rank ? `${record.rank}º` : 'Sem posição';
    ewRow(panel, 'Pontos').textContent = fmtInt(record.points);
    ewSection(panel, 'Chefes derrotados');
    if (!record.bosses.length) panel.appendChild(el('p', 'ar-stadium-empty', 'Nenhum chefe neste período.'));
    for (const b of record.bosses) ewRow(panel, b.name).textContent = fmtInt(b.points);
  }

  /** weapons: [{ name, icon, at: null | { active, x, y, z } }] */
  renderCursed(weapons) {
    const panel = this.tabs.panels[1];
    panel.replaceChildren(...weapons.map(w => {
      const card = el('div', 'ar-stadium-card ar-stadium-weapon');
      const icon = w.icon ? el('img') : el('em', null, '?');
      if (w.icon) icon.src = w.icon;
      const text = el('div');
      const where = !w.at ? 'Fora do mundo' : w.at.active ? 'Nas mãos de um jogador' : 'Caída no chão';
      text.append(el('b', null, w.name), el('div', 'ar-stadium-dim', where));
      card.append(icon, text);
      if (w.at) {
        const mark = el('button', 'ar-stadium-btn', 'Ver no mapa');
        mark.type = 'button';
        mark.addEventListener('click', () => this.onMark(w));
        card.appendChild(mark);
      }
      return card;
    }));
    if (!weapons.length) panel.appendChild(el('p', 'ar-stadium-empty', 'Não há armas amaldiçoadas no servidor.'));
  }
}
