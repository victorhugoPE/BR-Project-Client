// WorldMapWnd — mapa do mundo HD (substitui o MinimapWnd expandido).
//
// Imagem em pirâmide KTX2 cifrada (worldmap-pack.js, worldmap-tiles.js): o panorama aparece na hora e,
// conforme o zoom, pedaços mais nítidos só da área visível. Canvas 2D, desenha
// só quando algo mudou. API pública igual à do MinimapWnd que o main.js usa:
// setMeta(), tick(), show/hide/toggle/visible/place/defaultPlace/win.bar.

import { applyWndStandard } from '../wnd-standard.js';
import { addGoldFrame } from '../kit-cliente.js';
import { L2Window } from '../window.js';
import { markerKind } from '../radar-math.js';
import { L2_TO_M } from '../../coords.js';
import { horaMudou } from '../../ponte/cor-do-mapa.js';
import { getMarker, onMarkerChange } from '../map-marker.js';
import { partyPositions, radarMarks } from '../map-overlay.js';
import {
  buildPyramid, fallbackMeta, chooseLevel, wantedChunks, viewRect, clampPpu, clampCentre,
  visibleTier, stepView, clamp, RING, MAX_DPR, OPEN_PPU,
} from './worldmap-math.js';
import { createTileStore, sharedDecoder } from './worldmap-tiles.js';
import { MAP_BASE, parseMapManifest } from './worldmap-pack.js';
import { preparePois, loadPois, filterPois } from './worldmap-poi.js';
import { createIconCache } from './worldmap-icons.js';
import { drawFrame, loadMapFonts } from './worldmap-render.js';
import { attachInput } from './worldmap-input.js';
import { buildChrome } from './worldmap-chrome.js';
import { motionMethods } from './worldmap-motion.js';
import { searchMethods } from './worldmap-search.js';
import { hudMethods } from './worldmap-hud.js';

const POI_URL = '/gamedata/worldmap-poi.json';
const LIVE_MS = 100;                // atualização das entidades: 10 Hz
const FREE_MS = 8000;               // celular: libera bitmaps depois de fechar
const SETTLE_MS = 300;              // espera o pedaço novo aparecer antes de soltar o antigo
const META_RETRY_MS = 5000;
const LAYERS_KEY = 'brpc.worldmap.layers';

function loadLayers() {
  try { return JSON.parse(localStorage.getItem(LAYERS_KEY) || '{}') || {}; } catch { return {}; }
}

export class WorldMapWnd {
  constructor(parent = document.body, { mobile = false, baseUrl = MAP_BASE, poiUrl = POI_URL } = {}) {
    this.mobile = !!mobile;
    this.baseUrl = baseUrl;
    this.poiUrl = poiUrl;
    this.defaultPlace = null;           // centralizada por CSS
    this.pyr = null;
    this._urls = null;                  // caminho lógico -> url do pedaço cifrado
    this.store = null;
    this.pois = [];
    this.layers = loadLayers();
    this.view = { cx: 0, cy: 0, ppu: OPEN_PPU };
    this.goal = null;
    this.size = { w: 800, h: 500 };
    this.dpr = 1;
    this.follow = true;
    this.player = null;
    this.dots = [];
    this.target = null;
    this.selected = null;
    this.hover = null;
    this.hits = [];
    this.icons = createIconCache();
    this._open = false;
    this._dirty = true;
    this._raf = 0;
    this._lastT = 0;
    this._lastTick = 0;
    this._fling = null;
    this._mouse = null;
    this._hud = {};
    this._reserved = null;
    this._fonts = null;
    this._fading = false;
    this._wanted = '';
    this._freeTimer = 0;
    this._centred = false;
    this._hasView = false;
    this._dismissed = false;
    this._metaTimer = 0;
    this._loadingMeta = false;
    this._build(parent);
    this._unMarker = onMarkerChange(() => { this._dirty = true; this._syncChip(); });
  }

  get visible() { return this._open; }
  get root() { return this.win.root; }

  _build(parent) {
    const root = document.createElement('div');
    root.id = 'brpc-worldmap';
    // celular: tela cheia; a classe impede o mobile-layout de reposicionar a janela
    root.className = this.mobile ? 'wm-mobile mobile-fullscreen-active' : '';
    root.style.display = 'none';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Mapa do mundo');
    applyWndStandard(root);
    addGoldFrame(root);
    // mouse e toque dentro da janela não chegam ao jogo; o keyup chega sempre, senão
    // uma tecla de andar solta com o foco aqui ficaria presa
    for (const t of ['pointerdown', 'pointerup', 'mousedown', 'touchstart', 'wheel', 'contextmenu', 'dblclick']) {
      root.addEventListener(t, (e) => e.stopPropagation());
    }
    root.addEventListener('keydown', (e) => this._onKey(e));
    this.ui = buildChrome(root, { layers: this.layers });
    parent.appendChild(root);
    this.win = {
      // no celular o cabeçalho não arrasta a janela: o WndMgr recebe uma barra solta
      root, bar: this.mobile ? document.createElement('div') : this.ui.bar, closeBtn: this.ui.close, onClose: null,
      get visible() { return root.style.display !== 'none'; },
      show: () => this.show(), hide: () => this.hide(), toggle: (f) => this.toggle(f),
      place: (o) => this.place(o),
    };
    this.ctx = this.ui.canvas.getContext('2d', { alpha: false });
    this._resetInput = attachInput(this.ui.canvas, this._inputHandlers());
    this._wire();
    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(this.ui.stage);
  }

  _wire() {
    const u = this.ui;
    // busca e botão de fechar não iniciam o arrasto do cabeçalho (WndMgr)
    u.close.addEventListener('pointerdown', (e) => e.stopPropagation());
    u.input.parentElement.addEventListener('pointerdown', (e) => e.stopPropagation());
    u.close.addEventListener('click', () => this.hide());
    u.btns.zoomIn.addEventListener('click', () => this._zoomButton(2));
    u.btns.zoomOut.addEventListener('click', () => this._zoomButton(0.5));
    u.btns.me.addEventListener('click', () => this.centerOnPlayer());
    u.btns.layers.addEventListener('click', () => this._showLayers(u.pop.hidden));
    for (const [id, cb] of Object.entries(u.checks)) {
      cb.addEventListener('change', () => {
        this.layers[id] = cb.checked;
        try { localStorage.setItem(LAYERS_KEY, JSON.stringify(this.layers)); } catch { /* sem armazenamento */ }
        this._dirty = true;
      });
    }
    this._wireHud();
    this._wireSearch();
    u.canvas.addEventListener('pointerdown', () => {
      this._dismissed = !u.pop.hidden || !u.results.hidden;   // este toque só fecha o menu
      this._showLayers(false);
      u.results.hidden = true;
    });
  }

  // ---------- dados ----------

  /** Lê o manifesto do pacote e a lista de pontos. Barato: a imagem só carrega ao abrir. */
  async setMeta() {
    if (this._loadingMeta) return this;
    this._loadingMeta = true;
    const [meta, pois] = await Promise.all([
      this.hasImagery ? null : this._json(`${this.baseUrl}manifest.json`),
      this.pois.length ? null : loadPois(this.poiUrl),
    ]);
    this._loadingMeta = false;
    if (!this.hasImagery) {
      const urls = parseMapManifest(meta, this.baseUrl);
      const pyr = urls && buildPyramid(meta);
      if (pyr) this._urls = urls;
      else console.warn('[worldmap] manifesto do mapa ausente: mapa sem imagem');
      this.hasImagery = !!pyr;
      this.pyr = pyr || this.pyr || buildPyramid(fallbackMeta());
    }
    if (!this.pois.length) {
      if (!pois) console.warn('[worldmap] worldmap-poi.json ausente: mapa sem pontos');
      this.pois = pois || [];
    }
    this._dirty = true;
    if (this._open) { this._startImagery(); this._retryMeta(); }
    return this;
  }

  /** Com o mapa aberto e algum dado faltando, tenta de novo de tempos em tempos. */
  _retryMeta() {
    clearTimeout(this._metaTimer);
    if (!this._open || (this.hasImagery && this.pois.length)) return;
    this._metaTimer = setTimeout(() => this.setMeta(), META_RETRY_MS);
  }

  /** Para testes/demonstração: define os pontos direto. */
  setPois(list) { this.pois = preparePois(list); this._dirty = true; }

  async _json(url) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }

  _startImagery() {
    if (!this.hasImagery || this.store) { this._requestTiles(true); return; }
    this.store = createTileStore({
      loader: (u, s) => sharedDecoder().load(u, s),
      maxChunks: this.mobile ? 14 : 32,   // em pedaços de 1024 px (4 MB cada)
      settleMs: SETTLE_MS,
      onLoad: () => { this._dirty = true; },
    });
    this._requestTiles(true);
  }

  /** Segura os pedidos de pedaços até o primeiro tick (ou 400 ms, se o jogador não vier). */
  _holdTiles(on) {
    clearTimeout(this._holdTimer);
    this._hold = on;
    if (on) this._holdTimer = setTimeout(() => this._holdTiles(false), 400);
    else { this._wanted = ''; this._dirty = true; }
  }

  _url(path) { return this._urls.get(path); }

  _requestTiles(force = false) {
    if (!this.store || !this.pyr || !this._open) return;
    const v = this.view, tag = `${v.cx.toFixed(0)}|${v.cy.toFixed(0)}|${v.ppu.toFixed(5)}|${this.size.w}x${this.size.h}@${this.dpr}`;
    if (!force && tag === this._wanted) return;
    this._wanted = tag;
    const z = chooseLevel(this.pyr, v.ppu, this.dpr);
    const inner = viewRect(v, this.size, 0), outer = viewRect(v, this.size, RING);
    const list = [{ key: 'world', url: this._url(this.pyr.overview.file), pinned: true,
      meta: { z: 0, ...this.pyr.rect } }];
    // sem jogador ainda a vista é provisória: só o panorama, sem gastar pedidos
    if (!this._hold) {
      for (const c of wantedChunks(this.pyr, z, outer, inner, { x: v.cx, y: v.cy })) list.push({ key: c.key, url: this._url(c.path), meta: c, cost: c.cost });
    }
    this.store.want(list);
  }

  // ---------- janela ----------

  show() {
    clearTimeout(this._freeTimer);
    const was = this._open;
    if (was) return this;
    this.win.root.style.display = 'flex';
    this._open = true;
    if (this.mobile) document.body.classList.add('brpc-worldmap-open');   // convites por cima (worldmap.css)
    // abre sempre no jogador: a posição guardada é de quando o mapa fechou
    this.follow = true;
    this._centred = false;
    this._lastTick = 0;
    this.goal = null;
    this._fonts ||= loadMapFonts().then(() => { this._dirty = true; });
    this._panelsMoved();
    this._resize();
    if (!this._hasView) this._initialView();
    this._holdTiles(true);
    this._syncLayers();
    if (this.pyr) this._startImagery();
    if (!this.hasImagery || !this.pois.length) this.setMeta();
    this._loop0();
    this._dirty = true;
    if (!this.mobile) this.ui.canvas.focus({ preventScroll: true });
    L2Window.soundHook?.('WorldMapWnd', 0);
    return this;
  }

  hide() {
    if (!this._open) return this;
    this._open = false;
    this.win.root.style.display = 'none';
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    document.body.classList.remove('brpc-worldmap-open');
    this.stopMotion();
    this._resetInput();               // gesto no meio não continua com o mapa fechado
    this._mouse = null;
    clearTimeout(this._holdTimer);
    clearTimeout(this._metaTimer);
    this.store?.want([]);
    this._showLayers(false);
    this.ui.results.hidden = true;
    if (this.win.root.contains(document.activeElement)) document.activeElement.blur();
    L2Window.soundHook?.('WorldMapWnd', 1);
    if (this.mobile) this._freeTimer = setTimeout(() => this._free(), FREE_MS);
    this.win.onClose?.();
    return this;
  }

  toggle(force) { return (force ?? !this._open) ? this.show() : this.hide(); }

  place(o = {}) {
    const s = this.win.root.style;
    if (o.left != null) { s.left = `${o.left}px`; s.right = 'auto'; }
    if (o.top != null) { s.top = `${o.top}px`; s.bottom = 'auto'; }
    return this;
  }

  onDefaultPosition() {
    const s = this.win.root.style;
    s.left = s.top = s.right = s.bottom = '';
  }

  /** Mantém a janela alcançável depois de mover/redimensionar. */
  repairPosition() {
    const s = this.win.root.style;
    if (this.mobile) { s.left = s.top = s.right = s.bottom = ''; return; }   // tela cheia ignora posição salva
    if (!s.left || !this._open) return;   // fechada mede 0x0 e perderia a posição salva
    const r = this.win.root.getBoundingClientRect();
    s.left = `${clamp(r.left, 0, Math.max(0, innerWidth - r.width))}px`;
    s.top = `${clamp(r.top, 0, Math.max(0, innerHeight - r.height))}px`;
  }

  _free() {
    this.store?.dispose(); this.store = null;
    this.icons.clear();
    this._wanted = '';
  }

  _resize() {
    const r = this.ui.stage.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    if (w === this.size.w && h === this.size.h && dpr === this.dpr && this.ui.canvas.width) return;
    this.size = { w, h }; this.dpr = dpr;
    this._reserved = null;
    this.ui.canvas.width = Math.round(w * dpr);
    this.ui.canvas.height = Math.round(h * dpr);
    if (this.pyr) this._clampView();
    this._dirty = true;
    if (this._open && this.pyr) this._draw(performance.now());   // mudar o tamanho apaga o canvas: redesenha já
  }

  _initialView() {
    // sem jogador ainda: mostra o mundo e espera o primeiro tick para centrar nele
    const p = this.player || (this.pyr && { x: (this.pyr.rect.x0 + this.pyr.rect.x1) / 2, y: (this.pyr.rect.y0 + this.pyr.rect.y1) / 2 });
    if (!p) return;
    this._centred = !!this.player;
    const ppu = this._hasView ? this.view.ppu : OPEN_PPU;   // reabre com o último zoom
    this._hasView = this._centred;
    this.view = { cx: p.x, cy: p.y, ppu: this.pyr ? clampPpu(this.pyr, ppu, this.size.w, this.size.h, this.dpr) : ppu };
    this._clampView();
  }

  _clampView() {
    const v = this.view;
    v.ppu = clampPpu(this.pyr, v.ppu, this.size.w, this.size.h, this.dpr);
    const c = clampCentre(this.pyr, v.cx, v.cy, v.ppu, this.size.w, this.size.h);
    v.cx = c.cx; v.cy = c.cy;
  }

  // ---------- dados ao vivo ----------

  /** Chamado todo quadro pelo main.js; só trabalha a 10 Hz e com o mapa aberto. */
  tick(character, entities, targetId) {
    if (!this._open || !character?.group) return;
    const now = performance.now();
    if (now - this._lastTick < LIVE_MS) return;
    this._lastTick = now;
    const gp = character.group.position;
    this.player = { x: gp.x / L2_TO_M, y: -gp.z / L2_TO_M, yaw: character.group.rotation.y };
    this._collectDots(entities, targetId);
    if (this.follow && this.pyr) {
      if (!this._centred) { this._initialView(); this.goal = null; this._holdTiles(false); }
      else if (!this.goal?.anchor) this._setGoal({ cx: this.player.x, cy: this.player.y, ppu: this.goal?.ppu ?? this.view.ppu });
    }
    this._syncChip();
    this._syncCard();
    this._dirty = true;
  }

  _collectDots(entities, targetId) {
    const out = [];
    const list = entities?.entities;
    if (list) {
      for (const [id, e] of list) {
        const kind = markerKind(e, id, targetId);
        if (!kind || !e.group) continue;
        out.push({ kind, x: e.group.position.x / L2_TO_M, y: -e.group.position.z / L2_TO_M });
        if (out.length > 400) break;
      }
    }
    // last, so a member is painted over its own yellow player dot
    for (const m of partyPositions()) {
      const p = list?.get(m.id)?.group?.position;
      out.push({ kind: 'party', x: p ? p.x / L2_TO_M : m.x, y: p ? -p.z / L2_TO_M : m.y });
    }
    this.dots = out;
  }

  // ---------- laço de desenho ----------

  _loop0() {
    this._lastT = performance.now();
    this._raf = requestAnimationFrame((t) => this._frame(t));
  }

  _frame(t) {
    if (!this._open) return;
    const dt = Math.min(64, t - this._lastT);
    this._lastT = t;
    if (Math.min(window.devicePixelRatio || 1, MAX_DPR) !== this.dpr) this._resize();   // foi para outro monitor
    this._animate(dt);
    if (this._dirty || this._fading || horaMudou(this)) this._draw(t);
    this._raf = requestAnimationFrame((n) => this._frame(n));
  }

  _animate(dt) {
    if (!this.pyr) return;
    if (this._fling) {
      const f = this._fling;
      this._pan(f.vx * dt, f.vy * dt);
      const k = Math.exp(-dt / 325);
      f.vx *= k; f.vy *= k;
      if (Math.hypot(f.vx, f.vy) < 0.02) this._fling = null;
    }
    if (this.goal) {
      const moving = stepView(this.view, this.goal, dt);
      this._clampView();
      this._dirty = true;
      if (!moving) this.goal = null;
    }
  }

  _draw(t) {
    this._dirty = false;
    const pyr = this.pyr;
    if (pyr) this._requestTiles();
    const cache = this.store;
    const st = {
      size: this.size, dpr: this.dpr, view: this.view, sea: pyr?.sea || '#0b3a52', store: cache, now: t,
      pois: pyr ? filterPois(this.pois, this.layers, visibleTier(this.view.ppu)) : [],
      selected: this.selected, hover: this.hover, icons: this.icons, mobile: this.mobile,
      player: this.player, dots: this.dots, live: this.layers.live !== false,
      marker: getMarker(), quests: radarMarks(), reserved: this._reservedAreas(),
    };
    const res = drawFrame(this.ctx, st);
    this.hits = res.hits;
    this._fading = res.fading;
    this._syncHover();
    this._syncScale();
  }

  dispose() {
    this.hide();
    clearTimeout(this._freeTimer);
    this._unMarker?.();
    this._ro?.disconnect();
    cancelAnimationFrame(this._raf);
    this._free();
    this.win.root.remove();
  }
}

Object.assign(WorldMapWnd.prototype, motionMethods, searchMethods, hudMethods);
