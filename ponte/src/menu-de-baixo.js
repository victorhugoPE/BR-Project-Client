// Computador: o menu do canto de baixo com os relevos em bronze do L2UI_CH3 da Silent
// (ferramentas/separar_icones_silent.py). Os botões são os mesmos do cliente anterior; muda o desenho, a ordem,
// entra o Mapa, e o losango verde recolhe a fila.
import { arte } from './arte-do-autofarm.js';
import { botao, elemento, estilo, figura, gravar, ler, rotular } from './botoes-soltos.js';

const CHAVE = 'brpc.menu.recolhido';
const silent = nome => `/rs/dados/icones/${nome}.png`;
const ORDEM = [
  ['BtnMarket', arte('mercado')], ['BtnFriends', arte('amigos')], ['BtnMacro', arte('macros')],
  ['BtnCharInfo', silent('character'), silent('character_aceso')], ['BtnSkills', silent('skill'), silent('skill_aceso')],
  ['BtnActions', silent('action'), silent('action_aceso')], ['BtnInventory', silent('inventory'), silent('inventory_aceso')],
  ['BtnMap', silent('map'), silent('map_aceso')], ['BtnClan', silent('clan'), silent('clan_aceso')],
  ['BtnQuest', silent('quest'), silent('quest_aceso')], ['BtnSystemMenu', silent('menu'), silent('menu_aceso')],
];

export function vestirMenu(doc, menu, { guarda = localStorage } = {}) {
  estilo(doc, 'estilo-menu-de-baixo', CSS);
  const { root, buttons } = menu;
  root.classList.add('menu-silent');
  buttons.BtnMap ??= criarMapa(doc, menu);
  for (const [id, normal, aceso] of ORDEM) {
    const b = buttons[id];
    root.appendChild(b);           // a ordem da Silent
    vestir(doc, b, [normal, aceso].filter(Boolean));
  }
  buttons.BtnSystemMenu.classList.add('principal');

  let recolhido = false;
  const seta = botao(doc, root, { classe: 'recolher', rotulo: 'Recolher', imagens: [arte('menos')], acao: () => {
    recolhido = !recolhido;
    gravar(guarda, CHAVE, recolhido ? '1' : '0');
    pintar();
  } });
  seta.addEventListener('pointerdown', e => e.preventDefault());   // senão a barra inteira é arrastada
  function pintar() {
    root.classList.toggle('recolhido', recolhido);
    figura(seta.children[0], arte(recolhido ? 'mais' : 'menos'));
    rotular(seta, recolhido ? 'Mostrar botões' : 'Recolher');
  }
  function restaurar() { recolhido = ler(guarda, CHAVE) === '1'; pintar(); }
  restaurar();
  return { restaurar, voltar() { gravar(guarda, CHAVE, '0'); restaurar(); } };
}

function criarMapa(doc, menu) {
  const b = elemento(doc, 'div', 'menu-medallion', menu.root);
  b.dataset.id = 'BtnMap';
  b.title = 'Mapa (Alt+M)';
  b.addEventListener('pointerdown', e => e.preventDefault());
  b.addEventListener('click', () => menu.onAction('BtnMap'));
  return b;
}

/** Troca o medalhão pelo relevo quando a imagem chega; se ela faltar, o medalhão fica. */
function vestir(doc, b, imagens) {
  const imgs = imagens.map((src, i) => {
    const img = doc.createElement('img');
    img.className = i ? 'aceso' : 'normal';
    img.alt = '';
    img.draggable = false;
    img.src = src;
    return img;
  });
  imgs[0].addEventListener('load', () => { b.classList.add('relevo'); b.replaceChildren(...imgs); });
}

const CSS = `
#l2-menuwnd.menu-silent { gap: 2px; padding-right: 2px; }
#l2-menuwnd.menu-silent .relevo { position: relative; width: 36px; height: 36px; border-radius: 0; opacity: var(--brpc-wnd-idle-opacity); filter: drop-shadow(0 1px 2px rgba(0, 0, 0, .7)); }
#l2-menuwnd.menu-silent .relevo:hover { opacity: 1; filter: drop-shadow(0 0 5px rgba(240, 210, 140, .75)) brightness(1.12); }
#l2-menuwnd.menu-silent .relevo img { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
#l2-menuwnd.menu-silent .relevo .aceso { opacity: 0; transition: opacity .12s ease; }
#l2-menuwnd.menu-silent .relevo:hover .aceso { opacity: 1; }
#l2-menuwnd.menu-silent .principal.relevo { width: 54px; height: 54px; margin: -9px 0 -9px 4px; }
#l2-menuwnd.menu-silent .recolher { position: absolute; right: 44px; top: -17px; width: 24px; height: 24px; padding: 0; border: 0; background: none; cursor: pointer; opacity: var(--brpc-wnd-idle-opacity); }
#l2-menuwnd.menu-silent .recolher:hover { filter: brightness(1.3); opacity: 1; }
#l2-menuwnd.menu-silent .recolher img { display: block; width: 100%; height: 100%; pointer-events: none; }
#l2-menuwnd.menu-silent.recolhido .menu-medallion:not(.principal) { display: none; }
@media (max-width: 1280px) { #l2-menuwnd.menu-silent { gap: 0; } #l2-menuwnd.menu-silent .relevo:not(.principal) { width: 28px; height: 28px; } }
`;
