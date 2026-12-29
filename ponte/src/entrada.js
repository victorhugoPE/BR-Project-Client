// Toque, mouse e teclas do mundo vão ao motor. O teclado das janelas (F1..F12, Alt+letra,
// Enter, Esc) é o app/input.js do cliente anterior, sem mudança.
// Todo `baixou` mandado ganha um `soltou` ou `cancelou`, mesmo que a página perca o dedo.
import { forcado } from './forcar.js';

const TECLAS_DO_MUNDO = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);
// seguradas no clique do mundo (atacar jogador, alcançar corpo); F e Esc são do app/input.js
const MODIFICADORAS = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight']);
const FASES = { pointerdown: 'baixou', pointermove: 'moveu', pointerup: 'soltou', pointercancel: 'cancelou' };
const CURSORES = { atacar: 'cursor-attack', interagir: 'cursor-interact', pegar: 'cursor-pickup' };
const PASSAR_MS = 40;   // o mouse só passando: 25 vezes por segundo, como o cliente anterior

export function ligarEntrada(app, { motor, canvas, tamanho }) {
  const apertadas = new Set();
  const dedos = new Map();   // id -> { botao, toque, x, y }
  let passou = 0;

  const ponto = e => {
    const r = canvas.getBoundingClientRect(), t = tamanho();
    return { x: (e.clientX - r.left) * t.largura / r.width, y: (e.clientY - r.top) * t.altura / r.height };
  };
  const ponteiro = (fase, id, dedo) => motor.mandar({ tipo: 'ponteiro', fase, id, ...dedo });
  const largar = id => {
    const d = dedos.get(id);
    if (!d) return;
    dedos.delete(id);
    ponteiro('cancelou', id, d);
  };
  const mirando = () => app.playerState.mirando?.() != null;

  // sem isto o navegador toma a pinça e o arrasto para si e cancela os dedos no meio
  canvas.style.touchAction = 'none';
  for (const [evento, fase] of Object.entries(FASES)) {
    canvas.addEventListener(evento, e => {
      const toque = e.pointerType !== 'mouse';
      let dedo = dedos.get(e.pointerId);
      if (fase === 'baixou') {
        dedo = { botao: Math.max(0, e.button), toque };
        dedos.set(e.pointerId, dedo);
        canvas.setPointerCapture?.(e.pointerId);
      } else if (!dedo) {
        // sem botão apertado o mouse só passa por cima: o motor responde com o `cursor`
        if (fase !== 'moveu' || toque || performance.now() - passou < PASSAR_MS) return;
        passou = performance.now();
        ponteiro('moveu', e.pointerId, { ...ponto(e), botao: 0, toque });
        return;
      }
      // ao mover, o navegador não repete o botão: vale o de quando apertou (0 clica, 1 e 2 giram)
      Object.assign(dedo, ponto(e));
      const encerra = fase === 'soltou' || fase === 'cancelou';
      if (encerra) dedos.delete(e.pointerId);
      // mirando uma magia, o toque escolhe o chão dela: não anda nem escolhe alvo
      ponteiro(fase === 'soltou' && dedo.botao === 0 && mirando() ? 'cancelou' : fase, e.pointerId, dedo);
    });
  }
  canvas.addEventListener('lostpointercapture', e => largar(e.pointerId));
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    motor.mandar({ tipo: 'roda', delta: e.deltaY });
  }, { passive: false });
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  // --- cursor do PC e mira no chão (o app/player-state.js chama `mirarNoChao`) ---------
  motor.ouvir('cursor', ({ qual }) => { canvas.className = CURSORES[qual] ?? ''; });
  app.playerState.mirarNoChao = (habilidade, e) =>
    motor.mandar({ tipo: 'habilidadeNoChao', habilidade, ...ponto(e), ctrl: e.ctrlKey || forcado(), shift: e.shiftKey });
  motor.ouvir('miraNoChao', ({ habilidade, acertou }) => {
    if (!acertou || app.playerState.mirando?.() !== habilidade) return;   // a mira continua
    app.skillEvents.notePlayerAction('cast');
    app.playerState.cancelAim();
  });

  const soltar = codigo => {
    if (apertadas.delete(codigo)) motor.mandar({ tipo: 'tecla', codigo, apertada: false });
  };
  window.addEventListener('keydown', e => {
    // Alt sozinho: nomes dos itens no chão (o motor mostra enquanto estiver apertada).
    const alt = e.code === 'AltLeft' || e.code === 'AltRight';
    if (alt && !e.repeat) {
      e.preventDefault();
      apertadas.add(e.code);
      motor.mandar({ tipo: 'tecla', codigo: e.code, apertada: true });
      return;
    }
    const modificadora = MODIFICADORAS.has(e.code);
    if (!(modificadora || TECLAS_DO_MUNDO.has(e.code)) || e.repeat || e.metaKey || e.altKey || (e.ctrlKey && !modificadora)) return;
    if (e.target?.matches?.('input, textarea, [contenteditable="true"]') || app.ui.chat?.isTyping) return;
    apertadas.add(e.code);
    motor.mandar({ tipo: 'tecla', codigo: e.code, apertada: true });
  });
  window.addEventListener('keyup', e => soltar(e.code));
  const soltarTudo = () => {
    [...apertadas].forEach(soltar);
    [...dedos.keys()].forEach(largar);
  };
  window.addEventListener('blur', soltarTudo);
  document.addEventListener('visibilitychange', () => { if (document.hidden) soltarTudo(); });
  return { dedosNoMundo: () => dedos.size };
}
