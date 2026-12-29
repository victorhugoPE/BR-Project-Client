// Login screen "Create Account" panel.
//
// Swaps the login form for the register form inside #login-window (same look),
// sends {op:'register'} over a short-lived WebSocket to the gateway, and on
// success hands the new login back so the login form is pre-filled.
// Rules mirror gateway/src/account-registration.js (the gateway re-validates).

export const LOGIN_PATTERN = /^[A-Za-z0-9]{4,14}$/;
export const PASSWORD_PATTERN = /^[A-Za-z0-9]{8,16}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const EMAIL_MAX = 45; // accounts.l2email no banco do servidor
const REQUEST_TIMEOUT_MS = 10_000;

const REASON_TEXT = {
  invalid_login: 'ID must be 4-14 letters or numbers.',
  invalid_password: 'Password must be 8-16 letters or numbers.',
  invalid_email: 'Digite um e-mail válido (até 45 caracteres).',
  account_taken: 'This ID is already in use.',
  too_many_attempts: 'Too many attempts. Try again in a few minutes.',
  registration_disabled: 'Account creation is not available on this server.',
  server_error: 'Server error. Try again later.',
  network: 'Could not reach the server.',
};

export function validateCreateAccount(account, password, confirm, email = '', emailConfirm = '') {
  if (!LOGIN_PATTERN.test(account)) return REASON_TEXT.invalid_login;
  if (!PASSWORD_PATTERN.test(password)) return REASON_TEXT.invalid_password;
  if (password !== confirm) return 'Passwords do not match.';
  const mail = email.trim().toLowerCase();
  if (mail.length > EMAIL_MAX || !EMAIL_PATTERN.test(mail)) return REASON_TEXT.invalid_email;
  if (mail !== emailConfirm.trim().toLowerCase()) return 'Os e-mails não são iguais.';
  return null;
}

function requestRegister(url, account, password, email) {
  return new Promise((resolve) => {
    let done = false;
    const ws = new WebSocket(url);
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch (_) { /* already closed */ }
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'network' }), REQUEST_TIMEOUT_MS);
    ws.onopen = () => ws.send(JSON.stringify({ op: 'register', account, password, email }));
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch (_) { return; }
      if (msg && msg.op === 'register_result') finish(msg);
    };
    ws.onerror = () => finish({ ok: false, reason: 'network' });
    ws.onclose = () => finish({ ok: false, reason: 'network' });
  });
}

export function installCreateAccount({ loginWindow, gatewayUrl, onCreated }) {
  const openBtn = loginWindow.querySelector('#login-create-btn');
  const form = loginWindow.querySelector('#register-form');
  const acc = form.querySelector('#register-account');
  const pass = form.querySelector('#register-password');
  const confirm = form.querySelector('#register-confirm');
  const email = form.querySelector('#register-email');
  const emailConfirm = form.querySelector('#register-email-confirm');
  const submit = form.querySelector('#register-submit-btn');
  const back = form.querySelector('#register-back-btn');
  const status = form.querySelector('#register-status');

  const setStatus = (text, kind = '') => {
    status.textContent = text;
    status.className = `login-status${kind ? ` login-${kind}` : ''}`;
  };
  const show = (register) => {
    loginWindow.dataset.mode = register ? 'register' : 'login';
    form.reset();
    setStatus('');
    if (register) acc.focus();
  };

  openBtn.addEventListener('click', () => show(true));
  back.addEventListener('click', () => show(false));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const account = acc.value.trim();
    const error = validateCreateAccount(account, pass.value, confirm.value, email.value, emailConfirm.value);
    if (error) { setStatus(error, 'error'); return; }
    submit.disabled = true;
    setStatus('Creating account…');
    const result = await requestRegister(gatewayUrl(), account, pass.value, email.value.trim().toLowerCase());
    submit.disabled = false;
    if (!result.ok) {
      setStatus(REASON_TEXT[result.reason] || REASON_TEXT.server_error, 'error');
      return;
    }
    show(false);
    onCreated(result.login || account.toLowerCase());
  });

  // Login refused because the account does not exist: open this form with the
  // typed ID already filled in, so the player creates the account right away.
  return {
    openFor(account, message = '') {
      show(true);
      acc.value = account || '';
      setStatus(message, message ? 'error' : '');
      (acc.value ? pass : acc).focus();
    },
  };
}
