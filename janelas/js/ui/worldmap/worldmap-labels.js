// Mapa do mundo — o que cada ponto mostra em cada zoom (ícone, nome, nível), onde o
// nome cabe e o que está sob o cursor. Conta pura, sem DOM: a medida do texto vem de fora.

import { worldToScreen, layoutLabels } from './worldmap-math.js';
import { nameText, shortName, levelText, isPlaceName, isTown } from './worldmap-poi.js';

const SERVICES_PPU = 0.02;     // daqui em diante aparecem as lojas e a cidade é só o nome
const RAID_NAME_PPU = 0.02;    // antes disso o chefe comum é só o ícone
const SHORT_NAME_PPU = 0.004;  // antes disso "Town of Giran" vira "Giran"
const FAR_PPU = 0.0018;        // mundo inteiro: ícones e letras menores, sem castelos
const MARGIN = 80;                    // ponto logo fora da janela ainda pode ter o nome dentro
const LEVEL_GAP = 3;

// lado do ícone e altura da letra, em px: `main`/`place` = cidades, castelos e épicos
const SIZES = {
  desktop: { main: 22, mainFar: 18, minor: 17, place: 13, placeFar: 11, plain: 11 },
  mobile: { main: 26, mainFar: 14, minor: 21, place: 12, placeFar: 10.5, plain: 12 },
};

function mapName(p, place, ppu) {
  if (!place) return nameText(p);
  return (ppu < SHORT_NAME_PPU ? shortName(p) : nameText(p)).toUpperCase();
}

/** Onde o ícone vai na tela; lojas da mesma sala que se cobririam ficam em fila (`lane` = lado na fila). */
function screenSpot(p, { view, size }, side) {
  const row = p.row && p.row.gap * view.ppu < side ? p.row : null;
  const s = worldToScreen(view, size, (row || p).x, (row || p).y);
  return row ? { x: s.x + row.i * (side + 1), y: s.y, lane: Math.sign(row.i) } : { ...s, lane: 0 };
}

/** Um ponto pronto para layoutLabels; `measure(texto, altura, serifada)` devolve a largura. */
function candidate(p, st, measure, first) {
  const { size, mobile } = st, { ppu } = st.view;
  const far = ppu < FAR_PPU, near = ppu >= SERVICES_PPU, place = isPlaceName(p), sz = SIZES[mobile ? 'mobile' : 'desktop'];
  if (!first && ((far && p.type === 'castle') || (!near && p.type === 'shop'))) return null;
  const side = p.tier !== 0 ? sz.minor : far ? sz.mainFar : sz.main;
  const { x, y, lane } = screenSpot(p, st, side);
  if (x < -MARGIN || y < -MARGIN || x > size.w + MARGIN || y > size.h + MARGIN) return null;
  const fs = !place ? sz.plain : far ? sz.placeFar : sz.place;
  const text = mapName(p, place, ppu), level = levelText(p);
  const nameW = measure(text, fs, place), fullW = nameW + (level ? measure(level, fs - 1, false) + LEVEL_GAP : 0);
  const named = first || p.type !== 'raid' || ppu >= RAID_NAME_PPU;
  return {
    p, x, y, lane, r: !first && near && p.yields ? 0 : side / 2, w: named ? fullW : 0, h: fs + 4,
    text, level, nameW, fullW, fs, place, first, town: isTown(p), main: p.tier === 0, fixed: place || !!p.role,
    slide: place && x >= 0 && y >= 0 && x <= size.w && y <= size.h,
  };
}

/** De perto os serviços vêm logo depois das cidades: nenhum chefe ou zona cobre o gatekeeper. */
function byPriority(pois, ppu) {
  if (ppu < SERVICES_PPU) return pois;
  const rank = (p) => (p.tier === 0 ? 0 : p.role ? 1 : 2);
  return [0, 1, 2].flatMap(n => pois.filter(p => rank(p) === n));
}

/** Pontos com ícone e nome já posicionados. O selecionado entra primeiro e nunca perde o ícone. */
export function layoutPois(st, measure) {
  const rest = byPriority(st.pois, st.view.ppu).filter(p => p !== st.selected);
  const cands = [st.selected && candidate(st.selected, st, measure, true), ...rest.map(p => candidate(p, st, measure, false))];
  return layoutLabels(cands.filter(Boolean), { reserved: st.reserved, size: st.size })
    .filter(c => c.icon && (c.r > 0 || c.label));
}

/** Ponto sob a posição da tela: o ícone mais perto; sem ícone, o nome. */
export function pickHit(hits, sx, sy, { iconPad = 4, labelPad = 2 } = {}) {
  let best = null, bd = Infinity;
  for (const h of hits) {
    const d = Math.hypot(h.x - sx, h.y - sy);
    if (h.r > 0 && d <= h.r + iconPad && d < bd) { best = h.p; bd = d; }
  }
  if (best) return best;
  const on = (r) => r && sx >= r.x0 - labelPad && sx <= r.x1 + labelPad && sy >= r.y0 - labelPad && sy <= r.y1 + labelPad;
  return hits.find(h => on(h.label))?.p || null;
}
