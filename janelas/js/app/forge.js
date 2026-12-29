// forge.js — item enchant, augmentation and skill enchant
// Part of the client's glue (see main.js). Owns app.forge: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { WndMgr } from '../ui/wndmgr.js';
import { ItemEnchantWnd } from '../ui/itemenchantwnd.js';
import { ItemVariationWnd } from '../ui/itemvariationwnd.js';
import { SkillEnchantWnd } from '../ui/skillenchantwnd.js';

export function createForge(app) {
  const send = (op, data) => { if (app.session.online) app.world.net.send(op, data); };
  const getItems = () => [...(app.ui.inventory?.items.values() || [])];
  const windows = () => [app.ui.itemEnchantWnd, app.ui.itemVariationWnd, app.forge.skillEnchantWnd];

  function mount(name, Cls, assign, options) {
    app.windowsMain.windows.mount(name, Cls, assign, () => {
      const wnd = new Cls(document.body, { send, getItems, ...options });
      assign(wnd);
      WndMgr.register(name, wnd, { handle: wnd.win.bar });
    });
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    mount('ItemEnchantWnd', ItemEnchantWnd, w => { app.ui.itemEnchantWnd = w; });
    mount('ItemVariationWnd', ItemVariationWnd, w => { app.ui.itemVariationWnd = w; });
    mount('SkillEnchantWnd', SkillEnchantWnd, w => { app.forge.skillEnchantWnd = w; },
      { getPlayer: () => app.combat.combat.self });
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      const on = (op, fn) => app.world.net.on(op, fn);
      on('enchantChoose', msg => {
        // without the window the server would keep the scroll active and refuse logout
        if (app.ui.itemEnchantWnd) app.ui.itemEnchantWnd.open(msg);
        else send('enchantCancel');
      });
      on('enchantResult', msg => app.ui.itemEnchantWnd?.onResult(msg));
      on('variationMakeWnd', () => app.ui.itemVariationWnd?.open('make'));
      on('variationCancelWnd', () => app.ui.itemVariationWnd?.open('cancel'));
      on('variationTarget', msg => app.ui.itemVariationWnd?.onTarget(msg));
      on('variationStone', msg => app.ui.itemVariationWnd?.onStone(msg));
      on('variationGem', msg => app.ui.itemVariationWnd?.onGem(msg));
      on('variationResult', msg => app.ui.itemVariationWnd?.onResult(msg));
      on('variationCancelTarget', msg => app.ui.itemVariationWnd?.onCancelTarget(msg));
      on('variationCancelResult', msg => app.ui.itemVariationWnd?.onCancelResult(msg));
      on('enchantSkillList', msg => app.forge.skillEnchantWnd?.list(msg));
      on('enchantSkillInfo', msg => app.forge.skillEnchantWnd?.details(msg));
      // showEnchantSkillList with nothing left to enchant ends with AcquireSkillDone
      on('acquireSkillDone', () => app.forge.skillEnchantWnd?.hide());
      // the inventory applies these asynchronously: redraw on the next task
      const itemsChanged = items => setTimeout(() => {
        app.ui.itemEnchantWnd?.onItems(items);
        app.ui.itemVariationWnd?.onItems();
      }, 0);
      on('itemList', msg => itemsChanged(msg.items || []));
      on('invUpdate', msg => itemsChanged(msg.updated || []));
      const reset = () => windows().forEach(w => w?.reset());
      for (const op of ['close', 'auth_ok', 'enterWorld']) on(op, reset);
    },
  };
}
