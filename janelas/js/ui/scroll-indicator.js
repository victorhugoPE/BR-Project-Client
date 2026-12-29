// Indicador de rolagem dourado (visual desktop do chat e da janela de sistema).
// A barra nativa do macOS só aparece durante a rolagem; o print de referência
// mostra uma barra fina sempre visível à esquerda do texto. O CSS só exibe o
// indicador no desktop (.chat-scroll-track).

const MIN_THUMB = 12;

/** Cria o trilho dentro de `host`, ao lado esquerdo de `log`. Retorna sync(). */
export function attachScrollIndicator(host, log) {
  const track = document.createElement('div');
  track.className = 'chat-scroll-track';
  track.style.cssText = 'position:absolute;pointer-events:none;';
  const thumb = document.createElement('div');
  thumb.className = 'chat-scroll-thumb';
  track.appendChild(thumb);
  host.appendChild(track);

  const sync = () => {
    track.style.left = `${log.offsetLeft}px`;
    track.style.top = `${log.offsetTop}px`;
    track.style.height = `${log.clientHeight}px`;
    const { scrollHeight: total, clientHeight: view, scrollTop: top } = log;
    // Só aparece quando há mais texto que a caixa comporta.
    const overflowing = total > view + 1;
    track.classList.toggle('is-scrollable', overflowing);
    if (!overflowing) return;
    const h = Math.max(MIN_THUMB, Math.round(view * view / total));
    thumb.style.height = `${h}px`;
    thumb.style.top = `${Math.round((view - h) * top / (total - view))}px`;
  };
  log.addEventListener('scroll', sync);
  return { track, thumb, sync };
}

/** Arrastar a faixa superior muda só a ALTURA (cresce para cima); a largura
 *  das janelas é fixa. Usa pointerdown com
 *  preventDefault para o WndMgr (que ignora eventos já tratados) não mover a
 *  janela junto. */
export function attachTopResize(grip, { getHeight, setHeight, enabled = () => true }) {
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !enabled() || e.target.closest('.sys-close-btn')) return;
    const startY = e.clientY;
    const startH = getHeight();
    const move = (me) => setHeight(startH + (startY - me.clientY));
    const up = () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    document.body.style.cursor = 'ns-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  });
}
