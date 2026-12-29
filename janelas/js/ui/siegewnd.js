// SiegeWnd — SiegeInfo of a castle or clan hall: owner, next siege, attackers and
// defenders (the owner approves or refuses them) and the registration buttons.

import { makeClientWindow, ewGrid, ewRow, ewTabs } from './kit-cliente.js';
import { confirmDialog } from './confirm-dialog.js';
import { countdownText, dateText, residenceName } from './castle-math.js';

// SiegeDefenderList side
const SIDE_PENDING = 2;
const SIDES = { 1: 'Dono', 2: 'Aguardando aprovação', 3: 'Defensor' };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(label, onClick) {
  const b = el('button', 'ar-castles-btn', label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

export class SiegeWnd {
  constructor(parent = document.body, { send = () => {} } = {}) {
    this.send = send;
    this.info = null;
    this.timer = null;
    this.lists = { attackers: [], defenders: [] };

    const win = makeClientWindow({ title: 'Cerco', width: 360, id: 'l2-siegewnd', onClose: () => this._stop() });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-castles');
    win.place({ left: Math.max(0, Math.round((window.innerWidth - 360) / 2)), top: 80 });

    const grid = ewGrid(win.body, 1);
    this.owner = ewRow(grid, 'Dono');
    this.leader = ewRow(grid, 'Líder');
    this.ally = ewRow(grid, 'Aliança');
    this.date = ewRow(grid, 'Próximo cerco');
    this.left = ewRow(grid, 'Faltam');

    this.tabs = ewTabs(win.body, ['Atacantes', 'Defensores']);
    this.panes = this.tabs.panels.map((p) => {
      const pane = el('div', 'ar-castles-list');
      p.appendChild(pane);
      return pane;
    });

    const foot = el('div', 'ar-castles-foot');
    this.attack = button('Inscrever ataque', () => this._join(true, true, 'Inscrever seu clã como atacante?'));
    this.defend = button('Inscrever defesa', () => this._join(false, true, 'Pedir para seu clã defender?'));
    this.withdraw = button('Retirar inscrição', () => this._join(false, false, 'Retirar a inscrição do seu clã?'));
    foot.append(this.attack, this.defend, this.withdraw);
    win.body.appendChild(foot);
    parent.appendChild(this.root);
  }

  async _join(attacker, join, text) {
    const id = this.info?.id;
    if (!id || !await confirmDialog({ title: 'Cerco', text })) return;
    // the server answers with a new SiegeInfo, which asks for the lists again
    this.send('siegeJoin', { id, attacker, join });
  }

  _ask() {
    const { id, kind } = this.info;
    this.send('siegeAttackers', { id });
    if (kind === 'castle') this.send('siegeDefenders', { id });
  }

  open(info) {
    if (this.info?.id !== info.id) {
      this.lists = { attackers: [], defenders: [] };
      this.tabs.select(0);
    }
    this.info = info;
    // the server's clock, so a wrong clock on the player's device does not matter
    this.skew = info.now * 1000 - Date.now();
    const castle = info.kind === 'castle';
    this.win.titleEl.textContent = `Cerco: ${residenceName(info.id, info.kind)}`;
    this.owner.textContent = info.ownerName === 'NPC' ? 'Sem dono (NPC)' : info.ownerName;
    this.leader.textContent = info.ownerLeaderName || '-';
    this.ally.textContent = info.allyName || '-';
    this.date.textContent = dateText(info.siegeDate);
    this.tabs.tabs[1].hidden = !castle;
    this.attack.hidden = info.ownerLeader;
    this.defend.hidden = info.ownerLeader || !castle;
    this.withdraw.hidden = info.ownerLeader;
    this._tick();
    this._render();
    this.win.show();
    this._stop();
    this.timer = setInterval(() => (this.win.visible ? this._tick() : this._stop()), 1000);
    this._ask();
  }

  _tick() {
    this.left.textContent = countdownText(this.info.siegeDate - (Date.now() + this.skew) / 1000);
  }

  _stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  setList(which, id, clans) {
    if (id !== this.info?.id) return;
    this.lists[which] = clans;
    this._render();
  }

  _render() {
    [this.lists.attackers, this.lists.defenders].forEach((clans, tab) => {
      const pane = this.panes[tab];
      pane.replaceChildren();
      if (!clans.length) pane.appendChild(el('div', 'ar-castles-empty', 'Nenhum clã inscrito.'));
      for (const clan of clans) pane.appendChild(this._row(clan));
    });
  }

  _row(clan) {
    const row = el('div', 'ar-castles-clan');
    const text = el('div', 'ar-castles-grow');
    text.appendChild(el('div', 'ar-castles-name', clan.name));
    const details = [`Líder: ${clan.leaderName}`, clan.allyName && `Aliança: ${clan.allyName}`, SIDES[clan.side]];
    text.appendChild(el('div', 'ar-castles-sub', details.filter(Boolean).join(' · ')));
    row.appendChild(text);
    if (this.info.ownerLeader && clan.side >= SIDE_PENDING) {
      if (clan.side === SIDE_PENDING) row.appendChild(button('Aprovar', () => this._answer(clan, true)));
      row.appendChild(button('Recusar', () => this._answer(clan, false)));
    }
    return row;
  }

  async _answer(clan, approve) {
    const id = this.info.id;
    const text = `${approve ? 'Aprovar' : 'Recusar'} a defesa do clã ${clan.name}?`;
    if (await confirmDialog({ title: 'Defensores', text })) this.send('siegeConfirm', { id, clanId: clan.clanId, approve });
  }

  reset() {
    this._stop();
    this.info = null;
    this.lists = { attackers: [], defenders: [] };
    this.win.hide();
  }
}
