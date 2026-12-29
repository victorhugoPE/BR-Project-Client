// Dark loading curtain (plan 4.10, F1-C3). Single owner of #loading.
//
// show(reason) -> token; hide(token) only reveals once EVERY active token was
// released. While active: UI roots get visibility:hidden and pointer/touch/
// keyboard input is swallowed in the capture phase before the game sees it.
// forceReset() is the escape hatch (disconnect, return to login).

export const CURTAIN_Z_INDEX = 2147483000;

const POINTER_EVENTS = [
  'pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove',
  'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchmove', 'touchend',
];
const KEY_EVENTS = ['keydown', 'keyup', 'keypress'];
const CAPTURE = { capture: true, passive: false };
const DEFAULT_RETRY_LABEL = 'Tentar de novo';

export function createLoadingCurtain({
  document = globalThis.document,
  window = globalThis.window,
} = {}) {
  let element = null;
  let textElement = null;
  let uiRoots = [];
  let retryLabel = DEFAULT_RETRY_LABEL;
  const tokens = new Map();      // token -> reason
  const savedVisibility = new Map();
  let errorBox = null;
  let listening = false;
  let nextId = 1;

  function blockPointer(event) {
    if (element && event.target && element.contains?.(event.target)) return;
    event.stopImmediatePropagation();
    event.preventDefault();
  }

  function blockKey(event) {
    // Game handlers never see the key; the browser default (F5, devtools,
    // zoom) still happens.
    event.stopImmediatePropagation();
  }

  function setListening(on) {
    if (!window || on === listening) return;
    const method = on ? 'addEventListener' : 'removeEventListener';
    for (const type of POINTER_EVENTS) window[method](type, blockPointer, CAPTURE);
    for (const type of KEY_EVENTS) window[method](type, blockKey, CAPTURE);
    listening = on;
  }

  function hideUi() {
    for (const root of uiRoots) {
      if (!root?.style || savedVisibility.has(root)) continue;
      savedVisibility.set(root, root.style.visibility || '');
      root.style.visibility = 'hidden';
    }
  }

  function restoreUi() {
    for (const [root, value] of savedVisibility) root.style.visibility = value;
    savedVisibility.clear();
  }

  function clearError() {
    errorBox?.remove?.();
    errorBox = null;
  }

  function raise() {
    if (element) {
      element.classList.remove('hidden');
      element.setAttribute?.('aria-busy', 'true');
    }
    hideUi();
    setListening(true);
  }

  function lower() {
    clearError();
    if (element) {
      element.classList.add('hidden');
      element.setAttribute?.('aria-busy', 'false');
    }
    restoreUi();
    setListening(false);
  }

  const curtain = {
    init({ element: el = null, textElement: text = null, uiRoots: roots = [], retryText } = {}) {
      element = el || document?.getElementById?.('loading') || null;
      textElement = text || document?.getElementById?.('loading-text') || null;
      uiRoots = [...roots].filter(Boolean);
      if (retryText) retryLabel = retryText;
      if (tokens.size > 0) raise();
      return curtain;
    },

    show(reason = 'loading') {
      const token = Symbol(`curtain:${reason}:${nextId++}`);
      tokens.set(token, String(reason));
      raise();
      return token;
    },

    // Returns true only when this call actually revealed the game.
    hide(token) {
      if (!tokens.has(token)) return false;
      tokens.delete(token);
      if (tokens.size > 0) return false;
      lower();
      return true;
    },

    setStage(text) {
      if (textElement) textElement.textContent = String(text ?? '');
    },

    // Error on the curtain itself; the world stays hidden. Retry clears the
    // message and calls onRetry; the curtain stays up until the gate hides it.
    showError(message, onRetry = null) {
      if (tokens.size === 0) tokens.set(Symbol('curtain:error'), 'error');
      raise();
      clearError();
      if (!element || !document?.createElement) return;
      const box = document.createElement('div');
      box.classList.add('loading-error');
      box.setAttribute?.('role', 'alert');
      const text = document.createElement('div');
      text.textContent = String(message ?? '');
      box.appendChild(text);
      if (typeof onRetry === 'function') {
        const button = document.createElement('button');
        button.textContent = retryLabel;
        button.addEventListener('click', () => {
          clearError();
          onRetry();
        });
        box.appendChild(button);
      }
      element.appendChild(box);
      errorBox = box;
    },

    forceReset() {
      // May run before any show() called init (login screen boot): the page
      // ships #loading visible, so find it here or it is never hidden.
      if (!element) element = document?.getElementById?.('loading') || null;
      tokens.clear();
      lower();
    },

    isActive: () => tokens.size > 0,
    activeReasons: () => [...tokens.values()],

    // Resolves after `frames` animation frames, so the caller can reveal only
    // once a frame was rendered behind the curtain (avoids a flash).
    waitForFrame({ frames = 2, requestAnimationFrame = globalThis.requestAnimationFrame } = {}) {
      return new Promise(resolve => {
        let left = Math.max(1, frames);
        const step = () => {
          left -= 1;
          if (left <= 0) resolve();
          else schedule();
        };
        const schedule = () => {
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
          else setTimeout(step, 16);
        };
        schedule();
      });
    },
  };
  return curtain;
}
