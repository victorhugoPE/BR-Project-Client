// gm-tools.js — GM inspection of characters, clans, items, skills and quests
// Part of the client's glue (see main.js). Owns app.gmTools: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { GmInspectWnd } from '../ui/gminspectwnd.js';
import { WndMgr } from '../ui/wndmgr.js';
import { TABS } from '../ui/gminspect-format.js';

// Fired by the mobile menu; its item only shows while body has GM_CLASS.
const OPEN_EVENT = 'brpc-gm-inspect';
const GM_CLASS = 'ar-gm-tools-gm';

export function createGmTools(app) {
  let wnd = null;
  let button = null;

  function setGm(gm) {
    document.body.classList.toggle(GM_CLASS, gm);
    if (button) button.hidden = !gm;
    wnd?.reset();
  }

  function targetName() {
    const target = app.combat.combat?.target;
    const entity = target && app.world.entities.getEntity(target.id);
    return entity?.kind === 'player' ? target.name : '';
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    wnd = new GmInspectWnd(document.body, {
      send: (name, tab) => { if (app.session.online) app.world.net.send('gmView', { name, tab }); },
      getTarget: targetName,
    });
    WndMgr.register('GmInspectWnd', wnd, { handle: wnd.bar });
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'ar-gm-tools-open';
    button.textContent = 'GM';
    button.title = 'Inspeção de jogador';
    button.setAttribute('aria-label', button.title);
    button.hidden = true;
    button.addEventListener('pointerdown', (e) => e.stopPropagation());
    button.addEventListener('click', () => wnd.toggle());
    document.body.appendChild(button);
    document.addEventListener(OPEN_EVENT, () => wnd.show());
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      app.world.net.on('gmAccess', (msg) => setGm(!!msg.gm));
      app.world.net.on('close', () => setGm(false));
      for (const { reply } of TABS) app.world.net.on(reply, (msg) => wnd?.onData(msg));
    },
  };
}
