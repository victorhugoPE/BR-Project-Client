// shop-extra.js — manufacture store, try-on, freight and trade updates
// Part of the client's glue (see main.js). Owns app.shopExtra: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { StorePlatesManager } from '../ui/storeplates.js';
import { PreviewWnd, FreightWnd, previewPaperdoll } from '../ui/shopextrawnd.js';
import { RecipeShopManageWnd, RecipeShopWnd } from '../ui/recipeshopwnd.js';

export const PREVIEW_MS = 5000;

export function createShopExtra(app) {
  const windows = {};
  let previewTimer = null;

  const send = (op, data = {}) => { if (app.session.online) app.world.net.send(op, data); };
  const getItems = () => [...(app.ui.inventory?.items.values() ?? [])];
  const nameOf = (id) => app.world.entities.getEntity(id)?.name ?? '';

  const make = {
    manage: () => new RecipeShopManageWnd(document.body, { getItems,
      onOpen: (title, items) => {
        send('recipeShopMessage', { title });
        send('recipeShopSet', { items });
      },
      onQuit: () => send('recipeShopQuit') }),
    shop: () => new RecipeShopWnd(document.body, { getItems, getName: nameOf,
      onInfo: (id, recipeId) => send('recipeShopMakeInfo', { id, recipeId }),
      onMake: (id, recipeId) => send('recipeShopMake', { id, recipeId }),
      onBack: () => send('recipeShopPrev') }),
    preview: () => new PreviewWnd(document.body, { getItems,
      onTry: (listId, items) => send('previewItems', { listId, items }) }),
    freight: () => new FreightWnd(document.body, { getItems,
      onPick: (objectId) => send('packageItems', { objectId }),
      onSend: (objectId, items) => send('packageSend', { objectId, items }) }),
  };
  const wnd = (key) => (windows[key] ??= make[key]());

  function endPreview() {
    if (previewTimer === null) return;
    clearTimeout(previewTimer);
    previewTimer = null;
    app.sheet.applySelfEquipment(app.world.character, app.sheet.selfAppearance.paperdoll);
  }

  function preview(msg) {
    const mine = app.sheet.selfAppearance.paperdoll;
    if (!app.world.character || !mine) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(endPreview, PREVIEW_MS);
    app.sheet.applySelfEquipment(app.world.character, previewPaperdoll(mine, msg.items));
  }

  // the bag is updated by another listener of the same message
  const refresh = () => setTimeout(() => {
    for (const w of Object.values(windows)) if (w.visible) w.refresh();
  }, 0);

  function plate(msg) {
    app.ui.storePlates?.setStore(msg.id, 'craft', msg.title || 'Fabricação', () => app.combat.entityHeadPos(msg.id));
  }

  // clicking the plate is clicking the player: the first Action targets, the next one opens
  function openStore(id) {
    if (!app.session.online || id === app.session.selfId) return;
    if (app.combat.combat.targetId !== id) app.combat.clickEntity(id);
    app.combat.clickEntity(id);
  }

  function reset() {
    clearTimeout(previewTimer);
    previewTimer = null;
    if (windows.manage) windows.manage.editing = false;
    if (windows.freight) windows.freight.pack = null;   // drops a confirmation still open
    for (const w of Object.values(windows)) { w.release(); w.hide(); }
    app.ui.storePlates?.clear();
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    app.windowsMain.windows.mount('StorePlatesManager', StorePlatesManager, w => { app.ui.storePlates = w; }, () => {
      app.ui.storePlates = new StorePlatesManager(document.getElementById('overlays') || document.body, {
        onSelectStore: openStore,
      });
    });
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      const on = (op, fn) => app.world.net.on(op, fn);
      on('recipeShopManage', (msg) => wnd('manage').show(msg));
      on('recipeShopList', (msg) => wnd('shop').show(msg));
      on('recipeShopItem', (msg) => windows.shop?.detail(msg));
      on('recipeShopTitle', plate);
      on('previewList', (msg) => wnd('preview').show(msg));
      on('previewInfo', (msg) => {
        const list = windows.preview;
        if (list?.busy) { list.release(); if (list.visible) list.refresh(); }
        preview(msg);
      });
      on('packageTo', (msg) => wnd('freight').showChars(msg));
      on('packageItems', (msg) => wnd('freight').showItems(msg));
      on('tradeUpdate', (msg) => app.ui.tradeWnd?.updateOwn(msg.items));
      on('invUpdate', refresh);
      on('itemList', refresh);
      on('remove', (msg) => app.ui.storePlates?.removeStore(msg.id));
      on('addPlayer', (msg) => { if (msg.store === 0) app.ui.storePlates?.removeStore(msg.id); });
      on('close', reset);
      on('enterWorld', reset);
    },
  };
}
