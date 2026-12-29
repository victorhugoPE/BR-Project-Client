// Computador: onde cada janela abre (os lugares que o dono escolheu em 27/12) e a volta a eles.
// Quem o jogador moveu fica onde ele deixou; o resto acompanha o tamanho da tela.
import { WndMgr } from '../ui/wndmgr.js';
import { JANELAS, TAMANHO_DO_CHAT } from './preferencias.js';
import { gravar, ler } from './botoes-soltos.js';

const BORDA = 9;                       // o pé da barra alinha com o do chat e o do menu
const STATUS = { left: 5, top: 5 };

const salvos = guarda => { try { return JSON.parse(ler(guarda, JANELAS)) ?? {}; } catch { return {}; } };

/** A barra de atalhos fica no meio do vão entre o chat e o menu, encostada embaixo. */
export function lugarDaBarra({ chat, menu, barra, pe, tela }) {
  const meio = (chat.right + menu.left) / 2 - barra.width / 2;
  return {
    left: Math.round(Math.max(0, Math.min(tela.w - barra.width, meio))),
    top: Math.round(Math.max(0, tela.h - BORDA - pe)),
  };
}

/** A largura do menu com a fila à vista: recolher não pode empurrar a barra de atalhos. */
function larguraAberta(menu) {
  const recolhido = menu.classList.contains('recolhido');
  if (recolhido) menu.classList.remove('recolhido');
  const largura = menu.offsetWidth;
  if (recolhido) menu.classList.add('recolhido');
  return largura;
}

export function criarLugares(ui, { guarda = localStorage, janela = window } = {}) {
  const ficar = (el, { left, top }) => Object.assign(el.style, { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto' });

  function padroes() {
    const movidas = salvos(guarda);
    if (!movidas.StatusWnd && ui.statusWnd) ficar(ui.statusWnd.root, STATUS);
    const barra = ui.shortcutWnd?.root, chat = ui.chat?.root, menu = ui.menuWnd?.root;
    if (movidas.ShortcutWnd || !barra?.offsetWidth || !chat?.offsetWidth || !menu?.offsetWidth || ui.shortcutWnd.vertical) return;
    const r = barra.getBoundingClientRect();
    const ultimo = barra.querySelector('.shortcut-exp-bar')?.getBoundingClientRect().bottom ?? r.bottom;
    const tela = { w: janela.innerWidth, h: janela.innerHeight };
    // chat ou menu que o jogador levou para longe não puxam a barra: conta o lugar de fábrica deles
    ficar(barra, lugarDaBarra({
      chat: { right: movidas.ChatWnd ? 8 + chat.offsetWidth : chat.getBoundingClientRect().right },
      menu: { left: movidas.MenuWnd ? tela.w - 8 - larguraAberta(menu) : menu.getBoundingClientRect().right - larguraAberta(menu) },
      barra: r, pe: ultimo - r.top, tela,
    }));
  }

  /** Cada uma volta ao estilo com que nasceu; as que sabem o próprio lugar acertam o resto. */
  function deFabrica({ el, win, inicio }) {
    Object.assign(el.style, inicio);
    if (win.onDefaultPosition) win.onDefaultPosition();
    else if (win.defaultPlace && !Object.values(inicio).some(Boolean)) win.place(win.defaultPlace);
  }

  /** Põe cada janela no lugar gravado. `tudo`: chegou da conta, e quem não veio volta ao de fábrica. */
  function aplicar(tudo) {
    const movidas = salvos(guarda);
    for (const [nome, janelaDele] of WndMgr.janelas) {
      const p = movidas[nome];
      if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) { ficar(janelaDele.el, p); janelaDele.win.repairPosition?.(); }
      else if (tudo) deFabrica(janelaDele);
    }
    if (tudo && !aplicarChat()) ui.chat?.tamanhoDeFabrica?.();
    padroes();
  }
  function aplicarChat() {
    const [w, h] = (ler(guarda, TAMANHO_DO_CHAT) ?? '').split('x').map(Number);
    const tem = w > 0 && h > 0;
    if (tem) ui.chat?.setSize(w, h);
    return tem;
  }

  /** Tudo no lugar de fábrica; `extras` são as peças que não passam pelo WndMgr. */
  function voltarAoPadrao(extras = []) {
    try { guarda.removeItem(JANELAS); } catch { /* bloqueado */ }
    for (const j of WndMgr.janelas.values()) deFabrica(j);
    for (const voltar of extras) voltar();
    padroes();
  }

  const mudarTamanho = ui.chat?.setSize?.bind(ui.chat);
  if (mudarTamanho) {
    const fabrica = { w: ui.chat.w, h: ui.chat.h };
    ui.chat.setSize = (w, h) => { mudarTamanho(w, h); gravar(guarda, TAMANHO_DO_CHAT, `${ui.chat.w}x${ui.chat.h}`); };
    ui.chat.tamanhoDeFabrica = () => { mudarTamanho(fabrica.w, fabrica.h); try { guarda.removeItem(TAMANHO_DO_CHAT); } catch { /* bloqueado */ } };
    aplicarChat();
  }
  // as peças aparecem depois do login e mudam de tamanho: a barra acompanha
  const olho = new ResizeObserver(padroes);
  for (const j of [ui.shortcutWnd, ui.chat, ui.menuWnd]) if (j?.root) olho.observe(j.root);
  janela.addEventListener('resize', padroes);
  padroes();
  return { aplicar, voltarAoPadrao };
}
