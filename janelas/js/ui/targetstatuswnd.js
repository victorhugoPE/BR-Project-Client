// TargetStatusWnd — Janela de Alvo do Jogador (Silent Dark Edition)
// Exibe Nome, HP e MP do Alvo com as cores oficiais conColor e visual Silent Dark
// (monstro atacável: só HP, como o TargetStatusWnd original).
// Visual cliente (style.css, bloco "Target (desktop e mobile)"): painel 200x50
// escuro que esmaece até transparente nas bordas, nome centralizado, × à
// direita e barra de HP com contorno dourado-oliva. No mobile só a posição e
// a escala mudam (regras body.mobile-mode).

import { Layout } from './layout.js';
import { WndMgr } from './wndmgr.js';
import { applyWndStandard } from './wnd-standard.js';
import { isMobileMode } from './mobile-layout.js';

const WND = 'TargetStatusWnd';
// Desktop: posição escolhida pelo dono (2026-12-10) — topo, com o centro a
// 64,6% da largura da tela (entre os buffs e o radar), proporcional à tela.
const DESKTOP_TOP = 9;
const DESKTOP_CENTER_X = 0.646;
// Mobile: a janela é reduzida a 0.72 (style.css); o nome compensa a redução e
// sai com os 13px do nome em cima da cabeça (dono, 2026-12-21).
const MOBILE_SCALE = 0.72;
const MOBILE_NAME_PX = 13 / MOBILE_SCALE;
const MOBILE_MAX_W = 330;        // antes da escala; cabe "Grand Olympiad Manager"

export function conColor(diff) {
  return Layout.ladder('conColor', diff);
}

export class TargetStatusWnd {
  constructor(parent = document.body, { onClose = null } = {}) {
    // mesmo modelo no desktop e no mobile (o mobile só reposiciona/escala via CSS)
    this.w = 200;
    this.h = 50;
    this.onClose = onClose;
    this.target = null;

    const root = document.createElement('div');
    root.id = 'l2-targetstatuswnd';
    root.className = 'silent-dark';
    root.style.cssText = `position:fixed;width:${this.w}px;height:${this.h}px;z-index:14;`
      + 'background:rgba(8,11,16,0.88);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);'
      + 'border:1px solid rgba(56,189,248,0.4);border-radius:6px;box-shadow:0 4px 20px rgba(0,0,0,0.8);'
      + 'display:none;user-select:none;font-family:-apple-system, "Segoe UI", sans-serif;pointer-events:auto;';
    this.root = applyWndStandard(root);

    // --- Header: Nome do Alvo + Botão X de Fechar ---------------------------
    const header = document.createElement('div');
    header.className = 'tgt-head';
    header.style.cssText = 'height:22px;display:flex;align-items:center;justify-content:space-between;'
      + 'padding:0 8px;background:linear-gradient(180deg,rgba(30,41,59,0.9),rgba(15,23,42,0.95));'
      + 'border-bottom:1px solid rgba(56,189,248,0.25);border-radius:5px 5px 0 0;position:relative;';

    this.nameEl = document.createElement('div');
    this.nameEl.className = 'tgt-name';
    this.nameEl.style.cssText = 'font-size:11px;font-weight:600;letter-spacing:0.02em;text-align:center;'
      + 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;padding:0 16px;';
    this.nameEl.textContent = '';
    header.appendChild(this.nameEl);

    const closeBtn = document.createElement('span');
    closeBtn.className = 'target-close-btn';
    closeBtn.textContent = '×';
    closeBtn.title = 'Cancel Target';
    closeBtn.style.cssText = 'position:absolute;right:6px;top:2px;cursor:pointer;font-size:14px;font-weight:bold;'
      + 'color:#94a3b8;line-height:1;padding:0 2px;';
    closeBtn.addEventListener('mouseenter', () => { closeBtn.style.color = '#f87171'; });
    closeBtn.addEventListener('mouseleave', () => { closeBtn.style.color = '#94a3b8'; });
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
      this.onClose?.();
    });
    header.appendChild(closeBtn);
    this.closeBtn = closeBtn;
    root.appendChild(header);

    // --- Body: Barra de HP e Barra de MP centralizadas ----------------------
    const body = document.createElement('div');
    body.className = 'tgt-body';
    body.style.cssText = 'padding:6px 10px;display:flex;flex-direction:column;gap:3px;';

    // HP Bar do alvo (Vermelho Carmesim clássico com texto cur/max ou percentual)
    this.hpContainer = document.createElement('div');
    this.hpContainer.className = 'tgt-hp';
    this.hpContainer.style.cssText = 'height:10px;background:rgba(15,23,42,0.85);border-radius:2px;position:relative;'
      + 'border:1px solid #991b1b;overflow:hidden;box-shadow:inset 0 1px 3px rgba(0,0,0,0.6);';
    this.hpFill = document.createElement('div');
    this.hpFill.className = 'tgt-hp-fill';
    this.hpFill.style.cssText = 'height:100%;width:0%;background:linear-gradient(90deg, #f87171, #dc2626);transition:width 0.15s ease-out;';
    this.hpContainer.appendChild(this.hpFill);
    this.hpText = document.createElement('span');
    this.hpText.className = 'tgt-hp-text';
    this.hpText.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;'
      + 'font-size:8px;font-family:monospace;font-weight:bold;color:#f8fafc;text-shadow:0 1px 2px #000;pointer-events:none;';
    this.hpText.textContent = '';
    this.hpContainer.appendChild(this.hpText);
    body.appendChild(this.hpContainer);

    // MP Bar do alvo (Azul Elétrico sutil)
    this.mpContainer = document.createElement('div');
    this.mpContainer.className = 'tgt-mp';
    this.mpContainer.style.cssText = 'height:6px;background:rgba(15,23,42,0.85);border-radius:2px;position:relative;'
      + 'border:1px solid #1d4ed8;overflow:hidden;box-shadow:inset 0 1px 3px rgba(0,0,0,0.6);';
    this.mpFill = document.createElement('div');
    this.mpFill.style.cssText = 'height:100%;width:0%;background:linear-gradient(90deg, #60a5fa, #2563eb);transition:width 0.15s ease-out;';
    this.mpContainer.appendChild(this.mpFill);
    body.appendChild(this.mpContainer);

    root.appendChild(body);
    parent.appendChild(root);

    WndMgr.register(WND, this);
    this.onDefaultPosition();
  }

  onDefaultPosition() {
    const el = this.root;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    if (!isMobileMode()) {
      const x = Math.round(window.innerWidth * DESKTOP_CENTER_X - this.w / 2);
      el.style.left = `${Math.max(8, Math.min(window.innerWidth - this.w - 8, x))}px`;
      el.style.top = `${DESKTOP_TOP}px`;
      return;
    }
    const defaultX = Math.max(20, Math.round((window.innerWidth - this.w) / 2));
    el.style.left = `${defaultX}px`;
    el.style.top = '52px';
  }

  place(o = {}) {
    const el = this.root;
    if (o.left != null) el.style.left = `${o.left}px`;
    if (o.top != null) el.style.top = `${o.top}px`;
    return this;
  }

  // noMp: attackable monster. Retail TargetStatusWnd.uc (HandleTargetUpdate)
  // shows only the HP bar for `bNpc && !bPet && bCanBeAttacked`; the MP bar
  // appears only for the player's own character and own pet.
  setTarget(id, name, { kind = 'npc', color = null, level = null, noMp = false } = {}) {
    this.target = { id, name, kind, color, level, noMp, hp: null, maxHp: null, mp: null, maxMp: null };

    // Cor exata de conColor oficial do original baseada na diferença de nível
    const nameColor = conColor(color) || '#DCDCDC';
    this.nameEl.style.color = nameColor;
    this.nameEl.textContent = name || `#${id}`;
    this._fitMobileWidth();

    this.hpFill.style.width = '0%';
    this.hpText.textContent = '';
    this.mpFill.style.width = '0%';
    if (noMp) this.mpContainer.style.display = 'none';
    this.root.style.display = 'block';
  }

  /** Mobile: a janela acompanha o nome (140..330px, antes da escala), sem
   *  encostar na barra de botões do topo. */
  _fitMobileWidth() {
    if (!isMobileMode()) { this.root.style.width = `${this.w}px`; return; }
    const ctx = (TargetStatusWnd._measure ||= document.createElement('canvas').getContext('2d'));
    ctx.font = `600 ${MOBILE_NAME_PX}px -apple-system, "Segoe UI", sans-serif`;
    const text = this.nameEl.textContent || '';
    const nameW = ctx.measureText(text).width + text.length * MOBILE_NAME_PX * 0.02;   // + letter-spacing
    const strip = document.getElementById('mobile-utility-strip-canvas')?.getBoundingClientRect();
    const room = strip?.width ? 2 * (strip.left - window.innerWidth / 2 - 4) / MOBILE_SCALE : MOBILE_MAX_W;
    const maxW = Math.max(this.w, Math.min(MOBILE_MAX_W, room));
    const w = Math.round(Math.max(140, Math.min(maxW, nameW + 70)));
    this.root.style.width = `${w}px`;
  }

  setColor(diff) {
    if (this.target) {
      this.target.color = diff;
      const nameColor = conColor(diff) || '#DCDCDC';
      this.nameEl.style.color = nameColor;
    }
  }

  updateStatus(hp, maxHp, mp, maxMp) {
    if (!this.target) return;
    Object.assign(this.target, { hp, maxHp, mp, maxMp });

    // Atualiza HP
    const curHp = Math.max(0, hp || 0);
    const totalHp = Math.max(1, maxHp || 1);
    const hpPct = Math.round((curHp / totalHp) * 100);
    this.hpFill.style.width = `${hpPct}%`;
    this.hpText.textContent = maxHp > 0 ? `${curHp} / ${totalHp}` : `${hpPct}%`;

    // Atualiza MP (nunca para monstro atacável, como no original)
    if (maxMp > 0 && !this.target.noMp) {
      const curMp = Math.max(0, mp || 0);
      const totalMp = Math.max(1, maxMp || 1);
      const mpPct = Math.round((curMp / totalMp) * 100);
      this.mpFill.style.width = `${mpPct}%`;
      this.mpContainer.style.display = 'block';
    } else {
      this.mpContainer.style.display = 'none';
    }
  }

  show() {
    this.root.style.display = 'block';
  }

  hide() {
    this.target = null;
    this.root.style.display = 'none';
  }
}
