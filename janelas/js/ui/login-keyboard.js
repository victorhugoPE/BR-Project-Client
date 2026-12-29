// Teclado virtual na tela de login (celular). Quando o teclado cobre a caixa,
// a janela de login é reposicionada dentro da área visível (visualViewport) e
// ganha rolagem interna; ao fechar o teclado/blur, o layout normal volta.
// Não instala nenhum guard de toque: só observa foco e visualViewport.
const KB_MIN_SHRINK = 100;   // px que a área visível precisa encolher p/ contar como teclado
const BLUR_DEBOUNCE = 120;   // ms: evita piscar ao trocar de campo

export function installLoginKeyboard() {
  const screen = document.getElementById('login-screen');
  const win = document.getElementById('login-window');
  if (!screen || !win) return;
  const vv = window.visualViewport;
  const coarse = window.matchMedia('(pointer: coarse)');
  let baseH = vv ? vv.height : window.innerHeight;
  let blurTimer = 0;

  const focusedField = () => {
    const el = document.activeElement;
    return el && el.tagName === 'INPUT' && win.contains(el) ? el : null;
  };
  const enabled = () => coarse.matches || window.__brpcLoginKbDebug === true;

  function evaluate() {
    if (!document.body.contains(screen)) return;
    const h = vv ? vv.height : window.innerHeight;
    const field = focusedField();
    if (!field) {
      // sem foco: esta é a altura "normal" (muda com rotação/barras do navegador)
      baseH = h;
      setOpen(false, h, 0);
      return;
    }
    baseH = Math.max(baseH, h);
    const open = enabled() && baseH - h > KB_MIN_SHRINK;
    setOpen(open, h, vv ? vv.offsetTop : 0);
    if (open) revealField(field);
  }

  function setOpen(open, h, top) {
    screen.classList.toggle('login-kb-open', open);
    if (open) {
      screen.style.setProperty('--kb-h', `${h}px`);
      screen.style.setProperty('--kb-top', `${top}px`);
    } else {
      screen.style.removeProperty('--kb-h');
      screen.style.removeProperty('--kb-top');
    }
  }

  // Rola só a janela (nunca a página) para o campo ficar visível.
  function revealField(field) {
    const box = field.closest('.login-field') || field;
    const w = win.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const pad = 8;
    if (b.top < w.top + pad) win.scrollTop += b.top - w.top - pad;
    else if (b.bottom > w.bottom - pad) win.scrollTop += b.bottom - w.bottom + pad;
  }

  win.addEventListener('focusin', () => { clearTimeout(blurTimer); evaluate(); setTimeout(evaluate, 350); });
  win.addEventListener('focusout', () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(evaluate, BLUR_DEBOUNCE);
  });
  if (vv) {
    vv.addEventListener('resize', evaluate);
    // iOS rola o viewport visual ao focar: acompanha o offset
    vv.addEventListener('scroll', evaluate);
  }
  window.addEventListener('resize', evaluate);
  window.addEventListener('orientationchange', () => setTimeout(evaluate, 300));
}
