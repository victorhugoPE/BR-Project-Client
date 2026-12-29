// ZoneTitleWnd — the big zone name shown when the player enters a named area.

import { Skin } from './skin.js';

export const TILE_SIZE = 32768;
export const TILE_ORIGIN_X = 20;
export const TILE_ORIGIN_Y = 18;
export const GLOBAL_ID_LIMIT = 200;
export const CHECK_INTERVAL_S = 2.0;
export const RETRIGGER_COOLDOWN_S = 8.0;
export const TITLE_TIMER_MS = 4000;
const MAX_KEY_PROBES = 256;

const START_X = 100;   // ZoneTitleWnd.uc:3
const START_Y = 80;    // ZoneTitleWnd.uc:4
const WINDOW_H = 200;  // ZoneTitleWnd.uc:50
const TEXT_OFFSET_Y = 4;
const SHADOW_DX = 3, SHADOW_DY = 3;
const DECO_REF = 'L2ui_ch3.PlayerStatusWnd.fontdeco';
const DECO_SIZE = 256;
const FONT_FAMILY = 'L2ZoneTitle';
const FONT_PX = 14;
const FONT_WEIGHT = 400;
// Original client's zonetitle face, used until/if the Silent Dark TTF loads.
const FALLBACK_FONT = Object.freeze({ weight: 700, px: 20, family: 'Tahoma, sans-serif' });

/** */
export function zoneKey(id, tileX, tileY) {
  if (id < GLOBAL_ID_LIMIT) return id * 256;
  return (((tileY * 256 + tileX) * 256) + id) * 256;
}

/** ZoneNameListLoad: records in file order -> Map(key -> record). */
export function buildZoneTable(records) {
  const table = new Map();
  for (const rec of records) {
    let key = zoneKey(rec.id, rec.mapX, rec.mapY);
    while (table.has(key) && rec.id >= GLOBAL_ID_LIMIT) key += 1;
    table.set(key, rec);
  }
  return table;
}

/** GetZoneNameInfo(index, tileX, tileY, z). */
export function lookupZoneRecord(table, index, tileX, tileY, z) {
  const base = zoneKey(index, tileX, tileY);
  for (let i = 0; i < MAX_KEY_PROBES; i++) {
    const rec = table.get(base + i);
    if (!rec) return null;
    if (rec.bottom < z && z < rec.top) return rec;
  }
  return null;
}

/** Parse zonename.bin ('L2ZN' v1, row RLE) -> Map("x_y" -> {w, h, data}). */
export function decodeZoneMaps(buffer) {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== 'L2ZN' || view.getUint16(4, true) !== 1) throw new Error('zonename.bin: bad header');
  const count = view.getUint16(6, true);
  const maps = new Map();
  let p = 8;
  for (let t = 0; t < count; t++) {
    const tileX = view.getUint8(p), tileY = view.getUint8(p + 1);
    const w = view.getUint16(p + 2, true), h = view.getUint16(p + 4, true);
    const len = view.getUint32(p + 6, true);
    p += 10;
    const data = new Uint8Array(w * h);
    let o = 0;
    for (const end = p + len; p < end; p += 2) {
      const run = view.getUint8(p);
      data.fill(view.getUint8(p + 1), o, o + run);
      o += run;
    }
    if (o !== w * h) throw new Error(`zonename.bin: tile ${tileX}_${tileY} decodes to ${o} texels`);
    maps.set(`${tileX}_${tileY}`, { w, h, data });
  }
  return maps;
}

/** GetSWMapXY + processGetZoneNameInfo texel read. null = no map texture
 *  for that tile (GetZoneNameTexture failed; the tick then does nothing). */
export function zoneIndexAt(maps, x, y) {
  const tileX = TILE_ORIGIN_X + Math.floor(x / TILE_SIZE);
  const tileY = TILE_ORIGIN_Y + Math.floor(y / TILE_SIZE);
  const map = maps.get(`${tileX}_${tileY}`);
  if (!map) return null;
  const ix = Math.trunc(x), iy = Math.trunc(y);
  const u = Math.trunc(((ix - (tileX - TILE_ORIGIN_X) * TILE_SIZE) * map.w) / TILE_SIZE);
  const v = Math.trunc(((iy - (tileY - TILE_ORIGIN_Y) * TILE_SIZE) * map.h) / TILE_SIZE);
  if (u < 0 || v < 0 || u >= map.w || v >= map.h) return null;
  return { tileX, tileY, index: map.data[v * map.w + u] };
}

/** Current zone record at an L2 position, or null. */
export function zoneAt(zones, pos) {
  const hit = zoneIndexAt(zones.maps, pos.x, pos.y);
  if (!hit) return null;
  return lookupZoneRecord(zones.table, hit.index, hit.tileX, hit.tileY, pos.z);
}

/** The Tick state machine. tick(dtSeconds, l2Pos) returns the ZoneName to
 *  show (first "\n" part; the script ignores SubZoneName1/2) or null. */
export function createZoneTitleTracker(zones) {
  let check = 0, cooldown = 0, prev = null;
  return {
    tick(dt, pos) {
      check += dt;
      cooldown += dt;
      if (check <= CHECK_INTERVAL_S) return null;
      check = 0;
      if (!pos) return null;
      const rec = zoneAt(zones, pos);
      if (!rec || rec === prev || !(cooldown > RETRIGGER_COOLDOWN_S)) return null;
      const show = !prev || prev.name !== rec.name;
      cooldown = 0;
      prev = rec;
      return show ? rec.name.split('\n')[0] : null;
    },
    /** ALineagePlayerController::InvalidateZoneName (00010.c:28920). */
    invalidate() { prev = null; },
    get current() { return prev; },
  };
}

/** Window rect in retail px (ZoneTitleWnd.uc:47-51, integer script math). */
export function zoneTitleRect(textWidth, screenW, screenH) {
  return {
    x: Math.trunc(screenW / 2) - Math.trunc(textWidth / 2) - START_X,
    y: Math.trunc(screenH / 5) - START_Y,
    w: textWidth + START_X,
    h: WINDOW_H,
  };
}

export async function loadZones(fetchImpl, base) {
  const doc = await fetchImpl(`${base}/gamedata/zonename.json`).then(r => {
    if (!r.ok) throw new Error(`zonename.json ${r.status}`);
    return r.json();
  });
  const buffer = await fetchImpl(doc.maps).then(r => {
    if (!r.ok) throw new Error(`zonename.bin ${r.status}`);
    return r.arrayBuffer();
  });
  return { doc, maps: decodeZoneMaps(buffer), table: buildZoneTable(doc.records) };
}

async function loadFont(url) {
  if (!url || typeof FontFace === 'undefined') return false;
  const face = new FontFace(FONT_FAMILY, `url(${url})`, { weight: String(FONT_WEIGHT) });
  await face.load();
  document.fonts.add(face);
  return true;
}

function cssFont(font, px) {
  return `${font.weight} ${px}px ${font.family}`;
}

/** DOM ZoneTitleWnd + tracker. enabled = Option [Game] ShowZoneTitle. */
export class ZoneTitleWnd {
  constructor(parent = document.body, { fetchImpl = fetch.bind(globalThis), enabled = true } = {}) {
    this.enabled = enabled;
    this.tracker = null;
    this._timer = 0;
    this._font = FALLBACK_FONT;
    const root = document.createElement('div');
    root.id = 'ZoneTitleWnd';
    root.style.cssText = 'position:fixed;display:none;pointer-events:none;z-index:40;overflow:visible;';
    this.deco = document.createElement('div');
    this.deco.style.cssText = 'position:absolute;left:0;top:0;';
    this.back = this._text('#000000', START_X + SHADOW_DX, START_Y + SHADOW_DY);
    this.front = this._text('#F0F0DC', START_X, START_Y);
    root.append(this.deco, this.back, this.front);
    parent.appendChild(root);
    this.root = root;
    this.ready = loadZones(fetchImpl, '').then(async zones => {
      this.tracker = createZoneTitleTracker(zones);
      const hasFont = await loadFont(zones.doc.font).catch(() => false);
      if (hasFont) this._font = { weight: FONT_WEIGHT, px: FONT_PX, family: `${FONT_FAMILY}, Tahoma, sans-serif` };
      return zones;
    }).catch(error => {
      console.warn('[zonetitle] data unavailable:', error.message);
      return null;
    });
  }

  _text(color, x, y) {
    const el = document.createElement('div');
    el.dataset.x = x;
    el.dataset.y = y + TEXT_OFFSET_Y;
    el.style.cssText = `position:absolute;white-space:pre;color:${color};line-height:1;`;
    return el;
  }

  /** Per frame, GAMINGSTATE only. */
  tick(dt, l2Pos) {
    if (!this.tracker) return;
    const name = this.tracker.tick(dt, l2Pos);
    if (name && this.enabled) this.show(name);
  }

  _measure(text) {
    const ctx = (this._ctx ||= document.createElement('canvas').getContext('2d'));
    ctx.font = cssFont(this._font, this._font.px);
    return Math.ceil(ctx.measureText(text).width);
  }

  /** BeginShowZoneName (ZoneTitleWnd.uc:33-56). */
  show(name) {
    const tw = this._measure(name);
    const rect = zoneTitleRect(tw, window.innerWidth / Skin.scale, window.innerHeight / Skin.scale);
    const s = this.root.style;
    s.left = `${Skin.px(rect.x)}px`;
    s.top = `${Skin.px(rect.y)}px`;
    s.width = `${Skin.px(rect.w)}px`;
    s.height = `${Skin.px(rect.h)}px`;
    const sp = Skin.sprite(DECO_REF);
    this.deco.style.width = this.deco.style.height = `${Skin.px(DECO_SIZE)}px`;
    if (sp) Skin.apply(this.deco, DECO_REF, { content: { w: sp.w, h: sp.h } });
    for (const el of [this.back, this.front]) {
      el.textContent = name;
      el.style.font = cssFont(this._font, Skin.px(this._font.px));
      el.style.left = `${Skin.px(+el.dataset.x)}px`;
      el.style.top = `${Skin.px(+el.dataset.y)}px`;
    }
    s.display = 'block';
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.hide(), TITLE_TIMER_MS);
  }

  hide() {
    clearTimeout(this._timer);
    this.root.style.display = 'none';
  }
}
