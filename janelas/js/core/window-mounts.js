// window-mounts.js — creates the interface windows one by one, each isolated:
// before (2026-12-23) any of the ~45 constructors could throw and nobody got
// into the game ("boot failed"). Now a secondary window that fails is replaced
// by an inert stand-in and the others open normally. Only the windows the game
// cannot be played without (`essential`) still stop the boot, with their name.

// Ways the game opens a window (shop.openBuy, npcDialog.showHtml, duel.ask, trade.start...).
const OPENER = /^(show|open|toggle|ask|start|list)/;
const NOTICE_EVERY_MS = 5000;   // the server may send a burst

/** Object with every method of `Class` doing nothing, so callers need no checks. */
export function createStandIn(Class, onOpen = () => {}) {
  const standIn = { unavailable: true, visible: false };
  for (let proto = Class?.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === 'constructor' || Object.hasOwn(standIn, key)) continue;
      // Accessors stay undefined; only real methods get a stand-in.
      if (typeof Object.getOwnPropertyDescriptor(proto, key).value !== 'function') continue;
      standIn[key] = OPENER.test(key)
        ? (...args) => { if (args[0] !== false) onOpen(); }   // toggle(false) is "close"
        : () => undefined;
    }
  }
  return standIn;
}

/**
 * @param {{ report?: (name: string, error: unknown) => void, notify?: (name: string) => void,
 *           root?: () => { children: Iterable<Element> } | null, now?: () => number }} deps
 */
export function createWindowMounts({ report = () => {}, notify = () => {}, root = () => document.body, now = () => Date.now() } = {}) {
  const failed = new Map();
  let noticedAt = -Infinity;
  const notice = name => {
    if (now() - noticedAt < NOTICE_EVERY_MS) return;
    noticedAt = now();
    notify(name);
  };
  return {
    /**
     * Runs `create`, which builds the window and assigns it. On failure removes
     * what it left on the page and hands a stand-in to `assign`.
     */
    mount(name, Class, assign, create, { essential = false } = {}) {
      const before = new Set(root()?.children ?? []);
      try {
        create();
        return true;
      } catch (error) {
        console.error(`[window:${name}]`, error);
        try { report(name, error); } catch { /* reporting must not break the boot */ }
        if (essential) throw new Error(`janela ${name}: ${error?.message ?? error}`, { cause: error });
        failed.set(name, error);
        for (const el of [...(root()?.children ?? [])]) if (!before.has(el)) el.remove();
        assign(createStandIn(Class, () => notice(name)));
        return false;
      }
    },
    get failed() { return [...failed.keys()]; },
  };
}
