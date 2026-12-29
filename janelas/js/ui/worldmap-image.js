// World map imagery from KTX2 (tools/maps/build_worldmap_ktx2.py): the six
// retail int_worldmap pieces of L2Font-e, decoded once to canvases and laid
// out by assets/gamedata/minimap.json `worldmap.pieceLayout`.
//
// MinimapWnd still addresses the old staged PNGs (/minimap/worldmap.png and
// /minimap/tiles/<tx>_<ty>.png). Those were never shipped in KTX2-only builds,
// so this module serves the same pixels as object URLs: the assembled map and
// per-tile crops (each entry's `srcPxRect` in the assembled image).
import { loadKtx2Canvas } from './ktx2-rgba.js';

const BASE = '/ui/native/worldmap/';
const PIECE = 1024;

let _meta = null;
let _pieces = null;
let _assembled = null;
const _tileUrls = new Map();

function meta() {
  if (!_meta) _meta = fetch('/gamedata/minimap.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  return _meta;
}

/** Promise<[{canvas, x, y}]> — the six pieces with their offsets in the assembled image. */
export function worldmapPieces() {
  if (!_pieces) {
    _pieces = meta().then(async m => {
      const layout = m?.worldmap?.pieceLayout;
      if (!layout) return [];
      const out = await Promise.all(Object.entries(layout).map(async ([n, [x, y]]) => {
        try { return { canvas: await loadKtx2Canvas(`${BASE}int_worldmap${n}.ktx2`), x, y }; }
        catch { return null; }
      }));
      return out.filter(Boolean);
    });
  }
  return _pieces;
}

/** Draw the assembled-image rect (sx, sy, sw, sh) into ctx at (dx, dy, dw, dh). */
export async function drawWorldmapRect(ctx, sx, sy, sw, sh, dx, dy, dw, dh) {
  const pieces = await worldmapPieces();
  drawPiecesRect(pieces, ctx, sx, sy, sw, sh, dx, dy, dw, dh);
}

/** Synchronous variant for callers that already hold the pieces. */
export function drawPiecesRect(pieces, ctx, sx, sy, sw, sh, dx, dy, dw, dh) {
  const kx = dw / sw, ky = dh / sh;
  for (const p of pieces) {
    const ix0 = Math.max(sx, p.x), iy0 = Math.max(sy, p.y);
    const ix1 = Math.min(sx + sw, p.x + PIECE), iy1 = Math.min(sy + sh, p.y + PIECE);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    ctx.drawImage(p.canvas, ix0 - p.x, iy0 - p.y, ix1 - ix0, iy1 - iy0,
      dx + (ix0 - sx) * kx, dy + (iy0 - sy) * ky, (ix1 - ix0) * kx, (iy1 - iy0) * ky);
  }
}

function canvasUrl(canvas) {
  return new Promise(resolve => canvas.toBlob(b => resolve(b ? URL.createObjectURL(b) : null)));
}

/** Object URL of the assembled world map (MinimapWnd expand view). */
export function worldmapUrl() {
  if (!_assembled) {
    _assembled = meta().then(async m => {
      const [w, h] = m?.worldmap?.size || [2048, 3072];
      const pieces = await worldmapPieces();
      if (!pieces.length) return null;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      for (const p of pieces) ctx.drawImage(p.canvas, p.x, p.y);
      return canvasUrl(c);
    });
  }
  return _assembled;
}

/** Object URL of one MinimapWnd tile crop (a minimap.json `tiles` entry). */
export function tileUrl(entry) {
  if (!entry?.srcPxRect) return Promise.resolve(null);
  const key = entry.file;
  if (!_tileUrls.has(key)) {
    _tileUrls.set(key, worldmapPieces().then(pieces => {
      if (!pieces.length) return null;
      const [x0, y0, x1, y1] = entry.srcPxRect;
      const [w, h] = entry.size || [256, 256];
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      drawPiecesRect(pieces, c.getContext('2d'), x0, y0, x1 - x0, y1 - y0, 0, 0, w, h);
      return canvasUrl(c);
    }));
  }
  return _tileUrls.get(key);
}

/** World point (L2 units) -> assembled-image pixel, per the manifest georeference. */
export async function worldmapGeoreference() {
  return (await meta())?.worldmap?.georeference || null;
}
