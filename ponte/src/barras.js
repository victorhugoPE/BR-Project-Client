// Computador: barras abertas, página de cada uma, vertical e trava, lembradas por personagem.
const PAGINAS = ['page', 'page2', 'page3', 'page4', 'page5'];
const PADRAO = { page: 0, page2: 1, page3: 2, page4: 3, page5: 4, expanded: 0, vertical: false, locked: false };

/** O que foi guardado, ou o padrão se faltar ou estiver estragado. */
export function lerBarras(texto) {
  let d;
  try { d = JSON.parse(texto); } catch { return { ...PADRAO }; }
  const inteiro = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const serve = d && PAGINAS.every(k => inteiro(d[k], 9)) && inteiro(d.expanded, 4)
    && typeof d.vertical === 'boolean' && typeof d.locked === 'boolean';
  return serve ? Object.fromEntries(Object.keys(PADRAO).map(k => [k, d[k]])) : { ...PADRAO };
}

/** Grava a cada mudança; devolve `restaurar()`, chamado quando o personagem entra. */
export function lembrarBarras(sc, { nome, guarda = localStorage }) {
  const chave = () => (nome() ? `brpc.barras.${nome()}` : null);
  const guardar = () => {
    const k = chave();
    if (!k) return;
    try { guarda.setItem(k, JSON.stringify(Object.fromEntries(Object.keys(PADRAO).map(c => [c, sc[c]])))); } catch { /* cheio */ }
  };
  const girar = sc.toggleRotate.bind(sc);
  for (const acao of ['flipPage', 'toggleExpand', 'toggleRotate', 'toggleLock']) {
    const original = sc[acao].bind(sc);
    sc[acao] = (...args) => { original(...args); guardar(); };
  }
  const restaurar = () => {
    const k = chave();
    if (!k) return;
    let texto = null;
    try { texto = guarda.getItem(k); } catch { /* bloqueado */ }
    const { vertical, ...resto } = lerBarras(texto);
    Object.assign(sc, resto);
    // girar é do cliente anterior: ele reposiciona a barra
    if (sc.vertical !== vertical) girar();
    else sc.render();
  };
  /** A barra como veio de fábrica. */
  restaurar.voltar = () => { try { guarda.removeItem(chave()); } catch { /* bloqueado */ } restaurar(); };
  return restaurar;
}
