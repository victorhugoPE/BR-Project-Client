// Fluxo do "Sair do jogo". O servidor recusa o Logout (0x09) em combate
// (c2s/Logout.java: SystemMsg + ActionFailed) e o autofarm mantém o personagem
// em combate, então um pedido só parecia não fazer nada (2026-12-16). Aqui:
// desliga o autofarm, pede o Logout e repete a cada RETRY_MS até o servidor
// aceitar (a página recarrega com disconnect{reason:'logout'}) ou MAX_MS passar.

export const LOGOUT_RETRY_MS = 2000;
export const LOGOUT_MAX_MS = 30000;

/**
 * @param {{ sendLogout: () => void, stopAutofarm: () => void,
 *   setStatus: (text: string|null) => void, onGiveUp: () => void,
 *   now?: () => number, setTimer?: Function, clearTimer?: Function }} deps
 */
export function createLogoutFlow({
  sendLogout, stopAutofarm, setStatus, onGiveUp,
  now = () => performance.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  let startedAt = 0;
  let timer = null;
  let active = false;

  const status = () => {
    const left = Math.max(0, Math.ceil((LOGOUT_MAX_MS - (now() - startedAt)) / 1000));
    setStatus(`Saindo… aguardando o fim do combate (${left} s)`);
  };
  const stop = () => {
    if (timer != null) clearTimer(timer);
    timer = null;
    active = false;
    setStatus(null);
  };
  const tick = () => {
    timer = null;
    if (!active) return;
    if (now() - startedAt >= LOGOUT_MAX_MS) { stop(); onGiveUp(); return; }
    sendLogout();
    status();
    timer = setTimer(tick, LOGOUT_RETRY_MS);
  };

  return {
    get active() { return active; },
    start() {
      if (active) return;
      active = true;
      startedAt = now();
      stopAutofarm();
      tick();
    },
    cancel() { if (active) stop(); },
  };
}
