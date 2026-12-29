// castles.js — siege, clan hall and manor
// Part of the client's glue (see main.js). Owns app.castles: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { WndMgr } from '../ui/wndmgr.js';
import { SiegeWnd } from '../ui/siegewnd.js';
import { ManorWnd } from '../ui/manorwnd.js';

const MANOR_SCREENS = ['buyListSeed', 'sellCropList', 'seedInfo', 'cropInfo', 'manorDefault', 'seedSetting', 'cropSetting'];

export function createCastles(app) {
  const send = (op, fields) => { if (app.session.online) app.world.net.send(op, fields); };

  // Called by boot after the skin is ready
  function mountWindows() {
    app.windowsMain.windows.mount('SiegeWnd', SiegeWnd, w => { app.castles.siegeWnd = w; }, () => {
      app.castles.siegeWnd = new SiegeWnd(document.body, { send });
      WndMgr.register('SiegeWnd', app.castles.siegeWnd, { handle: app.castles.siegeWnd.win.bar });
    });
    app.windowsMain.windows.mount('ManorWnd', ManorWnd, w => { app.castles.manorWnd = w; }, () => {
      app.castles.manorWnd = new ManorWnd(document.body, { send });
      WndMgr.register('ManorWnd', app.castles.manorWnd, { handle: app.castles.manorWnd.win.bar });
    });
  }

  function reset() {
    app.castles.siegeWnd?.reset();
    app.castles.manorWnd?.reset();
    app.castles.hallDecorations = new Map();
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      const net = app.world.net;
      net.on('siegeInfo', msg => app.castles.siegeWnd?.open(msg));
      net.on('siegeAttackers', msg => app.castles.siegeWnd?.setList('attackers', msg.id, msg.clans));
      net.on('siegeDefenders', msg => app.castles.siegeWnd?.setList('defenders', msg.id, msg.clans));
      for (const op of MANOR_SCREENS) net.on(op, msg => app.castles.manorWnd?.open(msg));
      net.on('procureCropDetail', msg => app.castles.manorWnd?.offersFor(msg));
      // kept only: the client has no clan hall decoration meshes to draw
      net.on('clanHallDecoration', msg => (app.castles.hallDecorations ||= new Map()).set(msg.id, msg));
      net.on('enterWorld', reset);
      net.on('close', reset);
    },
  };
}
