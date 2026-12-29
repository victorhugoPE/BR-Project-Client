// l2-page-view.js — desenha uma página HTML de NPC (como as do servidor) em
// blocos nativos do padrão ouro, para as janelas de tela cheia do mobile.
//
// As páginas dos NPCs de serviço misturam tabelas mal fechadas, <br1>, <font
// color="LEVEL">, imagens de separação e muitos <button>/<a>. Em vez de imitar
// o layout de 256px do cliente original, a página vira uma sequência de blocos:
//   título (font LEVEL) · parágrafo · separador · grade de botões · lista de links
// Cada botão/link manda o MESMO comando do HTML (o servidor codifica os
// bypasses: "bypass -h 0a" — o cliente só pode devolver o que recebeu).
// Nada do HTML do servidor é inserido como HTML: só texto e elementos nossos.

const BYPASS_RE = /^\s*bypass\s+(-h\s+)?/i;

/** "bypass -h 0a $q" -> "0a $q" (o que a janela de NPC enviaria). */
export function pageCommand(action) {
  const a = String(action || '');
  return BYPASS_RE.test(a) ? a.replace(BYPASS_RE, '').trim() : '';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Converte a página em blocos: [{type:'title'|'text'|'sep'|'buttons'|'links'|'badge', ...}]
 * Exportado para teste.
 */
export function pageBlocks(html) {
  // no HTML do L2 <button>/<edit> não fecham: sem isso o parser do navegador
  // aninha o resto da página dentro do primeiro botão
  const src = String(html || '').replace(/<br1\s*\/?>/gi, '<br>').replace(/<\/br1\s*>/gi, '')
    .replace(/<\/(button|edit|multiedit|combobox)\s*>/gi, '')
    .replace(/<(button|edit|multiedit|combobox)\b([^>]*?)\/?>/gi, '<$1$2></$1>');
  const doc = new DOMParser().parseFromString(src, 'text/html');
  const blocks = [];
  const title = clean(doc.querySelector('title')?.textContent);
  let text = [];
  let group = null;   // {type:'buttons'|'links', items:[]}

  const flushText = () => {
    const t = clean(text.join(' '));
    if (t) blocks.push({ type: 'text', text: t });
    text = [];
  };
  const flushGroup = () => { if (group?.items.length) blocks.push(group); group = null; };
  const flushAll = () => { flushText(); flushGroup(); };
  const addItem = (type, item) => {
    flushText();
    if (!group || group.type !== type) { flushGroup(); group = { type, items: [] }; }
    group.items.push(item);
  };

  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        const t = clean(n.textContent);
        if (t) { flushGroup(); text.push(t); }
        continue;
      }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toLowerCase();
      if (tag === 'title' || tag === 'script' || tag === 'style') continue;
      if (tag === 'br' || tag === 'br1') { flushText(); continue; }
      if (tag === 'img') {
        const w = parseInt(n.getAttribute('width'), 10) || 0;
        if (w >= 150 || /breaker|line|sep/i.test(n.getAttribute('src') || '')) { flushAll(); if (blocks.at(-1)?.type !== 'sep') blocks.push({ type: 'sep' }); }
        continue;
      }
      if (tag === 'font') {
        const color = (n.getAttribute('color') || '').toUpperCase();
        const t = clean(n.textContent);
        if (color === 'LEVEL' && t && !n.querySelector('button, a')) { flushAll(); blocks.push({ type: 'title', text: t }); continue; }
        walk(n);
        continue;
      }
      if (tag === 'button') {
        const label = clean(n.getAttribute('value'));
        const command = pageCommand(n.getAttribute('action'));
        if (!command) { if (label) addItem('badges', { label }); continue; }
        const wide = (parseInt(n.getAttribute('width'), 10) || 0) >= 150;
        addItem('buttons', { label: label || '…', command, wide });
        continue;
      }
      if (tag === 'a') {
        const command = pageCommand(n.getAttribute('action'));
        const label = clean(n.textContent);
        if (command && label) addItem('links', { label, command });
        else if (label) { flushGroup(); text.push(label); }
        continue;
      }
      if (tag === 'edit' || tag === 'multiedit') {
        addItem('fields', { name: n.getAttribute('var') || '', number: /number/i.test(n.getAttribute('type') || '') });
        continue;
      }
      walk(n);
    }
  };
  walk(doc.body || doc.documentElement);
  flushAll();
  return { title, blocks };
}

/**
 * Desenha a página em `container`. onAction(command) recebe o comando pronto
 * (com os campos $var já trocados pelo valor digitado).
 */
export function renderL2Page(container, html, { onAction } = {}) {
  const { title, blocks } = pageBlocks(html);
  container.replaceChildren();
  const root = el('div', 'lp');
  container.appendChild(root);
  const fields = new Map();
  const run = (command) => {
    const cmd = command.replace(/\$(\w+)/g, (m, name) => {
      const v = fields.get(name)?.value?.trim();
      return v ? v : m;
    });
    if (/\$\w+/.test(cmd)) { [...fields.values()].find(f => !f.value)?.focus(); return; }
    onAction?.(cmd);
  };
  for (const b of blocks) {
    if (b.type === 'title') root.appendChild(el('div', 'cp-card-h lp-title', b.text));
    else if (b.type === 'text') root.appendChild(el('p', 'lp-text', b.text));
    else if (b.type === 'sep') root.appendChild(el('i', 'lp-sep'));
    else if (b.type === 'badges') {
      const row = el('div', 'lp-badges');
      for (const it of b.items) row.appendChild(el('span', 'cp-chip', it.label));
      root.appendChild(row);
    } else if (b.type === 'fields') {
      const row = el('div', 'lp-fields');
      for (const f of b.items) {
        const input = el('input', 'cp-cfg-num lp-input');
        input.type = f.number ? 'number' : 'text';
        if (f.number) input.inputMode = 'numeric';
        input.addEventListener('keydown', e => e.stopPropagation());
        fields.set(f.name, input);
        row.appendChild(input);
      }
      root.appendChild(row);
    } else if (b.type === 'buttons') {
      const grid = el('div', 'lp-buttons');
      for (const it of b.items) {
        const x = el('button', `cp-btn lp-btn${it.wide ? ' is-wide' : ''}`, it.label);
        x.type = 'button';
        x.addEventListener('click', () => run(it.command));
        grid.appendChild(x);
      }
      root.appendChild(grid);
    } else if (b.type === 'links') {
      const list = el('div', 'lp-links');
      for (const it of b.items) {
        const x = el('button', 'lp-link', it.label);
        x.type = 'button';
        x.addEventListener('click', () => run(it.command));
        list.appendChild(x);
      }
      root.appendChild(list);
    }
  }
  return { title };
}
