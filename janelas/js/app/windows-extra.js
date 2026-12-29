// windows-extra.js — creates the glass, options, trade and store windows
// Part of the client's glue (see main.js). Owns app.windowsExtra: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { Terrain } from '../terrain.js';
import { WndMgr } from '../ui/wndmgr.js';
import { TradeWnd } from '../ui/tradewnd.js';
import { StoreWnd } from '../ui/storewnd.js';
import { OptionWnd } from '../ui/optionwnd.js';
import { ScreenMessageHUD } from '../ui/screenmessage.js';
import { ZoneTitleWnd } from '../ui/zonetitle.js';
import { TargetAgressionWnd } from '../ui/targetagressionwnd.js';
import { ChatBubbleHUD } from '../ui/chatbubblehud.js';
import { createDesktopServiceButtons } from '../ui/desktop-services-btns.js';

export function createWindowsExtra(app) {
  // Glass windows, options and the rarely used ones
  function mountExtraWindows() {
    app.windowsMain.windows.mount('OptionWnd', OptionWnd, w => { app.ui.optionWnd = w; }, () => {
      app.ui.optionWnd = new OptionWnd(document.body, {
        mobile: app.assets.MOBILE_CLIENT,
        onSettingChange: (key, val, all) => {
          if (app.view.atmosphere.applySetting(key, val, all)) return;
          if (key === 'damageFloats') {
            if (app.combat.combat) app.combat.combat.enabledFloats = !!val;
          } else if (key === 'disableMobCancelTarget') {
            if (app.combat.combat) app.combat.combat.disableMobCancelTarget = !!val;
          } else if (key === 'fov') {
            if (app.view.camera && Number.isFinite(Number(val))) {
              app.display.userFov = Number(val);
              app.view.camera.fov = app.display.userFov;
              app.view.camera.updateProjectionMatrix();
            }
          } else if (key === 'grassFoliage') {
            Terrain.setDecoVisible(val !== false);
          } else if (key === 'shadows') {
            if (app.view.renderer && app.view.renderer.shadowMap) {
              app.view.renderer.shadowMap.enabled = !!val;
            }
          } else if (key === 'showMobNames') {
            const labels = document.querySelectorAll('.nameplate-npc');
            for (const l of labels) l.style.display = val ? 'block' : 'none';
          } else if (key === 'showDropNames') {
            const labels = document.querySelectorAll('.nameplate-drop');
            for (const l of labels) l.style.display = val ? 'block' : 'none';
          } else if (app.view.postPipeline) {
            // Sincroniza dinamicamente qualquer mudança gráfica vinda do OptionWnd (Shift+Cmd+E)
            app.view.postPipeline.applyConfig();
          }
        },
      });
      WndMgr.register('OptionWnd', app.ui.optionWnd, { handle: app.ui.optionWnd.win.bar });
      Terrain.setDecoVisible(app.ui.optionWnd.settings.grassFoliage !== false);
    });

    app.windowsMain.windows.mount('ScreenMessageHUD', ScreenMessageHUD, w => { app.ui.screenMessageHUD = w; }, () => {
      app.ui.screenMessageHUD = new ScreenMessageHUD(document.body);
    });

    app.windowsMain.windows.mount('ZoneTitleWnd', ZoneTitleWnd, w => { app.ui.zoneTitleWnd = w; }, () => {
      app.ui.zoneTitleWnd = new ZoneTitleWnd(document.body);
    });

    app.windowsMain.windows.mount('TargetAgressionWnd', TargetAgressionWnd, w => { app.ui.targetAgressionWnd = w; }, () => {
      app.ui.targetAgressionWnd = new TargetAgressionWnd(document.body, {
        onSelectAggressor: (aggressor) => {
          if (aggressor?.id) {
            app.combat.combat.setTarget(aggressor.id, aggressor.name);
            if (app.session.online) app.world.net.send('target', { id: aggressor.id });
          }
        },
      });
      WndMgr.register('TargetAgressionWnd', app.ui.targetAgressionWnd, { handle: app.ui.targetAgressionWnd.win.bar });
    });

    app.windowsMain.windows.mount('ChatBubbleHUD', ChatBubbleHUD, w => { app.ui.chatBubbleHUD = w; }, () => {
      app.ui.chatBubbleHUD = new ChatBubbleHUD(document.body);
    });
  }

  // Trade, private stores and duel
  function mountTradeWindows() {
    app.windowsMain.windows.mount('TradeWnd', TradeWnd, w => { app.ui.tradeWnd = w; }, () => {
      // Phase C.12: player-to-player trade. '/trade' with a player targeted
      // invites; tradeStart opens the window, tradeOwn/tradeOther are the
      // ONLY pane truth (server-authoritative), tradeEnd closes.
      app.ui.tradeWnd = new TradeWnd(document.body, {
        onAdd: (objectId, count) => { if (app.session.online) app.world.net.send('tradeAdd', { objectId, count }); },
        onDone: () => { if (app.session.online) app.world.net.send('tradeDone', {}); },
        onCancel: () => { if (app.session.online) app.world.net.send('tradeCancel', {}); },
        onAnswer: (accept) => { if (app.session.online) app.world.net.send('tradeAnswer', { accept }); },
      });
      app.ui.tradeWnd.place(app.ui.tradeWnd.defaultPlace);
      WndMgr.register('TradeWnd', app.ui.tradeWnd, { handle: app.ui.tradeWnd.win.bar });
    });

    app.windowsMain.windows.mount('StoreWnd', StoreWnd, w => { app.ui.storeWnd = w; }, () => {
      // Phase C.13: the private store (PrivateShopWnd). Manage views open
      // from storeMsgSell/storeMsgBuy (requested via the ActionWnd private-
      // store actions — bridge ops, see requestStoreManage); the observer
      // view opens from playerStore when clicking someone's store. The OK
      // button sends storeSetSell/storeSetBuy — that IS the store start
      // (M13: storeStart is a no-op, never sent).
      app.ui.storeWnd = new StoreWnd(document.body, {
        onSetSell: (items, title) => {
          if (app.session.online) app.world.net.send('storeSetSell', { items, ...(title ? { title } : {}) });
        },
        onSetBuy: (items, title) => {
          if (app.session.online) app.world.net.send('storeSetBuy', { items, ...(title ? { title } : {}) });
        },
        onStop: () => { if (app.session.online) app.world.net.send('storeStop', {}); },
        onBuy: (storeId, items) => { if (app.session.online) app.world.net.send('storeBuy', { storeId, items }); },
        onSell: (storeId, items) => { if (app.session.online) app.world.net.send('storeSell', { storeId, items }); },
        getAdena: () => {
          if (!app.ui.inventory) return 0;
          const a = [...app.ui.inventory.items.values()].find(i => i.itemId === 57);
          return a ? a.count : 0;
        },
      });
      app.ui.storeWnd.place(app.ui.storeWnd.defaultPlace);
      WndMgr.register('PrivateShopWnd', app.ui.storeWnd, { handle: app.ui.storeWnd.win.bar });
    });

    // Desktop: Teleporte e Buffer no meio da borda direita; a página do
    // servidor (.gk / .buffer) abre na janela HTML de NPC do desktop.
    if (!app.assets.MOBILE_CLIENT) {
      app.ui.deskServices = createDesktopServiceButtons(document.body, {
        sendChat: (text) => { if (app.session.online) app.world.net.send('say', { channel: 0, text }); return app.session.online; },
      });
      app.ui.deskServices.setPeace(app.ui.inPeaceZone);
    }
  }

  Object.assign(app.windowsExtra, {
    mountExtraWindows, mountTradeWindows,
  });

  return {};
}
