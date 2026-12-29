// Mapa do mundo — geometria pura (sem DOM), testada com node --test.
//
// Unidades L2: x leste, y sul (o mapa é norte-para-cima, então a tela segue y).
// A vista é {cx, cy, ppu}: centro em unidades L2 e pixels CSS por unidade L2.
// Pirâmide: nível 0 = panorama; níveis 1..3 = pedaços por quadrante (SPEC.md).

export const UNITS_PER_M = 100;      // coords.js: L2_TO_M = 0.01
export const MAX_DPR = 2;            // acima disso só gasta memória/GPU
export const LEVEL_MARGIN = 0.75;    // resolução do nível >= 0,75 x pixels exibidos
export const MAX_MAGNIFY = 1.5;      // ampliação máxima sobre o nível mais nítido
export const OPEN_PPU = 0.012;       // zoom médio ao abrir (~50 m na barra de escala)
export const RING = 0.25;            // anel extra pedido além da área visível

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export { clamp };

/** Normaliza o map.json numa estrutura pronta para consulta. Devolve null se inválido. */
export function buildPyramid(meta) {
  if (!meta || !meta.tileWorld || !meta.grid || !meta.overview || !Array.isArray(meta.levels)) return null;
  const tw = meta.tileWorld;
  const [ox, oy] = meta.origin || [20, 18];
  const g = meta.grid;
  const levels = [{ z: 0, px: meta.overview.px, split: 1, tiles: null }];
  for (const l of [...meta.levels].sort((a, b) => a.z - b.z)) {
    levels.push({ z: l.z, px: l.px, split: l.split || 1, tiles: new Set(l.tiles || []) });
  }
  return {
    version: meta.version || '', tileWorld: tw, ox, oy, grid: g, sea: meta.sea || '#0b3a52',
    overview: meta.overview, levels,
    rect: { x0: (g.x0 - ox) * tw, y0: (g.y0 - oy) * tw, x1: (g.x1 + 1 - ox) * tw, y1: (g.y1 + 1 - oy) * tw },
  };
}

/** Pixels de imagem por unidade L2 num nível. */
export function levelRes(pyr, z) {
  const l = pyr.levels[z] || pyr.levels[pyr.levels.length - 1];
  return l.px / pyr.tileWorld;
}

/** Meta mínima para o mapa funcionar sem imagem (map.json ausente): só mar e pontos. */
export function fallbackMeta() {
  return {
    version: '', tileWorld: 32768, origin: [20, 18], grid: { x0: 15, y0: 10, x1: 26, y1: 26 }, sea: '#0b3a52',
    overview: { file: 'world.ktx2', px: 128, width: 1536, height: 2176 },
    levels: [{ z: 1, px: 512, split: 1, tiles: [] }, { z: 2, px: 1024, split: 1, tiles: [] }, { z: 3, px: 2048, split: 2, tiles: [] }],
  };
}

/** Último nível que tem ao menos um pedaço (o 0 sempre existe). */
export function topLevel(pyr) {
  let top = 0;
  for (const l of pyr.levels) if (l.z > 0 && l.tiles.size) top = Math.max(top, l.z);
  return top;
}

/** Menor zoom: o mundo inteiro cabe na janela. */
export function minPpu(pyr, w, h) {
  return Math.min(w / (pyr.rect.x1 - pyr.rect.x0), h / (pyr.rect.y1 - pyr.rect.y0));
}

/** Maior zoom: ampliação limitada sobre o nível mais nítido que existe. */
export function maxPpu(pyr, dpr) {
  const d = Math.min(dpr || 1, MAX_DPR);
  return levelRes(pyr, Math.max(1, topLevel(pyr))) * MAX_MAGNIFY / d;
}

export function clampPpu(pyr, ppu, w, h, dpr) {
  const lo = minPpu(pyr, w, h);
  return clamp(ppu, lo, Math.max(lo, maxPpu(pyr, dpr)));
}

/** Mantém o centro dentro do mundo, deixando uma folga de meia janela. */
export function clampCentre(pyr, cx, cy, ppu, w, h) {
  const hw = w / ppu / 2, hh = h / ppu / 2, r = pyr.rect;
  const fx = (r.x0 + r.x1) / 2, fy = (r.y0 + r.y1) / 2;
  const slackX = Math.max(0, hw - (r.x1 - r.x0) / 2), slackY = Math.max(0, hh - (r.y1 - r.y0) / 2);
  const lx = r.x0 - hw * 0.35 + slackX * 0.5, hx = r.x1 + hw * 0.35 - slackX * 0.5;
  const ly = r.y0 - hh * 0.35 + slackY * 0.5, hy = r.y1 + hh * 0.35 - slackY * 0.5;
  return { cx: lx > hx ? fx : clamp(cx, lx, hx), cy: ly > hy ? fy : clamp(cy, ly, hy) };
}

export function worldToScreen(v, size, wx, wy) {
  return { x: (wx - v.cx) * v.ppu + size.w / 2, y: (wy - v.cy) * v.ppu + size.h / 2 };
}

export function screenToWorld(v, size, sx, sy) {
  return { x: v.cx + (sx - size.w / 2) / v.ppu, y: v.cy + (sy - size.h / 2) / v.ppu };
}

/** Retângulo do mundo visível, expandido por `ring` (fração da janela). */
export function viewRect(v, size, ring = 0) {
  const hw = size.w / v.ppu / 2 * (1 + ring * 2), hh = size.h / v.ppu / 2 * (1 + ring * 2);
  return { x0: v.cx - hw, y0: v.cy - hh, x1: v.cx + hw, y1: v.cy + hh };
}

/** Escolhe o nível: o primeiro cuja resolução cobre ~0,75 x pixels de tela. */
export function chooseLevel(pyr, ppu, dpr) {
  const need = ppu * Math.min(dpr || 1, MAX_DPR) * LEVEL_MARGIN;
  const top = topLevel(pyr);
  for (let z = 0; z <= top; z++) if (levelRes(pyr, z) >= need) return z;
  return top;
}

/** Nome do arquivo (sem a base) de um pedaço. */
export function chunkPath(z, qx, qy, c = 0, r = 0, split = 1) {
  return split > 1 ? `z${z}/${qx}_${qy}_${c}${r}.ktx2` : `z${z}/${qx}_${qy}.ktx2`;
}

/**
 * Pedaços necessários: para cada quadrante tocado pelo retângulo usa o nível
 * pedido ou, se o quadrante não existir nele, o mais fino abaixo que exista.
 * Ordenados pela distância ao centro (o visível, `inner`, sempre antes do anel).
 */
export function wantedChunks(pyr, z, rect, inner, centre) {
  const tw = pyr.tileWorld, out = [];
  const qx0 = Math.floor(rect.x0 / tw) + pyr.ox, qx1 = Math.floor(rect.x1 / tw) + pyr.ox;
  const qy0 = Math.floor(rect.y0 / tw) + pyr.oy, qy1 = Math.floor(rect.y1 / tw) + pyr.oy;
  for (let qy = Math.max(qy0, pyr.grid.y0); qy <= Math.min(qy1, pyr.grid.y1); qy++) {
    for (let qx = Math.max(qx0, pyr.grid.x0); qx <= Math.min(qx1, pyr.grid.x1); qx++) {
      let lz = z;
      while (lz > 0 && !pyr.levels[lz]?.tiles.has(`${qx}_${qy}`)) lz--;
      if (lz > 0) pushChunks(pyr, lz, qx, qy, rect, inner, centre, out);
    }
  }
  out.sort((a, b) => (b.inner - a.inner) || (a.dist - b.dist));
  return out;
}

function pushChunks(pyr, z, qx, qy, rect, inner, centre, out) {
  const tw = pyr.tileWorld, lv = pyr.levels[z], n = lv.split, cs = tw / n;
  const cost = (lv.px / n / 1024) ** 2;   // memória: 1 = 1024x1024
  const bx = (qx - pyr.ox) * tw, by = (qy - pyr.oy) * tw;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x0 = bx + c * cs, y0 = by + r * cs, x1 = x0 + cs, y1 = y0 + cs;
      if (x1 <= rect.x0 || x0 >= rect.x1 || y1 <= rect.y0 || y0 >= rect.y1) continue;
      const vis = !(x1 <= inner.x0 || x0 >= inner.x1 || y1 <= inner.y0 || y0 >= inner.y1);
      const dist = Math.hypot((x0 + x1) / 2 - centre.x, (y0 + y1) / 2 - centre.y);
      out.push({ key: `z${z}/${qx}_${qy}_${c}${r}`, path: chunkPath(z, qx, qy, c, r, n), z, x0, y0, x1, y1, inner: vis ? 1 : 0, dist, cost });
    }
  }
}

/** Passos da barra de escala em metros e o texto de cada um. */
export const SCALE_STEPS = Object.freeze([10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]);

/** Maior passo cuja barra cabe em `maxPx` pixels CSS. */
export function scaleBar(ppu, maxPx = 140) {
  let best = SCALE_STEPS[0];
  for (const m of SCALE_STEPS) if (m * UNITS_PER_M * ppu <= maxPx) best = m;
  return { metres: best, px: best * UNITS_PER_M * ppu, label: best >= 1000 ? `${best / 1000} km` : `${best} m` };
}

/** Maior camada de importância visível (0 = só o essencial) conforme o zoom. */
export const TIER_PPU = Object.freeze([0, 0.004, 0.012]);
export function visibleTier(ppu) {
  let t = 0;
  for (let i = 0; i < TIER_PPU.length; i++) if (ppu >= TIER_PPU[i]) t = i;
  return t;
}

const hit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const isFree = (list, r) => !list.some(p => hit(p, r));
const EDGE = 4;                      // folga entre o nome e a borda da janela
const NAME_GAP = 2;                  // folga entre o ícone e o nome
export const RING_GAP = 7;           // o selecionado tem um anel em volta do ícone
const ICON_CORE = 0.85;              // losangos e escudos têm cantos vazios: podem encostar um no outro
const LOOSE_GAPS = [30, 48];         // nome sem ícone: no próprio ponto ou longe, para não parecer o nome do serviço dali

/**
 * Lugares possíveis do nome, do melhor para o pior: embaixo, em cima, à direita, à esquerda.
 * Cidade e épico (`main`) ainda tentam embaixo e em cima alinhados ao lado do ícone; loja em
 * fila (`lane`) põe o nome para fora da fila.
 */
function labelSpots(c) {
  const gap = c.first ? RING_GAP : NAME_GAP;
  const at = (x0, y0) => ({ x0, y0, x1: x0 + c.w, y1: y0 + c.h });
  const left = c.x - c.w / 2, top = c.y - c.h / 2, below = c.y + c.r + gap, above = c.y - c.r - gap - c.h;
  const near = [at(left, below), at(left, above), at(c.x + c.r + gap, top), at(c.x - c.r - gap - c.w, top)];
  if (c.lane) near.unshift(near[c.lane < 0 ? 3 : 2]);
  if (c.main) for (const y of [below, above]) near.push(at(c.x - c.r, y), at(c.x + c.r - c.w, y));
  if (c.r > 0) return near;
  return [at(left, top), ...LOOSE_GAPS.flatMap(d => [at(left, c.y - d - c.h), at(left, c.y + d)]), ...near];
}

/** Nome cortado pela borda: desliza para dentro (`slide`) ou não serve (null). */
function insideWindow(r, size, slide) {
  if (!size) return r;
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  const x0 = clamp(r.x0, EDGE, size.w - EDGE - w), y0 = clamp(r.y0, EDGE, size.h - EDGE - h);
  if (x0 === r.x0 && y0 === r.y0) return r;
  return slide ? { x0, y0, x1: x0 + w, y1: y0 + h } : null;
}

/** Cidade sem lugar para o nome: tira do caminho ícones menores (nunca outra cidade ou serviço), no lugar que custa menos. */
function clearWay(spots, placed) {
  let best = null;
  for (const r of spots) {
    const inWay = placed.filter(p => hit(p, r));
    if (inWay.every(p => p.weak) && (!best || inWay.length < best.inWay.length)) best = { r, inWay };
  }
  for (const p of best?.inWay || []) { p.weak.icon = false; placed.splice(placed.indexOf(p), 1); }
  return best?.r || null;
}

/**
 * Posiciona ícones e nomes sem sobreposição. `cands` já vem por prioridade:
 * {x, y, r (raio do ícone; 0 = só o nome), w, h (texto), first, fixed, town, main, lane, slide}.
 * `reserved` = botões, escala, chip e cartão, que ninguém invade (só o ícone do `first`, o selecionado).
 * Devolve cada candidato com `icon` (cabe?) e `label` (retângulo do texto ou null).
 */
export function layoutLabels(cands, { reserved = [], size = null } = {}) {
  const around = (c, r) => ({ x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r });
  const cores = [...reserved], placed = [...reserved], out = cands.map(c => ({ ...c, icon: true, label: null }));
  // 1º os ícones, para nenhum nome cobrir o ícone de um vizinho
  for (const c of out) {
    if (!(c.r > 0)) continue;
    const core = around(c, c.r * ICON_CORE);
    c.icon = !!c.first || isFree(cores, core);
    if (!c.icon) continue;
    cores.push(core);
    placed.push({ ...around(c, c.r), weak: c.first || c.fixed ? null : c });
  }
  // 2º os nomes, por prioridade
  for (const c of out) {
    if (!c.icon || !(c.w > 0)) continue;
    const spots = labelSpots(c).map(r => insideWindow(r, size, c.slide)).filter(Boolean);
    c.label = spots.find(r => isFree(placed, r)) || (c.town ? clearWay(spots, placed) : null);
    if (c.label) placed.push(c.label);
  }
  return out;
}

/** Aproxima a vista da meta (suavização exponencial). Devolve true se ainda anima. */
export function stepView(v, goal, dt, tau = 90) {
  const k = 1 - Math.exp(-dt / tau);
  const lr = Math.log(goal.ppu / v.ppu);
  const oldPpu = v.ppu;
  v.ppu = Math.abs(lr) < 0.002 ? goal.ppu : v.ppu * Math.exp(lr * k);
  if (goal.anchor) {
    // mantém o ponto do mundo sob o cursor parado enquanto o zoom anima
    const a = goal.anchor;
    v.cx += (a.sx - a.w / 2) * (1 / oldPpu - 1 / v.ppu);
    v.cy += (a.sy - a.h / 2) * (1 / oldPpu - 1 / v.ppu);
    return v.ppu !== goal.ppu;
  }
  const dx = (goal.cx - v.cx) * v.ppu, dy = (goal.cy - v.cy) * v.ppu;
  if (Math.hypot(dx, dy) < 0.3) { v.cx = goal.cx; v.cy = goal.cy; } else { v.cx += (goal.cx - v.cx) * k; v.cy += (goal.cy - v.cy) * k; }
  return v.ppu !== goal.ppu || v.cx !== goal.cx || v.cy !== goal.cy;
}

/** Distância em metros entre dois pontos L2. */
export function distM(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) / UNITS_PER_M;
}

export function fmtDist(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`;
}
