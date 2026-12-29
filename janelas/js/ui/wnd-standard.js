// Padrão de janela cliente ("regra de ouro").
//
// Toda janela nova usa o mesmo visual (fundo, borda, raio, sombra — ver
// `.brpc-wnd` em style.css) e o mesmo comportamento no desktop e no mobile:
// fica translúcida em repouso para não atrapalhar o jogo e fica 100% ativa
// quando o jogador clica/toca nela, voltando ao repouso após IDLE_MS sem
// interação.

const IDLE_MS = 2500;

export function applyWndStandard(root) {
  root.classList.add('brpc-wnd');
  let timer = 0;
  const wake = () => {
    root.classList.add('is-active');
    clearTimeout(timer);
    timer = setTimeout(() => root.classList.remove('is-active'), IDLE_MS);
  };
  root.addEventListener('pointerdown', wake);
  // Mouse parado em cima, mexendo, mantém ativa; toque não gera pointermove sem contato.
  root.addEventListener('pointermove', () => {
    if (root.classList.contains('is-active')) wake();
  });
  return root;
}

/** Windows the player reads (NPC/admin pages, options): fully opaque while in
 *  use, translucent only after a press outside them. Call the returned
 *  function whenever the window opens or gets new content. */
export function keepOpaqueWhileUsed(root) {
  const select = () => root.classList.add('is-selected');
  document.addEventListener('pointerdown', (e) => {
    root.classList.toggle('is-selected', root.contains(e.target));
  }, true);
  return select;
}
