// Saved accounts on the login screen ("Lembrar conta e senha neste dispositivo").
//
// Owner decision (2026-12-16): when the remember box is ticked, a login that
// the server ACCEPTS (auth_ok) stores account + password in this site's
// localStorage, and the account shows in the "Contas salvas" panel next to the
// login box. Tapping an entry only fills the two fields (the player still
// presses ENTRAR); "Remover" deletes it. A failed login never saves anything.
// Note: localStorage is readable by anyone with access to the device, which
// is why the panel tells the player not to tick it on a shared device.

export const STORE_KEY = 'brpc.savedAccounts';
export const REMEMBER_KEY = 'brpc.rememberLogin';
export const MAX_SAVED = 5;

const norm = (s) => String(s || '').trim();
const same = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();

/** -> [{ account, password, savedAt }] (newest first); [] on missing/broken data. */
export function loadSaved(storage) {
  try {
    const list = JSON.parse(storage?.getItem(STORE_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter(e => e && typeof e.account === 'string' && typeof e.password === 'string' && norm(e.account));
  } catch {
    return [];
  }
}

function write(storage, list) {
  try { storage?.setItem(STORE_KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}

/** Adds or refreshes one account (moved to the top, case-insensitive), keeps MAX_SAVED. */
export function saveAccount(storage, account, password, now = Date.now()) {
  const acc = norm(account);
  if (!acc || !password) return loadSaved(storage);
  const list = [{ account: acc, password: String(password), savedAt: now },
    ...loadSaved(storage).filter(e => !same(e.account, acc))].slice(0, MAX_SAVED);
  write(storage, list);
  return list;
}

export function removeAccount(storage, account) {
  const list = loadSaved(storage).filter(e => !same(e.account, account));
  write(storage, list);
  return list;
}

export function loadRemember(storage) {
  try { return storage?.getItem(REMEMBER_KEY) === '1'; } catch { return false; }
}

export function saveRemember(storage, on) {
  try { storage?.setItem(REMEMBER_KEY, on ? '1' : '0'); } catch { /* blocked */ }
}

/**
 * Wires the panel + checkbox already in index.html.
 * @returns {{ noteAttempt(account, password), onAuthOk(), refresh() }}
 */
export function installSavedAccounts({
  panel, list, closeBtn, toggleBtn, checkbox, accInput, passInput, storage = globalThis.localStorage,
  startClosed = false,           // narrow screens: the panel covers the box, open it from the icon
}) {
  let pending = null;            // { account, password } of the attempt in flight
  let dismissed = !!startClosed; // closed with X (or by default on narrow screens)

  const render = () => {
    const saved = loadSaved(storage);
    list.replaceChildren(...saved.map((e) => {
      const row = document.createElement('div');
      row.className = 'saved-acc-row';
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'saved-acc-name';
      name.textContent = e.account;
      name.title = 'Preencher conta e senha';
      name.addEventListener('click', () => {
        accInput.value = e.account;
        passInput.value = e.password;
        if (checkbox) checkbox.checked = true;
        passInput.focus();
      });
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'saved-acc-remove';
      rm.textContent = 'Remover';
      rm.addEventListener('click', () => { removeAccount(storage, e.account); render(); });
      row.append(name, rm);
      return row;
    }));
    const has = saved.length > 0;
    panel.dataset.empty = has ? 'false' : 'true';
    if (toggleBtn) toggleBtn.hidden = !has;
    panel.classList.toggle('is-open', has && !dismissed);
  };

  if (checkbox) {
    checkbox.checked = loadRemember(storage);
    checkbox.addEventListener('change', () => saveRemember(storage, checkbox.checked));
  }
  closeBtn?.addEventListener('click', () => { dismissed = true; render(); });
  toggleBtn?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    dismissed = panel.classList.contains('is-open');
    render();
  });
  render();

  return {
    noteAttempt(account, password) {
      pending = checkbox?.checked ? { account, password } : null;
    },
    onAuthOk() {
      if (pending) saveAccount(storage, pending.account, pending.password);
      pending = null;
      render();
    },
    refresh: render,
  };
}
