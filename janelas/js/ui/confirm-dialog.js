// Diálogo de confirmação no padrão visual cliente (mesma linguagem da tela de
// seleção: painel escuro, borda dourada, título serif com ◆). Usado pelo Quit.
// O DialogBox original (ui/dialogbox.js) depende de /gamedata/dialogbox.json,
// que não está publicado — por isso este componente próprio.
//
//   const ok = await confirmDialog({ title, text, confirmLabel, cancelLabel });

/** How long a button that spends stays locked when the server answers nothing. */
export const RESEND_MS = 6000;
const ARM_MS = 400;   // a dialog that took another's place ignores the tail of a double tap

const queue = [];     // [0] is on screen, the rest wait their turn

export function confirmDialog({ title = 'Confirmar', text = '', confirmLabel = 'Confirmar', cancelLabel = 'Cancelar' } = {}) {
  const key = `${title}\n${text}`;
  // the same question again (a repeated click) is not asked twice
  if (queue.some(q => q.key === key)) return Promise.resolve(false);
  return new Promise((resolve) => {
    queue.push({ key, title, text, confirmLabel, cancelLabel, resolve });
    if (queue.length === 1) show(queue[0], 0);
  });
}

function show({ title, text, confirmLabel, cancelLabel, resolve }, armedAt) {
  const overlay = document.createElement('div');
  overlay.className = 'brpc-confirm';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  const panel = document.createElement('div');
  panel.className = 'brpc-confirm-panel';
  const head = document.createElement('div');
  head.className = 'brpc-confirm-title';
  head.textContent = `◆ ${title} ◆`;
  const body = document.createElement('div');
  body.className = 'brpc-confirm-text';
  body.textContent = text;
  const row = document.createElement('div');
  row.className = 'brpc-confirm-btns';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'brpc-confirm-btn';
  cancel.textContent = cancelLabel;
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'brpc-confirm-btn brpc-confirm-ok';
  ok.textContent = confirmLabel;
  row.append(cancel, ok);
  panel.append(head, body, row);
  overlay.append(panel);

  let done = false;
  const finish = (accepted) => {
    if (done || performance.now() < armedAt) return;
    done = true;
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
    queue.shift();
    resolve(accepted);
    if (queue.length) show(queue[0], performance.now() + ARM_MS);
  };
  const onKey = (e) => {
    if (e.key !== 'Escape' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) finish(e.key === 'Enter');
  };
  ok.addEventListener('click', () => finish(true));
  cancel.addEventListener('click', () => finish(false));
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) finish(false); });
  window.addEventListener('keydown', onKey, true);

  document.body.append(overlay);
  ok.focus();
}

// Painel de espera no mesmo visual (título, texto que muda, um botão).
// Usado pelo "Sair do jogo" enquanto o servidor recusa o Logout em combate.
//   const d = statusDialog({ title, cancelLabel, onCancel }); d.setText('…'); d.close();
export function statusDialog({ title = '', cancelLabel = 'Cancelar', onCancel = () => {} } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'brpc-confirm';
  overlay.setAttribute('role', 'dialog');
  const panel = document.createElement('div');
  panel.className = 'brpc-confirm-panel';
  const head = document.createElement('div');
  head.className = 'brpc-confirm-title';
  head.textContent = `◆ ${title} ◆`;
  const body = document.createElement('div');
  body.className = 'brpc-confirm-text';
  const row = document.createElement('div');
  row.className = 'brpc-confirm-btns';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'brpc-confirm-btn';
  cancel.textContent = cancelLabel;
  row.append(cancel);
  panel.append(head, body, row);
  overlay.append(panel);
  let closed = false;
  const close = () => { if (!closed) { closed = true; overlay.remove(); } };
  cancel.addEventListener('click', () => { close(); onCancel(); });
  document.body.append(overlay);
  return { setText(t) { body.textContent = t; }, close };
}
