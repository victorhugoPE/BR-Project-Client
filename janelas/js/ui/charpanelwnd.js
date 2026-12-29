// CharPanelWnd — janela "Personagem" do mobile (proposta aprovada pelo dono,
// 2026-12-12: doc/specs/janela-personagem-mobile/).
//
// Mesma pegada da janela de Configurações no mobile: ocupa a tela toda, com
// uma coluna à esquerda (nível, nome, classe e as abas Status / Clã / Quest /
// Macros) e a página da aba escolhida à direita. Enquanto está aberta, o HUD e
// todas as outras janelas ficam ocultos (body.brpc-charpanel-open, style.css).
//
// Páginas:
//   Status — StatusView (o mesmo conteúdo da janela de Status do desktop) em
//            duas colunas, com o rosto do personagem (CharPortrait) no quadro
//            antes do nome.
//   Clã / Quest — páginas próprias em cartões (charpanel-pages.js) que leem
//            os dados e usam as ações das janelas ClanWnd / QuestWnd.
//   Macros — a própria janela do jogo é "hospedada" na página enquanto a aba
//            está aberta (sem moldura nem título); editor de macro igual.
//            Ao trocar de aba ou fechar, ela volta ao lugar.

import { StatusView } from './detailstatuswnd.js';
import { ClanPage, QuestPage, CfgPage } from './charpanel-pages.js';
import { CharPortrait } from './char-portrait.js';

// depois de entrar no mundo, espera a cena assentar antes de montar o rosto
const PORTRAIT_WARM_DELAY_MS = 4000;
import { MENU_GLYPHS, medallionSVG } from './menu-icons.js';
import { applyWndStandard } from './wnd-standard.js';
import { addGoldFrame } from './kit-cliente.js';

export const CHAR_PANEL_TABS = Object.freeze([
  { id: 'status', label: 'Status', glyph: 'character' },
  { id: 'clan', label: 'Clã', glyph: 'clan' },
  { id: 'quest', label: 'Quest', glyph: 'quest' },
  { id: 'macros', label: 'Macros', glyph: 'macro' },
  { id: 'cfg', label: 'Cfgs do Player', glyph: 'menu' },
]);

const MACRO_SLOTS = 24;
const PAGE_REFRESH_MS = 1000;   // HP/MP/clã/quests mudam com o jogo rodando

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export class CharPanelWnd {
  /**
   * @param {HTMLElement} parent
   * @param {object} o
   *   statusSrc     {getSelf,getSheet,getChar,getClan} da página Status
   *   getWindow(id) janela do jogo hospedada por 'clan' | 'quest' | 'macros'
   *   getCharacter() personagem do jogo (modelId) para o rosto
   *   getPaperdoll() equipamento atual (charSheet.paperdoll)
   */
  constructor(parent = document.body, { statusSrc, getWindow, getCharacter, getPaperdoll,
    sendBypass, sendChat, isOnline } = {}) {
    // VIP (Premium do servidor): pedido com ".vstore vip" ao abrir a Status;
    // a resposta chega pelo pacote do Market (main.js -> setVip).
    this._vip = null;   // {expire, now, at} — expire 0 = sem VIP
    this.sendChat = sendChat || (() => false);
    this.statusSrc = { ...(statusSrc || {}), getVip: () => this._vip };
    this.getWindow = getWindow || (() => null);
    this.getCharacter = getCharacter || (() => null);
    this.getPaperdoll = getPaperdoll || (() => null);
    this.active = null;
    this.hosted = null;          // {id, win, root, parent, next}
    this._timer = 0;

    const root = el('div', 'cp-wnd');
    root.id = 'brpc-charpanel';
    root.style.display = 'none';
    applyWndStandard(root);
    addGoldFrame(root);
    // toques no painel não chegam à câmera/joystick
    root.addEventListener('pointerdown', (e) => e.stopPropagation());

    const head = el('div', 'cp-head');
    head.appendChild(el('span', 'cp-title', 'Personagem'));
    const close = el('button', 'cp-close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', () => this.close());
    head.appendChild(close);

    const main = el('div', 'cp-main');
    const side = el('nav', 'cp-side');
    const me = el('div', 'cp-me');
    const lvl = el('div', 'cp-lvl');
    this.lvlEl = el('i', null, '-');
    lvl.appendChild(this.lvlEl);
    const meTxt = el('div', 'cp-me-txt');
    this.nameEl = el('b', null, '');
    this.classEl = el('span', null, '');
    meTxt.append(this.nameEl, this.classEl);
    me.append(lvl, meTxt);
    side.appendChild(me);

    this.tabEls = {};
    this.badgeEls = {};
    for (const t of CHAR_PANEL_TABS) {
      const b = el('button', 'cp-cat');
      b.type = 'button';
      b.innerHTML = medallionSVG(MENU_GLYPHS[t.glyph]);
      b.appendChild(el('span', 'cp-cat-lbl', t.label));
      this.badgeEls[t.id] = el('small', 'cp-badge', '');
      b.appendChild(this.badgeEls[t.id]);
      b.addEventListener('click', () => this.select(t.id));
      side.appendChild(b);
      this.tabEls[t.id] = b;
    }

    const page = el('div', 'cp-page');
    this.pages = {};
    for (const t of CHAR_PANEL_TABS) {
      const pg = el('section', 'cp-pg');
      pg.hidden = true;
      page.appendChild(pg);
      this.pages[t.id] = pg;
    }

    // Status: conteúdo largo + rosto no quadro antes do nome
    this.status = new StatusView(this.pages.status, this.statusSrc, { wide: true });
    this.status.onReady = () => { if (this.active === 'status') this.status.render(); };
    this.clanPage = new ClanPage(this.pages.clan, () => this.getWindow('clan'));
    this.questPage = new QuestPage(this.pages.quest, () => this.getWindow('quest'));
    // Cfgs do Player: as opções do .menu do servidor (bypass user_cfg)
    this.cfgPage = new CfgPage(this.pages.cfg, {
      sendChat: sendChat || (() => false),
      sendBypass: sendBypass || (() => false),
      isOnline: isOnline || (() => false),
      // Trocar senha / Reparar abrem as páginas originais na janela de NPC
      onAccount: (command) => { this.close(); sendBypass?.(command); },
    });
    this.portrait = new CharPortrait();
    this.status.portrait.replaceChildren(this.portrait.canvas);
    this.status.portrait.classList.add('has-face');

    main.append(side, page);
    root.append(head, main);
    parent.appendChild(root);
    this.root = root;
  }

  get visible() { return this.root.style.display !== 'none'; }

  /** Prepara o rosto da página Status em segundo plano (a primeira montagem
   *  da réplica 3D e das texturas é lenta). Só uma vez, alguns segundos depois
   *  de entrar no mundo, para não disputar com o carregamento da cena. */
  prewarmPortrait() {
    if (this._portraitWarm) return;
    this._portraitWarm = true;
    setTimeout(() => {
      const character = this.getCharacter();
      // modelo ainda não carregado: tenta de novo na próxima ficha (charSheet)
      if (!character?.modelId) { this._portraitWarm = false; return; }
      if (!this.visible) this.portrait.refresh(character, this.getPaperdoll());
    }, PORTRAIT_WARM_DELAY_MS);
  }

  /** Abre na aba pedida ('status' | 'clan' | 'quest' | 'macros'). */
  open(id = 'status') {
    if (!this.visible) {
      this.root.style.display = 'flex';
      document.body.classList.add('brpc-charpanel-open');
    }
    this.status.render();   // também preenche nome/classe da coluna da esquerda
    this._paintSide();
    this.select(id);
    return this;
  }

  close() {
    this._unhost();
    this._stopStatus();
    this.portrait.cancel();
    this.active = null;
    this.root.style.display = 'none';
    document.body.classList.remove('brpc-charpanel-open');
    return this;
  }

  toggle(id = 'status') {
    if (this.visible && this.active === id) return this.close();
    return this.open(id);
  }

  select(id) {
    if (!this.pages[id]) id = 'status';
    if (this.active === id) return this;
    this._unhost();
    this._stopStatus();
    this.active = id;
    for (const t of CHAR_PANEL_TABS) {
      this.tabEls[t.id].classList.toggle('is-on', t.id === id);
      this.pages[t.id].hidden = t.id !== id;
    }
    if (id === 'status') this._startStatus();
    else if (id === 'macros') this._host(id);
    else if (id === 'cfg') { this.cfgPage.request(); }
    else this._startPage(id === 'clan' ? this.clanPage : this.questPage);
    this._paintSide();
    return this;
  }

  /** Resposta do servidor {t:'vip', expire, now} (segundos). */
  setVip(data) {
    this._vip = { expire: Number(data?.expire) || 0, now: Number(data?.now) || 0, at: Date.now() };
    if (this.active === 'status') this.status.render();
  }

  _startStatus() {
    this.sendChat('.vstore vip');
    this.status.render();
    this.portrait.refresh(this.getCharacter(), this.getPaperdoll());
    // HP/MP/CP mudam em combate: atualização leve enquanto a página está aberta
    this._timer = setInterval(() => this.status.render(), PAGE_REFRESH_MS);
  }

  _startPage(page) {
    page._sig = '';   // força desenhar ao entrar
    page.render();
    this._timer = setInterval(() => { page.render(); this._paintSide(); }, PAGE_REFRESH_MS);
  }

  _stopStatus() {
    clearInterval(this._timer);
    this._timer = 0;
  }

  /**
   * HTML que o servidor mandou (npcHtml). Se a aba Cfgs do Player está aberta
   * e é a página de configurações do .menu, ela é mostrada aqui e a janela de
   * NPC não abre. Devolve true quando consumiu.
   */
  consumeServerHtml(html) {
    if (!this.visible || this.active !== 'cfg') return false;
    return this.cfgPage.accept(html);
  }

  /** Coloca a janela do jogo da aba dentro da página (sem moldura). */
  _host(id) {
    const win = this.getWindow(id);
    const root = win?.root;
    if (!root) return;
    const parent = root.parentNode;
    const next = root.nextSibling;
    win.show?.();
    root.classList.add('cp-hosted');
    // janelas L2Window (Quest) têm o conteúdo em posições fixas: largura própria
    if (root.classList.contains('l2wnd')) {
      root.style.setProperty('--cp-w', root.style.width || 'auto');
      root.classList.add('cp-hosted--fixed');
    }
    this.pages[id].appendChild(root);
    this.hosted = { id, win, root, parent, next };
  }

  _unhost() {
    const h = this.hosted;
    if (!h) return;
    this.hosted = null;
    h.root.classList.remove('cp-hosted', 'cp-hosted--fixed');
    h.win.hide?.();
    if (h.parent) h.parent.insertBefore(h.root, h.next && h.next.parentNode === h.parent ? h.next : null);
  }

  _paintSide() {
    const self = this.statusSrc.getSelf?.() || {};
    const chr = this.statusSrc.getChar?.() || {};
    this.lvlEl.textContent = self.level != null ? String(self.level) : '-';
    this.nameEl.textContent = chr.name || self.name || '';
    this.classEl.textContent = this.status.el.cls?.textContent && this.status.el.cls.textContent !== '-'
      ? this.status.el.cls.textContent : '';
    const quests = this.getWindow('quest')?.quests;
    this.badgeEls.quest.textContent = quests?.length ? String(quests.length) : '';
    const macros = this.getWindow('macros')?.macros;
    this.badgeEls.macros.textContent = macros ? `${macros.length}/${MACRO_SLOTS}` : '';
  }
}
