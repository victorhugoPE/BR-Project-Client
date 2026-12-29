// Mapa do mundo — montagem do DOM da janela (cabeçalho, botões, camadas, escala, chip).
// Só cria elementos e devolve as referências; o comportamento fica em worldmapwnd.js.

import { LAYERS } from './worldmap-poi.js';
import { iconElement } from './worldmap-icons.js';
import { MAP_COLORS } from './worldmap-symbols.js';

const SVG = {
  search: '<circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6 14 14"/>',
  close: '<path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  minus: '<path d="M3 8h10"/>',
  layers: '<path d="M8 2 14 5.2 8 8.4 2 5.2Z"/><path d="M2 8.2 8 11.4 14 8.2"/><path d="M2 11 8 14.2 14 11"/>',
  locate: '<circle cx="8" cy="8" r="3"/><path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3"/>',
  up: '<path d="M3.5 10 8 5.5 12.5 10"/>',
};

export function icon(name, cls = 'wm-svg') {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = SVG[name];
  return s;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(cls, label, text) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  return b;
}

function diamond(name, label) {
  const b = button('wm-dbtn', label);
  const inner = el('span', 'wm-dbtn-in');
  inner.appendChild(icon(name));
  b.appendChild(inner);
  return b;
}

function buildHead() {
  const bar = el('div', 'wm-head');
  const search = el('div', 'wm-search');
  search.appendChild(icon('search', 'wm-svg wm-search-ic'));
  const input = el('input', 'wm-input');
  input.type = 'text';
  input.placeholder = 'Buscar lugar ou chefe';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Buscar lugar ou chefe');
  const results = el('div', 'wm-results');
  results.hidden = true;
  const clear = button('wm-clear', 'Limpar busca', '×');
  clear.hidden = true;
  search.append(input, clear, results);
  const title = el('div', 'wm-title', 'Mapa do mundo');
  const close = button('wm-close', 'Fechar');
  const cin = el('span', 'wm-dbtn-in');
  cin.appendChild(icon('close'));
  close.appendChild(cin);
  bar.append(search, title, close);
  return { bar, input, clear, results, title, close };
}

/** Legenda da camada: o ícone usado no mapa ou, nos pontos vivos, uma bolinha de cada cor. */
function layerIcon(layer) {
  if (layer.icon) return iconElement(layer.icon);
  const box = el('span', 'wm-ic wm-ic-live');
  for (const kind of ['player', 'hostile', 'neutral']) {
    const dot = el('i');
    dot.style.background = MAP_COLORS[kind];
    box.appendChild(dot);
  }
  return box;
}

function buildLayerPopover(layers) {
  const pop = el('div', 'wm-pop');
  pop.hidden = true;
  const checks = {};
  for (const l of LAYERS) {
    const row = el('label', 'wm-pop-row');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = layers[l.id] !== false;
    cb.dataset.layer = l.id;
    row.append(cb, el('span', 'wm-pop-box'), layerIcon(l), el('span', 'wm-pop-lbl', l.label));
    pop.appendChild(row);
    checks[l.id] = cb;
  }
  return { pop, checks };
}

function buildChip() {
  const chip = el('div', 'wm-chip');
  chip.hidden = true;
  const ic = el('span', 'wm-chip-ic', '!');
  ic.setAttribute('aria-hidden', 'true');
  const txt = el('span', 'wm-chip-txt');
  const see = button('wm-chip-btn', 'Ver marcador', 'Ver');
  const stop = button('wm-chip-btn', 'Parar de seguir marcador', 'Parar');
  chip.append(ic, txt, see, stop);
  return { chip, txt, see, stop };
}

function buildCard() {
  const card = el('div', 'wm-card');
  card.hidden = true;
  const name = el('div', 'wm-card-name');
  const meta = el('div', 'wm-card-meta');
  const mark = button('wm-chip-btn wm-card-mark', 'Marcar no mapa', 'Marcar');
  const x = button('wm-card-x', 'Fechar detalhes', '×');
  card.append(x, name, meta, mark);
  return { card, name, meta, mark, x };
}

/** Monta tudo dentro de `root`; devolve as referências. */
export function buildChrome(root, { layers }) {
  const head = buildHead();
  const stage = el('div', 'wm-stage');
  const canvas = el('canvas', 'wm-canvas');
  canvas.tabIndex = 0;
  const btns = el('div', 'wm-btns');
  const bLayers = diamond('layers', 'Camadas');
  const bIn = diamond('plus', 'Aproximar');
  const bOut = diamond('minus', 'Afastar');
  const bMe = diamond('locate', 'Centralizar em mim');
  btns.append(bLayers, bIn, bOut, bMe);
  const lp = buildLayerPopover(layers);
  const scale = el('div', 'wm-scale');
  const scaleBar = el('div', 'wm-scale-bar');
  const scaleLbl = el('div', 'wm-scale-lbl');
  scale.append(scaleBar, scaleLbl);
  const chip = buildChip();
  const card = buildCard();
  const vignette = el('div', 'wm-vignette');
  stage.append(canvas, vignette, btns, lp.pop, scale, card.card, chip.chip);
  root.append(head.bar, stage);
  return { ...head, stage, canvas, btnBox: btns, btns: { layers: bLayers, zoomIn: bIn, zoomOut: bOut, me: bMe }, pop: lp.pop,
    checks: lp.checks, scaleBar, scaleLbl, chip, card };
}
