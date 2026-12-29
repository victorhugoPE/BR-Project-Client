// As 10 páginas de atalhos do servidor. No celular a roda mostra uma página por vez (a primeira é a
// de sempre); no computador, "Na barra" cai numa barra que está aberta.
import { porNaRoda } from './macros-da-roda.js';

export const PAGINAS = 10;
const POR_PAGINA = 12;
let pagina = 0;
let ativos = null;   // () => posições que o arranjo das rodas mostra
const ouvintes = new Set();

export const paginaDaRoda = () => pagina;
export function usarArranjo(f) { ativos = f; }
export function aoTrocarPagina(f) { ouvintes.add(f); }

export function irParaPagina(p) {
  const nova = ((p % PAGINAS) + PAGINAS) % PAGINAS;
  if (nova === pagina) return;
  pagina = nova;
  ouvintes.forEach(f => f(pagina));
}

/** Posição da barra que a posição `n` da roda mostra. Na primeira página, a de sempre. */
export function posicaoNaRoda(n, p = pagina) {
  const i = p === 0 || !ativos ? n : Math.max(0, ativos().indexOf(n));
  const linear = (p * POR_PAGINA + i) % (PAGINAS * POR_PAGINA);
  return { page: Math.floor(linear / POR_PAGINA), slot: linear % POR_PAGINA };
}

const livre = (sc, page, slot) => !sc.data[page]?.[slot];
/** `[0..9]` começando pelas páginas dadas. */
const aPartirDe = primeiras => [...new Set([...primeiras, ...Array.from({ length: PAGINAS }, (_, i) => i)])];

/** Celular: a primeira posição livre que a roda mostra; troca de página se precisar. */
export function colocarNaRoda(sc, atalho) {
  const lugares = ativos ? ativos() : Array.from({ length: 16 }, (_, i) => i);
  for (const p of aPartirDe([pagina])) {
    for (const n of lugares) {
      const { page, slot } = posicaoNaRoda(n, p);
      if (livre(sc, page, slot) && porNaRoda(sc, page, slot, atalho)) {
        irParaPagina(p);
        return true;
      }
    }
  }
  return false;
}

/** Computador: primeiro as barras abertas; senão a barra principal vai até a página. */
export function colocarNaBarra(sc, atalho) {
  const abertas = [sc.page, sc.page2, sc.page3, sc.page4, sc.page5].slice(0, sc.expanded + 1);
  for (const page of aPartirDe(abertas)) {
    for (let slot = 0; slot < POR_PAGINA; slot++) {
      if (!livre(sc, page, slot) || !sc.assign(page, slot, atalho)) continue;
      if (!abertas.includes(page)) {
        sc.page = page;
        sc.render();
      }
      return true;
    }
  }
  return false;
}

/** O que o editor da roda oferece da mochila: poções e os demais itens. */
export function itensDaRoda(itens, ehPocao, fora = new Set()) {
  const pocoes = [], outros = [], vistos = new Set(fora);
  for (const [objectId, it] of itens ?? []) {
    if (it.equipped || it.itemId === 57 || it.type2 === 3 || vistos.has(objectId)) continue;
    (ehPocao(it.itemId) ? pocoes : outros).push({ objectId, itemId: it.itemId, count: it.count ?? 1 });
  }
  return { pocoes, outros };
}

/** O seletor `‹ n ›` ao lado da roda. */
export function criarSeletorDePagina(doc, depois = () => {}) {
  const caixa = doc.createElement('div');
  caixa.id = 'ponte-pagina';
  const botao = (texto, rotulo, passo) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = texto;
    b.setAttribute('aria-label', rotulo);
    b.style.cssText = 'width:30px;height:30px;padding:0;border:0;background:transparent;color:#e8cf8a;'
      + 'font:700 18px/1 -apple-system,sans-serif;cursor:pointer;touch-action:manipulation;';
    b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener('click', e => { e.stopPropagation(); irParaPagina(pagina + passo); depois(); });
    return b;
  };
  const numero = doc.createElement('span');
  numero.style.cssText = 'min-width:16px;text-align:center;color:#f5f1e6;font:700 12px/1 -apple-system,sans-serif;';
  numero.textContent = String(pagina + 1);
  aoTrocarPagina(p => { numero.textContent = String(p + 1); });
  caixa.append(botao('‹', 'Página anterior de atalhos', -1), numero, botao('›', 'Próxima página de atalhos', 1));
  return caixa;
}
