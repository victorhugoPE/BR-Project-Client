// RadarWnd — the HUD radar in the top-right corner (extension LiveMinimapWnd
// layout: 212x212, anchored top-right at -12/+12, header 28, map well inset
// 10/34/10/28, zoom out/in at the bottom right; on mobile a 92x92 map only).
//
// Imagery: nível 2 (1024 px) da pirâmide cifrada /ktx2-pkg/map/ (manifest.json);
// quadrante fora da lista = recorte do panorama, senão cor do mar. Só se o
// map.json não carregar volta às imagens antigas (radar map_<X>_<Y>, depois as
// peças do mapa retail), com o filtro de brilho. North up; the player arrow
// turns with the character.
// Cores, seta e marcador são os mesmos do mapa grande (worldmap/worldmap-symbols.js); no
// desktop também os ícones de cidade, gatekeeper e loja.
// Clicking/tapping the map opens the full MinimapWnd (onExpand).
//
// Desktop (visual cliente): mapa quadrado com moldura dourada e marca "N",
// nome da zona e coordenadas abaixo, botões (minimizar/zoom) numa coluna fora do
// retângulo do mapa, à esquerda. Mobile: só o mapa 92x92 (inalterado).
import { applyWndStandard } from './wnd-standard.js';
import { sharedDecoder } from './worldmap/worldmap-tiles.js';
import { worldmapPieces, worldmapGeoreference, drawPiecesRect } from './worldmap-image.js';
import {
  tilesForView, tileWorldRect, worldToRadar, markerKind, ZOOM_STEPS, DEFAULT_ZOOM,
  HD_BASE, RADAR_LEVEL, parseWorldmap, hdUrl, hdTileSource, overviewCrop, formatDistance, markerPlacement,
  radarPlaces, isRadarPlace,
} from './radar-math.js';
import { getMarker } from './map-marker.js';
import { partyPositions, radarMarks, arriveAt, drawQuestMark } from './map-overlay.js';
import { MAP_COLORS, drawDot, drawTarget, drawMarkerSymbol, drawSelfArrow } from './worldmap/worldmap-symbols.js';
import { createIconCache, iconOf } from './worldmap/worldmap-icons.js';
import { loadPois } from './worldmap/worldmap-poi.js';
import { layoutLabels } from './worldmap/worldmap-math.js';
import { icon } from './worldmap/worldmap-chrome.js';
import { loadZones, zoneAt } from './zonetitle.js';
import { threeToL2, L2_TO_M } from '../coords.js';
import { pintarHora } from '../ponte/cor-do-mapa.js';
import { alcanceGirado, apareceGirado, comFolga, desenharNorte, ENTRE_QUADROS_S, girado, mapaQueGira, porNorte } from '../ponte/mapa-que-gira.js';

const RADAR_BASE = '/ui/native/radar/';
const DESKTOP_MAP = 192;            // mapa quadrado do desktop (largura do antigo poço)
const DESKTOP_MAP_MIN = 128;
const DESKTOP_MAP_MAX = 384;
const FRAME_PAD = 5;                // faixa dourada + fio escuro em cada lado
const SIZE_STORE = 'brpc.radarSize';
// mobile: 92x92 CSS px, the size the Royale client gives its map at a 375 px-high screen
const MOBILE_SIZE = 92;
const DRAW_INTERVAL_S = 0.1;
const ZONE_INTERVAL_S = 2.0;
const MAX_NPC_MARKERS = 40;
// cada quadrante de 1024 px custa 4 MB: poucos em cache, menos ainda no celular
const MAX_CACHED_TILES = 8;
const MAX_CACHED_TILES_MOBILE = 4;
const RETRY_MS = 5000;              // imagem que falhou: nova tentativa
const OVERVIEW_IDLE_MS = 20000;     // panorama (13 MB) fora de uso é liberado
const OLD_MAP_FILTER = 'brightness(1.3) saturate(1.14)';   // só para a arte antiga (escura)
const WELL = '#050706';             // fundo enquanto o mapa não carrega
const POI_URL = '/gamedata/worldmap-poi.json';
const PLACE_ICON = 14;              // cidade, gatekeeper e loja, px
// marcador na borda: distância da borda, meia largura do losango, seta (distância e escala)
const FLAG = {
  desktop: { inset: 24, r: 8, arrow: 13, k: 1.6 },
  mobile: { inset: 16, r: 6, arrow: 9, k: 1.1 },
};
const DOT_R = { hostile: 2.5, neutral: 2, player: 3, target: 4 };
const TARGET_R_MOBILE = 3;

export class RadarWnd {
  /** loadCanvas(url) -> Promise<canvas|ImageBitmap>: decodificação KTX2 (o main.js passa a do Worker do mapa). */
  constructor(parent, { mobile = false, onExpand = null, loadCanvas = url => sharedDecoder().load(url).then(r => r.image) } = {}) {
    this.mobile = mobile;
    this.loadCanvas = loadCanvas;
    this._maxTiles = mobile ? MAX_CACHED_TILES_MOBILE : MAX_CACHED_TILES;
    this._hd = null;                  // map.json interpretado
    this._hdState = 'loading';        // loading | ok | failed
    this._overview = null;            // panorama, só carregado perto de quadrante sem imagem própria
    this._overviewAt = 0;             // último uso
    this._overviewBusy = false;
    this.onExpand = onExpand;
    this.zoomIndex = ZOOM_STEPS.indexOf(DEFAULT_ZOOM);
    this.collapsed = false;
    this._drawIn = 0;
    this._zoneIn = 0;
    this._tmp = {};
    this._tiles = new Map();          // tile -> Promise<canvas|null>
    this._tileImgs = new Map();       // tile -> canvas (resolved)
    this._radarTiles = null;          // Set of tiles that have a radar map
    this._pieces = null;              // world map fallback pieces
    this._geo = null;
    this._zones = null;
    this._places = [];                // cidades, gatekeepers e lojas (só no desktop)
    this._icons = createIconCache();
    this._build(parent);
    this._load();
  }

  _build(parent) {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.canvas.style.cssText = 'display:block;cursor:pointer;';
    this._setCanvasSize(this.mobile ? MOBILE_SIZE : this._savedSize());
    this.canvas.addEventListener('click', () => this.onExpand?.());

    if (this.mobile) {
      this.root = document.createElement('div');
      this.root.id = 'RadarWnd';
      this.root.className = 'radar-mobile';
      this.root.appendChild(this.canvas);
      parent.appendChild(this.root);
      return;
    }
    this.root = document.createElement('div');
    this.root.id = 'RadarWnd';
    this.root.className = 'radar-desktop';
    applyWndStandard(this.root);
    this.root.classList.add('brpc-wnd--bare');

    this.frame = document.createElement('div');
    this.frame.className = 'radar-frame';
    const north = document.createElement('div');
    north.className = 'radar-north';
    north.innerHTML = '<span>N</span>';
    this.northEl = north;
    // alça no canto inferior esquerdo: arrastar muda o tamanho, sempre quadrado
    const grip = document.createElement('div');
    grip.className = 'radar-resize';
    grip.title = 'Arraste para redimensionar';
    this._installResize(grip);
    this.frame.append(this.canvas, north, grip);

    this.nameEl = document.createElement('div');
    this.nameEl.className = 'radar-zone';
    this.coordEl = document.createElement('div');
    this.coordEl.className = 'radar-coords';

    // coluna de botões fora do mapa (à esquerda): minimizar, aproximar, afastar
    const controls = document.createElement('div');
    controls.className = 'radar-controls';
    this.collapseBtn = this._button('up', 'Minimizar', () => this.toggleCollapsed());
    this.zoomOut = this._button('minus', 'Afastar', () => this.zoom(+1));
    this.zoomIn = this._button('plus', 'Aproximar', () => this.zoom(-1));
    controls.append(this.collapseBtn, this.zoomIn, this.zoomOut);

    this.root.append(this.frame, this.nameEl, this.coordEl, controls);
    this._syncRootWidth();
    parent.appendChild(this.root);
  }

  /** Tamanho (lado do quadrado, px CSS) e resolução do canvas do mapa. */
  _setCanvasSize(size) {
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cw = size;
    this.ch = size;
    this._drawIn = 0;
  }

  _savedSize() {
    let v = NaN;
    try { v = Number(localStorage.getItem(SIZE_STORE)); } catch {}
    return Number.isFinite(v) && v >= DESKTOP_MAP_MIN && v <= DESKTOP_MAP_MAX ? v : DESKTOP_MAP;
  }

  // largura do conjunto = moldura (mapa + faixa dourada nos dois lados)
  _syncRootWidth() { this.root.style.width = `${this.cw + FRAME_PAD * 2}px`; }

  setMapSize(size) {
    const s = Math.round(Math.max(DESKTOP_MAP_MIN, Math.min(DESKTOP_MAP_MAX, size)));
    if (s === this.cw) return;
    this._setCanvasSize(s);
    this._syncRootWidth();
    try { localStorage.setItem(SIZE_STORE, String(s)); } catch {}
  }

  /** O radar fica ancorado no topo-direita: puxar a alça para a esquerda
   *  e/ou para baixo aumenta; o lado é a média dos dois eixos (proporcional). */
  _installResize(grip) {
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture?.(e.pointerId);
      const x0 = e.clientX, y0 = e.clientY, s0 = this.cw;
      const move = (me) => this.setMapSize(s0 + ((x0 - me.clientX) + (me.clientY - y0)) / 2);
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    grip.addEventListener('click', e => e.stopPropagation());
  }

  /** Losango dourado pequeno (worldmap.css). Não guarda o foco: o teclado é do jogo. */
  _button(name, label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'radar-btn';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.appendChild(icon(name));
    b.addEventListener('pointerdown', e => e.stopPropagation());
    b.addEventListener('click', e => { e.stopPropagation(); b.blur(); onClick(); });
    return b;
  }

  async _loadHd() {
    try {
      const r = await fetch(`${HD_BASE}manifest.json`, { cache: 'no-cache' });
      const hd = r.ok ? parseWorldmap(await r.json()) : null;
      if (!hd) throw new Error('manifest.json');
      this._hd = hd;
      this._hdState = 'ok';
      this._tiles.clear();                // o que houver da arte antiga usa a mesma chave
      this._tileImgs.clear();
    } catch {
      this._hdState = 'failed';
      setTimeout(() => this._loadHd(), RETRY_MS * 3);
    }
  }

  /** Panorama sob demanda: poucos lugares (mar aberto) precisam dele. */
  _needOverview() {
    this._overviewAt = performance.now();
    if (this._overview || this._overviewBusy) return;
    this._overviewBusy = true;
    this.loadCanvas(hdUrl(this._hd, this._hd.overview.file))
      .then(c => { this._overview = c; this._overviewBusy = false; })
      .catch(() => setTimeout(() => { this._overviewBusy = false; }, RETRY_MS));
  }

  _freeOverview() {
    if (!this._overview || performance.now() - this._overviewAt < OVERVIEW_IDLE_MS) return;
    this._overview.close?.();
    this._overview = null;
  }

  async _load() {
    this._loadHd();
    this._geo = await worldmapGeoreference().catch(() => null);
    fetch(`${RADAR_BASE}radar.json`).then(r => (r.ok ? r.json() : null))
      .then(doc => { this._radarTiles = new Set(doc?.tiles || []); })
      .catch(() => { this._radarTiles = new Set(); });
    loadZones(fetch.bind(globalThis), '').then(z => { this._zones = z; }).catch(() => {});
    if (!this.mobile) this._loadPlaces();
  }

  /** Mesma lista do mapa grande; em 92 px (celular) os ícones não se leem. */
  async _loadPlaces() {
    const pois = await loadPois(POI_URL);
    if (pois) this._places = pois.filter(isRadarPlace);
    else setTimeout(() => this._loadPlaces(), RETRY_MS * 3);
  }

  get radius() { return ZOOM_STEPS[this.zoomIndex]; }

  zoom(dir) {
    this.zoomIndex = Math.max(0, Math.min(ZOOM_STEPS.length - 1, this.zoomIndex + dir));
    this._drawIn = 0;
  }

  toggleCollapsed(force) {
    if (this.mobile) return;
    this.collapsed = force ?? !this.collapsed;
    for (const el of [this.frame, this.zoomOut, this.zoomIn]) el.style.display = this.collapsed ? 'none' : '';
    this.collapseBtn.classList.toggle('is-off', this.collapsed);
    this.collapseBtn.title = this.collapsed ? 'Mostrar radar' : 'Minimizar';
    this.collapseBtn.setAttribute('aria-label', this.collapseBtn.title);
  }

  /** Canvas do quadrante (ou null enquanto carrega / sem imagem). Cache LRU. */
  _tile(tile) {
    const hd = this._hdState === 'ok';
    if (hd ? hdTileSource(tile, this._hd) !== 'tile' : !this._radarTiles?.has(tile)) return null;
    if (this._tiles.has(tile)) {
      const p = this._tiles.get(tile);          // reinsere: o mais usado fica por último
      this._tiles.delete(tile);
      this._tiles.set(tile, p);
    } else {
      const url = hd ? hdUrl(this._hd, `z${RADAR_LEVEL}/${tile}.ktx2`) : `${RADAR_BASE}map_${tile}.ktx2`;
      this._tiles.set(tile, this.loadCanvas(url)
        .then(c => {
          if (this._tiles.has(tile)) this._tileImgs.set(tile, c);
          else c?.close?.();
          return c;
        })
        .catch(() => { setTimeout(() => this._tiles.delete(tile), RETRY_MS); return null; }));
      while (this._tiles.size > this._maxTiles) {
        const oldest = this._tiles.keys().next().value;
        this._tiles.delete(oldest);
        this._tileImgs.get(oldest)?.close?.();   // ImageBitmap: devolve a memória já
        this._tileImgs.delete(oldest);
      }
    }
    return this._tileImgs.get(tile) || null;
  }

  /** Per frame: dt seconds, the local Character, the EntityManager, current target id. */
  tick(dt, character, entities, targetId = null) {
    if (!character?.group) return;
    arriveAt(character.group.position);
    if (this.collapsed) return;
    this._drawIn = Math.min(this._drawIn, mapaQueGira.virou ? ENTRE_QUADROS_S : Infinity) - dt;
    this._zoneIn -= dt;
    const pos = threeToL2(character.group.position, {});
    if (this._zoneIn <= 0 && this.nameEl && this._zones) {
      this._zoneIn = ZONE_INTERVAL_S;
      const rec = zoneAt(this._zones, pos);
      this.nameEl.textContent = rec?.name ? rec.name.split('\n')[0] : '';
    }
    if (this._drawIn > 0) return;
    this._drawIn = DRAW_INTERVAL_S;
    if (this.coordEl) this.coordEl.textContent = `${pos.x}, ${pos.y}, ${pos.z}`;
    this._draw(pos, character, entities, targetId);
  }

  _draw(centre, character, entities, targetId) {
    const { ctx, cw, ch } = this;
    const r = this.radius;
    const size = Math.max(cw, ch);
    ctx.save();
    ctx.fillStyle = WELL;
    ctx.fillRect(0, 0, cw, ch);
    // the square view is centred on the player; a non-square well crops it
    ctx.translate((cw - size) / 2, (ch - size) / 2);
    const hd = this._hdState === 'ok';
    if (hd) { ctx.fillStyle = this._hd.sea; ctx.fillRect(0, 0, size, size); }
    else if (this._hdState === 'failed') ctx.filter = OLD_MAP_FILTER;
    ctx.imageSmoothingQuality = 'high';
    ctx.save(); ctx.translate(size / 2, size / 2); ctx.rotate(mapaQueGira.giro); ctx.translate(-size / 2, -size / 2);
    if (hd || this._hdState === 'failed') {
      for (const tile of tilesForView(centre, alcanceGirado(r))) {
        const rect = tileWorldRect(tile);
        if (!apareceGirado(rect, centre, r)) continue;
        const a = worldToRadar({ x: rect.x0, y: rect.y0 }, centre, r, size);
        const b = worldToRadar({ x: rect.x1, y: rect.y1 }, centre, r, size);
        const { b: fim } = comFolga({ a, b });
        const img = this._tile(tile);
        if (img) ctx.drawImage(img, a.x, a.y, fim.x - a.x, fim.y - a.y);
        else if (hd) this._drawOverview(tile, a, fim);
        else this._drawFallback(rect, a, fim);
      }
    }
    ctx.restore();
    ctx.filter = 'none';
    pintarHora(ctx, size, size);
    this._freeOverview();
    this._drawPlaces(centre, r, size);
    this._drawMarkers(centre, r, size, entities, targetId);
    this._drawParty(centre, r, size, entities);
    this._drawQuestMarks(centre, r, size);
    this._drawFlag(centre, r, size);
    // yaw do three: frente = (sin, cos) em (x, z) -> L2 (sin, -cos)
    drawSelfArrow(ctx, size / 2, size / 2, character.group.rotation.y + mapaQueGira.giro, this.mobile ? 0.88 : 1.08);
    if (this.mobile) desenharNorte(ctx, size); else porNorte(this.northEl, cw + 8);
    ctx.restore();
  }

  /** Quadrante sem imagem própria: recorte do panorama (o mar já está pintado por baixo). */
  _drawOverview(tile, a, b) {
    if (hdTileSource(tile, this._hd) === 'overview') this._needOverview();
    if (!this._overview || hdTileSource(tile, this._hd) === 'sea') return;
    const c = overviewCrop(tile, this._hd);
    this.ctx.drawImage(this._overview, c.sx, c.sy, c.sw, c.sh, a.x, a.y, b.x - a.x, b.y - a.y);
  }

  /** Cidades, gatekeepers e lojas; dois no mesmo lugar: fica o mais importante. */
  _drawPlaces(centre, r, size) {
    if (!this._places.length) return;
    const dpr = this.canvas.width / this.cw, half = PLACE_ICON / 2;
    const spots = radarPlaces(this._places.map(p => ({ ...p, ...girado(p, centre) })), centre, r)
      .map(p => ({ sprite: iconOf(p), r: half, w: 0, h: 0, ...worldToRadar(p, centre, r, size) }));
    for (const s of layoutLabels(spots)) {
      if (s.icon) this.ctx.drawImage(this._icons.get(s.sprite, PLACE_ICON, dpr), s.x - half, s.y - half, PLACE_ICON, PLACE_ICON);
    }
  }

  /** Membros do grupo: a entidade visível é mais nova que a posição do pacote. */
  _drawParty(centre, r, size, entities) {
    for (const m of partyPositions()) {
      const e = entities?.entities?.get(m.id);
      const p = girado(e?.group ? threeToL2(e.group.position, this._tmp) : m, centre);
      if (Math.abs(p.x - centre.x) > r || Math.abs(p.y - centre.y) > r) continue;
      const s = worldToRadar(p, centre, r, size);
      drawDot(this.ctx, s.x, s.y, DOT_R.player, MAP_COLORS.party);
    }
  }

  /** Marcas do servidor (missão, localizar); fora da vista, borda com seta e distância. */
  _drawQuestMarks(centre, r, size) {
    const f = this.mobile ? FLAG.mobile : FLAG.desktop;
    for (const m of radarMarks()) {
      const pl = markerPlacement(girado(m, centre), centre, r, size, f.inset);
      drawQuestMark(this.ctx, pl.x, pl.y, f.r - 1);
      if (pl.inside) continue;
      this._drawFlagArrow(pl, f);
      if (!this.mobile) this._drawFlagDistance(pl, size, Math.hypot(m.x - centre.x, m.y - centre.y));
    }
  }

  /** Marcador do jogador; fora da vista vai à borda com seta e distância. */
  _drawFlag(centre, r, size) {
    const m = getMarker();
    if (!m) return;
    const f = this.mobile ? FLAG.mobile : FLAG.desktop;
    const pl = markerPlacement(girado(m, centre), centre, r, size, f.inset);
    drawMarkerSymbol(this.ctx, pl.x, pl.y, f.r);
    if (pl.inside) return;
    this._drawFlagArrow(pl, f);
    if (!this.mobile) this._drawFlagDistance(pl, size, Math.hypot(m.x - centre.x, m.y - centre.y));
  }

  /** Seta além do losango, na direção do marcador. */
  _drawFlagArrow(pl, { arrow, k }) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(pl.x, pl.y);
    ctx.rotate(pl.angle);
    ctx.translate(arrow, 0);
    ctx.beginPath();
    ctx.moveTo(4 * k, 0); ctx.lineTo(-2 * k, -4 * k); ctx.lineTo(-0.5 * k, 0); ctx.lineTo(-2 * k, 4 * k); ctx.closePath();
    ctx.fillStyle = MAP_COLORS.marker; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = MAP_COLORS.outline; ctx.stroke();
    ctx.restore();
  }

  _drawFlagDistance(pl, size, units) {
    const ctx = this.ctx;
    const x = Math.max(22, Math.min(size - 22, pl.x));   // não corta no canto
    const y = pl.y + (pl.y > size / 2 ? -17 : 17);       // do lado de dentro da vista
    const text = formatDistance(units, L2_TO_M);
    ctx.font = '700 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = MAP_COLORS.outline;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = '#fff'; ctx.fillText(text, x, y);
  }

  _drawFallback(rect, a, b) {
    if (!this._pieces) { this._pieces = []; worldmapPieces().then(p => { this._pieces = p; }).catch(() => {}); }
    if (!this._pieces.length || !this._geo) return;
    const g = this._geo;
    const sx = (rect.x0 - g.X0) / g.S, sy = (rect.y0 - g.Y0) / g.S;
    const sw = (rect.x1 - rect.x0) / g.S, sh = (rect.y1 - rect.y0) / g.S;
    drawPiecesRect(this._pieces, this.ctx, sx, sy, sw, sh, a.x, a.y, b.x - a.x, b.y - a.y);
  }

  _drawMarkers(centre, r, size, entities, targetId) {
    const ctx = this.ctx;
    const list = entities?.entities;
    if (!list) return;
    let npcs = 0;
    let target = null;
    for (const [id, e] of list) {
      const kind = markerKind(e, id, targetId);
      if (!kind || !e.group) continue;
      const p = girado(threeToL2(e.group.position, {}), centre);
      if (Math.abs(p.x - centre.x) > r || Math.abs(p.y - centre.y) > r) continue;
      if (kind === 'hostile' || kind === 'neutral') { if (++npcs > MAX_NPC_MARKERS) continue; }
      const s = worldToRadar(p, centre, r, size);
      if (kind === 'target') { target = s; continue; }
      drawDot(ctx, s.x, s.y, DOT_R[kind], MAP_COLORS[kind]);
    }
    if (target) drawTarget(ctx, target.x, target.y, this.mobile ? TARGET_R_MOBILE : DOT_R.target);
  }
}
