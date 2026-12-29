// A roda do celular é das habilidades e ações (dono, 27/12). O servidor dá macros a todo personagem
// novo; na roda só aparece a que o jogador pôs ali. A barra do computador não muda.

const POR_PAGINA = 12;
// A décima página é dos orbes de consumíveis (`CONSUMABLE_PAGE`, em mobile-controls.js).
const PAGINAS_LIVRES = 9;
let escolhidas = new Set();
let gravar = () => {};
const chave = (page, slot, id) => `${page}:${slot}:${id}`;

/** Escolhas guardadas no aparelho; devolve `carregar()`, chamado quando o personagem entra. */
export function lembrarMacros({ nome, guarda = localStorage }) {
  const onde = () => (nome() ? `brpc.roda.macros.${nome()}` : null);
  gravar = () => {
    const k = onde();
    if (!k) return;
    try { guarda.setItem(k, JSON.stringify([...escolhidas])); } catch { /* cheio */ }
  };
  return () => {
    let lista = null;
    try { lista = JSON.parse(guarda.getItem(onde())); } catch { /* bloqueado ou estragado */ }
    escolhidas = new Set(Array.isArray(lista) ? lista.filter(v => typeof v === 'string') : []);
  };
}

/** O atalho que a roda mostra e usa nesta posição; `null` para macro que ninguém escolheu. */
export function naRoda(atalho, page, slot) {
  if (!atalho) return null;
  return atalho.type !== 'macro' || escolhidas.has(chave(page, slot, atalho.id)) ? atalho : null;
}

/** O jogador põe (ou tira, com `null`) um atalho na roda. A macro escondida que estava ali muda de
 *  posição, para não sumir da barra do computador sem ele saber. */
export function porNaRoda(sc, page, slot, atalho) {
  const antes = sc.data?.[page]?.[slot];
  const escondida = antes?.type === 'macro' && !naRoda(antes, page, slot) ? antes : null;
  const marcas = new Set(escolhidas);
  // antes de gravar: a barra se redesenha dentro do `assign`
  if (antes) escolhidas.delete(chave(page, slot, antes.id));
  if (atalho?.type === 'macro') escolhidas.add(chave(page, slot, atalho.id));
  if (!sc.assign(page, slot, atalho)) {
    escolhidas = marcas;
    return false;
  }
  gravar();
  if (escondida && atalho && !(atalho.type === 'macro' && atalho.id === escondida.id)) mudarDeLugar(sc, escondida);
  return true;
}

function mudarDeLugar(sc, { type, id }) {
  for (let page = 0; page < PAGINAS_LIVRES; page++) {
    for (let slot = 0; slot < POR_PAGINA; slot++) {
      if (!sc.data[page]?.[slot]) return sc.assign(page, slot, { type, id });
    }
  }
  return false;
}
