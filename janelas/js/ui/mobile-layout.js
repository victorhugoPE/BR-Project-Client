// MobileLayoutManager — Sistema de Grade 3x3 e Layout Dinâmico para Mobile Landscape
//
// Base: iPhone 17 landscape (874 x 402 pt).
// Zero posições absolutas fixas em CSS/JS: tudo é calculado em runtime a partir da
// tela do dispositivo e dos insets reais de safe-area (ou fallback).

/** Base do chat mobile: colada na borda inferior (respeita a área segura). */
export function mobileChatBottom(metrics) {
  return metrics.H - metrics.insets.bottom;
}
/** Altura mínima do chat mobile: abaixo disso a área de mensagens some. */
export const MOBILE_CHAT_MIN_H = 110;
/** Altura padrão do chat mobile: ~1/3 da tela útil. */
export function mobileChatInitialH(metrics) {
  return Math.max(MOBILE_CHAT_MIN_H, Math.round(metrics.utilH * 0.34));
}
/** Altura máxima do chat mobile: 60% da altura útil. */
export function mobileChatMaxH(metrics) {
  return Math.max(60, Math.round(metrics.utilH * 0.6));
}

export function isMobileMode() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  return document.body.classList.contains('mobile-mode') ||
         ('ontouchstart' in window) ||
         (window.innerWidth <= 900) ||
         (typeof location !== 'undefined' && location.search.includes('mobile=1'));
}

export class MobileLayoutManager {
  constructor({ baseW = 874, baseH = 402, debug = false } = {}) {
    this.BASE_W = baseW;
    this.BASE_H = baseH;
    this.debug = debug;
    this.metrics = null;
    this.blocks = null;
    this.debugCanvas = null;
  }

  /**
   * Extrai os insets de safe-area reais via variáveis de ambiente CSS
   * ou retorna fallback seguro.
   */
  getSafeAreaInsets() {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return { top: 0, left: 0, right: 0, bottom: 0 };
    }

    const testEl = document.createElement('div');
    testEl.style.cssText = `
      position: fixed; top: 0; left: 0; width: 0; height: 0;
      padding-top: env(safe-area-inset-top, 0px);
      padding-right: env(safe-area-inset-right, 0px);
      padding-bottom: env(safe-area-inset-bottom, 0px);
      padding-left: env(safe-area-inset-left, 0px);
      visibility: hidden; pointer-events: none;
    `;
    document.body.appendChild(testEl);
    const cs = window.getComputedStyle(testEl);
    const insets = {
      top: parseFloat(cs.paddingTop) || 0,
      right: parseFloat(cs.paddingRight) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0,
      left: parseFloat(cs.paddingLeft) || 0,
    };
    testEl.remove();

    // Fallback: se estiver em mobile landscape com tela larga e insets 0 (ex: navegador rodando sem tela cheia),
    // garante pelo menos conforto ergonômico lateral se for iPhone notch conhecido.
    return insets;
  }

  /**
   * Calcula a geometria completa da tela, safe-area e dos 9 quadrantes 3x3.
   */
  computeGeometry(W, H, customInsets = null) {
    const insets = customInsets || this.getSafeAreaInsets();

    const utilW = Math.max(100, W - insets.left - insets.right);
    const utilH = Math.max(100, H - insets.top - insets.bottom);

    // Escala u = min(W / 874, H / 402)
    const u = Math.min(W / this.BASE_W, H / this.BASE_H);
    // Margem m = round(6 + 6 * u)
    const m = Math.round(6 + 6 * u);

    // Grade 3x3: cw = larguraUtil / 3, ch = alturaUtil / 3
    const cw = Math.round(utilW / 3);
    const ch = Math.round(utilH / 3);

    const startX = insets.left;
    const startY = insets.top;

    const quadrants = {
      TL: { x: startX,          y: startY,          w: cw, h: ch },
      TC: { x: startX + cw,     y: startY,          w: cw, h: ch },
      TR: { x: startX + 2 * cw, y: startY,          w: cw, h: ch },

      ML: { x: startX,          y: startY + ch,     w: cw, h: ch },
      MC: { x: startX + cw,     y: startY + ch,     w: cw, h: ch },
      MR: { x: startX + 2 * cw, y: startY + ch,     w: cw, h: ch },

      BL: { x: startX,          y: startY + 2 * ch, w: cw, h: ch },
      BC: { x: startX + cw,     y: startY + 2 * ch, w: cw, h: ch },
      BR: { x: startX + 2 * cw, y: startY + 2 * ch, w: cw, h: ch },
    };

    this.metrics = { W, H, insets, utilW, utilH, u, m, cw, ch, quadrants };
    return this.metrics;
  }

  /**
   * Calcula as dimensões e posições de cada bloco de HUD baseado nos quadrantes.
   */
  computeBlocks(metrics = this.metrics) {
    if (!metrics) throw new Error('computeGeometry() must be called before computeBlocks()');
    const { u, m, cw, ch, quadrants } = metrics;

    // Helper de dimensionamento: valor base * u limitado pelo espaço do quadrante - 2*m
    const fit = (baseVal, maxSpace) => Math.min(Math.round(baseVal * u), Math.max(10, maxSpace - 2 * m));

    // 1. TL: StatusWindow (Lv, nome, CP/HP/MP/XP) - Max 200x84 base
    const statusW = fit(200, cw);
    const statusH = fit(84, ch);
    const status = {
      x: quadrants.TL.x + m,
      y: quadrants.TL.y + m,
      w: statusW,
      h: statusH,
    };

    // 2. TC: Janela de Alvo (Target) - Max 230x54 base, centralizada no topo
    const targetW = fit(230, cw);
    const targetH = fit(54, ch);
    const target = {
      x: quadrants.TC.x + Math.round((cw - targetW) / 2),
      y: quadrants.TC.y + m,
      w: targetW,
      h: targetH,
    };

    // 3. TR: Menu / Utility Strip (Bolsa, Mapa, Skills, Menu) - 4 botões de 44 base
    const menuBtnSize = fit(44, Math.round(cw / 4));
    const menuW = fit(44 * 4, cw);
    const menuH = menuBtnSize + m;
    const menu = {
      x: quadrants.TR.x + cw - menuW - m,
      y: quadrants.TR.y + m,
      w: menuW,
      h: menuH,
      btnSize: menuBtnSize,
    };

    // 4. MR: Superior: espaço reservado (antiga Stamina, removida) que ancora o Zoom +/-
    const staminaW = fit(120, cw);
    const staminaH = fit(32, ch / 2);
    const stamina = {
      x: quadrants.MR.x + cw - staminaW - m,
      y: quadrants.MR.y + m,
      w: staminaW,
      h: staminaH,
    };

    // 5. BL: Joystick - Diâmetro = min(130*u, 2*ch - 2*m, cw - 2*m)
    const maxJoyH = 2 * ch - 2 * m;
    const maxJoyW = cw - 2 * m;
    const joyDiameter = Math.min(Math.round(130 * u), maxJoyH, maxJoyW);
    const knobDiameter = Math.round(joyDiameter * 0.42);
    const joystick = {
      x: quadrants.BL.x + m,
      y: quadrants.BL.y + ch - joyDiameter - m,
      diameter: joyDiameter,
      knobDiameter,
    };

    // 6. BC: Chat - Base centralizada, nunca passa de cw - 2*m, altura até 92 base
    const chatW = fit(cw - 2 * m, cw);
    const chatH = fit(92, ch);
    const chat = {
      x: quadrants.BC.x + Math.round((cw - chatW) / 2),
      y: quadrants.BC.y + ch - chatH - m,
      w: chatW,
      h: chatH,
    };

    // 7. BR: Padrão L2 Revolution — 2 Órbitas Concéntricas (Zero Sobreposição)
    // Pivô: Botão ATK no canto inferior direito
    const atkSize = fit(72, cw / 2);
    const atkCenterX = quadrants.BR.x + cw - Math.round(atkSize / 2) - m;
    const atkCenterY = quadrants.BR.y + ch - Math.round(atkSize / 2) - m;

    // Teto de altura: a skill mais alta (topo) não pode subir além da metade inferior do MR
    const minTopAllowed = quadrants.MR.y + Math.round(ch / 2);
    const maxOuterRadius = Math.max(60, atkCenterY - minTopAllowed - Math.round(36 * u));

    // Órbita 1 (Interna): Satélites imediatos (TGT / ACT)
    const r1 = Math.round(Math.min(atkSize * 0.95, maxOuterRadius * 0.55));
    const innerTargetSize = Math.max(22, Math.round(atkSize * 0.52));
    const innerSlots = [
      { id: 'target', angle: 45, label: 'TGT' },
      { id: 'extra',  angle: 82, label: 'ACT' },
    ].map(s => {
      const rad = (s.angle * Math.PI) / 180;
      const cx = atkCenterX - Math.round(r1 * Math.sin(rad));
      const cy = atkCenterY - Math.round(r1 * Math.cos(rad));
      return {
        id: s.id,
        label: s.label,
        angle: s.angle,
        x: cx - Math.round(innerTargetSize / 2),
        y: cy - Math.round(innerTargetSize / 2),
        size: innerTargetSize,
      };
    });

    // Órbita 2 (Externa): 5 Skills em arco de 0° (topo) até 90° (esquerda), passo de 22.5°
    const r2 = Math.round(Math.min(atkSize * 1.70, maxOuterRadius));
    const centerDist = 2 * r2 * Math.sin((11.25 * Math.PI) / 180);
    const maxSkillByGap = Math.max(24, Math.floor(centerDist - 8));
    const skillSize = Math.min(maxSkillByGap, Math.round(atkSize * 0.58));

    const angles = [0, 22.5, 45, 67.5, 90];
    const skills = angles.map((deg, idx) => {
      const rad = (deg * Math.PI) / 180;
      const cx = atkCenterX - Math.round(r2 * Math.sin(rad));
      const cy = atkCenterY - Math.round(r2 * Math.cos(rad));
      return {
        slotIndex: idx,
        angle: deg,
        x: cx - Math.round(skillSize / 2),
        y: cy - Math.round(skillSize / 2),
        size: skillSize,
      };
    });

    const combat = {
      atkX: atkCenterX - Math.round(atkSize / 2),
      atkY: atkCenterY - Math.round(atkSize / 2),
      atkSize,
      r1,
      r2,
      innerSlots,
      skillSize,
      skills,
      skill1Top: skills[0].y,
    };

    this.blocks = { status, target, menu, stamina, joystick, chat, combat };
    return this.blocks;
  }

  /**
   * Posiciona e adapta janelas no mobile de acordo com a grade 3x3 e regras de painel.
   */
  applyWindowLayout(name, el, winObj = null) {
    if (!el || typeof window === 'undefined') return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const metrics = this.computeGeometry(W, H);
    const blocks = this.computeBlocks(metrics);

    // 1. StatusWnd (Quadrante TL)
    // Status e buffs ancoram no CANTO da tela (não no quadrante com a margem do
    // entalhe): o entalhe fica no meio da borda, e o canto continua livre —
    // assim a posição é a mesma com o celular virado para qualquer lado.
    if (name === 'StatusWnd' || el.id === 'l2-statuswnd') {
      el.style.left = `${metrics.m}px`;
      el.style.top = `${metrics.insets.top + metrics.m}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      // Mantém a largura nativa do modelo (236px); o CSS mobile só aplica escala.
      return;
    }

    // 1.1 AbnormalWnd (Buffs - logo abaixo do StatusWnd)
    if (name === 'AbnormalWnd' || el.id === 'l2-abnormalwnd') {
      // logo abaixo da altura REAL (já escalada) da janela de status
      const statusEl = document.getElementById('l2-statuswnd');
      const statusH = statusEl?.getBoundingClientRect().height || Math.round(50 * 0.68);
      el.style.left = `${metrics.m}px`;
      el.style.top = `${Math.round(metrics.insets.top + metrics.m + statusH + 4)}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      return;
    }

    // 2. TargetStatusWnd (Quadrante TC)
    if (name === 'TargetStatusWnd' || el.id === 'l2-targetstatuswnd') {
      el.style.left = `${blocks.target.x}px`;
      el.style.top = `${blocks.target.y}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.width = `${blocks.target.w}px`;
      return;
    }

    // 3. PartyWnd: é HUD, não painel. À direita do quadro do mascote (8 + 168 px),
    // abaixo do status; no centro ela cobria as janelas abertas.
    if (name === 'PartyWnd' || el.id === 'l2-partywnd') {
      el.style.left = `${metrics.m + 180}px`;
      el.style.top = `${metrics.insets.top + metrics.m + 56}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      return;
    }

    // 4. ChatWnd: posição fixa em BC; apenas a altura pode variar.
    if (name === 'ChatWnd' || el.id === 'chatwnd' || el.id === 'chat' || el.classList.contains('chat-wnd')) {
      const chatBox = el.__chatBox;
      // Começa fechado: abre pelo botão Chat da barra de cima.
      if (chatBox && !chatBox._mobileStartHidden) {
        chatBox._mobileStartHidden = true;
        chatBox.hideMobileChat();
      }
      chatBox?.feed?.place();
      if (chatBox) {
        // Altura padrão (~1/3 da tela útil) recalculada a cada layout ATÉ o
        // jogador arrastar: ao abrir o link a tela ainda pode estar em pé ou com
        // a barra de endereço mudando, e um cálculo único ficava preso errado.
        const initialHeight = mobileChatInitialH(metrics);
        chatBox.defaultMobileH = initialHeight;
        chatBox.mobileInitialized = true;
        if (!chatBox.userResizedMobile && chatBox.mobileH !== initialHeight) {
          chatBox.setMobileHeight(initialHeight);
        }
        el.style.height = `${chatBox.mobileH}px`;
        // mesmo limite que o arraste usa (setMobileHeight): sem isso a caixa
        // ficava presa no limite e abas/campo descolavam dela ao puxar
        el.style.maxHeight = `${mobileChatMaxH(metrics)}px`;
      }
      // Centralizado em X e COLADO na borda inferior: a base é fixa, então mudar
      // a altura só cresce para cima (largura nunca muda).
      const chatHeight = chatBox?.mobileH || Math.round(metrics.ch / 2);
      const chatScale = Math.max(0.75, Math.min(1, (W * 0.52) / 348));
      const chatBottom = mobileChatBottom(metrics);
      el.style.left = '50%';
      el.style.top = `${Math.round(chatBottom - chatHeight * chatScale)}px`;
      el.style.transform = 'translateX(-50%)';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.width = '348px';
      return;
    }

    // 4. Janelas de Conteúdo / Painéis (InventoryWnd, SkillWnd, OptionWnd, QuestWnd, ShopWnd, etc.)
    // Se a janela estiver em mobile e for um painel modal, centraliza na área útil respeitando safe-area
    const HUD_EXCLUSIONS = ['StatusWnd', 'TargetStatusWnd', 'ChatWnd', 'ShortcutWnd', 'AbnormalWnd'];
    if (!HUD_EXCLUSIONS.includes(name) && !el.classList.contains('mobile-fullscreen-active')) {
      const rect = el.getBoundingClientRect();
      const currentW = rect.width || parseFloat(el.style.width) || 300;
      const currentH = rect.height || parseFloat(el.style.height) || 200;

      // Se for mais larga ou mais alta que a área útil, reduz com escala u
      const maxAllowedW = metrics.utilW - 2 * metrics.m;
      const maxAllowedH = metrics.utilH - 2 * metrics.m;
      const targetW = Math.min(currentW, maxAllowedW);
      const targetH = Math.min(currentH, maxAllowedH);

      const centerX = metrics.insets.left + Math.round((metrics.utilW - targetW) / 2);
      const centerY = metrics.insets.top + Math.round((metrics.utilH - targetH) / 2);

      el.style.left = `${Math.max(metrics.insets.left + metrics.m, centerX)}px`;
      el.style.top = `${Math.max(metrics.insets.top + metrics.m, centerY)}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      if (currentW > maxAllowedW) el.style.width = `${targetW}px`;
      if (currentH > maxAllowedH) el.style.height = `${targetH}px`;
    }
  }

  /**
   * Alinha todos os elementos do HUD do jogo às caixas calculadas da grade 3x3.
   */
  applyAllMobileHUD() {
    if (typeof document === 'undefined') return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const metrics = this.computeGeometry(W, H);
    const blocks = this.computeBlocks(metrics);

    // 1. StatusWnd (TL)
    const statusEl = document.getElementById('l2-statuswnd');
    if (statusEl) this.applyWindowLayout('StatusWnd', statusEl);

    // 2. AbnormalWnd (TL)
    const abnormalEl = document.getElementById('l2-abnormalwnd');
    if (abnormalEl) this.applyWindowLayout('AbnormalWnd', abnormalEl);

    // 3. TargetStatusWnd (TC)
    const targetEl = document.getElementById('l2-targetstatuswnd');
    if (targetEl) this.applyWindowLayout('TargetStatusWnd', targetEl);


    // 5. ChatWnd (BC)
    const chatEl = document.getElementById('chat') || document.getElementById('chatwnd');
    if (chatEl) this.applyWindowLayout('ChatWnd', chatEl);

    // 6. HUD radar (92x92) no canto do TR, à esquerda do botão de tela cheia
    //    (22px + folga; sem a coluna de zoom, o mapa encosta mais na direita);
    //    a Utility Strip encosta à esquerda do radar.
    const RADAR_SIZE = 92, RIGHT_COLUMN = 26, RADAR_GAP = 6;
    const radarEl = document.getElementById('RadarWnd');
    const hasRadar = !!(radarEl && radarEl.classList.contains('radar-mobile'));
    const trRight = metrics.quadrants.TR.x + metrics.cw;
    // Fora da tela cheia o botão de expandir aparece no canto: o mapa termina
    // antes dele (nunca por cima). Em tela cheia o botão some e vale a coluna.
    const fsBtn = document.querySelector('#mobile-gamepad .mobile-fullscreen-btn');
    const fsRect = fsBtn && getComputedStyle(fsBtn).display !== 'none' ? fsBtn.getBoundingClientRect() : null;
    const radarRight = fsRect && fsRect.width > 0
      ? Math.min(trRight - RIGHT_COLUMN, fsRect.left - RADAR_GAP)
      : trRight - RIGHT_COLUMN;
    const radarLeft = radarRight - RADAR_SIZE;
    if (hasRadar) {
      radarEl.style.setProperty('left', `${radarLeft}px`, '');
      radarEl.style.setProperty('top', `${metrics.quadrants.TR.y + metrics.m}px`, '');
      radarEl.style.setProperty('right', 'auto', '');
    }
    const utilCanvas = document.getElementById('mobile-utility-strip-canvas');
    if (utilCanvas) {
      // 1 fileira de 5 medalhões (Status, Inventário, Serviços, Chat, Config),
      // cada um com 44px, como eram com 4: a proporção é 5:1 (com 4:1 os
      // medalhões ficavam achatados). Encostada no radar (sem folga extra).
      const UTIL_BUTTONS = 5;
      const UTIL_BUTTON_PX = 44;
      const utilWidth = Math.min(UTIL_BUTTONS * UTIL_BUTTON_PX, Math.max(0, metrics.cw - 2 * metrics.m));
      utilCanvas.style.setProperty('width', `${utilWidth}px`, '');
      utilCanvas.style.setProperty('height', `${Math.round(utilWidth / UTIL_BUTTONS)}px`, '');
      const utilLeft = hasRadar
        ? Math.max(0, radarLeft - RADAR_GAP - utilWidth)
        : metrics.quadrants.TR.x + Math.round((metrics.cw - utilWidth) / 2);
      utilCanvas.style.setProperty('left', `${utilLeft}px`, '');
      utilCanvas.style.setProperty('top', `${metrics.quadrants.TR.y + metrics.m}px`, '');
      utilCanvas.style.setProperty('right', 'auto', '');
      utilCanvas.style.setProperty('bottom', 'auto', '');
    }
  }

  /**
   * Ativa ou desativa o Modo Debug Visual
   * Desenha a grade 3x3, os códigos dos quadrantes, o limite da Skill 1 e os dados de escala.
   */
  setDebug(active) {
    this.debug = !!active;
    if (typeof document === 'undefined') return;

    let canvas = document.getElementById('mobile-layout-debug-canvas');
    if (!this.debug) {
      if (canvas) canvas.remove();
      return;
    }

    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'mobile-layout-debug-canvas';
      canvas.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
        z-index: 999999; pointer-events: none;
      `;
      document.body.appendChild(canvas);
    }
    this.debugCanvas = canvas;
    this.renderDebug();
  }

  toggleDebug() {
    this.setDebug(!this.debug);
  }

  /**
   * Renderiza a sobreposição gráfica de debug da grade 3x3 no canvas.
   */
  renderDebug() {
    if (!this.debug || !this.debugCanvas) return;
    const canvas = this.debugCanvas;
    const ctx = canvas.getContext('2d');
    const W = window.innerWidth;
    const H = window.innerHeight;
    canvas.width = W;
    canvas.height = H;

    const metrics = this.computeGeometry(W, H);
    const blocks = this.computeBlocks(metrics);
    const { insets, cw, ch, u, m, quadrants } = metrics;

    ctx.clearRect(0, 0, W, H);

    // 1. Safe Area Insets (faixas escuras / tracejadas)
    ctx.fillStyle = 'rgba(255, 0, 0, 0.15)';
    if (insets.left) ctx.fillRect(0, 0, insets.left, H);
    if (insets.right) ctx.fillRect(W - insets.right, 0, insets.right, H);
    if (insets.top) ctx.fillRect(0, 0, W, insets.top);
    if (insets.bottom) ctx.fillRect(0, H - insets.bottom, W, insets.bottom);

    // 2. Linhas da Grade 3x3
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    for (let c = 1; c < 3; c++) {
      const x = insets.left + c * cw;
      ctx.beginPath();
      ctx.moveTo(x, insets.top);
      ctx.lineTo(x, insets.top + 3 * ch);
      ctx.stroke();
    }
    for (let r = 1; r < 3; r++) {
      const y = insets.top + r * ch;
      ctx.beginPath();
      ctx.moveTo(insets.left, y);
      ctx.lineTo(insets.left + 3 * cw, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 3. Labels dos Quadrantes e Retângulos de Área Útil
    ctx.font = '11px -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    for (const [key, q] of Object.entries(quadrants)) {
      ctx.fillText(`[${key}]`, q.x + 8, q.y + 16);
      // ML e MC destacados como Câmera / Cena Livre
      if (key === 'ML' || key === 'MC') {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.08)';
        ctx.fillRect(q.x, q.y, q.w, q.h);
        ctx.fillStyle = 'rgba(34, 197, 94, 0.6)';
        ctx.fillText(key === 'ML' ? 'CÂMERA 1-DEDO / PINÇA' : 'CENA LIVRE / PICK 3D', q.x + 12, q.y + q.h / 2);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
      }
    }

    // 4. Limite Skill 1 (Metade inferior do MR)
    const limitY = quadrants.MR.y + Math.round(ch / 2);
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(quadrants.MR.x, limitY);
    ctx.lineTo(quadrants.MR.x + quadrants.MR.w, limitY);
    ctx.stroke();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.9)';
    ctx.fillText('▲ LIMITE SKILL 1 (MR metade inf)', quadrants.MR.x + 8, limitY - 4);

    // 5. Caixas dos Blocos Calculados
    const drawBox = (b, label, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = color;
      ctx.fillText(`${label} ${b.w}x${b.h}`, b.x + 4, b.y + 12);
    };

    drawBox(blocks.status, 'StatusWnd', '#38bdf8');
    drawBox(blocks.target, 'TargetWnd (TC)', '#f59e0b');
    drawBox(blocks.menu, 'Menu (TR)', '#a855f7');
    drawBox(blocks.stamina, 'Stamina (MR)', '#10b981');
    drawBox(blocks.chat, 'Chat (BC)', '#64748b');

    // Joystick em BL
    ctx.strokeStyle = '#06b6d4';
    ctx.beginPath();
    ctx.arc(blocks.joystick.x + blocks.joystick.diameter / 2,
            blocks.joystick.y + blocks.joystick.diameter / 2,
            blocks.joystick.diameter / 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillText(`Joystick Ø${blocks.joystick.diameter}`, blocks.joystick.x, blocks.joystick.y - 4);

    // ATK e Órbitas Concéntricas em BR (L2 Revolution)
    const wheelCanvas = document.getElementById('mobile-combat-wheel-canvas');
    const wr = wheelCanvas ? wheelCanvas.getBoundingClientRect() : null;
    const scaleX = wr ? wr.width / 320 : 1;
    const scaleY = wr ? wr.height / 310 : 1;
    const originX = wr ? wr.left : blocks.combat.atkX - (268 - 36);
    const originY = wr ? wr.top : blocks.combat.atkY - (258 - 36);

    const realAtkCenterX = originX + 268 * scaleX;
    const realAtkCenterY = originY + 258 * scaleY;
    const realAtkRadius = 36 * scaleX;

    // Desenha as duas órbitas guias tracejadas em BR
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
    ctx.beginPath();
    ctx.arc(realAtkCenterX, realAtkCenterY, 66 * scaleX, Math.PI, Math.PI * 1.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(realAtkCenterX, realAtkCenterY, 124 * scaleX, Math.PI, Math.PI * 1.5);
    ctx.stroke();
    ctx.restore();

    // Botão ATK central
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(realAtkCenterX, realAtkCenterY, realAtkRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ef4444';
    ctx.fillText(`ATK Ø${Math.round(realAtkRadius * 2)}`, realAtkCenterX - 20, realAtkCenterY - realAtkRadius - 4);

    // Órbita 1: Satélite Next Target (TGT em 216, 196)
    const tgtX = originX + 216 * scaleX;
    const tgtY = originY + 196 * scaleY;
    const tgtR = 18 * scaleX;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(tgtX, tgtY, tgtR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#f59e0b';
    ctx.fillText('TGT', tgtX - 10, tgtY + 3);

    // Órbita 2: 5 Skills Externas em Arco Amplo
    const skillCoords = [
      { x: 268, y: 134, label: 'S1' },
      { x: 221, y: 143, label: 'S2' },
      { x: 180, y: 170, label: 'S3' },
      { x: 153, y: 211, label: 'S4' },
      { x: 144, y: 258, label: 'S5' },
    ];

    ctx.strokeStyle = '#ec4899';
    ctx.lineWidth = 1.3;
    skillCoords.forEach((s) => {
      const sx = originX + s.x * scaleX;
      const sy = originY + s.y * scaleY;
      const sr = 18 * scaleX;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ec4899';
      ctx.fillText(s.label, sx - 6, sy + 4);
    });

    // Top banner de telemetria
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(W / 2 - 160, 4, 320, 22);
    ctx.strokeStyle = '#38bdf8';
    ctx.strokeRect(W / 2 - 160, 4, 320, 22);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`DEBUG HUD: ${W}x${H} | u=${u.toFixed(2)} | m=${m}px | cw=${cw} ch=${ch}`, W / 2 - 150, 19);
  }
}

// Instância singleton pronta para uso
export const mobileLayout = new MobileLayoutManager();
