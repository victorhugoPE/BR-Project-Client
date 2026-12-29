// ChatFeed — resumo do chat no mobile (pedido do dono, 2026-12-12, com os
// prints de referência): TODAS as mensagens, sem fundo nem moldura, à
// esquerda logo abaixo dos ícones de buff. A janela cresce para baixo até
// pouco acima do joystick (dono, 2026-12-20), com no mínimo 3 linhas; as
// anteriores ficam guardadas e o jogador rola para cima para vê-las. As
// linhas não somem sozinhas. Com o painel do chat aberto o resumo some
// (CSS: body.chat-panel-open).

import { applyWndStandard } from './wnd-standard.js';

export const FEED_LINES = 3;     // linhas visíveis no mínimo (CSS); o JS estende até o joystick
export const FEED_KEEP = 60;     // linhas guardadas para rolar (= ChatBox.maxLines)
const GAP_PX = 4;                // espaço entre os ícones de buff e o resumo
const FALLBACK_TOP = 96;         // sem buffs nem status medidos
const STUCK_SLACK_PX = 4;        // folga de arredondamento ao checar "no fim"
const JOY_GAP_PX = 10;           // espaço livre entre o resumo e o joystick

export class ChatFeed {
  constructor(parent = document.body) {
    this.root = document.createElement('div');
    this.root.id = 'chat-feed';
    this.root.setAttribute('aria-label', 'Últimas mensagens do chat');
    // regra de ouro como a roda e a barra do topo (dono, 2026-12-20): 60%
    // parado, 100% ao tocar/rolar; sem fundo nem moldura
    applyWndStandard(this.root);
    this.root.classList.add('brpc-wnd--bare');
    parent.appendChild(this.root);
    // Rolou para cima: novas linhas não puxam a vista de volta ao fim.
    this._stuck = false;
    this.root.addEventListener('scroll', () => {
      const el = this.root;
      this._stuck = el.scrollHeight - el.scrollTop - el.clientHeight > STUCK_SLACK_PX;
    });
    // Buffs entram/saem e mudam o número de fileiras: reposiciona.
    this._watched = new WeakSet();
    this._mo = typeof MutationObserver === 'function' ? new MutationObserver(() => this.place()) : null;
    window.addEventListener('resize', () => this.place());
  }

  /** Acrescenta uma linha (registro do ChatBox) e guarda até FEED_KEEP. */
  push(row) {
    const text = row?.el?.textContent?.trim();
    if (!text) return;
    const line = document.createElement('div');
    line.className = 'cf-line';
    line.textContent = text;
    if (row.el.style.color) line.style.color = row.el.style.color;
    this.root.appendChild(line);
    while (this.root.children.length > FEED_KEEP) this.root.firstChild.remove();
    if (!this._stuck) this.root.scrollTop = this.root.scrollHeight;
    this.place();
  }

  /** Encaixa logo abaixo dos ícones de buff (ou do status, sem buffs). */
  place() {
    const anchor = this._anchorBox();
    this.root.style.left = `${Math.round(anchor ? anchor.left : 8)}px`;
    const top = Math.round(anchor ? anchor.bottom + GAP_PX : FALLBACK_TOP);
    this.root.style.top = `${top}px`;
    // altura: do topo até pouco acima do joystick (sem ele: 2/3 da tela);
    // nunca menos que as 3 linhas do CSS
    const lineH = (parseFloat(getComputedStyle(this.root).fontSize) || 12) * 1.4;
    const joy = document.getElementById('joystick-base')?.getBoundingClientRect();
    const limit = joy && joy.height > 0 ? joy.top - JOY_GAP_PX : window.innerHeight * (2 / 3);
    this.root.style.maxHeight = `${Math.round(Math.max(FEED_LINES * lineH, limit - top))}px`;
  }

  /** A janela de buffs não tem altura própria (os ícones são absolutos lá
   *  dentro), então a base é a do ícone mais baixo, não a da janela. */
  _anchorBox() {
    const buffs = this._visible('l2-abnormalwnd');
    if (buffs) {
      // a borda esquerda é a da janela: na fileira rolável do mobile os
      // ícones arrastados para fora ficam à esquerda dela
      let bottom = -Infinity;
      for (const cell of buffs.querySelectorAll('img, div')) {
        const r = cell.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        bottom = Math.max(bottom, r.bottom);
      }
      if (bottom > -Infinity) return { left: buffs.getBoundingClientRect().left, bottom };
    }
    const status = this._visible('l2-statuswnd');
    if (status) {
      const r = status.getBoundingClientRect();
      if (r.height > 0) return { left: r.left, bottom: r.bottom };
    }
    return null;
  }

  _visible(id) {
    const el = document.getElementById(id);
    if (!el) return null;
    if (this._mo && !this._watched.has(el)) {
      this._mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
      this._watched.add(el);
    }
    return getComputedStyle(el).display === 'none' ? null : el;
  }
}
