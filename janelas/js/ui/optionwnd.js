// OptionWnd — Janela de Configurações do Jogo (Options).
//
// Layout (owner's reference print, 2026-12-12):
//   barra de título  "Options" ao centro, atalho à direita, minimizar e fechar
//   lateral          busca "Find a setting", filtro ALL / CHANGED, categorias
//                    com contador "N changed", Developer em dourado
//   página           título + descrição, seções douradas com linha, linhas
//                    [ponto alterado] [nome / descrição] [controle à direita];
//                    linha dependente fica apagada com "Needs X on"
//   rodapé           fps · renderer · NPCs, "Restore page defaults", "Close"
//
// Definições das opções: ./options/option-defs.js. Aplicação no jogo
// (shaders, opacidade, áudio): ./options/option-apply.js. Linhas:
// ./options/option-controls.js. Visual: style.css, seção "OptionWnd".
//
// Atalhos: Shift+Cmd+E (Mac) / Shift+Alt+E (Windows), Alt+O, /options ou /opt.

import { applyWndStandard } from './wnd-standard.js';
import { addGoldFrame } from './kit-cliente.js';
import { ATMO_DEFAULTS } from '../atmosphere.js';
import { CATEGORIES, GRAPHICS_PRESETS, rowKeys } from './options/option-defs.js';
import { applySetting } from './options/option-apply.js';
import { buildRow } from './options/option-controls.js';

export { CATEGORIES };

const W = 860;
const H = 580;
const STORE_KEY = 'brpc_options';
const AUDIO_ENGINE_KEY = 'brpc.audio';   // AudioEngine's own saved volumes
const STATUS_MS = 500;
const SHORTCUT_HINT = /Mac|iPhone|iPad/.test(navigator.platform || '') ? 'Shift+Cmd+E' : 'Shift+Alt+E';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export function optionDefaults() {
  return {
    enterChat: true,
    autoTargetNext: true,
    partyLoot: 0,
    showSelfName: false,
    showMobNames: true,
    showDropNames: true,
    shadows: true,
    skillFx: true,
    groundDecals: true,
    grassFoliage: true,
    showFps: false,
    fov: 65,
    // AudioEngine defaults (js/audio.js _loadVolumes), so the first open
    // matches what the game already plays
    audioMaster: 0.7,
    audioMusic: 0.35,
    audioSfx: 0.8,
    audioAmbient: 0.45,
    audioUi: 0.6,
    audioVoice: 0.8,
    audioMasterMute: false,
    audioMusicMute: false,
    audioSfxMute: false,
    audioAmbientMute: false,
    audioUiMute: false,
    audioVoiceMute: false,
    // visual cliente aprovado pelo dono (chat com fade lateral): 30 / 60 / 80%
    chatOpacity: 0.3,
    shortcutOpacity: 0.6,
    windowsOpacity: 0.8,
    damageFloats: true,
    disableMobCancelTarget: true,
    chatBubbles: true,
    postProcessEnabled: true,
    bloomShader: true,
    bloomThreshold: 0.55,
    bloomIntensity: 1.00,
    ditherShader: true,
    waterCaustics: false,
    fxaaShader: true,
    fxaaThreshold: 0.031,
    acesTonemap: false,
    exposure: 1.45,
    contrast: 1.00,
    saturation: 1.00,
    bloomKnee: 0.50,
    causticsStrength: 0.12,
    causticsSpeed: 1.4,
    atmosphereFog: false,
    atmosphereDensity: 0.18,
    heatHaze: false,
    heatHazeStrength: 0.020,
    vignette: false,
    vignetteDarkness: 0.25,
    triplanarTerrain: true,
    targetAgressionTrack: true,
    hideDualCount: false,
    hideSkillSpam: false,
    ...ATMO_DEFAULTS,
  };
}

export class OptionWnd {
  constructor(parent = document.body, { onSettingChange, mobile = false } = {}) {
    this.onSettingChange = onSettingChange || (() => {});
    this.mobile = !!mobile;
    this.defaults = optionDefaults();
    this.settings = this._loadSettings();
    this._relogioAnterior = this.settings.atmoMode;
    this.defaults.atmoMode = this.settings.atmoMode = 'server';
    this.w = W;
    this.h = H;
    this.activeCategory = 'graphics';
    this.searchQuery = '';
    this.filter = 'all';   // 'all' | 'changed'

    this.root = el('div', 'ow-wnd');
    this.root.id = 'l2-optionwnd';
    this.root.style.cssText = `width:${W}px;height:${H}px;display:none;`;
    applyWndStandard(this.root);
    addGoldFrame(this.root);   // só as cores do padrão ouro (tamanho próprio)
    // selected (clicked/touched inside) = fully opaque until a click lands
    // elsewhere; then back to the .brpc-wnd idle opacity
    this.root.addEventListener('pointerdown', () => this.root.classList.add('is-selected'));
    document.addEventListener('pointerdown', (e) => {
      if (!this.root.contains(e.target)) this.root.classList.remove('is-selected');
    }, true);
    // typing in the search / value boxes must not reach the game's key bindings
    this.root.addEventListener('keydown', (e) => {
      if (e.target.matches('input')) e.stopPropagation();
    });

    this.root.append(this._buildHead(), this._buildBody(), this._buildFoot());
    this.win = this._windowApi();
    parent.appendChild(this.root);
    this.place({ left: Math.max(20, window.innerWidth / 2 - W / 2), top: 80 });

    this._render();
    this._applyAll();
  }

  // ------------------------------------------------------------- structure

  _buildHead() {
    const head = el('div', 'ow-head');
    head.appendChild(el('span', 'ow-head-spacer'));
    head.appendChild(el('span', 'ow-title', 'Options'));
    const right = el('div', 'ow-head-right');
    right.appendChild(el('span', 'ow-hint', SHORTCUT_HINT));
    const min = el('button', 'ow-head-btn', '—');
    min.type = 'button';
    min.title = 'Minimize';
    min.addEventListener('click', () => this.root.classList.toggle('is-min'));
    const close = el('button', 'ow-head-btn', '✕');
    close.type = 'button';
    close.title = 'Close';
    close.addEventListener('click', () => this.hide());
    for (const b of [min, close]) b.addEventListener('pointerdown', e => e.stopPropagation());
    right.append(min, close);
    head.appendChild(right);
    this.bar = head;
    return head;
  }

  _buildBody() {
    const body = el('div', 'ow-body');

    const side = el('div', 'ow-side');
    const search = el('label', 'ow-search');
    search.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M15.5 15.5L21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    const input = el('input');
    input.type = 'text';
    input.placeholder = 'Find a setting';
    input.spellcheck = false;
    input.addEventListener('input', () => {
      this.searchQuery = input.value.toLowerCase().trim();
      this._render();
    });
    search.appendChild(input);
    this.searchInput = input;

    const filters = el('div', 'ow-filters');
    this.filterBtns = {};
    for (const [id, label] of [['all', 'ALL'], ['changed', 'CHANGED']]) {
      const b = el('button', 'ow-filter', label);
      b.type = 'button';
      b.addEventListener('click', () => { this.filter = id; this._render(); });
      this.filterBtns[id] = b;
      filters.appendChild(b);
    }

    this.catList = el('div', 'ow-cats');
    const note = el('div', 'ow-side-note', 'Changes apply at once and are saved on this device.');
    side.append(search, filters, this.catList, note);

    const main = el('div', 'ow-main');
    this.pageHead = el('div', 'ow-page-head');
    this.pageTitle = el('span', 'ow-page-title');
    this.pageDesc = el('span', 'ow-page-desc');
    this.pageHead.append(this.pageTitle, this.pageDesc);
    this.content = el('div', 'ow-content');
    main.append(this.pageHead, this.content);

    body.append(side, main);
    return body;
  }

  _buildFoot() {
    const foot = el('div', 'ow-foot');
    this.statusEl = el('div', 'ow-statusbar');
    const btns = el('div', 'ow-foot-btns');
    const reset = el('button', 'ow-btn', 'Restore page defaults');
    reset.type = 'button';
    reset.addEventListener('click', () => this._resetCategoryDefaults());
    const close = el('button', 'ow-btn', 'Close');
    close.type = 'button';
    close.addEventListener('click', () => this.hide());
    btns.append(reset, close);
    foot.append(this.statusEl, btns);
    return foot;
  }

  // WndMgr / main.js expect win.bar, win.visible and place()
  _windowApi() {
    const root = this.root;
    return {
      root,
      bar: this.bar,
      get visible() { return root.style.display !== 'none'; },
      show: () => this.show(),
      hide: () => this.hide(),
      place: pos => this.place(pos),
    };
  }

  // ----------------------------------------------------------------- state

  _isChanged(row) {
    return rowKeys(row).some(k => this.settings[k] !== this.defaults[k]);
  }

  _isDisabled(row) {
    return !!row.needs && !this.settings[row.needs.key];
  }

  _descOf(row) {
    if (this._isDisabled(row)) return row.needs.text;
    return typeof row.desc === 'function' ? row.desc(this.settings) : row.desc;
  }

  _changedCount(cat) {
    const keys = new Set(cat.sections.flatMap(s => s.rows.flatMap(rowKeys)));
    let n = 0;
    for (const k of keys) if (this.settings[k] !== this.defaults[k]) n++;
    return n;
  }

  _set(key, val) {
    this.settings[key] = val;
    applySetting(key, val, this.settings);
    this._persist();
    this.onSettingChange(key, val, this.settings);
  }

  _ctx() {
    return {
      settings: this.settings,
      isChanged: row => this._isChanged(row),
      isDisabled: row => this._isDisabled(row),
      descOf: row => this._descOf(row),
      set: (key, val) => this._set(key, val),
      pick: (row, val) => { this._set(row.key, val); this._render(); },
      action: (row, val) => this._runAction(row, val),
    };
  }

  _runAction(row, val) {
    if (row.key === 'graphicsPreset') {
      this._applyGraphicsPreset(val);
    } else {
      // the handler writes what the preset changed back into settings
      this.onSettingChange(row.key, val, this.settings);
    }
    this._persist();
    this._render();
  }

  // Merges a GRAPHICS_PRESETS entry into the saved settings and applies it.
  _applyGraphicsPreset(name) {
    const preset = GRAPHICS_PRESETS[name];
    if (!preset) return;
    for (const [key, val] of Object.entries(preset.values)) this._set(key, val);
  }

  // ---------------------------------------------------------------- render

  _render() {
    this._statusRows = [];
    this._renderCategoryList();
    for (const [id, b] of Object.entries(this.filterBtns)) b.classList.toggle('is-on', id === this.filter);
    this.content.replaceChildren();

    const q = this.searchQuery;
    const cat = CATEGORIES.find(c => c.id === this.activeCategory) || CATEGORIES[0];
    if (q) {
      this.pageTitle.textContent = 'Search';
      this.pageDesc.textContent = `Settings matching “${this.searchInput.value.trim()}”.`;
    } else {
      this.pageTitle.textContent = cat.label;
      this.pageDesc.textContent = cat.desc;
    }

    const cats = q ? CATEGORIES : [cat];
    let shown = 0;
    for (const c of cats) {
      for (const section of c.sections) {
        const rows = section.rows.filter(r => this._rowVisible(r));
        if (!rows.length) continue;
        shown += rows.length;
        this.content.appendChild(this._sectionHead(q ? `${c.label} · ${section.title}` : section.title));
        for (const row of rows) {
          const r = buildRow(row, this._ctx(), () => this._render());
          if (r._refresh) this._statusRows.push(r._refresh);
          this.content.appendChild(r);
        }
      }
    }
    if (!shown) {
      this.content.appendChild(el('div', 'ow-empty',
        this.filter === 'changed' ? 'Nothing changed here — everything is at its default.' : 'No setting matches this search.'));
    }
  }

  _rowVisible(row) {
    if (this.filter === 'changed' && !this._isChanged(row)) return false;
    const q = this.searchQuery;
    if (!q) return true;
    const desc = typeof row.desc === 'function' ? row.desc(this.settings) : row.desc;
    return row.label.toLowerCase().includes(q) || (desc || '').toLowerCase().includes(q);
  }

  _sectionHead(title) {
    const h = el('div', 'ow-section');
    h.appendChild(el('span', 'ow-section-title', title));
    h.appendChild(el('span', 'ow-section-line'));
    return h;
  }

  _renderCategoryList() {
    this.catList.replaceChildren();
    for (const cat of CATEGORIES) {
      const item = el('button', 'ow-cat');
      item.type = 'button';
      if (cat.dev) item.classList.add('is-dev');
      if (cat.id === this.activeCategory && !this.searchQuery) item.classList.add('is-on');
      item.appendChild(el('span', 'ow-cat-label', cat.label));
      const n = this._changedCount(cat);
      if (n) item.appendChild(el('span', 'ow-cat-count', `${n} changed`));
      item.addEventListener('click', () => {
        this.activeCategory = cat.id;
        this.searchQuery = '';
        this.searchInput.value = '';
        this._render();
        this.content.scrollTop = 0;
      });
      this.catList.appendChild(item);
    }
  }

  // ---------------------------------------------------------- status bar

  _startStatus() {
    if (this._statusTimer) return;
    let frames = 0;
    let since = performance.now();
    const count = () => {
      frames++;
      if (this.win.visible) this._raf = requestAnimationFrame(count);
    };
    this._raf = requestAnimationFrame(count);
    this._statusTimer = setInterval(() => {
      const now = performance.now();
      const fps = Math.round((frames * 1000) / (now - since));
      frames = 0;
      since = now;
      this._paintStatus(fps);
      for (const fn of this._statusRows || []) fn();
    }, STATUS_MS);
    this._paintStatus(0);
  }

  _stopStatus() {
    clearInterval(this._statusTimer);
    cancelAnimationFrame(this._raf);
    this._statusTimer = 0;
  }

  _paintStatus(fps) {
    const w = window.__world;
    const parts = [`<b>${fps || '—'}</b> fps`];
    if (w?.renderer) parts.push(w.renderer.isWebGPURenderer ? 'WebGPU' : 'WebGL');
    const all = w?.entities?.all?.();
    if (all) parts.push(`NPCs <b>${all.filter(e => e.kind === 'npc').length}</b>`);
    this.statusEl.innerHTML = parts.join('<span class="ow-sep">|</span>');
  }

  // ------------------------------------------------------------- settings

  _resetCategoryDefaults() {
    const cat = CATEGORIES.find(c => c.id === this.activeCategory);
    if (!cat) return;
    const keys = new Set(cat.sections.flatMap(s => s.rows.flatMap(rowKeys)));
    for (const k of keys) {
      if (k in this.defaults && this.settings[k] !== this.defaults[k]) this._set(k, this.defaults[k]);
    }
    this._render();
  }

  // public: main.js and atmosphere.js call it for keys they own
  applySetting(key, val) {
    applySetting(key, val, this.settings);
  }

  _applyAll() {
    for (const [key, val] of Object.entries(this.settings)) {
      applySetting(key, val, this.settings);
      this.onSettingChange(key, val, this.settings);
    }
    this._persist();
  }

  _persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ ...this.settings, atmoMode: this._relogioAnterior, nivelGrafico: undefined }));
    } catch (e) { /* storage disabled: settings live for this session only */ }
  }

  _loadSettings() {
    const defaults = this.defaults;
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!parsed.bloomMigratedV1 && (parsed.bloomThreshold === undefined || parsed.bloomThreshold > 0.70)) {
          parsed.bloomThreshold = 0.55;
        }
        parsed.bloomMigratedV1 = true;
        // névoa passou a vir desligada (pedido do dono, 2026-12-12): converte
        // uma vez o "Automático" salvo antes; depois a escolha do jogador vale
        if (!parsed.fogOffV1) { parsed.atmoFogMode = 'desligada'; parsed.fogOffV1 = true; }
        // e voltou a vir ligada (dono, 2026-12-18): "Automático" uma vez para
        // todos, inclusive quem a migração acima desligou; depois vale a escolha
        if (!parsed.fogAutoV2) { parsed.atmoFogMode = 'auto'; parsed.fogAutoV2 = true; }
        if (parsed.bloomIntensity === undefined) parsed.bloomIntensity = 1.00;
        return this._mobileLite(this._seedAudio({ ...defaults, ...parsed }));
      }
    } catch (e) { /* corrupt or blocked storage: start from defaults */ }
    return this._mobileLite(this._seedAudio({ ...defaults, fogOffV1: true, fogAutoV2: true }));
  }

  // The old Audio sliders never reached the engine; what the player actually
  // heard is the engine's own saved mix. Carry it over once.
  _seedAudio(settings) {
    if (settings.audioSeededV1) return settings;
    const out = { ...settings, audioSeededV1: true };
    try {
      const saved = JSON.parse(localStorage.getItem(AUDIO_ENGINE_KEY) || '{}');
      const map = { master: 'audioMaster', music: 'audioMusic', sfx: 'audioSfx', ambient: 'audioAmbient', ui: 'audioUi', voice: 'audioVoice' };
      for (const [bus, key] of Object.entries(map)) {
        if (typeof saved[bus] === 'number' && saved[bus] > 0) out[key] = Math.min(1, saved[bus]);
      }
    } catch (e) { /* nothing saved by the engine yet */ }
    return out;
  }

  // Phones render the same scene as desktop; shadows (an extra scene pass) and
  // the full-screen post pipeline cost the most there. Turn both off ONCE per
  // device (settings saved before this profile included them as on); the
  // player can switch them back on in Options and that choice sticks.
  _mobileLite(settings) {
    if (!this.mobile || settings.mobileLiteV1) return settings;
    return { ...settings, shadows: false, postProcessEnabled: false, mobileLiteV1: true };
  }

  // --------------------------------------------------------------- window

  // mobile-mode is set by the mobile client at runtime; `mobile` at construction
  _isMobile() {
    return this.mobile || document.body.classList.contains('mobile-mode');
  }

  show() {
    this.root.classList.toggle('mobile-fullscreen-active', this._isMobile());
    this.root.classList.add('is-selected');
    this.root.style.display = 'flex';
    this._render();
    this._startStatus();
  }

  hide() {
    this.root.style.display = 'none';
    this._stopStatus();
  }

  toggle() {
    if (this.win.visible) this.hide();
    else this.show();
  }

  place(pos) {
    const s = this.root.style;
    if (pos.left != null) { s.left = `${pos.left}px`; s.right = 'auto'; }
    if (pos.top != null) { s.top = `${pos.top}px`; s.bottom = 'auto'; }
    if (pos.right != null) { s.right = `${pos.right}px`; s.left = 'auto'; }
    if (pos.bottom != null) { s.bottom = `${pos.bottom}px`; s.top = 'auto'; }
  }
}
