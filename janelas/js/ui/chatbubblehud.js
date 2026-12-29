// ChatBubbleHUD — Balões de Fala 3D Projetados Sobre os Personagens
//
// Paridade canônica com a rotina de Chat Balloon do Interlude / UE2.
// Quando um jogador ou criatura próxima fala no chat geral ou shout,
// projeta um balão com a mensagem sobre a cabeça do ator em tempo real.
// O balão some após alguns segundos com fade-out gradual.

import * as THREE from 'three';
import { GLASS } from './kit-silent.js';

export class ChatBubbleHUD {
  constructor(parent = document.body) {
    this.parent = parent;
    this.bubbles = new Map(); // actorId -> { el, text, expireAt, getPos }
    this._p = new THREE.Vector3();   // reused projection scratch (no per-frame clone)

    const container = document.createElement('div');
    container.id = 'l2-chatbubbles-layer';
    container.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9000;overflow:hidden;';
    this.container = container;
    parent.appendChild(container);
  }

  /**
   * Exibe um balão de fala sobre um ator
   * @param {number|string} actorId ID do ator
   * @param {string} text Frase dita
   * @param {Function} getHeadPos Função () => THREE.Vector3 que retorna a posição 3D do topo da cabeça
   * @param {string} color Cor da mensagem do chat (ex: #FF7200, #DCDCDC, etc.)
   */
  show(actorId, text, getHeadPos, color = '#f1f5f9') {
    if (!text || !getHeadPos) return;

    // Se já existe balão para este ator, remove o anterior
    if (this.bubbles.has(actorId)) {
      const prev = this.bubbles.get(actorId);
      prev.el.remove();
      this.bubbles.delete(actorId);
    }

    // Fórmula de duração canônica da original: 3.5s base + 80ms por caractere (clamp 4s a 8s)
    const durationMs = Math.max(4000, Math.min(8000, 3500 + text.length * 80));
    const expireAt = performance.now() + durationMs;

    const el = document.createElement('div');
    el.className = 'chat-balloon silent-dark';
    el.style.cssText = 'position:absolute;display:none;background:rgba(10, 14, 22, 0.78);' +
      'backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);' +
      `border:1px solid ${color}55;border-radius:6px;padding:4px 10px;` +
      `box-shadow:0 4px 18px rgba(0,0,0,0.5), 0 0 10px ${color}22;max-width:240px;min-width:35px;` +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:11px;' +
      `font-weight:400;letter-spacing:0.02em;color:${color};line-height:1.4;` +
      'text-align:center;word-wrap:break-word;' +
      'transform:translate(-50%, -100%);transition:opacity 0.4s ease, transform 0.4s ease;opacity:0;';

    el.textContent = text;

    // Seta translúcida apontando suavemente para a cabeça do personagem
    const arrow = document.createElement('div');
    arrow.style.cssText = 'position:absolute;bottom:-5px;left:50%;transform:translateX(-50%);' +
      'width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;' +
      'border-top:5px solid rgba(10, 14, 22, 0.78);';
    el.appendChild(arrow);

    this.container.appendChild(el);
    this.bubbles.set(actorId, { el, text, expireAt, durationMs, getHeadPos });

    // Animação de entrada
    requestAnimationFrame(() => {
      el.style.opacity = '1';
    });
  }

  /**
   * Atualiza a projeção de tela de todos os balões ativos
   * @param {THREE.Camera} camera Câmera ativa da cena
   * @param {HTMLCanvasElement} canvas Canvas de renderização
   */
  update(camera, canvas) {
    if (this.bubbles.size === 0) return;
    const now = performance.now();
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;

    for (const [id, b] of this.bubbles) {
      // Checa expiração
      const remaining = b.expireAt - now;
      if (remaining <= 0) {
        b.el.remove();
        this.bubbles.delete(id);
        continue;
      }

      // Fade-out nos últimos 500ms
      if (remaining <= 500) {
        const op = String(Math.max(0, remaining / 500));
        if (op !== b.op) { b.op = op; b.el.style.opacity = op; }
      }

      // Projeta coordenadas 3D para o plano 2D da tela
      const headPos = b.getHeadPos();
      if (!headPos) continue;

      const p = this._p.copy(headPos);
      p.y += 0.25; // 25cm acima do topo da cabeça/nameplate
      p.project(camera);

      // Atrás da câmera ou fora da visão
      if (p.z > 1.0) {
        if (b.shown !== false) { b.el.style.display = 'none'; b.shown = false; }
        continue;
      }

      const screenX = Math.round((-p.x * 0.5 + 0.5) * w);
      const screenY = Math.round((-p.y * 0.5 + 0.5) * h);

      if (b.shown !== true) { b.el.style.display = 'block'; b.shown = true; }
      if (screenX !== b.sx) { b.sx = screenX; b.el.style.left = `${screenX}px`; }
      if (screenY !== b.sy) { b.sy = screenY; b.el.style.top = `${screenY}px`; }
    }
  }

  clear() {
    for (const b of this.bubbles.values()) b.el.remove();
    this.bubbles.clear();
  }
}
