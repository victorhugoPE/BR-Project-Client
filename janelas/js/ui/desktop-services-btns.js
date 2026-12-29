// Botões de Teleporte e Buffer do desktop (pedido do dono, 2026-12-19):
// lado direito da tela, no meio, um em cima do outro (Teleporte primeiro).
// Cada um manda o comando do servidor (.gk /.buffer — servidor ClientServices)
// e a página volta como NpcHtmlMessage, aberta na janela HTML de NPC do
// desktop (npcdialog.js) — não na janela Serviços do mobile.
// Só funcionam na cidade (zona de paz); fora dela ficam apagados.

import { MENU_GLYPHS, medallionSVG } from './menu-icons.js';

export const DESKTOP_SERVICE_BUTTONS = Object.freeze([
  { id: 'gk', label: 'Teleporte', glyph: 'map', chat: '.gk' },
  { id: 'buffer', label: 'Buffer', glyph: 'buffs', chat: '.buffer' },
]);

const OFF_HINT = ' — disponível só nas cidades';

export function createDesktopServiceButtons(parent = document.body, { sendChat }) {
  const root = document.createElement('div');
  root.id = 'brpc-desk-services';
  root.addEventListener('pointerdown', (e) => e.stopPropagation());
  const buttons = DESKTOP_SERVICE_BUTTONS.map((def) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'brpc-desk-svc';
    b.dataset.svc = def.id;
    b.innerHTML = medallionSVG(MENU_GLYPHS[def.glyph]);
    b.addEventListener('click', () => { if (!b.disabled) sendChat(def.chat); });
    root.appendChild(b);
    return { def, b };
  });
  parent.appendChild(root);

  function setPeace(peace) {
    for (const { def, b } of buttons) {
      b.disabled = !peace;
      b.title = peace ? def.label : def.label + OFF_HINT;
      b.setAttribute('aria-label', b.title);
    }
  }
  setPeace(false);
  return { root, setPeace };
}
