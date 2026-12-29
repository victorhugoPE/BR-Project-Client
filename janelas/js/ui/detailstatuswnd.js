// DetailStatusWnd — Janela de Status ("Informações", padrão cliente ouro).
//
// RE-SKIN (2026-12-12): pele "cliente ouro" (kit-cliente.js), copiada do print
// de referência do dono; rótulos em português. Os dados são os mesmos.
//
// RE-SKIN (29/out): esta janela foi migrada do padrão retail (L2Window + Skin
// + rects do Interface.xdat) para o padrão "Silent Dark glass" (kit-silent.js),
// o mesmo de StatusWnd/TargetStatusWnd. A LÓGICA DE DADOS é idêntica à versão
// retail — todo número e todo rótulo continuam vindo do contrato do gateway
// (charSheet/selfStatus/clanInfo) e das tabelas mineradas (classnames.json,
// sysstring.json).
//
// FONTE CANÔNICA (DetailStatusWnd.uc, Silent Basic Interlude):
//   - barras HP/MP/CP/EXP + peso (NSTATUS_SMALLBARSIZE=85, NSTATUS_BARHEIGHT=12)
//   - atributos STR/DEX/CON/INT/WIT/MEN (com delta de henna valor(+n))
//   - combate: P.Atk/P.Def/Accuracy/Crit/AtkSpd/M.Atk/M.Def/Evasion/MoveSpd/CastSpd
//   - sociais: karma, PvP/PK, recomendações (charSheet desde 2026-12-12)
//   - SEM resistências elementais (a janela Interlude não as exibe)
//
// Assinaturas públicas preservadas para o charsheet.js/main.js: construtor
// (parent, {getSelf,getSheet,getChar,getClan}), .root, .visible, .wnd.onClose,
// toggle/show/hide/clear/render/onDefaultPosition.

import { makeClientWindow, ewSection, ewGrid, ewRow, ewPair, ewBar, ewTabs,
  fmtInt, fmtPct } from './kit-cliente.js';
import { MENU_GLYPHS, medallionSVG } from './menu-icons.js';
import { loadExpTable, expFraction } from './statuswnd.js';
import { WndMgr } from './wndmgr.js';

const WND = 'DetailStatusWnd';
const W = 256;
const H = 335;

// Stats de combate na ordem do print de referência (2 colunas, lidas por
// linha): [rótulo, campo do charSheet]. 'move' é calculado (runSpeed*speedMul).
const COMBAT = [
  ['Ataque Físico', 'pAtk'], ['Ataque Mágico', 'mAtk'],
  ['Defesa Física', 'pDef'], ['Defesa Mágica', 'mDef'],
  ['Precisão', 'accuracy'], ['Evasão', 'evasion'],
  ['Taxa de Crítico', 'critical'], ['Velocidade', 'move'],
  ['Vel. Ataque', 'pAtkSpd'], ['Vel. Conjuração', 'mAtkSpd'],
];

// Atributos básicos: [rótulo, campo].
const ATTRS = [
  ['STR', 'str'], ['DEX', 'dex'], ['CON', 'con'],
  ['INT', 'int'], ['WIT', 'wit'], ['MEN', 'men'],
];

// Saquinho de peso (ícone da barra de carga), dourado como os medalhões.
const BAG_SVG = '<svg viewBox="0 0 24 24" class="ds-bag" aria-hidden="true">'
  + '<defs><linearGradient id="ds-bag-g" x1="0" y1="0" x2="0" y2="1">'
  + '<stop offset="0" stop-color="#f1d48a"/><stop offset="1" stop-color="#9c7432"/></linearGradient></defs>'
  + '<path fill="url(#ds-bag-g)" d="M9 3h6l-1.6 3.1c3.7 1.2 6.4 4.9 6.4 9 0 3.9-3.3 5.9-7.8 5.9S4.2 19 4.2 15.1'
  + 'c0-4.1 2.7-7.8 6.4-9z"/><path fill="#3b2c12" d="M9.6 6.6h4.8v1.1H9.6z"/></svg>';

let _classNames = null;
function classNames() {
  if (!_classNames) {
    _classNames = fetch('/ui/classnames.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return _classNames;
}

/**
 * Conteúdo da página de Status (identidade, barras, Combate, Básico, Social e
 * a aba Atributos extras), montado dentro de qualquer contêiner. Usado pela
 * janela do desktop (DetailStatusWnd, layout compacto) e pela janela
 * Personagem do mobile (CharPanelWnd, layout largo em duas colunas).
 *
 * `src` traz os getters getSelf/getSheet/getChar/getClan; são lidos a cada
 * render() porque o charsheet.js os troca depois de construído.
 */
/** Dias de VIP restantes (arredonda para cima), 0 sem VIP, null se ainda não chegou.
 *  vip = {expire, now, at}: segundos do servidor + hora local em que chegou. */
export function vipDaysLeft(vip) {
  if (!vip) return null;
  if (!(vip.expire > 0)) return 0;
  const nowSec = vip.now + (Date.now() - vip.at) / 1000;
  const left = vip.expire - nowSec;
  return left > 0 ? Math.ceil(left / 86400) : 0;
}

export class StatusView {
  constructor(container, src, { wide = false } = {}) {
    this.src = src;
    this.root = container;
    container.classList.add('ds-view');
    if (wide) container.classList.add('ds-view--wide');
    this._classes = null;
    this.el = {};
    this.bars = {};
    this._build(container, wide);
    loadExpTable();
    classNames().then(c => { this._classes = c; this.onReady?.(); });
  }

  /** Quadro do retrato (antes do nome): o mobile põe ali o rosto 3D. */
  get portrait() { return this.el.portrait; }

  _build(body, wide) {
    const div = (cls, parent) => {
      const d = document.createElement('div');
      if (cls) d.className = cls;
      parent.appendChild(d);
      return d;
    };

    const buildIdentity = (parent) => {
      const id = div('ds-id', parent);
      this.el.portrait = div('ds-portrait', id);
      this.el.portrait.innerHTML = medallionSVG(MENU_GLYPHS.character);
      const txt = div('ds-idtxt', id);
      this.el.name = div('ds-name', txt);
      this.el.pledge = ewPair(div('ds-line', txt), 'Clã');
      const line = div('ds-line', txt);
      this.el.level = ewPair(line, 'Lv', 'ds-lv');
      this.el.title = ewPair(line, 'Título', 'ds-title-val');
      this.el.cls = ewPair(div('ds-line', txt), 'Classe');
    };

    // barras: HP | CP, MP | carga, SP, Exp (largura total)
    const buildBars = (parent) => {
      const bars = div('ds-bars', parent);
      const lbl = (t) => { const sp = document.createElement('span'); sp.className = 'ew-lbl'; sp.textContent = t; bars.appendChild(sp); };
      lbl('HP'); this.bars.hp = ewBar(bars, 'hp');
      lbl('CP'); this.bars.cp = ewBar(bars, 'cp');
      lbl('MP'); this.bars.mp = ewBar(bars, 'mp');
      bars.insertAdjacentHTML('beforeend', BAG_SVG);
      this.bars.load = ewBar(bars, 'load');
      this.bars.load.root.title = 'Peso';
      lbl('SP'); this.el.sp = div('ds-sp', bars);
      lbl('Exp'); this.bars.exp = ewBar(bars, 'exp');
      this.bars.exp.root.classList.add('ds-wide');
    };
    const buildCombat = (parent) => {
      ewSection(parent, 'Combate');
      const cb = ewGrid(parent, 2);
      for (const [label, key] of COMBAT) this.el['cb_' + key] = ewRow(cb, label);
    };
    const buildBasic = (parent) => {
      ewSection(parent, 'Básico');
      const at = ewGrid(parent, 3);
      for (const [label, key] of ATTRS) this.el['attr_' + key] = ewRow(at, label);
    };
    const buildSocial = (parent) => {
      ewSection(parent, 'Social');
      const so = ewGrid(parent, 2);
      this.el.so_karma = ewRow(so, 'Karma');
      this.el.so_pk = ewRow(so, 'PvP/PK');
      this.el.so_recHave = ewRow(so, 'Avaliações');
      this.el.so_recLeft = ewRow(so, 'Rec. Restante');
    };

    if (wide) { this._buildWide(body, div); return; }
    buildIdentity(body);
    const { panels } = ewTabs(body, ['Resumo', 'Atributos extras']);
    const [sum, extra] = panels;
    buildBars(sum); buildCombat(sum); buildBasic(sum); buildSocial(sum);

    // --- atributos extras: o que o servidor manda além do resumo ---
    ewSection(extra, 'Carga');
    const ld = ewGrid(extra, 2);
    this.el.ex_cur = ewRow(ld, 'Peso atual');
    this.el.ex_max = ewRow(ld, 'Peso máximo');
    ewSection(extra, 'Movimento');
    const mv = ewGrid(extra, 2);
    this.el.ex_run = ewRow(mv, 'Corrida');
    this.el.ex_walk = ewRow(mv, 'Caminhada');
    ewSection(extra, 'Outros');
    const ot = ewGrid(extra, 2);
    this.el.ex_cryst = ewRow(ot, 'Cristalizar');
  }

  /**
   * Layout largo (janela Personagem do mobile): três colunas de cartões —
   * herói (rosto grande, nome, classe, nível, clã, título) | Vitais e
   * Atributos | Combate e Social. Mesmos campos de render().
   */
  _buildWide(body, div) {
    const card = (parent, title) => {
      const c = div('cp-card', parent);
      if (title) c.appendChild(Object.assign(document.createElement('div'), { className: 'cp-card-h', textContent: title }));
      return c;
    };
    const grid = div('ds-pro', body);

    // --- herói ---
    const hero = card(grid, null);
    hero.classList.add('ds-hero');
    this.el.portrait = div('ds-portrait', hero);
    this.el.portrait.innerHTML = medallionSVG(MENU_GLYPHS.character);
    this.el.name = div('ds-name', hero);
    this.el.cls = div('ds-cls', hero);
    const lvl = div('ds-lvrow', hero);
    const badge = div('ds-lvbadge', lvl);
    this.el.level = document.createElement('i');
    badge.appendChild(this.el.level);
    lvl.appendChild(Object.assign(document.createElement('span'), { className: 'ew-lbl', textContent: 'Nível' }));
    const facts = div('ds-facts', hero);
    this.el.pledge = ewRow(facts, 'Clã');
    this.el.title = ewRow(facts, 'Título');
    this.el.title.classList.add('ds-title-val');
    this.el.vip = ewRow(facts, 'VIP');
    this.el.vip.classList.add('ds-vip-val');

    // --- vitais + atributos ---
    const mid = div('ds-stack', grid);
    const vit = card(mid, 'Vitais');
    const bars = div('ds-vbars', vit);
    const barRow = (label, kind) => {
      bars.appendChild(Object.assign(document.createElement('span'), { className: 'ew-lbl', textContent: label }));
      return ewBar(bars, kind);
    };
    this.bars.hp = barRow('HP', 'hp');
    this.bars.mp = barRow('MP', 'mp');
    this.bars.cp = barRow('CP', 'cp');
    this.bars.exp = barRow('Exp', 'exp');
    bars.insertAdjacentHTML('beforeend', BAG_SVG);
    this.bars.load = ewBar(bars, 'load');
    this.bars.load.root.title = 'Peso';
    const vfoot = ewGrid(vit, 2, 'ds-vfoot');
    this.el.sp = ewRow(vfoot, 'SP');
    const carga = ewRow(vfoot, 'Carga');
    carga.textContent = '';
    this.el.ex_cur = document.createElement('span');
    this.el.ex_max = document.createElement('span');
    carga.append(this.el.ex_cur, '/', this.el.ex_max);

    const at = card(mid, 'Atributos');
    const tiles = div('ds-tiles', at);
    for (const [label, key] of ATTRS) {
      const t = div('ds-tile', tiles);
      t.appendChild(Object.assign(document.createElement('span'), { textContent: label }));
      this.el['attr_' + key] = document.createElement('b');
      t.appendChild(this.el['attr_' + key]);
    }

    // --- combate + social ---
    const right = div('ds-stack', grid);
    const cb = card(right, 'Combate');
    const cbg = ewGrid(cb, 1, 'ds-cb');
    for (const [label, key] of COMBAT) this.el['cb_' + key] = ewRow(cbg, label);
    const so = card(right, 'Social');
    const sog = ewGrid(so, 2);
    this.el.so_karma = ewRow(sog, 'Karma');
    this.el.so_pk = ewRow(sog, 'PvP/PK');
    this.el.so_recHave = ewRow(sog, 'Avaliações');
    this.el.so_recLeft = ewRow(sog, 'Rec. Restante');
  }

  render() {
    const src = this.src;
    const s = src.getSheet?.() || {};
    const self = src.getSelf?.() || {};
    const chr = src.getChar?.() || {};
    const clan = src.getClan?.() || null;

    // --- identidade ---
    this.el.name.textContent = chr.name || self.name || '';
    const classId = chr.classId ?? self.classId ?? s.classId;
    const cls = this._classes && classId != null
      ? (this._classes.classes[String(classId)] || {}).name : null;
    this.el.cls.textContent = cls || '-';
    this.el.level.textContent = self.level != null ? String(self.level) : '-';
    const inClan = !!(clan && clan.id && clan.name);
    this.el.pledge.textContent = inClan ? clan.name : 'Sem Clã';
    const title = s.title ?? chr.title ?? '';
    this.el.title.textContent = title || 'Nenhum';
    if (this.el.vip) {
      const days = vipDaysLeft(src.getVip?.());
      this.el.vip.textContent = days == null ? '…' : days > 0 ? `Ativo · ${days} ${days === 1 ? 'dia' : 'dias'}` : 'Não';
      this.el.vip.classList.toggle('is-on', days > 0);
    }

    // --- barras ---
    const frac = (v, m) => (m ? (v ?? 0) / m : 0);
    const pair = (v, m) => (m != null ? `${fmtInt(v ?? 0)}/${fmtInt(m)}` : '');
    this.bars.hp.setFrac(frac(self.hp, self.maxHp), pair(self.hp, self.maxHp));
    this.bars.mp.setFrac(frac(self.mp, self.maxMp), pair(self.mp, self.maxMp));
    this.bars.cp.setFrac(frac(self.cp, self.maxCp), pair(self.cp, self.maxCp));

    const wfrac = s.maxLoad ? (s.curLoad || 0) / s.maxLoad : null;
    this.bars.load.setFrac(wfrac ?? 0, wfrac != null ? fmtPct(wfrac) : '');

    const ef = expFraction(self.exp, self.level);
    const e = ef != null ? ef : (self.exp > 0 && self.exp < 1 ? self.exp : null);
    this.bars.exp.setFrac(e ?? 0, e != null ? fmtPct(e) : '');

    this.el.sp.textContent = fmtInt(self.sp);

    // --- combate ---
    for (const [, key] of COMBAT) {
      const v = key === 'move'
        ? (s.runSpeed != null ? s.runSpeed * (s.speedMul ?? 1) : null)
        : s[key];
      this.el['cb_' + key].textContent = fmtInt(v);
    }

    // --- atributos (com delta de henna, se o charSheet trouxer) ---
    for (const [, key] of ATTRS) {
      const base = s[key];
      const delta = s[key + 'Add'] ?? s[key + 'Delta'];
      let txt = base != null ? String(base) : '-';
      if (base != null && delta) txt += ` (+${delta})`;
      this.el['attr_' + key].textContent = txt;
    }

    // --- social ---
    this.el.so_karma.textContent = fmtInt(s.karma);
    this.el.so_pk.textContent = (s.pvpCount != null || s.pkCount != null)
      ? `${s.pvpCount ?? 0} / ${s.pkCount ?? 0}` : '-';
    this.el.so_recHave.textContent = fmtInt(s.recHave);
    this.el.so_recLeft.textContent = fmtInt(s.recLeft);

    // --- extras ---
    this.el.ex_cur.textContent = fmtInt(s.curLoad);
    this.el.ex_max.textContent = fmtInt(s.maxLoad);
    // só no layout compacto (aba Atributos extras)
    if (this.el.ex_run) this.el.ex_run.textContent = fmtInt(s.runSpeed != null ? s.runSpeed * (s.speedMul ?? 1) : null);
    if (this.el.ex_walk) this.el.ex_walk.textContent = fmtInt(s.walkSpeed != null ? s.walkSpeed * (s.speedMul ?? 1) : null);
    if (this.el.ex_cryst) this.el.ex_cryst.textContent = s.crystallizeAbility == null ? '-' : (s.crystallizeAbility ? 'Sim' : 'Não');
  }
}

export class DetailStatusWnd {
  constructor(parent = document.body,
              { getSelf, getSheet, getChar, getClan } = {}) {
    this.getSelf = getSelf || (() => null);
    this.getSheet = getSheet || (() => null);
    this.getChar = getChar || (() => null);
    this.getClan = getClan || (() => null);

    this.wnd = makeClientWindow({ title: 'Informações', width: W, height: H, id: 'l2-detailstatuswnd' });
    this.wnd.root.__wnd = this;   // handle de verificação (como na versão retail)
    parent.appendChild(this.wnd.root);

    // `this` é a fonte dos getters: charsheet.setSources os reatribui aqui
    this.view = new StatusView(this.wnd.body, this);
    this.view.onReady = () => { if (this.visible) this.render(); };
    this.el = this.view.el;
    this.bars = this.view.bars;

    // Movimento/arrasto pelo WndMgr (cabeçalho = handle), como as demais janelas.
    WndMgr.register(WND, this, { handle: this.wnd.bar });
    this.clear();
  }

  get root() { return this.wnd.root; }
  get visible() { return this.wnd.visible; }

  render() { this.view.render(); }

  toggle(force) {
    const show = force ?? !this.visible;
    if (show) this.render();
    this.wnd.toggle(show);
    return this;
  }

  show() { this.render(); this.wnd.show(); return this; }
  hide() { this.wnd.hide(); return this; }

  onDefaultPosition() {
    this.wnd.place({ left: 5, top: 100 });   // posição default Silent Dark R2
  }

  clear() { this.hide(); }
}
