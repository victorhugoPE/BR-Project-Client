// Os dois botões de voltar ao padrão no pé da janela de opções: janelas e vídeo.
import { CATEGORIES, rowKeys } from '../ui/options/option-defs.js';
import { elemento } from './botoes-soltos.js';

const DE_VIDEO = ['graphics', 'world', 'atmosphere', 'effects', 'camera'];
const CONFIRMAR_MS = 4000;

export const chavesDeVideo = () => [...new Set(CATEGORIES.filter(c => DE_VIDEO.includes(c.id)).flatMap(c => c.sections.flatMap(s => s.rows.flatMap(rowKeys))))];

export function videoAoPadrao(opcoes) {
  // no celular o pós-processamento vem desligado de fábrica (OptionWnd._mobileLite)
  const fabrica = { ...opcoes.defaults, ...(opcoes.mobile && { postProcessEnabled: false }) };
  for (const k of chavesDeVideo()) if (k in fabrica && opcoes.settings[k] !== fabrica[k]) opcoes._set(k, fabrica[k]);
  opcoes._render();
}

/** O primeiro clique pergunta, o segundo faz: apagar o arranjo do jogador não tem volta. */
export function botaoComConfirmacao(doc, pai, rotulo, acao, { marcar = setTimeout, desmarcar = clearTimeout } = {}) {
  const b = elemento(doc, 'button', 'ow-btn', pai);
  b.type = 'button';
  b.textContent = rotulo;
  let prazo = null;
  const desistir = () => { desmarcar(prazo); prazo = null; b.textContent = rotulo; };
  b.addEventListener('click', () => {
    if (prazo !== null) { desistir(); acao(); return; }
    b.textContent = 'Clique de novo para confirmar';
    prazo = marcar(desistir, CONFIRMAR_MS);
  });
  return b;
}
