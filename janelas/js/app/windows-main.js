// windows-main.js — creates the everyday windows
// Part of the client's glue (see main.js). Owns app.windowsMain: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { mobileLayout, isMobileMode } from '../ui/mobile-layout.js';
import { createWindowMounts } from '../core/window-mounts.js';
import { StatusWnd } from '../ui/statuswnd.js';
import { WndMgr } from '../ui/wndmgr.js';
import { SkillWnd } from '../ui/skillwnd.js';
import { SkillTrainWnd } from '../ui/skilltrainwnd.js';
import { HennaWnd } from '../ui/hennawnd.js';
import { RecipeWnd } from '../ui/recipewnd.js';
import { ActionWnd } from '../ui/actionwnd.js';
import { WorldMapWnd } from '../ui/worldmap/worldmapwnd.js';
import { sharedDecoder } from '../ui/worldmap/worldmap-tiles.js';
import { RadarWnd } from '../ui/radarwnd.js';
import { QuestWnd } from '../ui/questwnd.js';
import { PartyWnd } from '../ui/partywnd.js';
import { ClanWnd } from '../ui/clanwnd.js';
import { AbnormalWnd } from '../ui/abnormalwnd.js';
import { ShopWnd } from '../ui/shopwnd.js';
import { MultiSellWnd } from '../ui/multisellwnd.js';
import { MarketWnd } from '../ui/marketwnd.js';
import { WarehouseWnd } from '../ui/warehousewnd.js';

export function createWindowsMain(app) {
  let windows;

  // Status, skills, actions, map and radar
  function mountCoreWindows() {
    windows.mount('StatusWnd', StatusWnd, w => { app.ui.statusWnd = w; }, () => {
      app.ui.statusWnd = new StatusWnd(document.body);
      app.ui.statusWnd.show();     // retail keeps it on screen; gauges fill on selfStatus

      // Every retail window is movable and participates in the interface
      // reset (Alt+Enter) — see
      WndMgr.register('StatusWnd', app.ui.statusWnd);
    }, { essential: true });

    windows.mount('SkillWnd', SkillWnd, w => { app.ui.skillWnd = w; }, () => {
      // Phase C.3: the retail skill window (K). Two panes, Active+Toggle vs
      // Passive, exactly as MagicSkillWnd.uc routes them.
      app.ui.skillWnd = new SkillWnd(document.body, {
        onCast: (id) => { if (app.session.online) app.combat.skillBar.castSkill(id); },
      });
      app.ui.skillWnd.onAssign = (data) => app.ui.shortcutWnd && app.ui.shortcutWnd.assignFirstFree(data);
      app.ui.skillWnd.place({ right: 12, top: 60 });
      WndMgr.register('MagicSkillWnd', app.ui.skillWnd, { handle: app.ui.skillWnd.win.bar });
    });

    windows.mount('SkillTrainWnd', SkillTrainWnd, w => { app.ui.skillTrainWnd = w; }, () => {
      app.ui.skillTrainWnd = new SkillTrainWnd(document.body, {
        send: (op, data) => app.session.online && app.world.net.send(op, data),
        getPlayer: () => ({ ...app.combat.combat.self, clanReputation: app.ui.trainerClanInfo?.reputation }),
      });
      app.ui.skillTrainWnd.ready.then(() => {
        for (const [name, win] of Object.entries(app.ui.skillTrainWnd.windows))
          WndMgr.register(name, win, { handle: win.bar });
      });
    });

    windows.mount('HennaWnd', HennaWnd, w => { app.ui.hennaWnd = w; }, () => {
      app.ui.hennaWnd = new HennaWnd(document.body, {
        send: (op, data) => app.session.online && app.world.net.send(op, data),
        // This source build leaks the ordinary UIScript caller's return address
        // into its ignored list-request DWORD. Preserve the verified padding;
        // it is not a game rule or a portable native address for another build.
        listArgument: mode => app.ui.hennaWnd?.data?.native?.listRequestExtraDword?.byMode?.[mode] ?? null,
      });
      app.ui.hennaWnd.ready.then(() => {
        for (const [name, win] of Object.entries(app.ui.hennaWnd.windows))
          WndMgr.register(name, win, { handle: win.bar });
        app.ui.inventory?.render();
      });
    });

    windows.mount('RecipeWnd', RecipeWnd, w => { app.ui.recipeWnd = w; }, () => {
      app.ui.recipeWnd = new RecipeWnd(document.body, {
        send: (op, data) => app.session.online && app.world.net.send(op, data),
        getItems: () => [...(app.ui.inventory?.items.values() || [])],
        getPlayer: () => ({ ...app.combat.combat.self, id: app.session.selfId }),
      });
      app.ui.recipeWnd.ready.then(() => {
        for (const [name, win] of Object.entries(app.ui.recipeWnd.windows))
          WndMgr.register(name, win, { handle: win.bar });
        app.ui.shortcutWnd?.render();
      });
    });

    WndMgr.bindResetKey();

    windows.mount('ActionWnd', ActionWnd, w => { app.ui.actionWnd = w; }, () => {
      // Phase C.5: the retail actions window (Alt+C). Three sections
      // (Basic/Party/Social) straight from actionname.json categories.
      app.ui.actionWnd = new ActionWnd(document.body, {
        onUse: (id, e) => app.windowEvents.useAction(id, { event: e }),
      });
      app.ui.actionWnd.onAssign = (data) => app.ui.shortcutWnd && app.ui.shortcutWnd.assignFirstFree(data);
      app.ui.actionWnd.setActions();
      app.ui.actionWnd.place(app.ui.actionWnd.defaultPlace);
      WndMgr.register('ActionWnd', app.ui.actionWnd, { handle: app.ui.actionWnd.win.bar });
    });

    windows.mount('WorldMapWnd', WorldMapWnd, w => { app.ui.minimapWnd = w; }, () => {
      // World map (Alt+M, MenuWnd's Map button, click on the radar): HD tile pyramid,
      // see. Live markers are throttled inside tick.
      app.ui.minimapWnd = new WorldMapWnd(document.body, { mobile: isMobileMode() });
      app.ui.minimapWnd.setMeta();
      WndMgr.register('WorldMapWnd', app.ui.minimapWnd, { handle: app.ui.minimapWnd.win.bar });
    });

    windows.mount('RadarWnd', RadarWnd, w => { app.ui.radarWnd = w; }, () => {
      // HUD radar, top right; a click opens the world map. Both share one KTX2 worker.
      app.ui.radarWnd = new RadarWnd(document.body, {
        mobile: isMobileMode(),
        onExpand: () => app.ui.minimapWnd?.toggle(true),
        loadCanvas: url => sharedDecoder().load(url).then(r => r.image),
      });
      if (app.ui.radarWnd.mobile) mobileLayout.applyAllMobileHUD();
    });
  }

  // Quests, party, clan, shops and warehouse
  function mountSocialWindows() {
    windows.mount('QuestWnd', QuestWnd, w => { app.ui.questWnd = w; }, () => {
         // place it and push the utility strip left

      // Phase C.8: the retail quest journal (Alt+U). Filled by the bridge's
      // questList pushes (enterWorld + every server-side state change).
      app.ui.questWnd = new QuestWnd(document.body, {
        onAbort: (id) => { if (app.session.online) app.world.net.send('questAbort', { id }); },
        getItems: () => app.ui.inventory ? [...app.ui.inventory.items.values()] : [],
      });
      if (app.ui.questWnd.defaultPlace) app.ui.questWnd.place(app.ui.questWnd.defaultPlace);
      WndMgr.register('QuestTreeWnd', app.ui.questWnd, { handle: app.ui.questWnd.win.bar });
    });

    // The quest pointer (ui/questmark.js) is not mounted: gamedata/questmark.json was never
    // generated (tools/ui/check_questmark_native.py --emit). Mount it with the quest work.

    windows.mount('PartyWnd', PartyWnd, w => { app.ui.partyWnd = w; }, () => {
      // Phase C.9: the retail party window (WindowsInfo.ini dock 0,92).
      // Frameless HUD strip: full-snapshot member rows + invite/leave/kick.
      app.ui.partyWnd = new PartyWnd(document.body, {
        onInvite: (name) => { if (app.session.online) app.world.net.send('partyInvite', { name }); },
        onAnswer: (accept) => { if (app.session.online) app.world.net.send('partyAnswer', { accept }); },
        onKick: (name) => { if (app.session.online) app.world.net.send('partyKick', { name }); },
        onLeave: () => { if (app.session.online) app.world.net.send('partyLeave'); },
        onTargetMember: (id) => { if (app.session.online) app.world.net.send('target', { id }); },
        getTarget: () => {
          const t = app.combat.combat.target;
          if (!t) return null;
          // kind drives the invite-row visibility (players only — NPCs and
          // monsters can't be partied); self can't invite itself either
          const e = t.id === app.session.selfId ? null : app.world.entities.getEntity(t.id);
          return { name: t.name, kind: e && e.kind };
        },
        getSelfId: () => app.session.selfId,
      });
      WndMgr.register('PartyWnd', app.ui.partyWnd, { handle: app.ui.partyWnd.gutter });
    });

    windows.mount('ClanWnd', ClanWnd, w => { app.ui.clanWnd = w; }, () => {
      // Phase C.12: the retail clan window (Alt+N). Full-snapshot clan info +
      // member list from the M14 bridge ops; invite/leave/oust ride the
      // contract ops, everything else renders disabled (no backend).
      app.ui.clanWnd = new ClanWnd(document.body, {
        onLeave: () => { if (app.session.online) app.world.net.send('clanLeave'); },
        onInvite: (name) => { if (app.session.online) app.world.net.send('clanInvite', { name }); },
        onOust: (name) => { if (app.session.online) app.world.net.send('clanOust', { name }); },
        onAnswer: (accept) => { if (app.session.online) app.world.net.send('clanAnswer', { accept }); },
        getTarget: () => {
          const t = app.combat.combat.target;
          if (!t) return null;
          const e = t.id === app.session.selfId ? null : app.world.entities.getEntity(t.id);
          return { name: t.name, kind: e && e.kind };
        },
        getSelfName: () => app.session.selfName,
        getExtra: () => app.clanExtra,
      });
      app.ui.clanWnd.place(app.ui.clanWnd.defaultPlace);
      WndMgr.register('ClanWnd', app.ui.clanWnd, { handle: app.ui.clanWnd.win.bar });
    });

    windows.mount('AbnormalWnd', AbnormalWnd, w => { app.ui.abnormalWnd = w; }, () => {
      // Phase C.10: the retail buff strip (WindowsInfo.ini dock 348,583).
      app.ui.abnormalWnd = new AbnormalWnd(document.body);
      WndMgr.register('AbnormalStatusWnd', app.ui.abnormalWnd, { handle: app.ui.abnormalWnd.root });
    });

    windows.mount('ShopWnd', ShopWnd, w => { app.ui.shopWnd = w; }, () => {
      // Phase C.11: the NPC shop. buyList/sellList open it; results arrive
      // ONLY via invUpdate (server truth — failures are sysMsg in chat).
      app.ui.shopWnd = new ShopWnd(document.body, {
        onBuy: (items) => { if (app.session.online) app.world.net.send('buy', { items }); },
        onSell: (items) => { if (app.session.online) app.world.net.send('sell', { items }); },
      });
      WndMgr.register('ShopWnd', app.ui.shopWnd, { handle: app.ui.shopWnd.win.bar });
    });

    windows.mount('MultiSellWnd', MultiSellWnd, w => { app.ui.multiSellWnd = w; }, () => {
      // M15: the NPC multisell (item exchange). multisellList opens it (the
      // merchant bypass drives that server-side); multisellChoose is the
      // only outbound op; results arrive ONLY via invUpdate/itemList
      // (server truth — failures are sysMsg lines in chat).
      app.ui.multiSellWnd = new MultiSellWnd(document.body, {
        onChoose: (listId, entryId, count) => {
          if (app.session.online) app.world.net.send('multisellChoose', { listId, entryId, count });
        },
        getOwned: (itemId) => {
          if (!app.ui.inventory) return 0;
          // equipped gear does not count (server inventoryOnly skips it)
          let n = 0;
          for (const i of app.ui.inventory.items.values()) {
            if (i.itemId === itemId && !i.equipped) n += i.count;
          }
          return n;
        },
      });
      if (app.ui.multiSellWnd.defaultPlace) app.ui.multiSellWnd.place(app.ui.multiSellWnd.defaultPlace);
      WndMgr.register('MultiSellWnd', app.ui.multiSellWnd, { handle: app.ui.multiSellWnd.win.bar });
    });

    windows.mount('MarketWnd', MarketWnd, w => { app.ui.marketWnd = w; }, () => {
      // cliente market (server custom, tickets). Opened by the menu button
      // (desktop + mobile); every result comes from the server ('market' op).
      app.ui.marketWnd = new MarketWnd(document.body, {
        send: (action, fields = {}) => app.session.online && app.world.net.send('market', { action, ...fields }),
        getItems: () => (app.ui.inventory ? [...app.ui.inventory.items.values()] : []),
      });
      app.ui.marketWnd.onDefaultPosition();
      WndMgr.register('MarketWnd', app.ui.marketWnd, { handle: app.ui.marketWnd.bar });
    });

    windows.mount('WarehouseWnd', WarehouseWnd, w => { app.ui.warehouseWnd = w; }, () => {
      // M16: the warehouse keeper window (WarehouseWnd). whDeposit/whWithdraw
      // open it (the keeper's DepositP/WithdrawP bypass drives that
      // server-side); whDepositItems/whWithdrawItems are the only outbound
      // ops; results arrive ONLY via invUpdate (server truth — failures are
      // sysMsg lines in chat).
      app.ui.warehouseWnd = new WarehouseWnd(document.body, {
        onDeposit: (items) => { if (app.session.online) app.world.net.send('whDepositItems', { items }); },
        onWithdraw: (items) => { if (app.session.online) app.world.net.send('whWithdrawItems', { items }); },
        getAdena: () => {
          if (!app.ui.inventory) return 0;
          const a = [...app.ui.inventory.items.values()].find(i => i.itemId === 57);
          return a ? a.count : 0;
        },
      });
      app.ui.warehouseWnd.place(app.ui.warehouseWnd.defaultPlace);
      WndMgr.register('WarehouseWnd', app.ui.warehouseWnd, { handle: app.ui.warehouseWnd.win.bar });
    });
  }

  Object.assign(app.windowsMain, {
    mountCoreWindows, mountSocialWindows,
  });

  return {
    start() {
      // Each window is created on its own (core/window-mounts.js): one that fails is
      // reported and replaced by an inert stand-in, and the others open normally.
      windows = app.windowsMain.windows = createWindowMounts({
        report: (name, error) => app.diagnostics.clientLog.report('window', { msg: `${name}: ${error?.message ?? error}`, stack: error?.stack ?? null }),
        notify: () => app.ui.chat?.addSystem('Janela indisponível. Recarregue a página para tentar de novo.'),
      });
    },
  };
}
