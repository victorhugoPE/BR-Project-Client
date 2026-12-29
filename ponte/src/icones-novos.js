// Ícones em alta definição (imagens do dono, 27/12) e os ponteiros coloridos originais do cliente, os que a Silent Dark usa (`cliente original`): ponta de
// metal no jogo todo, adaga em cima de monstro, balão em quem conversa e manopla em item no chão.
import { estilo } from './botoes-soltos.js';
import { FIGURAS } from './icones-gerados.js';

/** Os arquivos do cliente anterior têm os nomes trocados: `attack` é a ponta, `interact` a adaga e `pickup` o balão. A manopla ele não tem
 *  (`ferramentas/extrair_ponteiros.py`). O ponto que clica é o do arquivo original. */
export const PONTEIROS = {
  ponta: "url('/ui/cursors/cursor_attack.png') 6 5, default",
  adaga: "url('/ui/cursors/cursor_interact.png') 4 0, crosshair",
  balao: "url('/ui/cursors/cursor_pickup.png') 1 1, pointer",
  manopla: "url('/rs/dados/icones/ponteiro_manopla.png') 3 2, pointer",
};

const TEXTO = 'input:not([type=button], [type=submit], [type=checkbox], [type=radio], [type=range], [type=color]), textarea, [contenteditable=true]';
// alças e arrastos dizem para que lado a janela puxa: ficam com o do sistema
const ALCAS = '[class*=resize], [class*=grip], [style*="-resize"], .wm-canvas';

export function cssDosPonteiros() {
  const { ponta, adaga, balao, manopla } = PONTEIROS;
  // :root repetido: as páginas do cliente anterior têm regras `!important` próprias com o ponteiro antigo
  return `:root:root:root, :root:root:root body, :root:root:root body *:not(${TEXTO}, ${ALCAS}) { cursor: ${ponta} !important; }
#view#view { cursor: ${ponta} !important; }
#view#view.cursor-attack { cursor: ${adaga} !important; }
#view#view.cursor-interact { cursor: ${balao} !important; }
#view#view.cursor-pickup { cursor: ${manopla} !important; }
#view#view.cursor-ground { cursor: url('/ui/cursors/ground_target.png') 15 16, crosshair !important; }`;
}

/** Mais e menos do minimapa e do mapa grande. */
export function cssDosBotoes() {
  const botao = (nome, figura) => `:is(#RadarWnd.radar-desktop .radar-btn, #brpc-worldmap .wm-dbtn)[aria-label="${nome}"]::before {
  transform: translate(-50%, -50%) !important; border: 0 !important; border-radius: 50%; background: url("${figura}") center / contain no-repeat !important; }`;
  return `${botao('Aproximar', FIGURAS.mais)}
${botao('Afastar', FIGURAS.menos)}
:is(#RadarWnd.radar-desktop .radar-btn, #brpc-worldmap .wm-dbtn):is([aria-label="Aproximar"], [aria-label="Afastar"]) svg { display: none; }
#RadarWnd.radar-desktop .radar-btn:is([aria-label="Aproximar"], [aria-label="Afastar"])::before { width: 20px; height: 20px; }
:is(.radar-btn, .wm-dbtn):is([aria-label="Aproximar"], [aria-label="Afastar"]):hover::before { filter: brightness(1.25); }`;
}

export function ligarIcones(doc = document, mouse = matchMedia('(pointer: fine)').matches) {
  estilo(doc, 'icones-novos', cssDosBotoes());
  if (mouse) estilo(doc, 'ponteiros-novos', cssDosPonteiros());
}

let alfinete = null;
/** O marcador do jogador no mapa: o alfinete, com a ponta no lugar marcado. Falso enquanto a figura não carregou. */
export function desenharAlfinete(ctx, x, y, d) {
  if (!alfinete) { alfinete = new Image(); alfinete.src = FIGURAS.alfinete; }
  if (!alfinete.complete || !alfinete.naturalWidth) return false;
  const h = d * 3.2, w = h * 320 / 398;
  ctx.drawImage(alfinete, x - w * (38 / 320), y - h * (390 / 398), w, h);
  return true;
}
