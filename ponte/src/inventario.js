// O inventário: os lugares de equipamento no formato do corpo, com a figura da Silent Dark nos vazios,
// e as regras do cliente original (InventoryWnd.uc) que faltavam. Vale no computador e no celular.
import { elemento, estilo } from './botoes-soltos.js';

const FIGURAS = '/rs/dados/icones/vazio_';
export const PECAS = '/rs/dados/itens/pecas.json';
const PAINEL = 190;   // px do corpo, à esquerda da mochila no computador
const SUBIU = 129;    // px que a mochila ganhou no alto, onde ficavam os lugares
export const COLUNAS = 9, FILEIRAS = 8;   // da grade, mesmo vazia
const ROLAGEM = 8;    // px para a barra, quando os itens passam das fileiras
const ALTURA_ANTIGA = 139;   // da grade no cliente, na mesma escala da janela

/** Do alto para baixo, como o corpo: [lugar, coluna de 6]. */
export const CORPO = [
  ['hair', 1], ['head', 3], ['hair2', 5],
  ['gloves', 1], ['chest', 3], ['feet', 5],
  ['legs', 3],
  ['rhand', 2], ['lhand', 4],
  ['rear', 1], ['lear', 3], ['underwear', 5],
  ['rfinger', 1], ['lfinger', 3], ['neck', 5],
];
const NOMES = {
  hair: 'Cabelo', head: 'Elmo', hair2: 'Rosto', gloves: 'Luvas', chest: 'Armadura', feet: 'Botas', legs: 'Calça',
  rhand: 'Arma', lhand: 'Escudo', rear: 'Brinco', lear: 'Brinco', underwear: 'Camisa', rfinger: 'Anel', lfinger: 'Anel', neck: 'Colar',
};

// SBT_* do cliente (EquipItemUpdate) e SLOT_* do servidor: onde a peça fica
const LUGAR = new Map([
  [0x1, 'underwear'], [0x2000, 'underwear'], [0x8, 'neck'], [0x40, 'head'], [0x80, 'rhand'], [0x100, 'lhand'],
  [0x200, 'gloves'], [0x400, 'chest'], [0x800, 'legs'], [0x1000, 'feet'], [0x4000, 'rhand'], [0x8000, 'chest'],
  [0x10000, 'hair'], [0x20000, 'chest'], [0x40000, 'hair2'], [0x80000, 'hair'],
]);
// os outros lugares que ela ocupa, apagados: [lugar, qual das figuras extras]
const OCUPA = new Map([
  [0x4000, [['lhand', 0]]],
  [0x8000, [['legs', 1]]],
  [0x20000, [['head', 0], ['gloves', 1], ['legs', 2], ['feet', 3]]],
  [0x80000, [['hair2', null]]],
]);
const ORELHAS = new Set([2, 4, 6]), DEDOS = new Set([16, 32, 48]);

/** Lugar → { item, ocupado, extra }. `objetos`: quem está em cada orelha e dedo, dito pelo servidor. */
export function vestidos(itens, objetos) {
  const donos = new Map(), ocupados = new Map();
  for (const item of itens) {
    if (!item.equipped) continue;
    const par = ORELHAS.has(item.slot) ? ['lear', 'rear'] : DEDOS.has(item.slot) ? ['lfinger', 'rfinger'] : null;
    const lugar = par ? par.find(l => objetos?.[l] === item.objectId) : LUGAR.get(item.slot);
    if (lugar) donos.set(lugar, { item, ocupado: false, extra: null });
    for (const [outro, extra] of OCUPA.get(item.slot) ?? []) ocupados.set(outro, { item, ocupado: true, extra });
  }
  // a flecha fica no lugar do escudo mesmo com o arco nas duas mãos
  return new Map([...ocupados, ...donos]);
}

/** 1234567 → "1.234.567" */
export const comPontos = n => String(n).replace(/\B(?=(\d{3})+$)/g, '.');

const UNIDADES = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze',
  'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CENTENAS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

function ate999(n) {
  if (n === 100) return 'cem';
  const resto = n % 100;
  const fim = resto < 20 ? [UNIDADES[resto]] : [DEZENAS[Math.floor(resto / 10)], UNIDADES[resto % 10]];
  return [CENTENAS[Math.floor(n / 100)], ...fim].filter(Boolean).join(' e ');
}

/** O valor por extenso, como a dica da adena no cliente. */
export function porExtenso(n) {
  if (n === 0) return 'zero';
  const partes = [];
  for (const [vale, um, muitos] of [[1e9, 'bilhão', 'bilhões'], [1e6, 'milhão', 'milhões'], [1e3, 'mil', 'mil'], [1, '', '']]) {
    const q = Math.floor(n / vale) % 1000;
    if (q) partes.push({ q, texto: vale === 1000 && q === 1 ? 'mil' : [ate999(q), q === 1 ? um : muitos].filter(Boolean).join(' ') });
  }
  const ultima = partes.at(-1);
  const liga = ultima.q <= 100 || ultima.q % 100 === 0 ? ' e ' : ' ';
  return partes.slice(0, -1).map(p => p.texto).join(' ') + (partes.length > 1 ? liga : '') + ultima.texto;
}

/** Item arrastado para um vazio: vai para o fim (OnDropItem com índice -1). */
export const paraOFim = (ordem, id) => (ordem.includes(id) ? [...ordem.filter(o => o !== id), id] : ordem);

/** Item novo, ou que acabou de sair do corpo: entra no começo (HandleUpdateItem). */
export const paraOComeco = (ordem, id) => [id, ...ordem.filter(o => o !== id)];

/** `ficha(id)`: nome e ícone; `impedem()`: há loja, troca ou armazém aberto. */
export function arrumarInventario(doc, inv, { ficha, impedem, buscar = u => fetch(u).then(r => (r.ok ? r.json() : {})) }) {
  estilo(doc, 'estilo-inventario', CSS);
  let pecas = {};
  Promise.resolve(buscar(PECAS)).then(p => { pecas = p; if (inv.meta) inv.render(); }).catch(() => {});   // sem elas, a mesma figura apagada

  const pc = montarPC(doc, inv);
  const celular = inv.mobileShowcaseEl?.querySelector('.ponte-corpo');
  if (celular) {
    celular.appendChild(simbolos(doc));
    figurasDoRodape(inv);
  }

  function pintar(el, lugar, veste) {
    el.classList.toggle('filled', !!veste);
    el.classList.toggle('ocupado', !!veste?.ocupado);
    delete el.dataset.oid;
    if (!veste) {
      el.innerHTML = `<img class="vazio" src="${FIGURAS}${lugar}.png" alt="" draggable="false">`;
      el.title = NOMES[lugar];
      return;
    }
    const { item, ocupado, extra } = veste;
    const f = ficha(inv.meta, item.itemId);
    const outra = extra === null ? null : pecas[item.itemId]?.[extra];
    const mais = item.enchant && !ocupado ? `<span class="${el.classList.contains('sc-doll-slot') ? 'sc-enchant' : 'enchant'}">+${item.enchant}</span>` : '';
    const figura = outra ? `/gamedata/${outra}` : f.icon;
    el.innerHTML = figura ? `<img src="${figura}" alt="" draggable="false">${mais}` : `<div class="icon-fallback">?</div>${mais}`;
    el.title = `${f.name}${item.enchant ? ` +${item.enchant}` : ''}`;
    if (!ocupado) el.dataset.oid = String(item.objectId);   // o lugar só ocupado não aceita clique, como no cliente
  }

  function pintarSimbolos() {
    const linhas = Number(inv.hennaSlots?.dataset.rows) || 0;
    const figuras = [...inv.hennaSlots?.children ?? []];
    for (const caixa of [pc, celular].filter(Boolean).flatMap(p => [...p.querySelectorAll('.ponte-simbolo')])) {
      const i = Number(caixa.dataset.i), img = figuras[i];
      caixa.classList.toggle('fechado', i >= linhas);
      caixa.title = img?.alt ?? (i < linhas ? 'Símbolo livre' : 'Símbolo ainda fechado');
      caixa.innerHTML = img ? `<img src="${img.src}" alt="">` : i < linhas ? '' : CADEADO;
      caixa.classList.toggle('inativo', img?.getAttribute('aria-disabled') === 'true');
    }
  }

  /** `achar(lugar)`: o elemento daquele lugar. */
  function vestir(achar) {
    pintarSimbolos();
    if (!inv.meta) return;
    const veste = vestidos(inv.items.values(), inv.getCharSheet()?.paperdollObjectIds);
    for (const [lugar] of CORPO) {
      const el = achar(lugar);
      if (el) pintar(el, lugar, veste.get(lugar));
    }
  }

  // o celular se desenha também sozinho, ao abrir e ao trocar de categoria
  const desenharCelular = inv._renderMobileShowcase.bind(inv);
  inv._renderMobileShowcase = () => {
    desenharCelular();
    vestir(lugar => celular?.querySelector(`[data-slot="${lugar}"]`));
  };

  const desenhar = inv.render.bind(inv);
  inv.render = () => {
    desenhar();
    if (!inv.meta) return;
    vestir(lugar => inv.doll[lugar]);
    const adena = Number(inv.adenaEl.title.replace(/\D/g, '')) || 0;
    inv.adenaEl.title = `${porExtenso(adena)} adena`;
  };

  const alternar = inv.toggle.bind(inv);
  inv.toggle = forcar => {
    const abre = forcar ?? inv.win.root.style.display === 'none';
    if (abre && impedem()) return;
    alternar(forcar);
    if (abre) caberNaTela(inv.win.root);
  };
}

/** A janela ficou mais larga: quem a guardava junto da borda direita não a perde para fora da tela. */
function caberNaTela(root, janela = window) {
  const r = root.getBoundingClientRect();
  const passa = r.right - janela.innerWidth;
  if (r.width && passa > 0) root.style.left = `${Math.max(0, parseFloat(root.style.left || r.left) - passa - 6)}px`;
}

function montarPC(doc, inv) {
  const corpo = inv.win.body;
  inv._pintarContagem();   // nasce no primeiro desenho; aqui já tem de existir para mudar de lugar junto
  const daMochila = [...corpo.children].filter(e => !e.classList.contains('doll-slot'));
  const painel = elemento(doc, 'div', 'ponte-corpo desktop-only-ui', corpo);
  for (const [lugar, coluna] of CORPO) {
    const el = inv.doll[lugar];
    if (!el) continue;
    el.style.cssText = `grid-column:${coluna} / span 2;`;
    painel.appendChild(el);
  }
  if (inv.hennaSlots) inv.hennaSlots.style.display = 'none';   // guarda as figuras; quem mostra é o painel
  painel.appendChild(simbolos(doc));

  const mexe = (el, dx, dy) => {
    el.style.left = `${parseFloat(el.style.left || 0) + dx}px`;
    if (dy) el.style.top = `${parseFloat(el.style.top || 0) - dy}px`;
  };
  const rodape = parseFloat(inv.adenaEl.style.top);
  const escala = parseFloat(inv.grid.style.height) / ALTURA_ANTIGA, antes = parseFloat(inv.grid.style.width);
  if (inv.pitch) {
    inv.cols = COLUNAS;
    inv.grid.style.width = `${((COLUNAS - 1) * inv.pitch.x + inv.well) * escala + ROLAGEM}px`;
  }
  const alargou = Math.max(0, parseFloat(inv.grid.style.width) - antes);
  // o que fica encostado na direita acompanha a grade: contagem, adena, peso e lixeira
  const aDireita = el => el === inv.contagemEl || parseFloat(el.style.top) >= rodape - 8;
  for (const el of daMochila) mexe(el, PAINEL + (aDireita(el) && el !== inv.CrystallizeButtonEl ? alargou : 0), parseFloat(el.style.top) < rodape - 8 ? SUBIU : 0);
  // fileiras inteiras: nenhuma cortada no meio
  if (inv.pitch) inv.grid.style.height = `${escala * ((FILEIRAS - 1) * inv.pitch.y + inv.well)}px`;
  const mais = PAINEL + alargou;
  inv.win.width += mais;
  inv.win.root.style.width = `${parseFloat(inv.win.root.style.width) + mais}px`;
  if (corpo.style.width) corpo.style.width = `${parseFloat(corpo.style.width) + mais}px`;
  return painel;
}

/** No celular, a adena e a lixeira do cliente no lugar dos desenhos de texto. */
function figurasDoRodape(inv) {
  for (const [onde, el] of [['.sc-adena-icon', inv.adenaEl.previousElementSibling], ['.sc-trash-btn', inv.TrashButtonEl]]) {
    const vaga = inv.mobileShowcaseEl.querySelector(onde);
    if (!vaga || !el) continue;
    const copia = el.cloneNode(true);
    Object.assign(copia.style, { position: 'relative', left: '0', top: '0', pointerEvents: 'none' });
    vaga.replaceChildren(copia);
  }
}

function simbolos(doc) {
  const s = doc.createElement('div');
  s.className = 'ponte-simbolos';
  s.innerHTML = '<div class="titulo">Símbolos</div>' + [0, 1, 2].map(i => `<div class="ponte-simbolo" data-i="${i}"></div>`).join('');
  return s;
}

const CADEADO = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="3.5" y="7" width="9" height="6.5" rx="1" fill="currentColor"/></svg>';

const CSS = `
.ponte-corpo { display: grid; grid-template-columns: repeat(6, 1fr); justify-items: center; align-content: start; box-sizing: border-box; }
#l2-inventorywnd .l2wnd-body .ponte-corpo, #l2-inventorywnd .ponte-corpo.desktop-only-ui { position: absolute; left: 0; top: 0; bottom: 0; width: ${PAINEL}px; padding: 12px 8px 0 10px; row-gap: 7px; border-right: 1px solid rgba(201, 165, 90, .16); }
.ponte-corpo .doll-slot, .ponte-corpo .sc-doll-slot, .ponte-simbolo { position: relative; width: 38px; height: 38px; box-sizing: border-box; border-radius: 3px; border: 1px solid rgba(201, 165, 90, .28);
  background: transparent; box-shadow: none; overflow: hidden; display: flex; align-items: center; justify-content: center; }
.ponte-corpo .filled { border-color: rgba(214, 178, 100, .7); }
.ponte-corpo .doll-slot:hover { background: transparent; box-shadow: none; border-color: rgba(201, 165, 90, .28); }
.ponte-corpo .doll-slot.filled:not(.ocupado):hover { border-color: rgba(214, 178, 100, .7); }
.ponte-corpo .doll-slot > img, .ponte-corpo .sc-doll-slot > img, .ponte-simbolo > img { width: 32px; height: 32px; display: block; border-radius: 2px; pointer-events: none; }
.ponte-corpo img.vazio { opacity: .45; }
.ponte-corpo .ocupado { border-color: rgba(201, 165, 90, .28); cursor: default; }
.ponte-corpo .ocupado > img { opacity: .38; filter: saturate(.45); }
.ponte-corpo .enchant { position: absolute; left: 2px; top: 1px; font: 700 9px/1 system-ui, sans-serif; color: #facc15; text-shadow: 0 0 3px #000, 0 1px 2px #000; pointer-events: none; }
.ponte-simbolos { grid-column: 1 / -1; width: 100%; display: grid; grid-template-columns: repeat(3, 1fr); justify-items: center; row-gap: 7px; margin-top: 5px; }
.ponte-simbolos .titulo { grid-column: 1 / -1; justify-self: stretch; display: flex; align-items: center; gap: 7px; color: #d9b876; font: 600 10.5px/1 Cinzel, serif; letter-spacing: .12em; text-transform: uppercase; }
.ponte-simbolos .titulo::before { content: ''; width: 5px; height: 5px; background: linear-gradient(135deg, #f7e3aa, #a8772a); transform: rotate(45deg); }
.ponte-simbolos .titulo::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, rgba(217, 184, 118, .5), transparent); }
.ponte-simbolo.fechado { color: rgba(200, 188, 160, .38); border-color: rgba(201, 165, 90, .16); }
.ponte-simbolo.inativo > img { opacity: .4; }
#l2-inventorywnd .inv-cell .count canvas { max-width: 30px; }
/* no celular: a mesma janela, solta, deixando a roda de ações livre à direita */
#l2-inventorywnd.brpc-wnd.mobile-fullscreen-active { --c: clamp(26px, calc((100dvh - 128px) / 8 - 3px), 36px); inset: auto !important; left: calc(max(10px, env(safe-area-inset-left)) + 8px) !important; top: 50% !important; transform: translateY(-50%) !important;
  width: max-content !important; height: auto !important; max-width: calc(100vw - 16px) !important; max-height: calc(100dvh - 12px) !important; border: 1px solid rgba(201, 165, 90, .34) !important; border-radius: 2px !important;
  background: linear-gradient(180deg, rgba(40, 34, 25, .8) 0, rgba(24, 21, 17, .78) 90px, rgba(15, 13, 11, .78) 100%) !important; box-shadow: 0 0 0 1px rgba(0, 0, 0, .85), 0 8px 24px rgba(0, 0, 0, .6) !important; }
#l2-inventorywnd.mobile-fullscreen-active > .ew-corner { display: block !important; }
#l2-inventorywnd.mobile-fullscreen-active .mobile-inventory-showcase { grid-template-columns: auto auto; width: auto; height: auto; max-height: calc(100dvh - 14px); }
#l2-inventorywnd .mobile-inventory-showcase .sc-head { min-height: 28px; padding-top: 0; }
#l2-inventorywnd .mobile-inventory-showcase .sc-close-btn { top: 0; right: 0; width: 40px; height: 28px; border: 0; background: none; }
#l2-inventorywnd .showcase-col-shortcuts { display: none; }
#l2-inventorywnd .showcase-col-character { display: block; padding: 6px 8px 6px 10px; background: none !important; border-right: 1px solid rgba(201, 165, 90, .16); }
#l2-inventorywnd .showcase-col-bag { padding: 4px 10px 6px; background: none !important; border-right: 0; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; min-height: 0; }
#l2-inventorywnd .sc-bag-header { flex-direction: row; align-items: center; gap: 4px; padding-bottom: 0; border-bottom: 0; }
#l2-inventorywnd .sc-bag-header .sc-tab-btn { padding: 8px 14px; color: #cfc6b2; border-radius: 0; }
#l2-inventorywnd .sc-bag-header .sc-tab-btn.active { color: #ece4d1; background: rgba(201, 165, 90, .14); box-shadow: inset 0 -2px 0 #e3c47e; }
#l2-inventorywnd .sc-items-count { margin-left: auto; font-weight: 600; color: #cfc6b2; }
#l2-inventorywnd .sc-grid-container { padding: 6px 0; scrollbar-width: none; }
#l2-inventorywnd .sc-grid-inner { grid-template-columns: repeat(${COLUNAS}, var(--c)); gap: 3px; }
#l2-inventorywnd .sc-item-cell { width: var(--c); height: var(--c); }
#l2-inventorywnd .sc-item-cell.empty { background: rgba(14, 12, 10, .3); border-color: rgba(201, 165, 90, .2); }
#l2-inventorywnd .sc-item-cell img { width: calc(var(--c) - 4px); height: calc(var(--c) - 4px); }
#l2-inventorywnd .sc-bag-footer { padding-top: 4px; border-top: 0; justify-content: flex-end; }
#l2-inventorywnd .sc-weight-box { flex: 0 0 110px; }
#l2-inventorywnd .sc-weight-icon { display: none; }
#l2-inventorywnd .sc-trash-btn { width: auto; height: auto; border: 0; background: none; }
#l2-inventorywnd .sc-corpo { grid-template-columns: repeat(6, calc(var(--c) / 2 + 5px)); row-gap: 4px; }
#l2-inventorywnd .sc-corpo .sc-doll-slot, #l2-inventorywnd .sc-corpo .ponte-simbolo { width: calc(var(--c) + 2px); height: calc(var(--c) + 2px); }
#l2-inventorywnd .sc-corpo .sc-doll-slot > img, #l2-inventorywnd .sc-corpo .ponte-simbolo > img { width: calc(var(--c) - 3px); height: calc(var(--c) - 3px); }
#l2-inventorywnd .sc-corpo .ponte-simbolos { margin-top: 3px; row-gap: 5px; }
`;
