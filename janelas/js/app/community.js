// community.js — community board, petition, maps, calculator and guides
// Part of the client's glue (see main.js). Owns app.community: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { WndMgr } from '../ui/wndmgr.js';
import { CalculatorWnd } from '../ui/calculatorwnd.js';
import { BoardWnd } from '../ui/boardwnd.js';
import { PetitionWnd } from '../ui/petitionwnd.js';
import { isMobileMode } from '../ui/mobile-layout.js';

export function createCommunity(app) {
  const send = (op, data) => {
    if (app.session.online) app.world.net.send(op, data);
  };

  // Called by boot after the skin is ready
  function mountWindows() {
    app.windowsMain.windows.mount('CalculatorWnd', CalculatorWnd, w => { app.ui.calculatorWnd = w; }, () => {
      // Silent Dark Glass Windows (Calculator, PetStatus, Macro, Option)
      app.ui.calculatorWnd = new CalculatorWnd(document.body);
      WndMgr.register('CalculatorWnd', app.ui.calculatorWnd, { handle: app.ui.calculatorWnd.win.bar });
    });

    app.windowsMain.windows.mount('BoardWnd', BoardWnd, w => { app.ui.boardWnd = w; }, () => {
      // NpcDialog registers itself in WndMgr
      app.ui.boardWnd = new BoardWnd(document.body, {
        onOpen: () => {
          if (app.session.online) send('boardOpen', {});
          else app.ui.boardWnd.offline();
        },
        onSend: ({ op, ...data }) => send(op, data),
      });
    });

    app.windowsMain.windows.mount('PetitionWnd', PetitionWnd, w => { app.ui.petitionWnd = w; }, () => {
      app.ui.petitionWnd = new PetitionWnd(document.body, { onSend: send });
      WndMgr.register('PetitionWnd', app.ui.petitionWnd, { handle: app.ui.petitionWnd.win.bar });
    });
  }

  // the board and a petition answer belong to the character that left
  function reset() {
    app.ui.boardWnd?.close();
    app.ui.petitionWnd?.reset();
    app.ui.petitionWnd?.hide();
  }

  // the town map and the item maps open the world map the client already has
  const showMap = () => app.ui.minimapWnd?.show();

  const handlers = {
    board: msg => app.ui.boardWnd?.showPage(msg.html),
    boardFields: msg => app.ui.boardWnd?.fill(msg.values),
    boardClose: () => app.ui.boardWnd?.close(),
    petitionVote: () => app.ui.petitionWnd?.showVote(),
    showMiniMap: showMap,
    townMap: showMap,
    calculator: () => app.ui.calculatorWnd?.show(),
    // the Adventurer's quest guide: the quest journal
    questInfo: () => {
      if (isMobileMode() && app.ui.charPanel) app.ui.charPanel.open('quest');
      else app.ui.questWnd?.show();
    },
    enterWorld: reset,
    close: reset,
  };

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      for (const [op, run] of Object.entries(handlers)) app.world.net.on(op, run);
    },
  };
}
