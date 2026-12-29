// ClanWnd — Janela de Clã: lista de membros e, em abas, guerras, aliança,
// cargos, unidades, habilidades e brasão (ui/clantabs.js).
//
// A lista guarda o contrato da ClanWnd.uc: info do clã (nome, líder, nível,
// "(online/total)"), cor própria (self branco, outros cinza), sair desabilitado
// para o líder (uc:879), convidar armado só em alvo jogador, expulsar só com
// permissão, nunca a si ou ao líder. A página Clã do celular
// (charpanel-pages.js) lê daqui os dados e as ações.

import { makeGlassWindow, makeGlassButton, GLASS } from './kit-silent.js';
import { renderTabs, renderOwnTitle, renderPane } from './clantabs.js';

const W = 340;
const H = 440;

const COLOR_NAME = '#aaaaaa';   // ClanWnd.uc:1178-1180 White
const COLOR_SELF = '#ffffff';   // ClanWnd.uc:1175-1177 BrightWhite

let _classNames = null;
function classNames() {
  if (!_classNames) {
    _classNames = fetch('/ui/classnames.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return _classNames;
}

export class ClanWnd {
  constructor(parent = document.body,
              { onLeave, onInvite, onOust, onAnswer, getTarget, getSelfName, getExtra } = {}) {
    this.onLeave = onLeave || (() => {});
    this.onInvite = onInvite || (() => {});
    this.onOust = onOust || (() => {});
    this.onAnswer = onAnswer || (() => {});
    this.getTarget = getTarget || (() => null);
    this.getSelfName = getSelfName || (() => '');
    this.getExtra = getExtra || (() => null);

    this.clan = null;
    this.members = [];
    this.selected = null;
    this._classes = null;

    const win = makeGlassWindow({
      title: 'Clã', width: W, height: H, id: 'l2-clanwnd', closable: true,
    });
    this.win = win;
    this.root = win.root;

    const content = win.body;
    content.classList.add('ar-clan-extra', 'ar-clan-extra-wnd');
    this.tabsEl = document.createElement('div');
    this.tabsEl.className = 'ar-clan-extra-tabs';
    this.paneEl = document.createElement('div');
    this.paneEl.className = 'ar-clan-extra-pane';
    const body = document.createElement('div');
    body.className = 'ar-clan-extra-members';
    this.membersEl = body;
    content.append(this.tabsEl, body, this.paneEl);

    // --- bloco de info ---
    const info = document.createElement('div');
    info.style.cssText = 'display:grid;grid-template-columns:auto 1fr;gap:2px 10px;'
      + `font-size:10px;padding-bottom:6px;border-bottom:1px solid ${GLASS.borderSoft};`;
    this.nameEl = this._infoRow(info, 'Nome');
    this.masterEl = this._infoRow(info, 'Líder');
    this.agitEl = this._infoRow(info, 'Aliança');
    this.levelEl = this._infoRow(info, 'Nível');
    body.appendChild(info);

    // "(online/total)"
    this.countEl = document.createElement('div');
    this.countEl.style.cssText = `font-size:10px;color:${GLASS.textDim};`;
    body.appendChild(this.countEl);

    // --- lista de membros ---
    const list = document.createElement('div');
    list.style.cssText = `border:1px solid ${GLASS.borderSoft};border-radius:3px;`
      + 'background:rgba(12,11,9,0.5);flex:1;min-height:120px;display:flex;'
      + 'flex-direction:column;overflow:hidden;';
    // cabeçalho de colunas
    this.headerEl = document.createElement('div');
    this.headerEl.style.cssText = 'display:flex;height:18px;align-items:center;'
      + `font-size:9px;font-weight:700;color:${GLASS.accent};`
      + `border-bottom:1px solid ${GLASS.borderSoft};padding:0 4px;`;
    for (const [label, w] of [['Nome', '1fr'], ['Nv', '28px'], ['Classe', '90px'], ['', '18px']]) {
      const c = document.createElement('div');
      c.style.cssText = `width:${w === '1fr' ? 'auto' : w};`
        + (w === '1fr' ? 'flex:1;' : 'flex:none;')
        + (label === 'Nome' ? '' : 'text-align:center;');
      c.textContent = label;
      this.headerEl.appendChild(c);
    }
    list.appendChild(this.headerEl);
    this.rowsEl = document.createElement('div');
    this.rowsEl.style.cssText = 'overflow-y:auto;overflow-x:hidden;flex:1;';
    list.appendChild(this.rowsEl);
    body.appendChild(list);

    this.titleRowEl = document.createElement('div');
    body.appendChild(this.titleRowEl);

    const actions = document.createElement('div');
    actions.className = 'ar-clan-extra-actions';
    this.sheetBtn = makeGlassButton('Ficha', { onClick: () => this.getExtra()?.openSheet(this.selected, 0) });
    this.inviteBtn = makeGlassButton('Convidar alvo', {
      onClick: () => {
        const t = this.getTarget();
        if (this._inviteEnabled() && t && t.name) this.onInvite(t.name);
      },
    });
    this.leaveBtn = makeGlassButton('Sair do clã', {
      onClick: async () => {
        if (!this._leaveEnabled()) return;
        const ex = this.getExtra();
        if (!ex || await ex.confirm(`Sair do clã ${this.clan.name}?`)) this.onLeave();
      },
    });
    actions.append(this.sheetBtn, this.inviteBtn, this.leaveBtn);
    body.appendChild(actions);

    this._buildAsk(parent);

    classNames().then(c => { this._classes = c; this._render(); });

    parent.appendChild(win.root);
    this.defaultPlace = { right: 276, top: 140 };
    this._render();
  }

  _infoRow(parent, label) {
    const l = document.createElement('div');
    l.style.cssText = `color:${GLASS.textDim};`;
    l.textContent = label;
    const v = document.createElement('div');
    v.style.cssText = `color:#B09B79;font-weight:600;white-space:nowrap;`
      + 'overflow:hidden;text-overflow:ellipsis;';
    v.textContent = '';
    parent.appendChild(l);
    parent.appendChild(v);
    return v;
  }

  setClan(info) {
    this.clan = info && info.id ? info : null;
    if (!this.clan) this.selected = null;
    this._render();
    return this;
  }

  setMembers(members) {
    this.members = members || [];
    if (this.selected && !this.members.some(m => m.name === this.selected)) {
      this.selected = null;
    }
    this._render();
    return this;
  }

  _inClan() { return !!this.clan; }
  _isLeader() {
    return !!(this.clan && this.clan.leaderName
              && this.clan.leaderName === this.getSelfName());
  }
  _leaveEnabled() { return this._inClan() && !this._isLeader(); }
  _inviteEnabled() {
    if (!this._inClan()) return false;
    const t = this.getTarget();
    return !!(t && t.name && t.kind === 'player' && t.name !== this.getSelfName());
  }

  _className(classId) {
    if (classId == null || !this._classes) return '';
    const c = this._classes.classes[String(classId)];
    return c ? c.name : '';
  }

  _render() {
    const clan = this.clan;
    this.nameEl.textContent = clan ? (clan.name || '') : '';
    this.masterEl.textContent = clan ? (clan.leaderName || '') : '';
    this.agitEl.textContent = clan ? (clan.allyName || 'Nenhuma') : '';
    this.levelEl.textContent = clan && clan.level != null ? String(clan.level) : '';

    const online = this.members.filter(m => m.online || m.id > 0).length;
    this.countEl.textContent = clan ? `Online: ${online} de ${this.members.length}`
      : 'Você não faz parte de um clã.';

    // membros
    this.rowsEl.replaceChildren();
    const selfName = this.getSelfName();
    const leader = this._isLeader();
    const canDismiss = leader || !!((this.getExtra()?.state.self.privileges || 0) & 64);
    for (const m of this.members) {
      const row = document.createElement('div');
      row.dataset.member = m.name;
      row.style.cssText = 'display:flex;height:18px;align-items:center;cursor:pointer;'
        + 'font-size:10px;padding:0 4px;position:relative;'
        + (this.selected === m.name ? 'background:rgba(201,165,90,0.18);' : '');
      row.addEventListener('mouseenter', () => {
        if (this.selected !== m.name) row.style.background = 'rgba(255,255,255,0.05)';
      });
      row.addEventListener('mouseleave', () => {
        if (this.selected !== m.name) row.style.background = 'transparent';
      });
      row.addEventListener('click', () => {
        this.selected = this.selected === m.name ? null : m.name;
        this._render();
      });

      const on = m.online || m.id > 0;
      const nameColor = m.name === selfName ? COLOR_SELF : COLOR_NAME;

      const nameCell = document.createElement('div');
      nameCell.style.cssText = `flex:1;color:${nameColor};white-space:nowrap;`
        + 'overflow:hidden;text-overflow:ellipsis;'
        + (on ? '' : 'opacity:0.55;');
      nameCell.textContent = m.name || '';
      row.appendChild(nameCell);

      const lvCell = document.createElement('div');
      lvCell.style.cssText = `width:28px;flex:none;text-align:center;color:${nameColor};`
        + 'font-family:monospace;';
      lvCell.textContent = m.level != null ? String(m.level) : '';
      row.appendChild(lvCell);

      const clsCell = document.createElement('div');
      clsCell.style.cssText = `width:90px;flex:none;text-align:center;color:${GLASS.textDim};`
        + 'font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      clsCell.textContent = this._className(m.classId);
      clsCell.title = clsCell.textContent;
      row.appendChild(clsCell);

      // estado online como dot
      const stCell = document.createElement('div');
      stCell.style.cssText = 'width:18px;flex:none;display:flex;align-items:center;'
        + 'justify-content:center;';
      const dot = document.createElement('div');
      dot.style.cssText = 'width:7px;height:7px;border-radius:50%;'
        + (on ? 'background:#4ade80;box-shadow:0 0 3px #4ade80;'
              : 'background:#5a5244;');
      dot.title = on ? 'Online' : 'Offline';
      stCell.appendChild(dot);
      row.appendChild(stCell);

      // oust: líder, nunca self/líder (como PartyWnd kick)
      if (canDismiss && m.name !== selfName && m.name !== clan?.leaderName) {
        const kick = document.createElement('div');
        kick.style.cssText = 'position:absolute;right:2px;cursor:pointer;'
          + 'color:#d86a6a;font-weight:700;font-size:11px;line-height:1;';
        kick.textContent = '×';   // ×
        kick.title = `Expulsar ${m.name}`;
        kick.addEventListener('click', async (e) => {
          e.stopPropagation();
          const ex = this.getExtra();
          if (!ex || await ex.confirm(`Expulsar ${m.name} do clã?`)) this.onOust(m.name);
        });
        row.appendChild(kick);
      }

      this.rowsEl.appendChild(row);
    }

    this.sheetBtn.setEnabled(!!this.selected);
    this.inviteBtn.setEnabled(this._inviteEnabled());
    this.leaveBtn.setEnabled(this._leaveEnabled());
    this.refreshExtra();
  }

  /** Tabs, own title and the open tab, from app/clan-extra.js. */
  refreshExtra() {
    const ex = this.getExtra();
    if (!ex) return;
    renderTabs(this.tabsEl, ex, this);
    renderOwnTitle(this.titleRowEl, ex, this);
    const list = ex.tab === 'members' && !ex.state.sheet;
    this.membersEl.hidden = !list;
    this.paneEl.hidden = list;
    renderPane(this.paneEl, ex, this);
  }

  // --- prompt de convite (AUTHORED, como o partyAsk da PartyWnd) ---
  _buildAsk(parent) {
    const win = makeGlassWindow({ title: 'Clã', width: 220, height: 92, closable: false });
    win.root.id = 'l2-clanask';
    win.root.style.zIndex = '60';
    const text = document.createElement('div');
    text.style.cssText = `position:absolute;left:10px;right:10px;top:8px;`
      + `font-size:11px;color:${GLASS.text};line-height:1.35;`;
    win.body.appendChild(text);
    const row = document.createElement('div');
    row.style.cssText = 'position:absolute;bottom:8px;left:10px;right:10px;'
      + 'display:flex;gap:8px;justify-content:center;';
    const mk = (label, accept) => makeGlassButton(label, {
      width: 70,
      onClick: () => { win.hide(); this.onAnswer(accept); },
    });
    row.appendChild(mk('Aceitar', 1));
    row.appendChild(mk('Recusar', 0));
    win.body.appendChild(row);
    parent.appendChild(win.root);
    this.askWin = win;
    this.askText = text;
  }

  showAsk(from, clanName) {
    this.askText.textContent =
      `${from || '?'} convida você para o clã ${clanName || ''}.`;
    this.askWin.place({ left: window.innerWidth / 2 - 110, top: 200 });
    this.askWin.show();
  }

  refreshInvite() { this._render(); }

  place(o = {}) { this.win.place(o); return this; }
  show() { this.win.show(); return this; }
  hide() { this.win.hide(); return this; }
  get visible() { return this.win.visible; }
  toggle(force) { this.win.toggle(force); return this; }

  onDefaultPosition() {
    this.place({ left: 451, top: 190 });   // posição default Silent Dark R2
  }
}
