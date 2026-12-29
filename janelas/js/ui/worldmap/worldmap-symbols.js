// Desenhos e cores que o mapa grande e o radar dividem: pontos vivos, marcador e jogador.

export const MAP_COLORS = Object.freeze({
  hostile: '#ff5a4a', neutral: '#b5bfca', player: '#ffd75a', target: '#ff6b5a',
  marker: '#e6bd4f', party: '#5ee08a', quest: '#e2483d', self: '#ffffff', outline: 'rgba(9,8,4,0.9)',
});

/** Jogador, monstro ou NPC. */
export function drawDot(ctx, x, y, r, fill) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = MAP_COLORS.outline; ctx.stroke();
}

/** Alvo selecionado: ponto com anel. */
export function drawTarget(ctx, x, y, r) {
  ctx.beginPath(); ctx.arc(x, y, r + 3, 0, Math.PI * 2);
  ctx.lineWidth = 2; ctx.strokeStyle = MAP_COLORS.target; ctx.stroke();
  drawDot(ctx, x, y, r, MAP_COLORS.target);
}

/** Marcador do jogador: losango dourado com "!"; `d` = meia largura. */
import { desenharAlfinete } from '../../ponte/icones-novos.js';
export function drawMarkerSymbol(ctx, x, y, d) {
  if (desenharAlfinete(ctx, x, y, d)) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -d); ctx.lineTo(d, 0); ctx.lineTo(0, d); ctx.lineTo(-d, 0); ctx.closePath();
  ctx.lineWidth = 3; ctx.strokeStyle = MAP_COLORS.outline; ctx.stroke();
  ctx.fillStyle = MAP_COLORS.marker; ctx.fill();
  ctx.fillStyle = MAP_COLORS.outline;
  const w = d * 0.24;
  ctx.fillRect(-w / 2, -d * 0.52, w, d * 0.6);
  ctx.fillRect(-w / 2, d * 0.24, w, w);
  ctx.restore();
}

/** Seta branca do jogador; `yaw` do three (mesma convenção no mapa e no radar), `k` = escala. */
export function drawSelfArrow(ctx, x, y, yaw, k = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(yaw || 0);
  ctx.beginPath();
  ctx.moveTo(0, -11 * k); ctx.lineTo(7.5 * k, 9 * k); ctx.lineTo(0, 4.5 * k); ctx.lineTo(-7.5 * k, 9 * k); ctx.closePath();
  ctx.fillStyle = MAP_COLORS.self; ctx.fill();
  ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(8,10,14,0.9)'; ctx.stroke();
  ctx.restore();
}
