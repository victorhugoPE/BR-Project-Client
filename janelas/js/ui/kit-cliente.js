// kit-cliente.js — molde de janela "cliente ouro" (padrão aprovado a partir do
// print de referência do dono, 2026-12-12: janela INFORMAÇÕES / MENU).
//
// Fundo marrom-escuro quente, moldura dourada fina com cantoneiras, título em
// serifa dourada versalete entre losangos, seções "◆ TÍTULO ———", rótulos
// bege-acinzentados e valores claros. Todo o visual mora em style.css
// (classes .ew-*); aqui só se monta o DOM.
//
// makeClientWindow() devolve o MESMO formato de makeGlassWindow()/L2Window
// ({root, body, bar, show, hide, toggle, visible, place, onClose}) para que
// WndMgr/main.js não mudem ao trocar uma janela de pele. A janela segue a
// regra de ouro (applyWndStandard): translúcida em repouso, ativa ao clicar.

import { applyWndStandard } from './wnd-standard.js';

const NBSP = ' ';


/** Inteiro no padrão brasileiro: 5449 -> "5.449". Vazio -> "-". */
export function fmtInt(v) {
  if (v == null || !Number.isFinite(Number(v))) return '-';
  return Math.round(Number(v)).toLocaleString('pt-BR');
}

/** Fração 0..1 em porcentagem brasileira: 0.4954 -> "49,54%". */
export function fmtPct(frac, digits = 2) {
  if (frac == null || !Number.isFinite(frac)) return '-';
  return `${(frac * 100).toFixed(digits).replace('.', ',')}%`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** Só as cores da moldura ouro (fundo, borda dourada com cantoneiras e
 *  barras de rolagem douradas), sem mexer em cabeçalho, título ou tamanho —
 *  para janelas que herdam apenas as cores (Market, Configurações). */
export function addGoldFrame(root) {
  root.classList.add('ew-chrome');
  for (const c of ['tl', 'tr', 'bl', 'br']) root.appendChild(el('i', `ew-corner ew-corner--${c}`));
  return root;
}

/**
 * Veste a moldura "cliente ouro" numa janela já montada (makeGlassWindow,
 * L2Window glass, makeClientWindow): fundo e borda dourada (.ew-chrome),
 * cantoneiras, cabeçalho de 24px com título serifado entre losangos e o ✕.
 * Também aplica a regra de ouro (translúcida em repouso, ativa ao clicar).
 */
export function dressGoldChrome({ root, bar, titleEl, closeBtn = null }) {
  addGoldFrame(root);
  // width/height de cada janela = área interna original do Interlude
  // (Interface.xdat); a borda dourada fica do lado de fora, como sempre foi
  root.style.boxSizing = 'content-box';
  if (bar) {
    bar.classList.add('ew-head');
    bar.style.background = '';
    bar.style.borderBottom = '';
    bar.style.borderRadius = '';
  }
  if (titleEl) {
    titleEl.style.cssText = '';
    titleEl.classList.add('ew-title');
  }
  if (closeBtn) {
    closeBtn.style.cssText = '';
    closeBtn.className = 'ew-close';
  }
  applyWndStandard(root);
  return root;
}

export function makeClientWindow({ title = '', width = 256, height = null, id = null,
                                   closable = true, onClose = null } = {}) {
  const root = el('div', 'ew-wnd');
  if (id) root.id = id;
  root.style.width = `${width}px`;
  if (height) root.style.height = `${height}px`;
  root.style.display = 'none';

  const bar = el('div');
  const titleEl = el('span', null, title);
  bar.appendChild(titleEl);
  root.appendChild(bar);

  const body = el('div', 'ew-body');
  root.appendChild(body);

  const api = {
    root, bar, body, titleEl, closeBtn: null, onClose, width,
    get visible() { return root.style.display !== 'none'; },
    show() { root.style.display = 'flex'; return api; },
    hide() { root.style.display = 'none'; return api; },
    toggle(force) { return (force ?? !api.visible) ? api.show() : api.hide(); },
    place(o = {}) {
      if (o.left != null) { root.style.left = `${o.left}px`; root.style.right = 'auto'; }
      if (o.top != null) { root.style.top = `${o.top}px`; root.style.bottom = 'auto'; }
      if (o.right != null) { root.style.right = `${o.right}px`; root.style.left = 'auto'; }
      if (o.bottom != null) { root.style.bottom = `${o.bottom}px`; root.style.top = 'auto'; }
      return api;
    },
  };

  if (closable) {
    const x = el('button', null, '✕');
    x.type = 'button';
    x.setAttribute('aria-label', 'Fechar');
    // não deixar o arrasto do WndMgr capturar o gesto antes do click
    x.addEventListener('pointerdown', (e) => e.stopPropagation());
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      api.hide();
      if (api.onClose) api.onClose();
    });
    bar.appendChild(x);
    api.closeBtn = x;
  }

  dressGoldChrome({ root, bar, titleEl, closeBtn: api.closeBtn });
  return api;
}

/** Cabeçalho de seção "◆ TÍTULO ————". */
export function ewSection(parent, text) {
  const s = el('div', 'ew-sec', text);
  parent.appendChild(s);
  return s;
}

/** Grade de linhas rótulo/valor com `cols` colunas. */
export function ewGrid(parent, cols = 2, extraCls = '') {
  const g = el('div', `ew-grid ew-grid--${cols}${extraCls ? ' ' + extraCls : ''}`);
  parent.appendChild(g);
  return g;
}

/** Linha rótulo à esquerda, valor à direita. Devolve o <span> do valor. */
export function ewRow(parent, label) {
  const row = el('div', 'ew-row');
  row.appendChild(el('span', 'ew-lbl', label));
  const v = el('span', 'ew-val', '-');
  row.appendChild(v);
  parent.appendChild(row);
  return v;
}

/** Par rótulo + valor em linha (ex.: "Clã  Sem Clã"). Devolve o valor. */
export function ewPair(parent, label, valueCls = '') {
  const p = el('span', 'ew-pair');
  p.appendChild(el('span', 'ew-lbl', label));
  p.appendChild(document.createTextNode(NBSP + NBSP));
  const v = el('span', `ew-pval${valueCls ? ' ' + valueCls : ''}`, '-');
  p.appendChild(v);
  parent.appendChild(p);
  return v;
}

/**
 * Barra com moldura e texto centralizado. kind: hp | mp | cp | exp | load.
 * @returns {{root, setFrac(frac:number, text?:string)}}
 */
export function ewBar(parent, kind) {
  const root = el('div', `ew-bar ew-bar--${kind}`);
  const fill = el('div', 'ew-bar-fill');
  const txt = el('span', 'ew-bar-txt');
  root.append(fill, txt);
  parent.appendChild(root);
  return {
    root,
    setFrac(frac, text = '') {
      const f = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0;
      fill.style.width = `${(f * 100).toFixed(2)}%`;
      txt.textContent = text;
    },
  };
}

/** Abas "Resumo | ◆ Outra". Devolve {tabs, panels, select(i)}. */
export function ewTabs(parent, labels, onSelect = null) {
  const bar = el('div', 'ew-tabs');
  const tabs = labels.map((label) => {
    const b = el('button', 'ew-tab', label);
    b.type = 'button';
    bar.appendChild(b);
    return b;
  });
  parent.appendChild(bar);
  // abas empilhadas na mesma célula: a janela fica com a altura da maior e
  // não muda de tamanho ao trocar de aba
  const stack = el('div', 'ew-panels');
  parent.appendChild(stack);
  const panels = labels.map(() => {
    const p = el('div', 'ew-panel');
    stack.appendChild(p);
    return p;
  });
  const select = (i) => {
    tabs.forEach((t, j) => t.classList.toggle('is-on', j === i));
    panels.forEach((p, j) => { p.classList.toggle('is-off', j !== i); p.inert = j !== i; });
    if (onSelect) onSelect(i);
  };
  tabs.forEach((t, i) => t.addEventListener('click', () => select(i)));
  select(0);
  return { tabs, panels, select };
}
