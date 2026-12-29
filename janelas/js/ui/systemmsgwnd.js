// SystemMsgWnd — Janela de Mensagens do Sistema (Silent Dark Edition)
// No Lineage 2 / Silent Dark, esta janela fica empilhada diretamente acima
// da janela de chat com a mesma largura retangular.
//
// Desktop (visual cliente, bloco "Chat DESKTOP" em style.css): mesmo visual do
// chat, opacidade padrão, faixa superior arrastável (só altura). O mobile
// mantém o estilo inline abaixo + as regras body.mobile-mode.

import { applyWndStandard } from './wnd-standard.js';
import { isMobileMode } from './mobile-layout.js';
import { attachScrollIndicator, attachTopResize } from './scroll-indicator.js';

const MIN_H = 70, MAX_H = 450;
const GAP_ABOVE_CHAT = 4;

export class SystemMsgWnd {
  constructor(parent = document.body) {
    this.parent = parent;
    this.visible = false;
    this.lines = [];
    this.maxLines = 80;

    const root = document.createElement('div');
    root.id = 'l2-systemmsgwnd';
    root.className = 'silent-dark';
    root.style.cssText = 'position:fixed;display:none;z-index:11;pointer-events:none;'
      + 'border:1px solid rgba(55,65,81,0.85);border-radius:4px;overflow:hidden;'
      + 'background:rgba(8,11,16,0.78);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);'
      + 'box-shadow:0 4px 16px rgba(0,0,0,0.6);';
    this.root = applyWndStandard(root);
    root.classList.add('brpc-wnd--bare');
    this.customHeight = null;   // altura escolhida pelo jogador (largura = a do chat)

    // Header com título da janela, grip vertical e botão de fechar
    const head = document.createElement('div');
    head.style.cssText = 'height:18px;display:flex;align-items:center;justify-content:space-between;'
      + 'padding:0 8px;background:linear-gradient(180deg,rgba(30,41,59,0.9),rgba(15,23,42,0.95));'
      + 'border-bottom:1px solid rgba(51,65,85,0.7);pointer-events:auto;user-select:none;cursor:ns-resize;';
    head.className = 'sys-head';
    head.title = 'Drag to resize';
    attachTopResize(head, {
      enabled: () => !isMobileMode(),
      getHeight: () => this.root.offsetHeight,
      setHeight: (h) => {
        this.customHeight = Math.round(Math.max(MIN_H, Math.min(MAX_H, h)));
        this.root.style.height = `${this.customHeight}px`;
        this._sync();
      },
    });

    const title = document.createElement('span');
    title.className = 'sys-title';
    title.textContent = 'System Messages';
    title.style.cssText = 'font-size:10px;font-weight:600;color:#38bdf8;letter-spacing:0.03em;pointer-events:none;';
    head.appendChild(title);

    const closeBtn = document.createElement('span');
    closeBtn.className = 'sys-close-btn';
    closeBtn.textContent = '×';
    closeBtn.title = 'Hide System Window';
    closeBtn.style.cssText = 'cursor:pointer;font-size:13px;line-height:1;color:#8a93a5;font-weight:bold;padding:0 2px;';
    closeBtn.addEventListener('mouseenter', () => { closeBtn.style.color = '#ffffff'; });
    closeBtn.addEventListener('mouseleave', () => { closeBtn.style.color = '#8a93a5'; });
    closeBtn.addEventListener('click', () => this.hide());
    head.appendChild(closeBtn);
    root.appendChild(head);

    // Container de log das mensagens de sistema
    const log = document.createElement('div');
    log.id = 'systemmsg-log';
    log.style.cssText = 'position:absolute;left:2px;right:2px;top:20px;bottom:2px;overflow-y:auto;'
      + 'pointer-events:auto;padding:2px 4px;font:11px/1.35 -apple-system, "Segoe UI", sans-serif;'
      + 'color:#cbd5e1;';
    root.appendChild(log);
    this.log = log;
    this._sync = attachScrollIndicator(root, log).sync;

    parent.appendChild(root);
  }

  addMessage(text, color = '#ffd75a') {
    const row = document.createElement('div');
    row.style.cssText = `color:${color};padding:1px 0;word-break:break-word;font-size:11px;`;
    row.textContent = text;
    this.log.appendChild(row);
    this.lines.push(row);
    if (this.lines.length > this.maxLines) {
      const old = this.lines.shift();
      old?.remove();
    }
    this.log.scrollTop = this.log.scrollHeight;
    this._sync();
  }

  // Posiciona e dimensiona o bloco retangular para casar com a janela do chat
  syncWithChat(chatRect) {
    if (!chatRect) return;
    const el = this.root;
    // altura harmônica retangular, salvo se o jogador redimensionou
    const h = this.customHeight ?? Math.round(chatRect.height * 0.85);
    el.style.width = `${chatRect.width}px`;
    el.style.height = `${h}px`;
    el.style.left = `${chatRect.left}px`;
    // Posiciona exatamente acima do topo do chat com 4px de respiro
    el.style.bottom = `${Math.round(window.innerHeight - chatRect.top + GAP_ABOVE_CHAT)}px`;
    this._sync();
  }

  show() {
    this.visible = true;
    this.root.style.display = 'block';
    this.log.scrollTop = this.log.scrollHeight;
    this.onShow?.();
    this._sync();
  }

  hide() {
    this.visible = false;
    this.root.style.display = 'none';
  }

  toggle() {
    if (this.visible) this.hide();
    else this.show();
  }
}
