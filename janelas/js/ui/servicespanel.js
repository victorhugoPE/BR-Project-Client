// ServicesPanelWnd — janela "Serviços" do mobile (pedido do dono, 2026-12-12):
// mesma pegada da janela Personagem (tela cheia, abas à esquerda), com
// Teleporte / Suporte Mágico / Itens Shop. Substitui os NPCs de cidade
// 40012 (Global Gatekeeper), 40010 (Buffer) e 40013 (GM Shop), que saem do mapa.
//
// Cada aba manda no chat o comando do servidor (.gk /.buffer /.shop — servidor
// ClientServices) e desenha a página que ele responde (l2-page-view.js); cada
// toque manda o comando codificado da página. Só funciona em zona de paz
// (cidade): o gateway repassa ExSetCompassZoneCode e o servidor confere de novo.

import { renderL2Page } from './l2-page-view.js';
import { MENU_GLYPHS, medallionSVG } from './menu-icons.js';
import { applyWndStandard } from './wnd-standard.js';
import { addGoldFrame } from './kit-cliente.js';
import { activeInventory } from './inventorywnd.js';
import { renderStarterPacks, confirmPack, parsePacksStatus } from './vstore-packs.js';

// Botões que levam aos buffs premium do Buffer do servidor: "Premium" (páginas
// de categoria, mods/buffer/16.htm…) e "Special Buf" (tela principal, 0.htm);
// e o título da página que lista os buffs premium (mods/buffer/19.htm).
const PREMIUM_BUTTONS = new Set(['premium', 'special buf', 'special buff']);
const PREMIUM_PAGE = /premium/i;

export const SERVICES_TABS = Object.freeze([
  { id: 'gk', label: 'Teleporte', glyph: 'map', chat: '.gk' },
  { id: 'buffer', label: 'Suporte Mágico', glyph: 'buffs', chat: '.buffer' },
  { id: 'shop', label: 'Itens Shop', glyph: 'market', chat: '.shop' },
]);
// Loja Valliance (botão V do mobile, dono 2026-12-13): os serviços da NPC
// Tereza (40025, mods/services/40025.htm) pelo comando.vstore do servidor
// (ClientServices). Funciona em qualquer lugar; o servidor ainda bloqueia
// morto, preso, combate, olimpíada, cerco etc.
export const VSTORE_TABS = Object.freeze([
  // página 1: Starter Pack (cards nativos, vstore-packs.js); o servidor só
  // informa o que esta conta já comprou e faz a compra
  { id: 'packs', label: 'Packs', glyph: 'market', chat: '.vstore pack status', native: 'packs' },
  { id: 'vip', label: 'VIP', glyph: 'clan', chat: '.vstore tab vip' },
  { id: 'cores', label: 'Cores', glyph: 'chat', chat: '.vstore tab cores' },
  { id: 'visual', label: 'Visual', glyph: 'inventory', chat: '.vstore tab visual' },
  { id: 'personagem', label: 'Personagem', glyph: 'character', chat: '.vstore tab personagem' },
  { id: 'pk', label: 'PK / Karma', glyph: 'actions', chat: '.vstore tab pk' },
]);
const DONATE_COIN = 9300;   // moeda de todos os serviços da loja (Donate Coin)
const TIMEOUT_MS = 5000;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export class ServicesPanelWnd {
  /** Opções da Loja Valliance: id 'brpc-vstore', title, tabs VSTORE_TABS,
   *  requirePeace false, showCoins true. Sem opções: a janela Serviços. */
  constructor(parent = document.body, { sendChat, sendBypass, isOnline, id = 'brpc-servicespanel',
    title = 'Serviços', tabs = SERVICES_TABS, requirePeace = true, showCoins = false,
    sideHint = 'Disponível só nas cidades.' } = {}) {
    this.sendChat = sendChat || (() => false);
    this.sendBypass = sendBypass || (() => false);
    this.isOnline = isOnline || (() => false);
    this.tabs = tabs;
    this.title = title;
    this.requirePeace = requirePeace;
    this.peace = false;
    this.active = null;
    this.waiting = false;
    this._timer = 0;

    const root = el('div', 'cp-wnd');
    root.id = id;
    root.style.display = 'none';
    applyWndStandard(root);
    addGoldFrame(root);
    root.addEventListener('pointerdown', (e) => e.stopPropagation());

    const head = el('div', 'cp-head');
    head.appendChild(el('span', 'cp-title', title));
    if (showCoins) {
      this.coinsEl = el('span', 'cp-coins');
      head.appendChild(this.coinsEl);
    }
    const close = el('button', 'cp-close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', () => this.close());
    head.appendChild(close);

    const main = el('div', 'cp-main');
    const side = el('nav', 'cp-side');
    this.tabEls = {};
    for (const t of tabs) {
      const b = el('button', 'cp-cat');
      b.type = 'button';
      b.innerHTML = medallionSVG(MENU_GLYPHS[t.glyph]);
      b.appendChild(el('span', 'cp-cat-lbl', t.label));
      b.addEventListener('click', () => this.select(t.id, true));
      side.appendChild(b);
      this.tabEls[t.id] = b;
    }
    if (sideHint) side.appendChild(el('div', 'cp-hint cp-pad', sideHint));
    this.page = el('div', 'cp-page');
    main.append(side, this.page);
    root.append(head, main);
    parent.appendChild(root);
    this.root = root;
  }

  get visible() { return this.root.style.display !== 'none'; }

  /** zona atual (ExSetCompassZoneCode): true = zona de paz (cidade). */
  setPeace(peace) {
    this.peace = !!peace;
    if (this.requirePeace && this.visible && !this.peace) this._empty('Saiu da cidade', 'Os serviços só funcionam dentro das cidades.');
  }

  open(id = this.tabs[0].id) {
    this.root.style.display = 'flex';
    document.body.classList.add('brpc-charpanel-open');
    this.select(id, true);
    return this;
  }

  close() {
    clearTimeout(this._timer);
    this.waiting = false;
    this.active = null;
    this.root.style.display = 'none';
    document.body.classList.remove('brpc-charpanel-open');
    return this;
  }

  toggle(id = this.tabs[0].id) { return this.visible ? this.close() : this.open(id); }

  /** Loja: saldo de Donate Coin do inventário no topo. */
  _paintCoins() {
    if (!this.coinsEl) return;
    let n = 0;
    for (const it of activeInventory()?.items?.values?.() || []) if (it.itemId === DONATE_COIN) n += it.count || 0;
    this.coinsEl.textContent = `Donate Coin: ${n.toLocaleString('pt-BR')}`;
  }

  /** reload=true pede a página inicial da aba de novo ao servidor. */
  select(id, reload = false) {
    const tab = this.tabs.find(t => t.id === id) || this.tabs[0];
    this.active = tab.id;
    for (const t of this.tabs) this.tabEls[t.id].classList.toggle('is-on', t.id === tab.id);
    this._paintCoins();
    if (!this.isOnline()) return this._empty(this.title, 'Disponível com o personagem conectado.');
    if (this.requirePeace && !this.peace) return this._empty('Só nas cidades', 'Vá até uma cidade para usar Teleporte, Suporte Mágico e Itens Shop.');
    if (tab.native === 'packs') {
      // a vitrine aparece na hora; o servidor só marca o que já foi comprado
      this._renderPacks();
      if (reload) this.sendChat(tab.chat);
      return;
    }
    if (reload) { this.sendChat(tab.chat); this._wait(); }
  }

  _wait() {
    this.waiting = true;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      if (this.waiting) this._empty('Sem resposta do servidor', 'Toque na aba de novo para tentar outra vez.');
      this.waiting = false;
    }, TIMEOUT_MS);
    if (!this.page.firstChild || this.page.querySelector('.cp-empty')) this._empty('Carregando…', 'Buscando a página no servidor.');
  }

  _empty(title, hint) {
    const box = el('div', 'cp-empty');
    box.append(el('b', null, title), el('span', null, hint));
    this.page.replaceChildren(box);
  }

  /** Suporte Mágico: o botão "Premium" e os buffs da página Premium Buffer
   *  ganham o visual do botão Entrar. Pelo texto/título, não pelo bypass:
   *  o servidor pode codificar os bypasses. */
  _markPremium(title) {
    const premiumPage = PREMIUM_PAGE.test(title || '');
    for (const b of this.page.querySelectorAll('.lp-btn')) {
      if (PREMIUM_BUTTONS.has(b.textContent.trim().toLowerCase())) b.classList.add('lp-premium');
    }
    if (!premiumPage) return;
    for (const b of this.page.querySelectorAll('.lp-link')) b.classList.add('lp-premium');
  }

  /** Loja: página Starter Pack com o estado de compra desta conta. */
  _renderPacks() {
    this.page.dataset.tab = 'packs';
    renderStarterPacks(this.page, {
      bought: this._packsBought,
      onBuy: async (pack) => {
        if (!(await confirmPack(this.page, pack))) return;
        this.sendChat(`.vstore pack buy ${pack.id}`);
      },
    });
  }

  /** HTML de NPC que o servidor mandou; true se a janela consumiu. */
  consumeServerHtml(html) {
    if (!this.visible || !this.active || (this.requirePeace && !this.peace)) return false;
    const bought = this.tabs.some(t => t.native === 'packs') ? parsePacksStatus(html) : null;
    if (bought) {
      this._packsBought = bought;
      this._paintCoins();
      if (this.active === 'packs') this._renderPacks();
      return true;
    }
    clearTimeout(this._timer);
    this.waiting = false;
    this.page.dataset.tab = this.active;   // CSS por aba (Buffer mais compacto)
    this._paintCoins();
    const { title } = renderL2Page(this.page, html, {
      onAction: (command) => {
        if ((!this.requirePeace || this.peace) && this.sendBypass(command)) this._wait();
      },
    });
    if (this.active === 'buffer') this._markPremium(title);
    this.page.scrollTop = 0;
    return true;
  }
}
