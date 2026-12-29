// Mobile Touch Controls: Dynamic Floating Joystick (Esquerda) e Superfície Canvas 2D Dedicada (Direita)
// Action Pad 252x170, Utility Strip 176x64 e Coordenação de Telas

import { posicaoNaRoda } from '../ponte/paginas.js';
import { naRoda, porNaRoda } from '../ponte/macros-da-roda.js';
import * as THREE from 'three';
import { skillMeta, skillInfo, itemMeta, itemInfo, actionMeta, actionInfo } from '../gamedata.js';
import { activeInventory } from './inventorywnd.js';
import { mobileLayout } from './mobile-layout.js';
import { SkillClass } from '../skillclass.js';
import { applyWndStandard } from './wnd-standard.js';
import { MENU_GLYPHS, medallionDataUrl } from './menu-icons.js';
import { MobileMenuWnd } from './mobilemenuwnd.js';
import { WheelShortcutWnd } from './wheelshortcutwnd.js';
import { buildWheelGeometry, loadWheelLayout, saveWheelLayout, activeWheelSlots } from './wheel-layout.js';

// Segurar o botão central da roda por este tempo liga/desliga o autofarm.
export const CORE_HOLD_MS = 600;

// Botão central = ação principal da classe. Fighter: ataque básico (adaga).
// Mago (classe mística): a magia principal — dano mágico de alvo único com
// maior poder no nível aprendido (Wind Strike no início, Blaze depois).
const CORE_ART_FIGHTER = '/ui/icons/attack_medallion.png';
const CORE_ART_MAGE = '/ui/icons/attack_medallion_mage.png';

/** learned: Map(id -> {level, passive, disabled}) do SkillList do servidor. */
export function pickPrimaryNuke(learned, skillClass = SkillClass) {
  let best = null, bestPower = -1;
  for (const [id, sk] of learned || []) {
    if (!sk || sk.passive || sk.disabled) continue;
    const e = skillClass.get(id);
    if (!e || e.st !== 'MDAM' || e.t !== 'ONE' || !e.off || !e.mg) continue;
    const pw = Array.isArray(e.n?.power) ? e.n.power[Math.max(0, Math.min(e.n.power.length, sk.level || 1) - 1)] : (e.n?.power ?? 0);
    if (pw > bestPower) { best = id; bestPower = pw; }
  }
  return best;
}

const DOUBLE_TAP_MS = 320;

// Roda: 16 atalhos em 2 bancos de 8. O atalho n (0..15) é a posição linear n
// da barra (12 por página): 1–12 = página 1 (F1–F12 do desktop), 13–16 =
// página 2, slots 1–4.
export const WHEEL_SLOTS = 16;
export const WHEEL_BANK = 8;
export function wheelShortcutPos(n) { return posicaoNaRoda(n); }
// Orbes de consumíveis (HP/MP/Shots/Buff): última página, fora dos 16 da roda.
export const CONSUMABLE_PAGE = 9;

export const MOBILE_ACTION_WIDTH = 252;
export const MOBILE_ACTION_HEIGHT = 170;
export const MOBILE_UTILITY_WIDTH = 280;   // 5 medalhões de 56px
export const MOBILE_UTILITY_HEIGHT = 56;   // uma fileira de 5 medalhões
const UTILITY_HIT_RADIUS = 27;          // metade do passo de 56px entre botões
const UTILITY_SLIDE_TOLERANCE = 12;     // deslize permitido durante o toque

// Definição exata dos alvos geométricos (ACTION_HITS)
export const ACTION_HITS = [
  { kind: 'action', slotIndex: 0, x: 155, y: 34, radius: 20, hitRadius: 28, label: '1' },
  { kind: 'action', slotIndex: 1, x: 96, y: 64, radius: 20, hitRadius: 28, label: '2' },
  { kind: 'action', slotIndex: 2, x: 214, y: 64, radius: 20, hitRadius: 28, label: '3' },
  { kind: 'action', slotIndex: 5, x: 155, y: 93, radius: 20, hitRadius: 28, label: '6' },
  { kind: 'action', slotIndex: 3, x: 96, y: 122, radius: 20, hitRadius: 28, label: '4' },
  { kind: 'action', slotIndex: 4, x: 214, y: 122, radius: 20, hitRadius: 28, label: '5' },
  { kind: 'target', x: 31, y: 65, radius: 22, hitRadius: 28, label: 'TARGET' },
  { kind: 'attack', x: 31, y: 131, radius: 22, hitRadius: 28, label: 'ATTACK' },
  { kind: 'rotate', x: 240, y: 156, radius: 10, hitRadius: 18, label: '↻' },
];

// Barra do topo (mobile): 5 medalhões numa fileira, com os ícones do desktop
// (menu-icons.js): Status, Inventário, Serviços, Chat e Config — este abre a
// MobileMenuWnd com os demais atalhos e opções.
export const UTILITY_HITS = [
  { id: 'status', label: 'Status', x: 28, y: 28, icon: medallionDataUrl(MENU_GLYPHS.character) },
  { id: 'inventory', label: 'Inventário', x: 84, y: 28, icon: medallionDataUrl(MENU_GLYPHS.inventory) },
  // Serviços (Teleporte / Suporte Mágico / Itens Shop): só funciona nas cidades
  { id: 'services', label: 'Serviços', x: 140, y: 28, icon: medallionDataUrl(MENU_GLYPHS.map) },
  // Chat: abre/fecha a caixa de chat (começa fechada; resumo em chat-feed.js)
  { id: 'chat', label: 'Chat', x: 196, y: 28, icon: medallionDataUrl(MENU_GLYPHS.chat) },
  { id: 'menu', label: 'Config', x: 252, y: 28, icon: medallionDataUrl(MENU_GLYPHS.menu, { danger: true }) },
];

function itemIdOf(objectId) {
  const inv = activeInventory();
  const it = inv && inv.items && inv.items.get(objectId);
  return it ? it.itemId : null;
}

/**
 * Blindagem global de hardware e gestos mobile (mobile-selection-guard):
 * Impede 100% de seleções de texto acidentais, lupas do iOS, contextmenu e arrastos nativos.
 */
export function installMobileSelectionGuard() {
  const editable = (node) => {
    const el = node instanceof Element ? node : node?.parentElement;
    return !!el?.closest('input, textarea, [contenteditable="true"]');
  };

  const preventGuard = (event) => {
    if (editable(event.target)) return;
    event.preventDefault();
  };

  const clearNativeSelection = () => {
    const selection = document.getSelection();
    if (selection?.rangeCount && !(editable(selection.anchorNode) && editable(selection.focusNode))) {
      selection.removeAllRanges();
    }
  };

  const touchTouch = (event) => {
    if (!editable(event.target)) clearNativeSelection();
  };

  document.addEventListener('selectionchange', clearNativeSelection, { passive: true });
  document.addEventListener('touchstart', touchTouch, { capture: true, passive: true });
  document.addEventListener('touchmove', touchTouch, { capture: true, passive: true });
  document.addEventListener('touchend', touchTouch, { capture: true, passive: true });
  document.addEventListener('selectstart', preventGuard, true);
  document.addEventListener('contextmenu', preventGuard, true);
  document.addEventListener('dragstart', preventGuard, true);
}

const STORAGE_KEY_LAYOUT = 'brpc.mobile_wheel_layout_v1';

function isHealingOrConsumable(s, metaInfo = null) {
  if (!s) return false;
  const name = (metaInfo?.name || '').toLowerCase();
  const icon = (metaInfo?.icon || '').toLowerCase();

  if (s.type === 'item') {
    // Poções, elixires, bandagens, soulshots e scrolls
    return name.includes('potion') || name.includes('heal') || name.includes('elixir') ||
           name.includes('scroll') || name.includes('shot') || name.includes('bandage') ||
           icon.includes('potion') || icon.includes('scroll') || icon.includes('shot');
  }
  if (s.type === 'skill') {
    // Skills de cura e suporte vital
    return name.includes('heal') || name.includes('cure') || name.includes('recovery') ||
           name.includes('vitalize') || name.includes('purif') || name.includes('resurrect') ||
           icon.includes('heal') || icon.includes('recovery');
  }
  return false;
}

// O que o botão de tela cheia consegue fazer neste navegador (2026-12-19: no
// Edge e no Safari não funcionava). 'standalone' = aberto pelo ícone da Tela de
// Início (já sem barras); 'api'/'webkit' = Fullscreen API; 'install-hint' = sem
// API para páginas (Safari do iPhone): só dá pelo ícone da Tela de Início.
export function fullscreenSupport(doc = document, win = globalThis.window) {
  const standalone = !!(win?.navigator?.standalone
    || win?.matchMedia?.('(display-mode: standalone), (display-mode: fullscreen)')?.matches);
  if (standalone) return 'standalone';
  const el = doc.documentElement;
  if (el?.requestFullscreen && doc.fullscreenEnabled !== false) return 'api';
  if (el?.webkitRequestFullscreen) return 'webkit';
  return 'install-hint';
}

export const FS_INSTALL_HINT = 'Neste navegador a tela cheia vem pelo ícone do jogo: toque em Compartilhar e depois em "Adicionar à Tela de Início". Abra o jogo pelo ícone.';
export const FS_REFUSED_HINT = 'O navegador não liberou a tela cheia. Toque de novo no botão; se não abrir, adicione o jogo à Tela de Início pelo menu do navegador.';

// Aviso curto perto do botão (some sozinho).
function showFsHint(text) {
  const prev = document.getElementById('mobile-fs-hint');
  prev?.remove();
  const box = document.createElement('div');
  box.id = 'mobile-fs-hint';
  box.setAttribute('role', 'status');
  box.textContent = text;
  box.addEventListener('pointerdown', (e) => { e.stopPropagation(); box.remove(); });
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 7000);
}

// Botão de tela cheia do celular (HUD do jogo e seleção de personagem usam o mesmo).
// Devolve { btn, destroy }: o chamador anexa o btn onde quiser; destroy() solta os
// listeners de document (necessário quando a tela que o contém é removida).
export function createFullscreenButton() {
  const btn = document.createElement('button');
  btn.className = 'mobile-fullscreen-btn';
  btn.id = 'btn-mobile-fullscreen';
  btn.setAttribute('aria-label', 'Tela Cheia');
  btn.title = 'Tela Cheia';
  btn.innerHTML = `
        <svg class="fs-icon-enter" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
        </svg>`;

  const isFullscreen = () => {
    const doc = document;
    return fullscreenSupport(doc) === 'standalone'
      || !!(doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || doc.msFullscreenElement);
  };
  // Em tela cheia o botão some (CSS .hidden / body.is-fullscreen); fora dela volta o ícone de entrar.
  const checkFsState = () => {
    const isFs = isFullscreen();
    document.body.classList.toggle('is-fullscreen', isFs);
    btn.classList.toggle('hidden', isFs);
    // o botão aparece/some: o mapa se reposiciona (não fica por cima dele)
    requestAnimationFrame(() => mobileLayout?.applyAllMobileHUD?.());
    // A trava de orientação só vale em tela cheia e em alguns navegadores: nunca pode lançar.
    if (isFs) {
      try { screen.orientation?.lock?.('landscape')?.catch?.(() => {}); } catch { /* ignora */ }
    }
  };

  const toggleFullscreen = () => {
    try {
      const doc = document;
      const el = doc.documentElement;
      if (!isFullscreen()) {
        const how = fullscreenSupport(doc);
        if (how === 'install-hint') { showFsHint(FS_INSTALL_HINT); return; }
        if (how === 'api') {
          el.requestFullscreen({ navigationUI: 'hide' }).then(checkFsState)
            .catch(() => { checkFsState(); if (!isFullscreen()) showFsHint(FS_REFUSED_HINT); });
        } else {
          el.webkitRequestFullscreen();
        }
      } else {
        if (doc.exitFullscreen) doc.exitFullscreen().then(checkFsState).catch(() => {});
        else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
      }
      setTimeout(checkFsState, 300);
    } catch (err) {
      console.warn('[MobileControls] Erro ao alternar tela cheia:', err);
    }
  };

  // A tela cheia só é liberada num gesto que o navegador aceita como "ativação":
  // para toque isso é o clique (dedo saindo da tela), não o pointerdown — o
  // Chrome tolerava o pointerdown, o Edge e o Safari não. O pointerdown só não
  // deixa o toque chegar ao jogo.
  btn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleFullscreen();
  });
  document.addEventListener('fullscreenchange', checkFsState);
  document.addEventListener('webkitfullscreenchange', checkFsState);
  checkFsState();

  return {
    btn,
    destroy() {
      document.removeEventListener('fullscreenchange', checkFsState);
      document.removeEventListener('webkitfullscreenchange', checkFsState);
    },
  };
}

// Labels drawn over the world (names, HP bars, damage numbers): written every frame, never a window.
const WORLD_LABELS = '#nameplates, #overlays, #damage-floats';

/** Can this DOM change open or close a window? A style only counts on the window itself. The
 *  open-window check reads computed styles, and ran in every frame because names move. */
export function mayOpenPanel({ type, attributeName, target }, panels) {
  if (type === 'attributes' && attributeName === 'style') return target.matches(panels);
  return !target.closest(WORLD_LABELS);
}

export class MobileControls {
  constructor({ keys, followCam, shortcutWnd = null, onAction = () => {}, onAttack = () => {}, onNextTarget = () => {} }) {
    this.keys = keys;
    this.followCam = followCam;
    this.shortcutWnd = shortcutWnd;
    this.onAction = onAction;
    this.onAttack = onAttack;
    this.onNextTarget = onNextTarget;
    this.active = false;
    this.skillBankOffset = 0;

    // Joystick Analógico Dinâmico (Floating Joystick com Vetor Contínuo 360°)
    this.joystick = {
      active: false,
      touchId: null,
      originX: 0,
      originY: 0,
      currentX: 0,
      currentY: 0,
      normX: 0,
      normY: 0,
      magnitude: 0,
      maxRadius: 52,
      deadzone: 0.08
    };

    // Câmera Gestual (Swipe & Pinch)
    this._camTouch = { id: null, lastX: 0, lastY: 0 };
    this._canvasCamDrag = null;
    this._pinch = { active: false, initialDist: 0, initialZoom: 0 };
    this.isCameraGesturing = false;

    // Segurar o botão central (ATK) por CORE_HOLD_MS chama isto (autofarm,
    // dono 2026-12-16); o toque rápido continua sendo o ataque/skill.
    this.onCoreHold = null;

    // Canvas 2D Dedicado para a Roda de Ações e Combate (320x310)
    this.canvas = null;
    this.ctx = null;
    this.dpr = 1;
    this.canvasWidth = 320;
    this.canvasHeight = 310;
    this._imageCache = new Map(); // url -> HTMLImageElement
    this._needsRedraw = true;

    // Canvas 2D Dedicado para a Utility Strip (176x64)
    this.utilityCanvas = null;
    this.utilityCtx = null;
    this.utilitySlots = this._createUtilitySlots();
    this._needsUtilityRedraw = true;
    this._activeUtilityPointer = null;
    this._pressUtilityTarget = null;
    this._utilityVisible = true;
    this._utilityMode = 'menu'; // 'menu' | 'fps' | 'hidden'
    this._utilityLastTap = 0;
    this._utilityLastTapPos = { x: 0, y: 0 };
    this._utilityWakeZone = null;
    this._fpsTimer = null;
    this._gameplayControlsInitialized = false;

    this.isMage = false;          // classe mística: o centro lança a magia principal
    try { this.invertCamera = localStorage.getItem('brpc.camInvert') === '1'; } catch { this.invertCamera = false; }
    // Definição dos Slots com o Botão de Ataque Maior, Arco de Skills e 4 Consumíveis
    // Arranjo das rodas (1 ou 2, escala e 6/8 slots), escolhido na tela de
    // edição e salvo no aparelho (wheel-layout.js).
    this.wheelLayout = loadWheelLayout();
    this.slots = this._createDefaultSlots();
    this._loadCustomLayout();

    // Estado de Interação Touch / Drag
    this._activePointer = null;
    this._longPressTimer = null;
    this._pressTarget = null;
    this._pressStartTime = 0;
    this._pressStartPos = { x: 0, y: 0 };

    this.init();
  }

  _createUtilitySlots() {
    // hitRadius cobre a faixa inteira de cada botão (centros a 56px um do
    // outro): com 20px havia vãos entre os medalhões, e dois toques rápidos
    // num vão trocavam a barra de modo (FPS / oculta) — o Menu "não abria".
    return UTILITY_HITS.map(h => ({
      ...h,
      radius: 18,
      hitRadius: UTILITY_HIT_RADIUS,
      pressed: false,
    }));
  }

  /** Tela atual para o layout das rodas: quadrante BR da grade 3x3 e a escala
   *  (px de tela por px lógico) que antes vinha do transform do CSS. */
  _wheelEnv() {
    const W = window.innerWidth, H = window.innerHeight;
    const metrics = mobileLayout.computeGeometry(W, H);
    const mobileScale = Math.min(1.05, Math.max(0.72, H / 450));     // = _applyViewportScale
    let wheelScale = 0.77;
    try {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--l2-wheel-scale'));
      if (v > 0) wheelScale = v;
    } catch { /* sem CSS ainda */ }
    return { W, H, S: mobileScale * wheelScale, BR: metrics.quadrants.BR };
  }

  _createDefaultSlots() {
    // Roda principal (ATK no centro, slots 1–8, botão de banco com roda única)
    // e, se escolhida, a segunda (próximo alvo no centro, slots 9–16), com os
    // centros dentro do quadrante BR (wheel-layout.js).
    let env = null;
    try { if (typeof window !== 'undefined' && window.innerWidth) env = this._wheelEnv(); } catch { env = null; }
    const geo = env ? buildWheelGeometry(this.wheelLayout, env) : buildWheelGeometry(this.wheelLayout);
    this._wheelGeo = geo;
    this.canvasWidth = geo.canvasW;
    this.canvasHeight = geo.canvasH;
    if (this.wheelLayout.count === 2) this.skillBankOffset = 0;   // banco 2 = segunda roda
    const core = geo.slots.find(sl => sl.type === 'attack');
    // Arte do medalhão central (dono, 2026-12-10): aro dourado + orbe azul
    // com a adaga. Desenhada inteira, com pulso azul e onda ao tocar.
    if (core) core.medallion = CORE_ART_FIGHTER;
    return geo.slots;
  }

  /** Aplica um arranjo novo das rodas (tela de edição) e salva no aparelho. */
  applyWheelLayout(layout) {
    this.wheelLayout = saveWheelLayout(layout);
    this._pressTarget = null;
    this._activePointer = null;
    if (this.canvas) this._setupCanvas();
    else this.slots = this._createDefaultSlots();
    this.syncSkillWheel();
    if (this._wheelEditor) this._wheelEditor.setActiveSlots(activeWheelSlots(this.wheelLayout));
    return this.wheelLayout;
  }

  // The mobile wheel intentionally uses the canonical layout on every load.
  // A previous drag must not survive F5 and reorder the controls unexpectedly.
  _loadCustomLayout() {}
  _saveCustomLayout() {}

  init() {
    const urlParams = new URLSearchParams(window.location.search);
    const forceMobile = urlParams.get('mobile') === '1';
    const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0) || forceMobile;

    if (!isTouch && !forceMobile) return;
    this.active = true;
    document.body.classList.add('mobile-mode');

    // A tela de login deve usar o caminho nativo do navegador. Não instale
    // nenhum guard/handler global antes que ela seja removida.
    if (document.getElementById('login-screen')) {
      document.body.classList.add('mobile-login-mode');
      return;
    }

    this.activateGameplayControls();
  }

  activateGameplayControls() {
    if (!this.active || this._gameplayControlsInitialized) return;
    this._gameplayControlsInitialized = true;
    document.body.classList.remove('mobile-login-mode');

    // Ativa a blindagem global de gestos e seleções apenas no jogo.
    installMobileSelectionGuard();
    this._applyViewportScale();
    window.addEventListener('resize', () => {
      this._applyViewportScale();
      this._setupCanvas();
      this.syncSkillWheel();
    });

    this._buildOrientationWarning();
    this._buildGamepadDOM();
    this._setupCanvas();
    this._setupUtilityCanvas();
    this._bindFloatingJoystick();
    this._bindCanvasEvents();
    this._bindUtilityCanvasEvents();
    this._bindGestureCamera();
    this._installMobilePanelCoordination();
    this.syncSkillWheel();

    // Alinha todos os elementos do HUD às caixas calculadas da grade 3x3
    setTimeout(() => {
      mobileLayout.applyAllMobileHUD();
    }, 100);
  }

  _applyViewportScale() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const scale = Math.min(1.05, Math.max(0.72, H / 450));
    document.documentElement.style.setProperty('--l2-mobile-scale', String(scale));

    // Injeta geometria precisa do joystick a partir da grade 3x3 do MobileLayoutManager
    try {
      const metrics = mobileLayout.computeGeometry(W, H);
      const blocks = mobileLayout.computeBlocks(metrics);
      if (blocks?.joystick) {
        document.documentElement.style.setProperty('--l2-joy-diameter', `${blocks.joystick.diameter}px`);
        document.documentElement.style.setProperty('--l2-joy-knob', `${blocks.joystick.knobDiameter}px`);
      }
    } catch (_) {}
  }

  _buildOrientationWarning() {
    if (document.getElementById('mobile-portrait-warning')) return;
    const warn = document.createElement('div');
    warn.id = 'mobile-portrait-warning';
    warn.innerHTML = `
      <div class="phone-rotate-icon">📱🔄</div>
      <div class="phone-rotate-text">Gire o celular para o modo horizontal (Widescreen)</div>
    `;
    document.body.appendChild(warn);
  }

  _buildGamepadDOM() {
    if (document.getElementById('mobile-gamepad')) return;
    const overlay = document.createElement('div');
    overlay.id = 'mobile-gamepad';
    overlay.innerHTML = `
      <!-- Sem botões de zoom nem ↻ do canto (dono, 2026-12-13): zoom só por
           pinça; a troca de banco é o botão dourado da roda -->
      <!-- Utility Strip Dedicado (176x64 - Sempre Visível no Topo Direito) -->
      <canvas id="mobile-utility-strip-canvas" class="touch-mobile-utility" width="176" height="64"></canvas>
      <div id="mobile-stamina-shortcuts" class="mobile-stamina-shortcuts" hidden aria-label="Atalhos de janelas">
        <button type="button" data-mobile-window="inventory" aria-label="Inventário" title="Inventário">▣</button>
        <button type="button" data-mobile-window="status" aria-label="Status" title="Status">♙</button>
        <button type="button" data-mobile-window="clan" aria-label="Clã" title="Clã">♜</button>
        <button type="button" data-mobile-window="skills" aria-label="Skills" title="Skills">✦</button>
      </div>

      <!-- Zona de Toque Dedicada do Joystick (Metade Esquerda - Blindagem Total Mobile) -->
      <div id="joystick-touch-zone" class="joystick-touch-zone"></div>

      <!-- Joystick Flutuante (Base + Knob) -->
      <div class="floating-joystick-base" id="joystick-base">
        <div class="joystick-outer-ring"></div>
        <div class="joystick-dir"></div>
        <div class="floating-joystick-knob" id="joystick-knob"></div>
      </div>

      <!-- Canvas 2D Dedicado do Action Pad (252x170) -->
      <canvas id="mobile-combat-wheel-canvas" class="touch-mobile-actions mobile-combat-canvas" width="252" height="170"></canvas>
    `;
    document.body.appendChild(overlay);

    // Botão de Fullscreen (helper compartilhado com a seleção de personagem)
    overlay.prepend(createFullscreenButton().btn);

  }

  _setupUtilityCanvas() {
    const canvas = document.getElementById('mobile-utility-strip-canvas');
    if (!canvas) return;
    this.utilityCanvas = canvas;
    // regra de ouro: 75% parada, 100% ao tocar (mesma classe is-active)
    applyWndStandard(canvas);
    canvas.classList.add('brpc-wnd--bare');
    canvas.classList.add('is-dimmed');
    canvas.setAttribute('aria-label', 'Barra de utilidades mobile');
    canvas.setAttribute('role', 'application');
    this.utilityCtx = canvas.getContext('2d', { alpha: true });

    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
    canvas.width = MOBILE_UTILITY_WIDTH * dpr;
    canvas.height = MOBILE_UTILITY_HEIGHT * dpr;
    canvas.style.width = `${MOBILE_UTILITY_WIDTH}px`;
    canvas.style.height = `${MOBILE_UTILITY_HEIGHT}px`;

    this.utilityCtx.scale(dpr, dpr);
    for (const slot of this.utilitySlots) this._preloadImage(slot.icon);
    this._needsUtilityRedraw = true;
    this.renderUtility();
  }

  _setUtilityVisible(visible) {
    this._utilityVisible = visible;
    if (visible && this._utilityMode === 'hidden') {
      this._utilityMode = 'menu';
    }
    if (this.utilityCanvas) {
      this.utilityCanvas.style.display = visible ? 'block' : 'none';
    }
    if (this._utilityWakeZone) {
      this._utilityWakeZone.style.pointerEvents = visible ? 'none' : 'auto';
      this._utilityWakeZone.classList.toggle('is-waiting-wake', !visible);
    }
  }

  _cycleUtilityMode() {
    if (this._fpsTimer) {
      clearInterval(this._fpsTimer);
      this._fpsTimer = null;
    }

    if (this._utilityMode === 'menu') {
      this._utilityMode = 'fps';
      this._utilityVisible = true;
      if (this.utilityCanvas) this.utilityCanvas.style.display = 'block';
      if (this._utilityWakeZone) this._utilityWakeZone.style.pointerEvents = 'none';
      this.renderUtility();
      this._fpsTimer = setInterval(() => {
        if (this._utilityMode === 'fps') this.renderUtility();
      }, 250);
    } else if (this._utilityMode === 'fps') {
      this._utilityMode = 'hidden';
      this._utilityVisible = false;
      if (this.utilityCanvas) this.utilityCanvas.style.display = 'none';
      if (this._utilityWakeZone) {
        this._utilityWakeZone.style.pointerEvents = 'auto';
        this._utilityWakeZone.classList.add('is-waiting-wake');
      }
    } else {
      this._utilityMode = 'menu';
      this._utilityVisible = true;
      if (this.utilityCanvas) this.utilityCanvas.style.display = 'block';
      if (this._utilityWakeZone) {
        this._utilityWakeZone.style.pointerEvents = 'none';
        this._utilityWakeZone.classList.remove('is-waiting-wake');
      }
      this.renderUtility();
    }
    if (navigator.vibrate) navigator.vibrate(30);
  }

  _bindUtilityCanvasEvents() {
    if (!this.utilityCanvas) return;
    const canvas = this.utilityCanvas;

    // Cria a zona de wake invisível no mesmo local para reativar via duplo toque se a barra estiver oculta
    let wakeZone = document.getElementById('mobile-utility-wake-zone');
    if (!wakeZone) {
      wakeZone = document.createElement('div');
      wakeZone.id = 'mobile-utility-wake-zone';
      wakeZone.className = 'mobile-utility-wake-zone';
      document.body.appendChild(wakeZone);
    }
    this._utilityWakeZone = wakeZone;
    wakeZone.style.pointerEvents = 'none';

    let wakeLastTap = 0;
    let wakeLastPos = { x: 0, y: 0 };
    wakeZone.addEventListener('pointerdown', (e) => {
      if (this._utilityVisible && this._utilityMode !== 'hidden') return;
      const now = performance.now();
      const dist = Math.hypot(e.clientX - wakeLastPos.x, e.clientY - wakeLastPos.y);
      if (now - wakeLastTap <= DOUBLE_TAP_MS && dist < 15) {
        e.preventDefault();
        e.stopPropagation();
        wakeLastTap = 0;
        this._cycleUtilityMode();
        return;
      }
      wakeLastTap = now;
      wakeLastPos = { x: e.clientX, y: e.clientY };
    });

    let dimTimer = null;
    const activateFullOpacity = () => {
      canvas.classList.remove('is-dimmed');
      canvas.classList.add('is-active');
      if (dimTimer) clearTimeout(dimTimer);
      dimTimer = setTimeout(() => {
        canvas.classList.remove('is-active');
        canvas.classList.add('is-dimmed');
      }, 3500);
    };

    const getPos = (e) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = MOBILE_UTILITY_WIDTH / Math.max(1, rect.width);
      const scaleY = MOBILE_UTILITY_HEIGHT / Math.max(1, rect.height);
      return {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY,
      };
    };

    const hitSlot = (pos) => {
      if (this._utilityMode !== 'menu') return null;
      return this.utilitySlots.find(s => Math.hypot(pos.x - s.x, pos.y - s.y) <= (s.hitRadius || 20));
    };

    canvas.addEventListener('pointerdown', (e) => {
      activateFullOpacity();
      // um toque anterior que perdeu o pointerup não pode travar a barra
      if (this._activeUtilityPointer !== null && !canvas.hasPointerCapture?.(this._activeUtilityPointer)) {
        if (this._pressUtilityTarget) this._pressUtilityTarget.pressed = false;
        this._activeUtilityPointer = null;
        this._pressUtilityTarget = null;
      }
      if (this._activeUtilityPointer !== null || e.button !== 0) return;

      const now = performance.now();
      const dist = Math.hypot(e.clientX - this._utilityLastTapPos.x, e.clientY - this._utilityLastTapPos.y);
      const isDoubleTap = (now - this._utilityLastTap <= DOUBLE_TAP_MS) && dist < 15;

      const pos = getPos(e);
      const target = hitSlot(pos);

      // Se for duplo toque no canvas (no modo FPS, ou fora dos botões no modo Menu):
      if (isDoubleTap && (this._utilityMode === 'fps' || !target)) {
        e.preventDefault();
        e.stopPropagation();
        this._utilityLastTap = 0;
        if (this._pressUtilityTarget) {
          this._pressUtilityTarget.pressed = false;
          this._pressUtilityTarget = null;
        }
        this._activeUtilityPointer = null;
        this._cycleUtilityMode();
        return;
      }
      this._utilityLastTap = now;
      this._utilityLastTapPos = { x: e.clientX, y: e.clientY };

      if (!target) return;

      e.preventDefault();
      e.stopPropagation();
      try { canvas.setPointerCapture?.(e.pointerId); } catch (_) {}
      this._activeUtilityPointer = e.pointerId;
      this._pressUtilityTarget = target;
      target.pressed = true;
      this.renderUtility();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (this._activeUtilityPointer !== e.pointerId || !this._pressUtilityTarget) return;
      e.preventDefault();
      const pos = getPos(e);
      // tolerância extra: um dedo que escorrega um pouco não cancela o toque
      const isOver = Math.hypot(pos.x - this._pressUtilityTarget.x, pos.y - this._pressUtilityTarget.y)
        <= (this._pressUtilityTarget.hitRadius || UTILITY_HIT_RADIUS) + UTILITY_SLIDE_TOLERANCE;
      if (this._pressUtilityTarget.pressed !== isOver) {
        this._pressUtilityTarget.pressed = isOver;
        this.renderUtility();
      }
    });

    const endUtilityPress = (e) => {
      if (this._activeUtilityPointer !== e.pointerId) return;
      e.preventDefault();
      try {
        if (canvas.hasPointerCapture?.(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
      const target = this._pressUtilityTarget;
      this._activeUtilityPointer = null;
      this._pressUtilityTarget = null;

      if (target) {
        const wasPressed = target.pressed;
        target.pressed = false;
        this.renderUtility();
        if (wasPressed) {
          this._triggerUtilityAction(target);
        }
      }
    };

    canvas.addEventListener('pointerup', endUtilityPress);
    canvas.addEventListener('pointercancel', endUtilityPress);
    canvas.addEventListener('lostpointercapture', endUtilityPress);
  }

  _triggerUtilityAction(target) {
    if (navigator.vibrate) navigator.vibrate(25);
    this._runMenuAction(target.id);
    this._needsUtilityRedraw = true;
    this.renderUtility();
  }

  /** Ações da barra do topo e da janela MENU (mesmos ids). */
  _runMenuAction(id) {
    const w = window.__world;
    switch (id) {
      case 'buffs': document.body.classList.toggle('mobile-buffs-hidden'); break;
      case 'chat':
        if (w?.chat?.root?.classList.contains('mobile-hidden')) w.chat.showMobileChat?.();
        else w?.chat?.hideMobileChat?.();
        break;
      case 'inventory': w?.inventory?.toggle?.(); break;
      case 'menu': this._mobileMenu().toggle(); break;
      case 'skills': w?.skillWnd?.toggle?.(); break;
      // Status / Missões / Clã / Macros abrem a janela Personagem (tela cheia)
      case 'status': if (w?.charPanel) w.charPanel.toggle('status'); else w?.charSheet?.toggle?.(); break;
      case 'quests': if (w?.charPanel) w.charPanel.toggle('quest'); else w?.questWnd?.toggle?.(); break;
      case 'map': w?.minimapWnd?.toggle?.(); break;
      case 'clan': if (w?.charPanel) w.charPanel.toggle('clan'); else w?.clanWnd?.toggle?.(); break;
      case 'market': w?.marketWnd?.toggle?.(); break;
      case 'friends': w?.friends?.toggle(); break;
      case 'services': if (w?.inPeaceZone) w?.servicesPanel?.toggle?.('gk'); break;
      case 'actions': w?.actionWnd?.toggle?.(); break;
      case 'gminspect': document.dispatchEvent(new CustomEvent('brpc-gm-inspect')); break;
      case 'system': w?.optionWnd?.toggle?.(); break;   // dono: Sistema abre Options (Shift+Cmd+E)
      case 'macros': if (w?.charPanel) w.charPanel.toggle('macros'); else w?.macroWnd?.toggle?.(); break;
      case 'options': w?.optionWnd?.toggle?.(); break;
      case 'unstuck': document.dispatchEvent(new CustomEvent('brpc-destravar')); break;
      case 'petition': w?.petitionWnd?.toggle?.(); break;
      case 'community': w?.boardWnd?.toggle?.(); break;
      case 'bosses': w?.raidBossInfoWnd?.toggle?.(); break;
      case 'sevensigns': w?.sevenSignsWnd?.toggle?.(); break;
      case 'heroes': w?.heroTowerWnd?.toggle?.(); break;
      case 'restart': w?.restartToSelect?.(); break;
      case 'logout': w?.confirmQuit?.(); break;   // desloga e volta à tela de login
      case 'cam-reset': (w?.followCam || this.followCam)?.resetToDefaultView?.(); break;
      case 'cam-invert':
        this.invertCamera = !this.invertCamera;
        try { localStorage.setItem('brpc.camInvert', this.invertCamera ? '1' : '0'); } catch {}
        break;
    }
  }

  _isMenuToggleOn(id) {
    if (id === 'buffs') return !document.body.classList.contains('mobile-buffs-hidden');
    if (id === 'chat') return !window.__world?.chat?.root?.classList.contains('mobile-hidden');
    if (id === 'cam-invert') return !!this.invertCamera;
    if (id === 'services') return !!window.__world?.inPeaceZone;
    if (id === 'gminspect') return document.body.classList.contains('ar-gm-tools-gm');
    return false;
  }

  _mobileMenu() {
    if (!this._menuWnd) {
      this._menuWnd = new MobileMenuWnd(document.body, {
        onAction: (id) => { this._runMenuAction(id); this._needsUtilityRedraw = true; this.renderUtility(); },
        isOn: (id) => this._isMenuToggleOn(id),
      });
    }
    return this._menuWnd;
  }

  renderUtility() {
    if (!this.utilityCtx || !this.utilityCanvas) return;
    const ctx = this.utilityCtx;
    ctx.clearRect(0, 0, MOBILE_UTILITY_WIDTH, MOBILE_UTILITY_HEIGHT);

    // MODO TELEMETRIA FPS (Barra minimalista de até 150px de largura)
    if (this._utilityMode === 'fps') {
      const barW = 144;
      const barH = 34;
      const startX = MOBILE_UTILITY_WIDTH - barW - 6;
      const startY = 14;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(startX, startY, barW, barH, 8);
      ctx.fillStyle = 'rgba(8, 12, 18, 0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Ponto de pulso em verde
      const fps = window.__currentFps || 60;
      const ms = window.__currentMs || '16.6';
      ctx.beginPath();
      ctx.arc(startX + 14, startY + barH / 2, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = fps >= 50 ? '#4ade80' : fps >= 30 ? '#facc15' : '#f87171';
      ctx.fill();
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 6;

      // Texto de FPS e milissegundos
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${fps} FPS`, startX + 24, startY + barH / 2 - 1);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${ms}ms`, startX + barW - 10, startY + barH / 2 - 1);
      ctx.restore();
      return;
    }

    // MODO MENU: 4 medalhões (arte do desktop). Anel dourado = janela visível.
    // Serviços fica apagado fora da cidade (zona de paz).
    for (const slot of this.utilitySlots) {
      const { x, y, pressed, icon } = slot;
      ctx.globalAlpha = slot.id === 'services' && !window.__world?.inPeaceZone ? 0.35 : 1;
      const size = (pressed ? 0.92 : 1) * 46;
      if (this._isMenuToggleOn(slot.id)) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, size / 2 + 1.5, 0, Math.PI * 2);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#e8cf8a';
        ctx.shadowColor = 'rgba(242, 217, 143, 0.85)';
        ctx.shadowBlur = 8;
        ctx.stroke();
        ctx.restore();
      }
      const img = icon && this._imageCache.get(icon);
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
        ctx.shadowBlur = 5;
        ctx.shadowOffsetY = 2;
        ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Coordenação de Telas (mobile-viewport-layout.ts):
   * Sempre que uma janela de painel relevante (Inventário, NPC Dialog, Skills, etc.)
   * estiver aberta, adiciona a classe html.touch-mobile-panel-open para ocultar
   * o joystick e o Action Pad, evitando poluição e toques acidentais.
   */
  _installMobilePanelCoordination() {
    const root = document.documentElement;
    const MAJOR_PANELS = [
      '#l2-mobilemenu',
      '#brpc-charpanel',
      '#brpc-servicespanel',
      '#brpc-adminpanel',
      '#ar-gm-tools-wnd',
      '#brpc-vstore',
      '#l2-wheelsc',
      '#l2-inventorywnd',
      '#l2-skillwnd',
      '#l2-clanwnd',
      '#l2-npcdialog',
      '#l2-optionwnd',
      '#l2-actionwnd',
      '#l2-recipewnd',
      '#l2-questwnd',
      '#brpc-worldmap',
      '#l2-boardwnd',
      '#l2-multisellwnd',
      '#l2-shopwnd',
      '#l2-warehousewnd',
      '#l2-hennawnd',
      '#l2-menumasterwnd',
      // every gold window (manor, siege, craft store, try-on, freight, command channel,
      // pet, forge, party rooms, community...) and the glass ones by id
      '.ew-wnd',
      '#ar-friends-wnd',
      '#l2-macrolistwnd',
      '#l2-macroeditwnd',
      '.dialog-box',
      '.l2wnd:not(#l2-statuswnd):not(#l2-abnormalwnd):not(#l2-targetstatuswnd)'
    ];

    // Windows as tall as the screen: their X falls under the utility strip, which
    // floats above everything. While one is open the HUD goes below the windows.
    const TALL_WINDOWS = ['#l2-warehousewnd', '#l2-boardwnd', '#l2-variationwnd', '#l2-enchantwnd', '#l2-skillenchantwnd', '#l2-raidbossinfownd', '#l2-petitionwnd',
      '#l2-sevensignswnd', '#l2-partymatchwnd', '#l2-herotowerwnd', '#brpc-adminpanel', '#ar-gm-tools-wnd',
      '.ew-wnd', '#l2-clanwnd', '#ar-friends-wnd', '#l2-macrolistwnd', '#l2-macroeditwnd'];
    const isOpen = el => !!el && !el.classList.contains('is-hidden') && el.style.display !== 'none' && getComputedStyle(el).display !== 'none';

    const checkOpenPanels = () => {
      document.body.classList.toggle('mobile-hud-below', TALL_WINDOWS.some(sel => isOpen(document.querySelector(sel))));
      let anyOpen = false;
      let isInventoryShowcase = false;

      const invEl = document.getElementById('l2-inventorywnd');
      if (invEl && invEl.classList.contains('mobile-fullscreen-active') && invEl.style.display !== 'none' && getComputedStyle(invEl).display !== 'none') {
        isInventoryShowcase = true;
      }

      for (const sel of MAJOR_PANELS) {
        const els = document.querySelectorAll(sel);
        for (const el of els) {
          if (el && !el.classList.contains('is-hidden') && el.style.display !== 'none' && getComputedStyle(el).display !== 'none') {
            anyOpen = true;
            break;
          }
        }
        if (anyOpen) break;
      }
      root.classList.toggle('touch-mobile-panel-open', anyOpen);
      document.body.classList.toggle('touch-mobile-panel-open', anyOpen);
      root.classList.toggle('mobile-inventory-open', isInventoryShowcase);
      document.body.classList.toggle('mobile-inventory-open', isInventoryShowcase);
    };

    const anyPanel = [...new Set([...MAJOR_PANELS, ...TALL_WINDOWS])].join(', ');
    const observer = new MutationObserver((records) => {
      if (records.some(r => mayOpenPanel(r, anyPanel))) checkOpenPanels();
    });

    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class']
    });

    checkOpenPanels();
  }

  _setupCanvas() {
    const canvas = document.getElementById('mobile-combat-wheel-canvas');
    if (!canvas) return;
    // Regra de ouro: translúcida em repouso, 100% ao tocar (skill, ATK, consumível)
    applyWndStandard(canvas);
    canvas.classList.add('brpc-wnd--bare');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });

    // rodas recalculadas para a tela atual (quadrante BR, escala, arranjo)
    this.slots = this._createDefaultSlots();
    const geo = this._wheelGeo;
    const S = geo.scale;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
    this.dpr = dpr;
    canvas.width = Math.round(this.canvasWidth * S * dpr);
    canvas.height = Math.round(this.canvasHeight * S * dpr);
    // posição e tamanho em px de tela (o CSS lê estas variáveis com !important)
    canvas.style.setProperty('--l2-wheel-left', `${geo.left}px`);
    canvas.style.setProperty('--l2-wheel-top', `${geo.top}px`);
    canvas.style.setProperty('--l2-wheel-w', `${geo.width}px`);
    canvas.style.setProperty('--l2-wheel-h', `${geo.height}px`);
    // anel do autofarm sobre o ATK (main.js #wheel-autofarm-fx)
    const root = document.documentElement.style;
    root.setProperty('--l2-core-x', `${geo.centers[0].x}px`);
    root.setProperty('--l2-core-y', `${geo.centers[0].y}px`);
    root.setProperty('--l2-core-d', `${108 * S * (this.wheelLayout?.wheels?.[0]?.scale ?? 1)}px`);

    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.scale(dpr * S, dpr * S);
    this._needsRedraw = true;
    this.render();
  }

  _bindFloatingJoystick() {
    const zone = document.getElementById('joystick-touch-zone');
    const base = document.getElementById('joystick-base');
    const knob = document.getElementById('joystick-knob');
    if (!base || !knob) return;

    const targetEl = zone || window;

    const resetKnob = () => {
      knob.style.transition = 'transform 0.12s cubic-bezier(0.16, 1, 0.3, 1)';
      knob.style.transform = 'translate(-50%, -50%)';
      base.classList.remove('active');
      base.style.setProperty('--joy-mag', '0');
      base.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      base.style.left = 'max(28px, env(safe-area-inset-left))';
      base.style.bottom = 'var(--l2-joy-rest-bottom)';   // alinhado ao centro do ATK
      base.style.top = 'auto';
      base.style.transform = 'scale(var(--l2-mobile-scale, 1))';
      this.joystick.normX = 0;
      this.joystick.normY = 0;
      this.joystick.magnitude = 0;
      this._updateJoystickKeys(0, 0);
    };

    const onStart = (e) => {
      if (!this.active || this.joystick.active) return;
      // Restrito ESTRITAMENTE ao quadrante inferior esquerdo (nunca no meio nem no topo da tela)
      // ...e nunca encostando no chat: o joystick (que nasce sob o dedo) termina
      // antes da borda esquerda da caixa, com folga do próprio raio.
      const chatRect = document.getElementById('chat')?.getBoundingClientRect();
      const chatLeft = chatRect && chatRect.width > 0 ? chatRect.left : Infinity;
      const joyRadius = (base.offsetWidth || 126) / 2;
      const maxW = Math.min(320, window.innerWidth * 0.38, chatLeft - joyRadius - 8);
      const minH = window.innerHeight - Math.min(290, window.innerHeight * 0.48);
      if (e.clientX > maxW || e.clientY < minH) return;
      if (e.target?.closest && e.target.closest('#mobile-portrait-warning, #login-screen, #chat, #chat-feed, #mobile-combat-wheel-canvas, button')) return;

      e.preventDefault();
      e.stopPropagation();
      if (zone) zone.setPointerCapture?.(e.pointerId);

      const touchX = e.clientX;
      const touchY = e.clientY;

      base.style.transition = 'none';
      base.style.left = `${touchX}px`;
      base.style.top = `${touchY}px`;
      base.style.bottom = 'auto';
      base.style.transform = 'translate(-50%, -50%) scale(var(--l2-mobile-scale, 1))';

      this.joystick.active = true;
      this.joystick.touchId = e.pointerId;
      this.joystick.originX = touchX;
      this.joystick.originY = touchY;
      this.joystick.currentX = touchX;
      this.joystick.currentY = touchY;

      base.classList.add('active');
      knob.style.transition = 'none';
      knob.style.transform = 'translate(-50%, -50%)';
    };

    const onMove = (e) => {
      if (!this.joystick.active || e.pointerId !== this.joystick.touchId) return;
      e.preventDefault();
      this._processJoystickMovement(e.clientX, e.clientY);
    };

    const onEnd = (e) => {
      if (e.pointerId === this.joystick.touchId) {
        if (zone && zone.hasPointerCapture?.(e.pointerId)) {
          zone.releasePointerCapture(e.pointerId);
        }
        this.joystick.active = false;
        this.joystick.touchId = null;
        resetKnob();
      }
    };

    targetEl.addEventListener('pointerdown', onStart, { passive: false });
    targetEl.addEventListener('pointermove', onMove, { passive: false });
    targetEl.addEventListener('pointerup', onEnd);
    targetEl.addEventListener('pointercancel', onEnd);
    targetEl.addEventListener('lostpointercapture', onEnd);
  }

  _processJoystickMovement(clientX, clientY) {
    const knob = document.getElementById('joystick-knob');
    const dx = clientX - this.joystick.originX;
    const dy = clientY - this.joystick.originY;
    const dist = Math.hypot(dx, dy);
    const maxR = this.joystick.maxRadius;

    const clampedDist = Math.min(dist, maxR);
    const angle = Math.atan2(dy, dx);

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;

    if (knob) {
      knob.style.transform = `translate(calc(-50% + ${knobX}px), calc(-50% + ${knobY}px))`;
      // arco de direção: ângulo (0° = para cima) e força pela distância
      const base = knob.parentElement;
      base?.style.setProperty('--joy-angle', `${(angle * 180) / Math.PI + 90}deg`);
      base?.style.setProperty('--joy-mag', String(Math.min(1, clampedDist / maxR)));
    }

    const deadzone = this.joystick.deadzone * maxR;
    if (dist < deadzone) {
      this.joystick.normX = 0;
      this.joystick.normY = 0;
      this.joystick.magnitude = 0;
      this._updateJoystickKeys(0, 0);
      return;
    }

    const effectiveDist = Math.min(1.0, (dist - deadzone) / (maxR - deadzone));
    this.joystick.normX = Math.cos(angle) * effectiveDist;
    this.joystick.normY = Math.sin(angle) * effectiveDist;
    this.joystick.magnitude = effectiveDist;

    this._updateJoystickKeys(this.joystick.normX, this.joystick.normY);
  }

  getMoveDirection() {
    if (!this.active || !this.joystick.active || this.joystick.magnitude <= 0) {
      return null;
    }

    const yaw = this.followCam ? this.followCam.yaw : 0;
    // Vetor frontal para onde a câmera está olhando no plano XZ:
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    // Vetor que aponta rigorosamente para a DIREITA da tela (fwd × (0, 1, 0)):
    const right = new THREE.Vector3(fwd.z, 0, -fwd.x);

    // No joystick de tela:
    // -normY é para cima na tela (avança na direção da câmera)
    // +normX é para a direita na tela (move para a direita física visível)
    const forwardAmount = -this.joystick.normY;
    const rightAmount = this.joystick.normX;

    // Combina os componentes com os sinais físicos reais 1:1
    const move = fwd.multiplyScalar(forwardAmount).add(right.multiplyScalar(rightAmount));
    return move.lengthSq() > 0.0001 ? move.normalize() : null;
  }

  _updateJoystickKeys(normX, normY) {
    const DEADZONE = 0.22;
    if (Math.abs(normX) < DEADZONE && Math.abs(normY) < DEADZONE) {
      this.keys.delete('KeyW');
      this.keys.delete('KeyS');
      this.keys.delete('KeyA');
      this.keys.delete('KeyD');
      return;
    }

    if (normY < -DEADZONE) this.keys.add('KeyW'); else this.keys.delete('KeyW');
    if (normY > DEADZONE) this.keys.add('KeyS'); else this.keys.delete('KeyS');
    if (normX < -DEADZONE) this.keys.add('KeyA'); else this.keys.delete('KeyA');
    if (normX > DEADZONE) this.keys.add('KeyD'); else this.keys.delete('KeyD');
  }

  // --- Gestão de Eventos e Toque na Superfície Canvas 2D ---
  _bindCanvasEvents() {
    if (!this.canvas) return;

    const getCanvasPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvasWidth / rect.width;
      const scaleY = this.canvasHeight / rect.height;
      return {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY
      };
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.canvas.setPointerCapture?.(e.pointerId);

      const pos = getCanvasPos(e);
      const target = this._hitTest(pos.x, pos.y);

      if (!target) {
        // Toque na área livre da roda: ativa imediatamente órbita da câmera com a mão direita!
        this._canvasCamDrag = { id: e.pointerId, lastX: e.clientX, lastY: e.clientY };
        this.isCameraGesturing = true;
        return;
      }

      this._activePointer = e.pointerId;
      this._pressTarget = target;
      this._pressStartTime = performance.now();
      this._pressStartPos = pos;
      target.pressed = true;
      this._needsRedraw = true;

      // Toque longo: num slot da roda (>450ms) abre a janela de atalhos da roda;
      // no botão central (>600ms) liga/desliga o autofarm (onCoreHold).
      const isCore = target.type === 'attack' && typeof this.onCoreHold === 'function';
      this._longPressTimer = setTimeout(() => {
        this._longPressTimer = null;
        if (this._pressTarget !== target || !target.pressed) return;
        if (target.type === 'skill') {
          target.pressed = false;
          this._needsRedraw = true;
          if (navigator.vibrate) navigator.vibrate(40);
          this.openWheelEditor(this.skillBankOffset + target.slotIndex);
        } else if (isCore) {
          target.pressed = false;
          this._needsRedraw = true;
          if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
          this.onCoreHold();
        }
      }, isCore ? CORE_HOLD_MS : 450);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      // 1. Órbita de câmera na área livre da roda
      if (this._canvasCamDrag && this._canvasCamDrag.id === e.pointerId && this.followCam) {
        e.preventDefault();
        const dx = e.clientX - this._canvasCamDrag.lastX;
        const dy = e.clientY - this._canvasCamDrag.lastY;
        this._canvasCamDrag.lastX = e.clientX;
        this._canvasCamDrag.lastY = e.clientY;
        const DRAG_YAW = 0.007;
        const DRAG_PITCH = 0.0055;
        const PITCH_CLAMP = 15000 / 65536 * Math.PI * 2;
        this.followCam.yaw += dx * DRAG_YAW * (this.invertCamera ? -1 : 1);
        this.followCam.pitch = Math.max(-PITCH_CLAMP, Math.min(PITCH_CLAMP, this.followCam.pitch + dy * DRAG_PITCH));
        return;
      }

      if (e.pointerId !== this._activePointer) return;
      e.preventDefault();
      const pos = getCanvasPos(e);

      // Se o dedo moveu significativamente antes dos 450ms, cancela o timer de toque longo
      const distMoved = Math.hypot(pos.x - this._pressStartPos.x, pos.y - this._pressStartPos.y);
      if (distMoved > 10 && this._longPressTimer) {
        clearTimeout(this._longPressTimer);
        this._longPressTimer = null;
      }
    });

    const handlePointerUp = (e) => {
      if (this._canvasCamDrag && this._canvasCamDrag.id === e.pointerId) {
        this._canvasCamDrag = null;
        this.isCameraGesturing = false;
        if (this.canvas.hasPointerCapture?.(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId);
        }
        return;
      }

      if (e.pointerId !== this._activePointer) return;
      e.preventDefault();

      if (this.canvas.hasPointerCapture?.(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }

      if (this._longPressTimer) {
        clearTimeout(this._longPressTimer);
        this._longPressTimer = null;
      }

      const target = this._pressTarget;

      if (target) {
        target.pressed = false;
        // Toque rápido sem arrasto executa a ação imediatamente
        const pos = getCanvasPos(e);
        const distMoved = Math.hypot(pos.x - this._pressStartPos.x, pos.y - this._pressStartPos.y);
        const elapsed = performance.now() - this._pressStartTime;

        // zera o estado ANTES de disparar: se a ação lançar, lostpointercapture
        // não pode disparar uma segunda vez
        this._pressTarget = null;
        this._activePointer = null;
        this._needsRedraw = true;
        if (distMoved < 12 && elapsed < 450) {
          this._triggerSlotAction(target);
        }
      }

      this._pressTarget = null;
      this._activePointer = null;
      this._needsRedraw = true;
    };

    this.canvas.addEventListener('pointerup', handlePointerUp);
    this.canvas.addEventListener('pointercancel', handlePointerUp);
    this.canvas.addEventListener('lostpointercapture', handlePointerUp);

    // Suporte a Drag & Drop nativo de itens da Bag diretamente nos slots da roda!
    this.canvas.addEventListener('dragover', (e) => {
      e.preventDefault();
      const pos = getCanvasPos(e);
      const target = this._hitTest(pos.x, pos.y);
      let changed = false;
      for (const slot of this.slots) {
        const isOver = (slot === target);
        if (slot.isDragOver !== isOver) {
          slot.isDragOver = isOver;
          changed = true;
        }
      }
      if (changed) this._needsRedraw = true;
    });

    this.canvas.addEventListener('dragleave', () => {
      let changed = false;
      for (const slot of this.slots) {
        if (slot.isDragOver) { slot.isDragOver = false; changed = true; }
      }
      if (changed) this._needsRedraw = true;
    });

    this.canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      for (const slot of this.slots) slot.isDragOver = false;
      const pos = getCanvasPos(e);
      const target = this._hitTest(pos.x, pos.y);
      if (!target) {
        this._needsRedraw = true;
        return;
      }

      try {
        const raw = e.dataTransfer?.getData('application/x-brpc');
        const data = raw ? JSON.parse(raw) : null;
        if (data && ['item', 'skill', 'action', 'macro'].includes(data.type)) {
          const w = window.__world;
          const scWnd = w?.shortcutWnd || this.shortcutWnd;
          if (scWnd) {
            let pos = null;
            if (target.type === 'skill') pos = wheelShortcutPos(this.skillBankOffset + target.slotIndex);
            else if (target.type === 'consumable' && data.type === 'item') pos = { page: CONSUMABLE_PAGE, slot: target.consumableIndex };
            if (pos) {
              porNaRoda(scWnd, pos.page, pos.slot, { type: data.type, id: data.id });
              this.syncSkillWheel();
              if (w?.inventory) w.inventory.render();
              if (navigator.vibrate) navigator.vibrate(35);
            }
          }
        }
      } catch (_) {}
      this._needsRedraw = true;
    });
  }

  _hitTest(x, y) {
    // Testa do topo para a base (último desenhado primeiro) usando o hitRadius
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const s = this.slots[i];
      const d = Math.hypot(x - s.x, y - s.y);
      const maxR = s.hitRadius || s.radius || 28;
      if (d <= maxR) {
        return s;
      }
    }
    return null;
  }

  _triggerSlotAction(slot) {
    const w = window.__world;
    if (navigator.vibrate) navigator.vibrate(30);

    if (slot.type === 'attack' && this.isMage && slot.skillId) {
      // mago: sem alvo, seleciona o próximo; com alvo, lança a magia principal
      if (w?.combat?.targetId == null) { if (typeof this.onNextTarget === 'function') this.onNextTarget(); }
      else if (w?.shortcutWnd?.onUseSkill) w.shortcutWnd.onUseSkill(slot.skillId);
    } else if (slot.type === 'attack') {
      // lutador: com alvo vivo ataca; sem alvo seleciona o mais próximo (como o mago)
      if (!this.onAttack() && typeof this.onNextTarget === 'function') this.onNextTarget();
    } else if (slot.type === 'skill') {
      const pos = wheelShortcutPos(this.skillBankOffset + slot.slotIndex);
      if (naRoda(w?.shortcutWnd?.data?.[pos.page]?.[pos.slot], pos.page, pos.slot)) w.shortcutWnd.trigger(pos.page, pos.slot);
    } else if (slot.type === 'consumable') {
      if (w?.shortcutWnd) w.shortcutWnd.trigger(CONSUMABLE_PAGE, slot.consumableIndex);
    } else if (slot.type === 'target') {
      if (typeof this.onNextTarget === 'function') this.onNextTarget();
    } else if (slot.type === 'rotate') {
      this.toggleSkillBank();
    }
  }

  /** Classe mística? (main.js, a cada charSheet). Troca a arte e a ação do centro. */
  setMage(flag) {
    if (this.isMage === !!flag) return;
    this.isMage = !!flag;
    this.syncSkillWheel();
  }

  /** Janela "Atalhos da roda" com o slot n (0..15) escolhido. */
  openWheelEditor(n) {
    if (!this._wheelEditor) {
      this._wheelEditor = new WheelShortcutWnd(document.body, {
        getShortcutWnd: () => window.__world?.shortcutWnd || this.shortcutWnd,
        posOf: wheelShortcutPos,
        slots: WHEEL_SLOTS,
        onChange: () => this.syncSkillWheel(),
        getLayout: () => ({ ...this.wheelLayout, placement: this._wheelGeo?.placement }),
        onLayoutChange: (layout) => this.applyWheelLayout(layout),
      });
      this._wheelEditor.setActiveSlots(activeWheelSlots(this.wheelLayout));
    }
    return this._wheelEditor.open(n);
  }

  // Banco 1–8 / 9–16, só com uma roda (com duas, a segunda É o banco 2).
  toggleSkillBank() {
    if (this.wheelLayout?.count === 2) return;
    this.skillBankOffset = this.skillBankOffset === 0 ? WHEEL_BANK : 0;
    this.syncSkillWheel();
  }

  async syncSkillWheel() {
    const w = window.__world;
    const scWnd = w?.shortcutWnd || this.shortcutWnd;
    if (!scWnd) return;

    const at = (page, slot) => naRoda(scWnd.data?.[page]?.[slot], page, slot);
    const [sm, im, am] = await Promise.all([skillMeta(), itemMeta(), actionMeta()]);

    // núcleo: arte e ação conforme a classe
    const core = this.slots.find(sl => sl.type === 'attack');
    if (core) {
      core.medallion = this.isMage ? CORE_ART_MAGE : CORE_ART_FIGHTER;
      core.skillId = this.isMage ? pickPrimaryNuke(scWnd._skills) : null;
      core.cooldownFrac = core.skillId ? core.cooldownFrac : 0;
      this._preloadImage(core.medallion);
      this._needsRedraw = true;
    }

    // Atualiza os dados de cada slot para desenho no Canvas 2D (Action Pad 252x170)
    for (const slot of this.slots) {
      if (slot.type === 'skill') {
        const n = this.skillBankOffset + slot.slotIndex;
        const pos = wheelShortcutPos(n);
        const s = at(pos.page, pos.slot);
        if (!s) {
          slot.empty = true;
          slot.icon = null;
          slot.count = null;
          slot.skillId = null;
          slot.label = String(n + 1);
          continue;
        }
        slot.empty = false;
        slot.skillId = s.type === 'skill' ? s.id : null;
        if (s.type === 'skill') {
          const learned = scWnd._skills?.get(s.id);
          const info = skillInfo(sm, s.id, learned?.level ?? null);
          slot.icon = info?.icon || null;
          slot.label = info?.name || String(n + 1);
        } else if (s.type === 'action') {
          const info = actionInfo(am, s.id);
          slot.icon = info?.icon || null;
          slot.label = info?.name || String(n + 1);
        } else if (s.type === 'macro') {
          const info = scWnd.getMacro(s.id);
          slot.icon = info?.icon || null;
          slot.label = info?.name || String(n + 1);
        } else if (s.type === 'item') {
          // pergaminhos e outros itens: quantidade da bag; acabou = slot vazio
          // (dono, 2026-12-20: 10 Blessed Escape, usou 1, mostra 9)
          const itemObj = activeInventory()?.items?.get(s.id);
          if (!itemObj) {
            slot.empty = true;
            slot.icon = null;
            slot.count = null;
            slot.skillId = null;
            slot.label = String(n + 1);
            continue;
          }
          const info = itemInfo(im, itemObj.itemId ?? itemIdOf(s.id));
          slot.icon = info?.icon || null;
          slot.label = info?.name || String(n + 1);
          slot.count = itemObj.count > 1 ? itemObj.count : null;
        }
        if (s.type !== 'item') slot.count = null;
        if (slot.icon) this._preloadImage(slot.icon);
      } else if (slot.type === 'consumable') {
        const s = at(CONSUMABLE_PAGE, slot.consumableIndex);
        if (!s) {
          slot.empty = true;
          slot.icon = null;
          slot.count = null;
          slot.skillId = null;
          slot.label = `Potion ${slot.consumableIndex + 1}`;
          continue;
        }
        const realItemId = s.type === 'item' ? itemIdOf(s.id) : null;
        const learned = s.type === 'skill' ? scWnd._skills?.get(s.id) : null;
        const info = s.type === 'item'
          ? (realItemId != null ? itemInfo(im, realItemId) : null)
          : skillInfo(sm, s.id, learned?.level ?? null);
        if (!isHealingOrConsumable(s, info)) {
          slot.empty = true;
          slot.icon = null;
          slot.count = null;
          slot.skillId = null;
          slot.label = `Potion ${slot.consumableIndex + 1}`;
          continue;
        }
        slot.empty = false;
        slot.skillId = s.type === 'skill' ? s.id : null;
        slot.icon = info?.icon || null;
        slot.label = info?.name || slot.label;
        const inv = activeInventory();
        const itemObj = s.type === 'item' ? inv?.items?.get(s.id) : null;
        slot.count = itemObj && itemObj.count > 1 ? itemObj.count : null;
        if (slot.icon) this._preloadImage(slot.icon);
      } else if (slot.type === 'attack') {
        if (slot.icon) this._preloadImage(slot.icon);
        if (slot.medallion) this._preloadImage(slot.medallion);
      }
    }

    this._needsRedraw = true;
    this.render();
  }

  _preloadImage(url) {
    if (!url || this._imageCache.has(url)) return;
    const img = new Image();
    img.src = url;
    img.onload = () => {
      this._imageCache.set(url, img);
      this._needsRedraw = true;
      // A barra de utilidades não entra no tick: redesenha aqui, senão o
      // ícone só aparece no próximo toque.
      if (this.utilitySlots?.some((slot) => slot.icon === url)) this.renderUtility();
    };
    img.onerror = () => {
      this._imageCache.set(url, null);
    };
    this._imageCache.set(url, img);
  }

  // Render loop acionado em cada frame se houver necessidade (cooldown ou interação)
  tick(skillBar) {
    let activeCooldown = false;
    if (skillBar) {
      const now = performance.now();
      for (const slot of this.slots) {
        if (slot.skillId) {
          const reuse = skillBar.reuseLeft(slot.skillId, now);
          if (reuse) {
            slot.cooldownFrac = reuse.frac;
            activeCooldown = true;
          } else {
            slot.cooldownFrac = 0;
          }
        } else {
          slot.cooldownFrac = 0;
        }
      }
    }

    // o medalhão do ATK respira (pulso azul): redesenha a ~30 fps enquanto visível
    const now = performance.now();
    const breathe = this._coreArtReady && now - (this._lastBreath || 0) > 33;
    if (breathe) this._lastBreath = now;
    // a recarga acabou neste quadro: redesenha já, senão a última fatia escura
    // da varredura fica congelada no botão (a skill parece ainda em recarga)
    const cooldownEnded = this._hadCooldown && !activeCooldown;
    this._hadCooldown = activeCooldown;
    if (this._needsRedraw || activeCooldown || breathe || cooldownEnded) {
      this.render();
      if (!activeCooldown && !this._pressTarget) {
        this._needsRedraw = false;
      }
    }
  }

  render() {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);

    // Trilho orbital discreto: amarra os 8 slots ao núcleo ATK numa peça só
    this._drawOrbitTrack(ctx);

    // Desenha todos os slots do Action Pad na ordem de sobreposição correta
    for (const slot of this.slots) {
      this._drawSlot(ctx, slot);
    }

    // Indicação do banco (1 ou 2), embaixo do botão de girar (roda única)
    this._drawPagination(ctx);

  }

  // ---- Visual cliente (mobile): medalhões dourados + poços vazios no padrão
  // dos atalhos do desktop (rgba(10,12,15,.72), fio preto + fio claro).
  _drawOrbitTrack(ctx) {
    for (const core of this.slots.filter(s => s.type === 'attack' || s.type === 'target')) {
      const first = this.slots.find(s => s.type === 'skill' && s.wheel === core.wheel);
      if (first) this._drawOneOrbit(ctx, core, first);
    }
  }

  _drawOneOrbit(ctx, core, first) {
    const radius = Math.hypot(first.x - core.x, first.y - core.y);
    ctx.save();
    ctx.beginPath();
    ctx.arc(core.x, core.y, radius, 0, Math.PI * 2);
    ctx.lineWidth = first.radius * 1.05;
    ctx.strokeStyle = 'rgba(6, 8, 11, 0.22)';
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(232, 207, 138, 0.10)';
    ctx.stroke();
    ctx.restore();
  }

  /** Aro dourado metálico (contorno escuro + bisel claro→escuro→claro). */
  _goldRim(ctx, x, y, r, width) {
    ctx.beginPath();
    ctx.arc(x, y, r + width / 2 + 0.8, 0, Math.PI * 2);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(12, 8, 3, 0.95)';
    ctx.stroke();
    const g = ctx.createLinearGradient(x, y - r, x, y + r);
    g.addColorStop(0, '#f2d98f');
    g.addColorStop(0.4, '#b68c3f');
    g.addColorStop(0.75, '#5f4418');
    g.addColorStop(1, '#cfa95c');
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.lineWidth = width;
    ctx.strokeStyle = g;
    ctx.stroke();
  }

  /** ATK central com a arte do medalhão: aura azul que respira, a própria
   *  arte (com aro), afundamento ao tocar e uma onda de energia que se expande
   *  a partir do toque. Retorna false se a arte ainda não carregou. */
  _drawCoreMedallion(ctx, slot) {
    const img = slot.medallion && this._imageCache.get(slot.medallion);
    if (!img || !img.complete || !img.naturalWidth) return false;
    this._coreArtReady = true;
    const { x, y, radius, pressed, cooldownFrac } = slot;
    const now = performance.now();
    const r = (pressed ? 0.94 : 1) * radius * 1.12;     // a arte inclui o aro: um pouco maior

    // onda: dispara na transição para "pressionado"
    if (pressed && !this._corePressed) this._coreRipple = now;
    this._corePressed = !!pressed;

    // aura azul que respira (2,4 s por ciclo)
    const breath = 0.5 + 0.5 * Math.sin(now / 2400 * Math.PI * 2);
    ctx.save();
    const aura = ctx.createRadialGradient(x, y, r * 0.7, x, y, r * (1.28 + 0.06 * breath));
    aura.addColorStop(0, `rgba(80, 170, 255, ${0.30 + 0.25 * breath + (pressed ? 0.25 : 0)})`);
    aura.addColorStop(1, 'rgba(80, 170, 255, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // a arte, com sombra projetada
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
    ctx.restore();

    // brilho extra do orbe ao tocar
    if (pressed) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 0.55);
      g.addColorStop(0, 'rgba(120, 200, 255, 0.35)');
      g.addColorStop(1, 'rgba(120, 200, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // onda de energia (450 ms) saindo do aro
    const RIPPLE_MS = 450;
    const t = this._coreRipple ? (now - this._coreRipple) / RIPPLE_MS : 1;
    if (t < 1) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r * (0.95 + 0.45 * t), 0, Math.PI * 2);
      ctx.lineWidth = 3 * (1 - t) + 0.5;
      ctx.strokeStyle = `rgba(140, 210, 255, ${0.85 * (1 - t)})`;
      ctx.shadowColor = 'rgba(80, 170, 255, 0.9)';
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.restore();
      this._needsRedraw = true;
    }

    // recarga/ataque em andamento: varredura sobre o orbe interno
    if (cooldownFrac > 0) {
      const inner = r * 0.56;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, inner, 0, Math.PI * 2);
      ctx.clip();
      const start = -Math.PI / 2, end = start + Math.PI * 2 * cooldownFrac;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, inner * 1.4, start, end, false);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.fill();
      ctx.restore();
    }
    return true;
  }

  _drawSlot(ctx, slot) {
    // Consumíveis vazios não poluem o visual da cena: só desenham se equipados ou em drag-over
    if (slot.type === 'consumable' && slot.empty && !slot.isDragOver) return;
    if (slot.type === 'attack' && !slot.isDragOver && this._drawCoreMedallion(ctx, slot)) return;

    const { x, y, radius, pressed, empty, icon, count, cooldownFrac } = slot;
    const r = pressed ? radius * 0.93 : radius;
    const isCore = slot.type === 'attack' || slot.type === 'target';
    const hollow = empty && !isCore && slot.type !== 'rotate';

    ctx.save();
    // Sombra projetada / brilho de estado
    if (slot.isDragOver) { ctx.shadowColor = 'rgba(56, 189, 248, 0.9)'; ctx.shadowBlur = 22; }
    else if (pressed) { ctx.shadowColor = 'rgba(242, 217, 143, 0.75)'; ctx.shadowBlur = 14; }
    else { ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'; ctx.shadowBlur = hollow ? 4 : 8; ctx.shadowOffsetY = 2; }

    // Fundo
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (slot.isDragOver) {
      ctx.fillStyle = 'rgba(14, 165, 233, 0.40)';
    } else if (hollow) {
      ctx.fillStyle = 'rgba(10, 12, 15, 0.72)';      // mesmo poço dos atalhos
    } else {
      const g = ctx.createRadialGradient(x, y - r * 0.25, r * 0.1, x, y, r);
      g.addColorStop(0, pressed ? '#4a545a' : '#3c464b');
      g.addColorStop(0.65, '#1d2225');
      g.addColorStop(1, '#0a0c0d');
      ctx.fillStyle = g;
    }
    ctx.fill();
    ctx.restore();

    ctx.save();
    if (hollow && !slot.isDragOver) {
      // poço vazio: fio preto + fio claro (padrão dos atalhos)
      ctx.beginPath();
      ctx.arc(x, y, r + 0.5, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, r + 1.6, 0, Math.PI * 2);
      ctx.strokeStyle = pressed ? 'rgba(242, 217, 143, 0.55)' : 'rgba(255, 255, 255, 0.08)';
      ctx.stroke();
    } else if (slot.isDragOver) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#38bdf8';
      ctx.stroke();
    } else {
      this._goldRim(ctx, x, y, r - (isCore ? 1.6 : 1.1), isCore ? 3.2 : 2.2);
    }
    ctx.restore();

    // Ícone de rotação (↻)
    if (slot.type === 'rotate') {
      ctx.save();
      ctx.strokeStyle = pressed ? '#f7e08a' : '#e8cf8a';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 2.0;
      ctx.lineCap = 'round';
      const arcR = r * 0.55;
      ctx.beginPath();
      ctx.arc(x, y, arcR, -Math.PI * 0.8, Math.PI * 0.8, false);
      ctx.stroke();
      const arrowAngle = Math.PI * 0.8;
      const ax = x + Math.cos(arrowAngle) * arcR;
      const ay = y + Math.sin(arrowAngle) * arcR;
      ctx.beginPath();
      ctx.moveTo(ax - 2, ay + 5);
      ctx.lineTo(ax + 5, ay + 1);
      ctx.lineTo(ax - 2, ay - 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    // Centro da segunda roda: mira (próximo alvo)
    if (slot.type === 'target') {
      ctx.save();
      ctx.strokeStyle = pressed ? '#f7e08a' : '#e8cf8a';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = Math.max(1.6, r * 0.07);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.beginPath();
        ctx.moveTo(x + dx * r * 0.22, y + dy * r * 0.22);
        ctx.lineTo(x + dx * r * 0.62, y + dy * r * 0.62);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.6, r * 0.07), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Ícone (skill / item / ataque), recortado dentro do aro
    const inner = r - (isCore ? 4.2 : 3.2);
    if (icon && !empty) {
      const img = this._imageCache.get(icon);
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, inner, 0, Math.PI * 2);
        ctx.clip();
        const size = inner * 2;
        ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
        // vinheta interna: o ícone "afunda" no medalhão
        const v = ctx.createRadialGradient(x, y, inner * 0.55, x, y, inner);
        v.addColorStop(0, 'rgba(0,0,0,0)');
        v.addColorStop(1, 'rgba(0,0,0,0.45)');
        ctx.fillStyle = v;
        ctx.fillRect(x - inner, y - inner, size, size);
        ctx.restore();
      }
    } else if (isCore) {
      ctx.save();
      ctx.fillStyle = '#e8cf8a';
      ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ATTACK', x, y);
      ctx.restore();
    }

    // Cooldown: varredura escura com borda dourada no ponteiro
    if (cooldownFrac > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, inner, 0, Math.PI * 2);
      ctx.clip();
      const start = -Math.PI / 2;
      const end = start + Math.PI * 2 * cooldownFrac;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, inner * 1.4, start, end, false);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.68)';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(end) * inner, y + Math.sin(end) * inner);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(242, 217, 143, 0.9)';
      ctx.stroke();
      ctx.restore();
    }

    // Número do slot: selinho escuro no topo-direita (vazio: número discreto no centro)
    if (slot.type === 'skill') {
      ctx.save();
      const label = String(this.skillBankOffset + slot.slotIndex + 1);
      if (hollow) {
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillStyle = 'rgba(232, 222, 200, 0.32)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y + 0.5);
      } else {
        const bx = x + r * 0.72, by = y - r * 0.72;
        ctx.beginPath();
        ctx.arc(bx, by, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10, 12, 15, 0.92)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(232, 207, 138, 0.75)';
        ctx.stroke();
        ctx.font = '700 8.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillStyle = '#f5f1e6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx, by + 0.5);
      }
      ctx.restore();
    } else if (isCore) {
      // rótulo ATK numa pílula escura sobre a borda inferior
      ctx.save();
      const text = 'ATK';
      ctx.font = '700 8px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const w = ctx.measureText(text).width + 10, h = 11;
      const px = x - w / 2, py = y + r - h + 2;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(px, py, w, h, h / 2) : ctx.rect(px, py, w, h);
      ctx.fillStyle = 'rgba(10, 12, 15, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(232, 207, 138, 0.8)';
      ctx.stroke();
      ctx.fillStyle = '#f2d98f';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, py + h / 2 + 0.5);
      ctx.restore();
    }

    // Quantidade (poções e soulshots)
    if (count != null && count > 1) {
      ctx.save();
      ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#000000';
      ctx.shadowBlur = 3;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(count > 9999 ? '9999+' : count), x + r - 3, y + r - 2);
      ctx.restore();
    }
  }

  _drawPagination(ctx) {
    const bank = this.slots.find(s => s.type === 'rotate');
    if (!bank) return;
    const isBank1 = this.skillBankOffset === 0;
    const y = bank.y + bank.radius + 8;
    const pill = (cx, active) => {
      const w = active ? 14 : 6, h = 4;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(cx - w / 2, y - h / 2, w, h, 2) : ctx.rect(cx - w / 2, y - h / 2, w, h);
      ctx.fillStyle = active ? '#e8cf8a' : 'rgba(255, 255, 255, 0.28)';
      ctx.fill();
    };
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 3;
    pill(bank.x - 8, isBank1);
    pill(bank.x + 8, !isBank1);
    ctx.restore();
  }

  // Câmera Gestual da Indústria: Swipe livre para girar/inclinar + Pinch para Zoom
  _bindGestureCamera() {
    const activeTouches = new Map();

    window.addEventListener('touchstart', (e) => {
      if (!this.active || !this.followCam) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        // Ignora apenas se for na área restrita do joystick à esquerda se ele estiver ativo
        if (this.joystick.active && t.identifier === this.joystick.touchId) continue;
        if (t.clientX < window.innerWidth * 0.28 && t.clientY > window.innerHeight * 0.45) continue;
        // janelas (inclusive as do padrão cliente: status, buffs, alvo, radar, chat)
        // não giram a câmera ao serem tocadas/arrastadas
        if (e.target.closest('button, #mobile-combat-wheel-canvas, .l2wnd, .brpc-wnd, #chat, #chat-feed, input, textarea')) continue;

        activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      }

      if (activeTouches.size === 2) {
        const [t1, t2] = Array.from(activeTouches.values());
        this._pinch.active = true;
        this._pinch.initialDist = Math.hypot(t2.x - t1.x, t2.y - t1.y);
        this._pinch.initialZoom = this.followCam.zoom || 0;
      }
      this.isCameraGesturing = activeTouches.size > 0;
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (!this.active || !this.followCam || activeTouches.size === 0) return;

      if (this._pinch.active && activeTouches.size >= 2) {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (activeTouches.has(t.identifier)) {
            activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
          }
        }
        const [t1, t2] = Array.from(activeTouches.values());
        const currentDist = Math.hypot(t2.x - t1.x, t2.y - t1.y);
        const delta = (this._pinch.initialDist - currentDist) * 0.015;
        this.followCam.zoom = Math.max(-2.0, Math.min(2.5, this._pinch.initialZoom + delta));
        return;
      }

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const prev = activeTouches.get(t.identifier);
        if (!prev) continue;

        const dx = t.clientX - prev.x;
        const dy = t.clientY - prev.y;
        activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });

        const DRAG_YAW = 0.007;
        const DRAG_PITCH = 0.0055;
        const PITCH_CLAMP = 15000 / 65536 * Math.PI * 2;
        this.followCam.yaw += dx * DRAG_YAW * (this.invertCamera ? -1 : 1);
        this.followCam.pitch = Math.max(-PITCH_CLAMP, Math.min(PITCH_CLAMP, this.followCam.pitch + dy * DRAG_PITCH));
      }
    }, { passive: true });

    const endTouches = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        activeTouches.delete(e.changedTouches[i].identifier);
      }
      if (activeTouches.size < 2) {
        this._pinch.active = false;
      }
      this.isCameraGesturing = activeTouches.size > 0;
    };

    window.addEventListener('touchend', endTouches, { passive: true });
    window.addEventListener('touchcancel', endTouches, { passive: true });
  }
}
