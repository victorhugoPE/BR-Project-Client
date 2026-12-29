// pets.js — pet and summon: body, status, inventory, orders and party buffs
// Part of the client's glue (see main.js). Owns app.pets: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).
// The body itself is an ordinary `addNpc` the gateway builds from PetInfo.

import { WndMgr } from '../ui/wndmgr.js';
import { PetStatusWnd } from '../ui/petstatuswnd.js';
import { PetWnd } from '../ui/petwnd.js';
import { createPetModel } from '../ui/pet-model.js';

export function createPets(app) {
  const model = createPetModel();
  let listed = null, list = [];

  const send = (op, fields) => { if (app.session.online) app.world.net.send(op, fields); };

  /** Both windows redraw from the model; app.pets.current is what others read. */
  function paint() {
    const { pet, items, buffs } = model.state;
    // same list while the bag is the same: the window only rebuilds its grid on a new one
    if (items !== listed) { listed = items; list = [...items.values()]; }
    app.pets.current = pet;
    app.ui.petStatusWnd?.render(pet, buffs);
    app.ui.petWnd?.render(pet, list);
  }

  function clear() {
    model.reset();
    paint();
    app.ui.petWnd?.hide();
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    app.windowsMain.windows.mount('PetStatusWnd', PetStatusWnd, w => { app.ui.petStatusWnd = w; }, () => {
      app.ui.petStatusWnd = new PetStatusWnd(document.body, {
        onTarget: (id) => send('target', { id }),
        onAction: (actionId) => app.windowEvents.useAction(actionId),
        onOpen: () => app.ui.petWnd?.toggle(),
      });
      WndMgr.register('PetStatusWnd', app.ui.petStatusWnd, { handle: app.ui.petStatusWnd.handle });
    });

    app.windowsMain.windows.mount('PetWnd', PetWnd, w => { app.ui.petWnd = w; }, () => {
      app.ui.petWnd = new PetWnd(document.body, {
        onAction: (actionId, e) => app.windowEvents.useAction(actionId, { event: e }),
        onRename: (name) => send('petName', { name }),
        onUse: (objectId) => send('petUseItem', { objectId }),
        onGive: (objectId, count) => send('petGiveItem', { objectId, count }),
        onTake: (objectId, count) => send('petTakeItem', { objectId, count }),
        getInventory: () => (app.ui.inventory ? [...app.ui.inventory.items.values()] : []),
      });
      WndMgr.register('PetWnd', app.ui.petWnd, { handle: app.ui.petWnd.win.bar });
    });
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      app.pets.current = null;
      const net = app.world.net;
      net.on('petInfo', (msg) => {
        model.info(msg);
        paint();
        // a renamed pet keeps its body: the repeated addNpc does not relabel it
        if (msg.name) app.world.entities.setNpcName(msg.id, msg.name);
      });
      net.on('petStatus', (msg) => { if (model.status(msg)) paint(); });
      net.on('petTime', (msg) => { if (model.time(msg)) paint(); });
      net.on('petItems', (msg) => { model.setItems(msg.items); paint(); });
      net.on('petItemsUpdate', (msg) => { model.updateItems(msg.changes); paint(); });
      net.on('petStatusShow', () => app.ui.petWnd?.show());
      net.on('petDelete', (msg) => { if (model.remove(msg.id)) { paint(); app.ui.petWnd?.hide(); } });
      net.on('spelled', (msg) => {
        if (msg.type === 0) app.ui.partyWnd?.setSpelled(msg.id, msg.effects);
        else if (model.spelled(msg)) paint();
      });
      // "Dar item" lists my own bag, which another listener updates
      const bagChanged = () => setTimeout(() => app.ui.petWnd?.refreshBag(), 0);
      net.on('invUpdate', bagChanged);
      net.on('itemList', bagChanged);
      // the server sends the summon again on every world entry
      net.on('enterWorld', clear);
      net.on('close', clear);
    },
  };
}
