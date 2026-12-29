// kit-silent.js — Molde reutilizável do "Silent Dark glass".
//
// Extraído do padrão criado em statuswnd.js/targetstatuswnd.js (29/out): root
// `.silent-dark` com fundo escuro translúcido + blur, borda ciano, top-bar em
// gradiente e gauges de 12px. O objetivo deste kit é dar às janelas maiores
// (Action/Clan/DetailStatus/Skill) a MESMA pele glass sem duplicar o CSS inline
// quatro vezes.
//
// COMPATIBILIDADE COM O WNDMGR / main.js
// --------------------------------------
// main.js registra essas janelas com `WndMgr.register(name, wnd, { handle:
// wnd.win.bar })` e acessa `wnd.root`. Por isso `makeGlassWindow()` devolve um
// objeto no MESMO formato do antigo L2Window: { root, body, bar, show, hide,
// toggle, visible, place, onClose }. Trocar a pele não toca em nenhuma linha
// do main.js nem do wndmgr.js.

import { dressGoldChrome } from './kit-cliente.js';

const LIB = '/library/silent_dark';

// Paleta das janelas — desde 2026-12-12 é o padrão "cliente ouro" (o mesmo da
// janela de Status, kit-cliente.js / .ew-* em style.css). Os nomes dos tokens
// ficaram os mesmos para que o conteúdo das janelas mude de cor sem editar
// cada uma.
export const GLASS = {
  bg: 'rgba(22,19,15,0.95)',
  border: 'rgba(201,165,90,0.45)',
  borderSoft: 'rgba(201,165,90,0.22)',
  barTop: 'transparent',
  text: '#ece4d1',
  textDim: '#a29c8e',
  accent: '#e3c47e',
  gold: '#e3c47e',
};

// Texturas de barra reais da Silent Dark (PNGs já servidos em /library/).
// Cada uma é um tile horizontal que o navegador estica pela largura do fill.
export const BAR_TEX = {
  hp: `${LIB}/statusHP1.png`,
  mp: `${LIB}/statusMP1.png`,
  exp: `${LIB}/statusEXP1.png`,
  sp: `${LIB}/statusSP.png`,
};

/**
 * Janela glass completa, compatível com o contrato do antigo L2Window.
 * @param {object} o
 *   title    {string}  legenda da top-bar
 *   width    {number}  largura em px
 *   height   {number}  altura em px
 *   id       {string}  id do elemento raiz (opcional)
 *   closable {boolean} desenha o botão X (default true)
 *   onClose  {function} chamado quando o X é clicado
 * @returns {{root,body,bar,closeBtn,titleEl,show,hide,toggle,visible,place,onClose}}
 */
export function makeGlassWindow({ title = '', width = 256, height = 335,
                                  id = null, closable = true,
                                  onClose = null } = {}) {
  const root = document.createElement('div');
  if (id) root.id = id;
  root.className = 'silent-dark';
  root.style.cssText = `position:fixed;width:${width}px;height:${height}px;`
    + 'z-index:13;display:none;user-select:none;'
    + 'font-family:-apple-system,"Segoe UI",sans-serif;overflow:visible;';

  // --- cabeçalho: título centralizado entre losangos + X ---
  const bar = document.createElement('div');
  const titleEl = document.createElement('span');
  titleEl.textContent = title;
  bar.appendChild(titleEl);

  const api = {
    root, bar, titleEl, closeBtn: null, onClose,
    width, height, barH: 24,
    // Same call as L2Window: without it the warehouse, henna, recipe and training
    // windows threw on opening and never appeared (found by tools/gate, 2026-12-23).
    get title() { return titleEl.textContent; },
    setTitle(text) { titleEl.textContent = text ?? ''; return api; },
    get visible() { return root.style.display !== 'none'; },
    show() { root.style.display = 'block'; return api; },
    hide() { root.style.display = 'none'; return api; },
    toggle(force) {
      const show = force ?? !api.visible;
      root.style.display = show ? 'block' : 'none';
      return api;
    },
    place(o = {}) {
      if (o.left != null) { root.style.left = `${o.left}px`; root.style.right = 'auto'; }
      if (o.top != null) { root.style.top = `${o.top}px`; root.style.bottom = 'auto'; }
      if (o.right != null) { root.style.right = `${o.right}px`; root.style.left = 'auto'; }
      if (o.bottom != null) { root.style.bottom = `${o.bottom}px`; root.style.top = 'auto'; }
      return api;
    },
  };

  if (closable) {
    const x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'Fechar');
    x.textContent = '✕';
    // stopPropagation em pointerdown/up IMPede que o WndMgr.makeMovable
    // roube o gesto via setPointerCapture antes do click chegar ao X.
    x.addEventListener('pointerdown', (e) => e.stopPropagation());
    x.addEventListener('pointerup', (e) => e.stopPropagation());
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      api.hide();
      if (api.onClose) api.onClose();
    });
    bar.appendChild(x);
    api.closeBtn = x;
  }
  root.appendChild(bar);

  // --- body: área de conteúdo com posicionamento absoluto ---
  const body = document.createElement('div');
  body.style.cssText = 'position:absolute;left:0;right:0;top:24px;bottom:0;'
    + 'overflow:visible;';
  root.appendChild(body);
  api.body = body;

  dressGoldChrome({ root, bar, titleEl, closeBtn: api.closeBtn });
  return api;
}

/**
 * Gauge glass com textura real da Silent Dark no fill.
 * @param {object} o  label, texture (url), border (cor), height (px, default 12)
 * @returns {{container, fill, text, setFrac(frac,label?)}}
 */
export function makeGauge({ label = '', texture = null, fillGradient = null,
                            border = 'rgba(201,165,90,0.4)', height = 12 } = {}) {
  const container = document.createElement('div');
  container.style.cssText = `height:${height}px;background:#0c0b09;`
    + `border-radius:2px;position:relative;border:1px solid ${border};`
    + 'overflow:hidden;box-shadow:inset 0 1px 3px rgba(0,0,0,0.6);';

  const fill = document.createElement('div');
  let fillStyle = 'height:100%;width:0%;transition:width 0.15s ease-out;';
  if (texture) {
    // PNG real esticado sobre a largura do fill (mesma ideia do Skin.gauge).
    fillStyle += `background-image:url('${texture}');`
      + 'background-size:100% 100%;background-repeat:no-repeat;';
  } else if (fillGradient) {
    fillStyle += `background:${fillGradient};`;
  }
  fill.style.cssText = fillStyle;
  container.appendChild(fill);

  const text = document.createElement('span');
  text.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;'
    + 'justify-content:center;font-size:9px;font-family:monospace;font-weight:bold;'
    + 'color:#f8fafc;text-shadow:0 1px 2px #000;pointer-events:none;';
  container.appendChild(text);

  return {
    container, fill, text, label,
    /** frac in [0,1]; texto opcional abaixo. */
    setFrac(frac, labelText) {
      const f = Math.max(0, Math.min(1, frac || 0));
      fill.style.width = `${(f * 100).toFixed(1)}%`;
      if (labelText !== undefined) text.textContent = labelText;
    },
  };
}

/**
 * Grip de redimensionamento horizontal na borda direita, com persistência.
 * @param {object} o  root (el), storeKey (localStorage), min, max, onResize(w)
 * @returns {HTMLElement} o grip (já anexado ao root)
 */
export function attachResizeGrip({ root, storeKey, min = 180, max = 400, onResize } = {}) {
  const grip = document.createElement('div');
  grip.className = 'silent-resize-grip';
  grip.title = 'Drag to resize';
  grip.style.cssText = 'position:absolute;right:0;top:0;bottom:0;width:6px;'
    + 'cursor:ew-resize;background:rgba(201,165,90,0.2);opacity:0;'
    + 'transition:opacity 0.2s;border-radius:0 5px 5px 0;z-index:5;';
  grip.addEventListener('mouseenter', () => { grip.style.opacity = '1'; });
  grip.addEventListener('mouseleave', () => { grip.style.opacity = '0'; });

  let dragging = false, startX = 0, startW = 0;
  const onMove = (e) => {
    if (!dragging) return;
    const nw = Math.max(min, Math.min(max, startW + (e.clientX - startX)));
    root.style.width = `${nw}px`;
    onResize?.(nw);
    try { if (storeKey) localStorage.setItem(storeKey, String(nw)); } catch (err) {}
  };
  const onUp = () => {
    dragging = false;
    document.body.style.cursor = '';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  grip.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    startX = e.clientX;
    startW = root.getBoundingClientRect().width;
    document.body.style.cursor = 'ew-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    e.stopPropagation();
    e.preventDefault();
  });
  root.appendChild(grip);
  return grip;
}

/** Lê uma largura salva no localStorage com clamp. */
export function readStoredWidth(storeKey, fallback, min, max) {
  try {
    const saved = Number(localStorage.getItem(storeKey));
    if (saved >= min && saved <= max) return saved;
  } catch (e) {}
  return fallback;
}

/** Botão glass padrão (usado por Clan/Action). Aceita também as formas
 *  makeGlassButton({ label, width, height, primary }) e
 *  makeGlassButton(label, onClick, opts) que outras janelas usam (antes a
 *  primeira virava o texto "[object Object]" e a segunda perdia o clique —
 *  os botões Add/Edit/Delete das Macros não faziam nada). */
export function makeGlassButton(label, opts = {}, extra = {}) {
  if (label && typeof label === 'object') { opts = label; label = opts.label ?? ''; }
  if (typeof opts === 'function') opts = { ...extra, onClick: opts };
  const { enabled = true, onClick = null, width = null, height = 20, primary = false } = opts;
  const btn = document.createElement('div');
  btn.className = 'silent-btn';
  btn.style.cssText = 'display:flex;align-items:center;justify-content:center;'
    + `height:${height}px;padding:0 8px;border-radius:3px;font-size:10px;font-weight:600;`
    + `color:${primary ? GLASS.accent : GLASS.text};background:rgba(12,11,9,0.75);`
    + `border:1px solid ${primary ? GLASS.border : GLASS.borderSoft};white-space:nowrap;`
    + 'box-sizing:border-box;min-width:0;'
    + (width ? `width:${width}px;max-width:100%;` : '');
  btn.textContent = label;
  const setEnabled = (on) => {
    btn.style.opacity = on ? '1' : '0.4';
    btn.style.cursor = on ? 'pointer' : 'default';
    btn.dataset.enabled = on ? '1' : '0';
  };
  setEnabled(enabled);
  if (onClick) {
    btn.addEventListener('click', () => { if (btn.dataset.enabled === '1') onClick(); });
    btn.addEventListener('mouseenter', () => { if (btn.dataset.enabled === '1') btn.style.borderColor = GLASS.border; });
    btn.addEventListener('mouseleave', () => { btn.style.borderColor = primary ? GLASS.border : GLASS.borderSoft; });
  }
  btn.setEnabled = setEnabled;
  return btn;
}

/** Aplica scrollbar fina e estilizada no padrão Silent Dark. */
export function applyGlassScrollbar(el) {
  if (!el) return el;
  el.style.scrollbarWidth = 'thin';
  el.style.scrollbarColor = 'rgba(201,165,90,0.45) transparent';
  return el;
}

/** Cria uma barra de abas elegante no padrão Silent Dark Glass. */
export function makeGlassTabStrip(labels, onChange) {
  const root = document.createElement('div');
  root.style.cssText = `height:26px;display:flex;background:rgba(12,11,9,0.7);`
    + `border:1px solid ${GLASS.borderSoft};border-radius:4px;overflow:hidden;padding:1px;gap:2px;`;

  const tabEls = [];
  let activeIdx = 0;

  const updateState = (idx) => {
    activeIdx = idx;
    for (let i = 0; i < tabEls.length; i++) {
      const isAct = i === idx;
      tabEls[i].style.background = isAct ? 'rgba(201,165,90,0.14)' : 'transparent';
      tabEls[i].style.color = isAct ? GLASS.accent : GLASS.textDim;
      tabEls[i].style.fontWeight = isAct ? '700' : '600';
      tabEls[i].style.border = isAct ? `1px solid ${GLASS.border}` : '1px solid transparent';
    }
    if (onChange) onChange(idx, labels[idx]);
  };

  labels.forEach((label, idx) => {
    const tab = document.createElement('div');
    tab.style.cssText = 'flex:1;display:flex;align-items:center;justify-content:center;'
      + 'cursor:pointer;font-size:11px;font-weight:600;border-radius:3px;transition:all 0.15s;user-select:none;';
    tab.textContent = label;
    tab.onclick = () => updateState(idx);
    root.appendChild(tab);
    tabEls.push(tab);
  });

  updateState(0);
  return { root, setTab: updateState };
}
