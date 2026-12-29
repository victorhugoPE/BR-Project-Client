// A tela de seleção do cliente anterior, com a ficha do personagem mais simples (dono, 26/12) e um aviso ao motor: o lugar do
// personagem marcado, para o mapa descer enquanto o jogador ainda olha a lista.
import { saguao } from '../ponte/saguao.js';
import { openCharSelectScreen as abrir } from './charselect-screen-base.js';
export * from './charselect-screen-base.js';

const CONFERIR_MS = 400;

/** Só o losango do nível, o nome, a classe e as barras de HP e MP, sem moldura. CP, EXP, SP, Karma e a troca por nome saem
 *  (a lista logo abaixo já troca de personagem) e a contagem vai para o título dela. */
function simplificarFicha(raiz) {
  const janela = raiz?.querySelector('.cs-left'), linha = janela?.querySelector('.cs-statrow'), barras = linha?.querySelector('.cs-gauges');
  const classe = janela?.querySelector('.cs-classline'), escolha = janela?.querySelector('.cs-select');
  if (!barras || !classe || !escolha) return;
  janela.classList.add('cs-ficha');
  const cabeca = document.createElement('div'), nome = document.createElement('b'), oficio = document.createElement('span'), coluna = document.createElement('div');
  cabeca.className = 'cs-ficha-cabeca'; coluna.className = 'cs-ficha-coluna'; cabeca.append(nome, oficio);
  barras.replaceWith(coluna); coluna.append(cabeca, barras);
  const contagem = janela.querySelector('.cs-counter'), titulo = raiz.querySelector('.cs-list .cs-title');
  if (contagem && titulo) titulo.append(contagem);
  // O cliente escreve "Lv 40 Elven Fighter" a cada troca: daqui sai a classe, e o nome vem da escolha.
  const copiar = () => { nome.textContent = escolha.selectedOptions[0]?.textContent ?? ''; oficio.textContent = classe.textContent.replace(/^Lv \d+ /, ''); };
  new MutationObserver(copiar).observe(classe, { childList: true, characterData: true, subtree: true }); copiar();
}

export function openCharSelectScreen(opcoes) {
  const tela = abrir(opcoes);
  simplificarFicha(document.getElementById('charsel-overlay'));
  let visto, avisado;
  // Só avisa quem ficou marcado por duas conferências: passar pela lista não pede mapa nenhum.
  const relogio = setInterval(() => {
    const slot = tela.getSelectedSlot();
    if (slot === visto && slot !== avisado) {
      avisado = slot;
      const c = opcoes.chars.find((p, i) => (p.slot ?? i) === slot);
      if (Number.isFinite(c?.x) && Number.isFinite(c?.y) && (c.x || c.y)) saguao()?.adiantar?.(c.x, c.y);
    }
    visto = slot;
  }, CONFERIR_MS);
  const remover = tela.remove;
  return { ...tela, remove() { clearInterval(relogio); remover(); } };
}
