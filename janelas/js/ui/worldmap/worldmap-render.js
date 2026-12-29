// Mapa do mundo — desenho em canvas 2D (imagem, ícones, rótulos, jogador, marcador).
// Só desenha: o estado vem pronto de worldmapwnd.js e o lugar de cada nome de worldmap-labels.js.

import { worldToScreen, viewRect, clamp, RING_GAP } from './worldmap-math.js';
import { typeInfo } from './worldmap-poi.js';
import { iconOf } from './worldmap-icons.js';
import { layoutPois } from './worldmap-labels.js';
import { MAP_COLORS, drawDot, drawTarget, drawMarkerSymbol, drawSelfArrow } from './worldmap-symbols.js';
import { drawQuestMark } from '../map-overlay.js';

// duas letras: cidades/castelos (serifada, maiúscula, espaçada) e o resto (sem serifa, menor)
const PLACE_FONT = '700 12px Cinzel, Georgia, serif';
const PLAIN_FONT = '600 12px Inter, system-ui, sans-serif';
const PLACE_SPACING = '0.8px';
const FADE_MS = 220;
const OUTLINE = 'rgba(12,9,5,0.92)';
const LEVEL_COLOR = '#c9bfa6';
const SELECTED_COLOR = '#fff6dc';
const MARKER_R = 9;
const MAX_DOTS = 80;

const setFont = (ctx, place, fs) => {
  ctx.font = (place ? PLACE_FONT : PLAIN_FONT).replace('12px', `${fs}px`);
  if ('letterSpacing' in ctx) ctx.letterSpacing = place ? PLACE_SPACING : '0px';
};

const widths = new Map();
function textWidth(ctx, text, fs, place) {
  const k = `${fs}|${place ? 1 : 0}|${text}`;
  let w = widths.get(k);
  if (w == null) {
    setFont(ctx, place, fs);
    w = ctx.measureText(text).width + 4;
    if (widths.size > 900) widths.clear();
    widths.set(k, w);
  }
  return w;
}

/** O canvas não pede nem espera fonte: carrega as duas e esquece as larguras medidas com a reserva. */
export async function loadMapFonts() {
  try { await Promise.all([PLACE_FONT, PLAIN_FONT].map(f => document.fonts.load(f))); } catch { /* fica a reserva */ }
  widths.clear();
}

/** Desenha a imagem: o que estiver carregado, do nível mais grosso ao mais fino. */
function drawImagery(ctx, st) {
  const { view, size, store, now } = st;
  const r = viewRect(view, size, 0);
  const list = [];
  for (const e of store.entries()) {
    const m = e.meta;
    if (!m || m.x1 <= r.x0 || m.x0 >= r.x1 || m.y1 <= r.y0 || m.y0 >= r.y1) continue;
    list.push(e);
  }
  list.sort((a, b) => a.meta.z - b.meta.z);
  const dpr = st.dpr;
  let fading = false;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (const e of list) {
    const m = e.meta;
    e.used = now;                   // LRU: o que está na tela é o mais recente
    const a = worldToScreen(view, size, m.x0, m.y0), b = worldToScreen(view, size, m.x1, m.y1);
    // arredonda em pixels de dispositivo para não deixar fresta entre pedaços
    const dx = Math.floor(a.x * dpr) / dpr, dy = Math.floor(a.y * dpr) / dpr;
    const dw = Math.ceil(b.x * dpr) / dpr - dx, dh = Math.ceil(b.y * dpr) / dpr - dy;
    const alpha = clamp((now - e.loadedAt) / FADE_MS, 0, 1);
    if (alpha < 1) fading = true;
    ctx.globalAlpha = e.meta.z === 0 ? 1 : alpha;
    ctx.drawImage(e.image, dx, dy, dw, dh);
  }
  ctx.globalAlpha = 1;
  return fading;
}

function drawText(ctx, text, x, y, color, fs, place) {
  setFont(ctx, place, fs);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.lineWidth = place ? 4 : 3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = OUTLINE;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** Nome na cor do tipo e, ao lado, o nível menor e apagado. */
function drawName(ctx, c, x, y, bright) {
  drawText(ctx, c.text, x + 2, y + 1, bright ? SELECTED_COLOR : typeInfo(c.p.type).color, c.fs, c.place);
  if (c.level) drawText(ctx, c.level, x + c.nameW + 2, y + 2, LEVEL_COLOR, c.fs - 1, false);
}

function drawRing(ctx, x, y, r) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,16,11,0.45)'; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(12,9,5,0.8)'; ctx.stroke();
  ctx.lineWidth = 2; ctx.strokeStyle = '#f0d58f'; ctx.stroke();
}

/** Nome do ponto sob o mouse quando ele não coube no mapa: caixa escura acima do ícone. */
function drawTip(ctx, c, size) {
  const w = c.fullW + 12, h = c.fs + 11;
  const x = clamp(c.x - w / 2, 4, size.w - 4 - w), above = c.y - c.r - 6 - h;
  const y = above > 4 ? above : c.y + c.r + 6;
  ctx.fillStyle = 'rgba(14,12,10,0.94)'; ctx.fillRect(x, y, w, h);
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(201,165,90,0.6)'; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  drawName(ctx, c, x + 6, y + 4, true);
}

/** Ícones + nomes dos pontos; devolve os pontos desenhados (para o clique). */
function drawPois(ctx, st) {
  const { selected, hover, icons, dpr } = st;
  const drawn = layoutPois(st, (text, fs, place) => textWidth(ctx, text, fs, place));
  for (const c of drawn) {
    const bright = c.p === selected || c.p === hover;
    if (c.p === selected) drawRing(ctx, c.x, c.y, c.r + RING_GAP - 1);
    if (c.r > 0) ctx.drawImage(icons.get(iconOf(c.p), c.r * 2, dpr, bright), c.x - c.r, c.y - c.r, c.r * 2, c.r * 2);
    if (c.label) drawName(ctx, c, c.label.x0, c.label.y0, bright);
  }
  const tip = hover && drawn.find(c => c.p === hover);
  if (tip && !tip.label) drawTip(ctx, tip, st.size);
  return drawn;
}

function drawLive(ctx, st) {
  const { view, size, dots, live } = st;
  if (!live || !dots) return;
  let n = 0;
  for (const d of dots) {
    if (d.kind === 'target') continue;
    if (n++ > MAX_DOTS) break;
    const s = worldToScreen(view, size, d.x, d.y);
    if (s.x < -8 || s.y < -8 || s.x > size.w + 8 || s.y > size.h + 8) continue;
    drawDot(ctx, s.x, s.y, d.kind === 'player' ? 3.6 : 3, MAP_COLORS[d.kind]);
  }
  for (const d of dots) {
    if (d.kind !== 'target') continue;
    const s = worldToScreen(view, size, d.x, d.y);
    drawTarget(ctx, s.x, s.y, 4);
  }
}

/** Linha tracejada do jogador ao marcador; vai por baixo dos ícones e nomes. */
function drawRoute(ctx, st) {
  const { view, size, marker, player } = st;
  if (!marker || !player) return;
  const m = worldToScreen(view, size, marker.x, marker.y), p = worldToScreen(view, size, player.x, player.y);
  ctx.save();
  ctx.setLineDash([7, 6]);
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(m.x, m.y);
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.stroke();
  ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,240,205,0.9)'; ctx.stroke();
  ctx.restore();
}

/** Losango do marcador; em cima de um ícone ele sobe, para não tapar o lugar. */
function drawMarker(ctx, st, drawn) {
  if (!st.marker) return;
  const m = worldToScreen(st.view, st.size, st.marker.x, st.marker.y);
  const same = (c) => c.p.x === st.marker.x && c.p.y === st.marker.y;      // loja em fila sai um pouco do lugar
  const under = drawn.find(c => c.r > 0 && (same(c) || (Math.abs(c.x - m.x) < c.r && Math.abs(c.y - m.y) < c.r)));
  if (under) drawMarkerSymbol(ctx, under.x, under.y - under.r - MARKER_R - 1, MARKER_R);
  else drawMarkerSymbol(ctx, m.x, m.y, MARKER_R);
}

function drawSelf(ctx, st) {
  const { view, size, player } = st;
  if (!player) return;
  const s = worldToScreen(view, size, player.x, player.y);
  ctx.beginPath(); ctx.arc(s.x, s.y, 13, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill();
  drawSelfArrow(ctx, s.x, s.y, player.yaw);
}

import { pintarHora } from '../../ponte/cor-do-mapa.js';
/** Quadro completo. Devolve {hits, fading}. */
export function drawFrame(ctx, st) {
  ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
  ctx.fillStyle = st.sea;
  ctx.fillRect(0, 0, st.size.w, st.size.h);
  const fading = st.store ? drawImagery(ctx, st) : false;
  pintarHora(ctx, st.size.w, st.size.h);
  drawLive(ctx, st);
  drawRoute(ctx, st);
  const hits = drawPois(ctx, st);
  drawMarker(ctx, st, hits);
  for (const q of st.quests || []) {
    const s = worldToScreen(st.view, st.size, q.x, q.y);
    drawQuestMark(ctx, s.x, s.y, MARKER_R);
  }
  drawSelf(ctx, st);
  return { hits, fading };
}
