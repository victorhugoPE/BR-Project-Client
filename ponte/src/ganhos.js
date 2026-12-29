// O que o jogador acabou de ganhar, em linhas perto do personagem: ícone, nome e quantidade. Vem das
// mensagens do servidor ("You have earned..."), que trazem o ganho exato, também no saque automático.
import { elemento, estilo, gravar, ler } from './botoes-soltos.js';

export const LUGAR = 'brpc.ganhos';
const ADENA = 57;
const FICA_MS = 5000;
const SAI_MS = 350;
const LARGURA = 230;
const LINHA = 30;
const MAXIMO = 6;
const MAXIMO_CELULAR = 4;

// SystemMessageId do BrProject: 28 a 30 é do chão, 52 a 54 é do monstro (saque automático) ou missão
const LEITORES = {
  28: ([n]) => [ADENA, n], 52: ([n]) => [ADENA, n],
  29: ([item, n]) => [item, n], 53: ([item, n]) => [item, n],
  30: ([item]) => [item, 1], 54: ([item]) => [item, 1],
  369: ([encanto, item]) => [item, 1, encanto], 371: ([encanto, item]) => [item, 1, encanto],
};

/** { itemId, count, encanto }, ou null se a mensagem não é de ganho. */
export function ganhoDaMensagem(id, params = []) {
  const lido = LEITORES[id]?.(params);
  if (!lido) return null;
  const [itemId, count, encanto = 0] = lido.map(v => (v == null || v === '' ? NaN : Number(v)));
  return Number.isInteger(itemId) && itemId > 0 && count > 0 ? { itemId, count, encanto } : null;
}

/** 3.928, 128K, 1,2M: arredonda para baixo, para não prometer mais do que veio. */
export function quantidade(n) {
  const inteiro = v => String(Math.floor(v)).replace(/\B(?=(\d{3})+$)/g, '.');
  if (n < 10000) return inteiro(n);
  if (n < 1e6) return `${inteiro(n / 1000)}K`;
  const decimos = Math.floor(n / 1e5) % 10;
  return n < 1e8 && decimos ? `${inteiro(n / 1e6)},${decimos}M` : `${inteiro(n / 1e6)}M`;
}

/** `ficha(itemId)` promete { name, icon }. No celular o lugar é fixo. */
export function criarGanhos(doc, { ficha, celular = false, guarda = localStorage, janela = window, marcar = (f, ms) => setTimeout(f, ms), desmarcar = t => clearTimeout(t) }) {
  estilo(doc, 'estilo-ganhos', CSS);
  const raiz = elemento(doc, 'div', celular ? 'celular' : '', doc.body);
  raiz.id = 'ganhos';
  const linhas = new Map();   // chave -> { el, texto, total, prazo }

  function tirar(chave) {
    const l = linhas.get(chave);
    if (!l) return;
    desmarcar(l.prazo);
    linhas.delete(chave);
    l.el.remove();
  }
  function vencer(chave) {
    const l = linhas.get(chave);
    l.el.className = 'ganho saindo';
    l.prazo = marcar(() => tirar(chave), SAI_MS);
  }
  const escrever = l => { l.texto.textContent = `(${quantidade(l.total)})`; };

  function somar({ itemId, count, encanto }) {
    const chave = `${itemId}+${encanto}`;
    const antes = linhas.get(chave);
    if (antes) {
      antes.total += count;
      antes.el.className = 'ganho';
      desmarcar(antes.prazo);
      antes.prazo = marcar(() => vencer(chave), FICA_MS);
      escrever(antes);
      return;
    }
    if (linhas.size >= (celular ? MAXIMO_CELULAR : MAXIMO)) tirar(linhas.keys().next().value);
    const el = elemento(doc, 'div', 'ganho', raiz);
    const img = elemento(doc, 'img', '', el);
    img.alt = '';
    img.draggable = false;
    if (!celular) img.addEventListener('pointerdown', pegar);
    const nome = elemento(doc, 'span', 'nome', el);
    const l = { el, texto: elemento(doc, 'span', 'quanto', el), total: count, prazo: marcar(() => vencer(chave), FICA_MS) };
    linhas.set(chave, l);
    escrever(l);
    ficha(itemId).then(f => {
      nome.textContent = `${encanto > 0 ? `+${encanto} ` : ''}${f.name}`;
      if (f.icon) img.src = f.icon;
    }).catch(() => { nome.textContent = `Item #${itemId}`; });
  }

  // ---- lugar (computador): arrasta-se pelo ícone; o resto deixa o clique passar para o mundo
  let lugar = null;
  function restaurar() {
    if (celular) return;
    let d = null;
    try { d = JSON.parse(ler(guarda, LUGAR)); } catch { /* estragado: vale o padrão */ }
    const cabe = (v, padrao, max) => Math.round(Math.min(Math.max(0, Number.isFinite(v) ? v : padrao), Math.max(0, max)));
    por({ x: cabe(d?.x, janela.innerWidth / 2 + 90, janela.innerWidth - LARGURA), y: cabe(d?.y, janela.innerHeight * 0.36, janela.innerHeight - LINHA * 2) });
  }
  function por(novo) {
    lugar = novo;
    raiz.style.left = `${lugar.x}px`;
    raiz.style.top = `${lugar.y}px`;
  }
  let pega = null;
  function pegar(e) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    pega = { x: e.clientX, y: e.clientY, de: lugar };
  }
  janela.addEventListener('pointermove', e => {
    if (!pega) return;
    if (!(e.buttons & 1)) { soltar(); return; }
    const entre = (v, max) => Math.min(Math.max(0, v), Math.max(0, max));
    por({ x: entre(pega.de.x + e.clientX - pega.x, janela.innerWidth - LARGURA), y: entre(pega.de.y + e.clientY - pega.y, janela.innerHeight - LINHA * 2) });
  });
  function soltar() {
    if (pega && (pega.de.x !== lugar.x || pega.de.y !== lugar.y)) gravar(guarda, LUGAR, JSON.stringify(lugar));
    pega = null;
  }
  janela.addEventListener('pointerup', soltar);
  janela.addEventListener('pointercancel', soltar);
  janela.addEventListener('resize', restaurar);
  restaurar();

  return {
    raiz, somar, restaurar,
    limpar() { for (const chave of [...linhas.keys()]) tirar(chave); },
    voltar() { try { guarda.removeItem(LUGAR); } catch { /* bloqueado */ } restaurar(); },
  };
}

const CSS = `
#ganhos { position: fixed; z-index: var(--z-toasts); width: ${LARGURA}px; pointer-events: none; user-select: none; }
#ganhos .ganho { position: relative; display: flex; align-items: center; gap: 8px; height: ${LINHA}px; padding-left: 5px; box-sizing: border-box; color: #f3efe6; font: 500 12px/1 'Inter', sans-serif; letter-spacing: .2px; text-shadow: 0 1px 2px #000, 0 0 3px #000;
  background: linear-gradient(90deg, transparent, rgba(9, 8, 7, .5) 5%, rgba(9, 8, 7, .34) 55%, transparent); animation: ganho-entra .22s ease-out; transition: opacity ${SAI_MS}ms ease; }
/* fios de bronze que somem nas pontas: um em cima de cada linha e um no fim */
#ganhos .ganho::before, #ganhos .ganho:last-child::after { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 1px; background: linear-gradient(90deg, transparent, rgba(206, 180, 128, .7) 8%, rgba(206, 180, 128, .35) 50%, transparent); }
#ganhos .ganho:last-child::after { top: auto; bottom: 0; }
#ganhos .ganho img { width: 24px; height: 24px; box-sizing: border-box; border: 1px solid rgba(206, 184, 142, .75); border-radius: 2px; background: #1a1512; box-shadow: 0 0 0 1px rgba(0, 0, 0, .7); pointer-events: auto; cursor: move; }
#ganhos .nome { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
#ganhos .quanto { flex: none; margin-left: -4px; }
#ganhos .saindo { opacity: 0; }
/* no celular, a opacidade das peças paradas da tela (60%, regra do dono) e ao lado do personagem */
#ganhos.celular { left: calc(50% + 44px); top: 46%; width: 180px; opacity: .6; }
#ganhos.celular .ganho { height: 23px; gap: 6px; font-size: 10.5px; }
#ganhos.celular .ganho img { width: 18px; height: 18px; pointer-events: none; }
@keyframes ganho-entra { from { opacity: 0; transform: translateX(-10px); } }
`;
