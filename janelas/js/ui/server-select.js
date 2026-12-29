// Tela de servidores: segunda etapa da caixa de login.
//
// Depois do login (auth_ok) a mesma caixa troca o formulário pela lista de
// servidores. "Entrar" segue para a seleção de personagem; "Voltar"
// desconecta e devolve o formulário de login. Enquanto a lista está aberta, o
// ping até o gateway é medido com {op:'ping'} / {op:'pong'}.

export const PING_INTERVAL_MS = 2000;
const PING_GOOD_MS = 80;
const PING_FAIR_MS = 160;

/** @param {number} ms */
export function pingQuality(ms) {
  if (!Number.isFinite(ms)) return 'none';
  if (ms <= PING_GOOD_MS) return 'good';
  if (ms <= PING_FAIR_MS) return 'fair';
  return 'poor';
}

/**
 * @param {{
 *   loginWindow: HTMLElement,
 *   net: { send: (op: string, fields?: object) => void, on: (op: string, fn: (msg: any) => void) => void },
 *   onConfirm: () => void,
 *   onBack: () => void,
 * }} opts
 */
export function installServerStep({ loginWindow, net, onConfirm, onBack }) {
  const root = loginWindow.querySelector('#login-server');
  const pingBox = root.querySelector('.server-ping');
  const pingText = root.querySelector('.server-ping-ms');
  const enterBtn = root.querySelector('#server-enter-btn');
  const backBtn = root.querySelector('#server-back-btn');

  let timer = null;
  let active = false;

  const showPing = (ms) => {
    pingBox.dataset.quality = pingQuality(ms);
    pingText.textContent = Number.isFinite(ms) ? `${Math.round(ms)} ms` : '— ms';
  };
  const sendPing = () => net.send('ping', { t: performance.now() });

  net.on('pong', (msg) => {
    if (!active || !Number.isFinite(msg?.t) || msg.t <= 0) return;
    showPing(performance.now() - msg.t);
  });

  function stop() {
    active = false;
    clearInterval(timer);
    timer = null;
  }

  function show() {
    showPing(NaN);
    loginWindow.dataset.mode = 'server';
    enterBtn.disabled = false;
    active = true;
    sendPing();
    clearInterval(timer);
    timer = setInterval(sendPing, PING_INTERVAL_MS);
    enterBtn.focus();
  }

  enterBtn.addEventListener('click', () => {
    if (!active) return;
    enterBtn.disabled = true;
    stop();
    onConfirm();
  });
  backBtn.addEventListener('click', () => {
    stop();
    onBack();
  });

  return { show, stop, isOpen: () => active };
}
