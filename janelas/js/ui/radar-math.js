// Pure geometry of the HUD radar (radarwnd.js). World units are L2 units:
// x east, y south (the map images are north up, so screen y follows world y).

import { MAP_BASE, parseMapManifest } from './worldmap/worldmap-pack.js';

export const TILE_WORLD = 32768;
export const TILE_ORIGIN_X = 20;
export const TILE_ORIGIN_Y = 18;
// Raio visível em unidades do mundo. O padrão mostra a cidade e os arredores (164 m de lado) e usa
// 512 px da arte no radar de 192: nítido também em tela retina. O maior ainda toca só 4 quadrantes.
export const ZOOM_STEPS = Object.freeze([2048, 4096, 8192, 14336]);
export const DEFAULT_ZOOM = 8192;

/** World rect covered by tile "X_Y". */
export function tileWorldRect(tile) {
  const [tx, ty] = tile.split('_').map(Number);
  const x0 = (tx - TILE_ORIGIN_X) * TILE_WORLD;
  const y0 = (ty - TILE_ORIGIN_Y) * TILE_WORLD;
  return { x0, y0, x1: x0 + TILE_WORLD, y1: y0 + TILE_WORLD };
}

/** Tiles touched by the square view of `radius` around `centre`. */
export function tilesForView(centre, radius) {
  const tx0 = Math.floor((centre.x - radius) / TILE_WORLD) + TILE_ORIGIN_X;
  const tx1 = Math.floor((centre.x + radius) / TILE_WORLD) + TILE_ORIGIN_X;
  const ty0 = Math.floor((centre.y - radius) / TILE_WORLD) + TILE_ORIGIN_Y;
  const ty1 = Math.floor((centre.y + radius) / TILE_WORLD) + TILE_ORIGIN_Y;
  const out = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push(`${tx}_${ty}`);
  return out;
}

/** World point -> radar canvas pixel (canvas `size` square, `radius` = half extent). */
export function worldToRadar(p, centre, radius, size) {
  const k = size / (2 * radius);
  return { x: size / 2 + (p.x - centre.x) * k, y: size / 2 + (p.y - centre.y) * k };
}

/** Marker class for an entity, or null when it is not drawn. */
export function markerKind(e, id, targetId) {
  if (!e || e.dead || (e.kind !== 'npc' && e.kind !== 'player')) return null;
  if (id === targetId) return 'target';
  if (e.kind === 'player') return 'player';
  return e.isAttackable ? 'hostile' : 'neutral';
}

// ---- mapa HD (pacote cifrado /ktx2-pkg/map/, ver ----
export const HD_BASE = MAP_BASE;
export const RADAR_LEVEL = 2;   // 1024 px por quadrante

/** Interpreta o manifesto do pacote (campos do map.json + pedaços): null se inválido. */
export function parseWorldmap(doc) {
  const urls = parseMapManifest(doc);
  if (!urls || typeof doc.version !== 'string' || !doc.grid || !doc.overview?.file) return null;
  const lvl = (doc.levels || []).find(l => l.z === RADAR_LEVEL);
  return {
    version: doc.version,
    urls,
    grid: doc.grid,
    sea: typeof doc.sea === 'string' ? doc.sea : '#0b3a52',
    overview: doc.overview,
    tiles: new Set(lvl?.tiles || []),
  };
}

/** Url do pedaço cifrado de um arquivo da pirâmide (o nome é o hash: cache imutável). */
export function hdUrl(hd, path) { return hd.urls.get(path); }

/** De onde sai o desenho do quadrante: 'tile' (nível 2), 'overview' (recorte do panorama) ou 'sea'. */
export function hdTileSource(tile, hd) {
  if (hd.tiles.has(tile)) return 'tile';
  const [x, y] = tile.split('_').map(Number);
  const g = hd.grid;
  return x >= g.x0 && x <= g.x1 && y >= g.y0 && y <= g.y1 ? 'overview' : 'sea';
}

/** Recorte (px) do quadrante dentro do panorama. */
export function overviewCrop(tile, hd) {
  const [x, y] = tile.split('_').map(Number);
  const px = hd.overview.px;
  return { sx: (x - hd.grid.x0) * px, sy: (y - hd.grid.y0) * px, sw: px, sh: px };
}

/** Distância legível: "297 m", "2,7 km". */
export function formatDistance(units, l2ToM = 0.01) {
  const m = Math.abs(units) * l2ToM;
  if (m < 1000) return `${Math.round(m)} m`;
  const km = m / 1000;
  return `${km >= 100 ? Math.round(km) : km.toFixed(1).replace('.', ',')} km`;
}

const PLACE_ORDER = ['town', 'village', 'gatekeeper', 'shop'];
const isService = (p) => p.type === 'gatekeeper' || p.type === 'shop';

/** Tipos de ponto que o radar mostra. */
export const isRadarPlace = (p) => PLACE_ORDER.includes(p.type);

/** Pontos na vista, do mais importante ao menos. De perto os serviços já dizem que é cidade: ela só entra se não houver nenhum. */
export function radarPlaces(places, centre, radius) {
  const near = places.filter(p => Math.abs(p.x - centre.x) <= radius && Math.abs(p.y - centre.y) <= radius)
    .sort((a, b) => PLACE_ORDER.indexOf(a.type) - PLACE_ORDER.indexOf(b.type));
  return radius <= DEFAULT_ZOOM && near.some(isService) ? near.filter(isService) : near;
}

/** Onde desenhar o marcador: dentro da vista, ou preso à borda (inset px) com o ângulo da direção. */
export function markerPlacement(p, centre, radius, size, inset = 14) {
  const s = worldToRadar(p, centre, radius, size);
  const dx = s.x - size / 2, dy = s.y - size / 2;
  const half = size / 2 - inset;
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  const angle = Math.atan2(dy, dx);
  if (m <= half) return { x: s.x, y: s.y, inside: true, angle };
  const t = half / m;
  return { x: size / 2 + dx * t, y: size / 2 + dy * t, inside: false, angle };
}
