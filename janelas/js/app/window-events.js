// window-events.js — server messages that feed the windows, and the actions they send
// Part of the client's glue (see main.js). Owns app.windowEvents: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { threeToL2 } from '../coords.js';
import { initActions, dispatchAction } from '../actions.js';
import { WndMgr } from '../ui/wndmgr.js';
import { skillType } from '../ui/skillwnd.js';
import { AdminPanelWnd } from '../ui/adminpanelwnd.js';
import { loadClassNames } from '../ui/cs-common.js';

export function createWindowEvents(app) {
  // Buff strip: `buffs` is a full snapshot, `buffUpdate` the packet-level
  // delta — the client takes both (frozen ops, gateway landing in parallel).
  // `targetBuffs` is tolerated and stored only: TargetStatusWnd.uc has NO
  // buff area in Interlude (checked), so there is nothing retail to render.
  // Effects with duration -1 are live toggles (gateway M10) — they drive the
  // active-toggle markers in the skill window and on the shortcut bar.
  function syncToggleMarks() {
    const ids = app.ui.abnormalWnd ? app.ui.abnormalWnd.toggleIds() : new Set();
    if (app.ui.skillWnd) app.ui.skillWnd.setActiveToggles(ids);
    if (app.ui.shortcutWnd) app.ui.shortcutWnd.setActiveToggles(ids);
  }

  async function onAdminPanelData(data) {
    if (!app.ui.adminPanel) {
      let names = {};
      app.ui.adminPanel = new AdminPanelWnd(document.body, {
        send: (command) => { if (app.session.online) app.world.net.send('adminCommand', { command }); },
        className: (id) => names[id] || `Classe ${id}`,
      });
      WndMgr.register('AdminPanelWnd', app.ui.adminPanel, { handle: app.ui.adminPanel.bar });
      names = await loadClassNames();
    }
    app.ui.adminPanel.onData(data);
  }

  /** M13 DECISION: the 'Private Store - Sell/Buy' actions (actionname ids
   * 10/28) do NOT ride action{actionId} -> RequestActionUse (the native servidor
   *  path works, but the manage answer then arrives unprompted); the
   *  deterministic bridge ops storeManageSell{}/storeManageBuy{} drive the
   *  same packets, and storeMsgSell/storeMsgBuy open the window either way. */
  function requestStoreManage(kind) {
    const manage = () => app.world.net.send(kind === 'sell' ? 'storeManageSell' : 'storeManageBuy', {});
    // server quirk (gateway README M13): after a store closes the player stays
    // SITTING and canOpenPrivateStore silently refuses — stand up first
    // (action 0 is the server-side sit/stand toggle)
    if (app.session.selfSitting && !app.session.selfStoreOpen) {
      app.world.net.send('action', { actionId: 0 });
      setTimeout(manage, 600);
    } else {
      manage();
    }
  }

  function levantarPara(fazer) {
    if (app.session.selfSitting && !app.session.selfStoreOpen) {
      app.world.net.send('action', { actionId: 0 });
      setTimeout(fazer, 600);
    } else {
      fazer();
    }
  }

  function useAction(id, opts) { return dispatchAction(id, opts); }

  Object.assign(app.windowEvents, {
    useAction,
  });

  return {
    start() {
      app.world.net.on('shortcutInit', msg => {
        app.ui.shortcutWnd?.setShortcuts(msg.shortcuts);
        app.world.mobileControls?.syncSkillWheel();
      });
      app.world.net.on('shortcutRegister', msg => {
        app.ui.shortcutWnd?.registerShortcut(msg.shortcut);
        app.world.mobileControls?.syncSkillWheel();
      });
      app.world.net.on('shortcutDelete', msg => {
        app.ui.shortcutWnd?.deleteShortcut(msg.page, msg.slot);
        app.world.mobileControls?.syncSkillWheel();
      });

      app.world.net.on('skillList', (msg) => {
        const all = msg.skills || [];
        if (app.ui.skillWnd) app.ui.skillWnd.setSkills(all);
        if (app.ui.shortcutWnd) app.ui.shortcutWnd.setSkills(all);
        // The shortcut bar may only hold castable skills — passives are not usable
        // (MagicSkillWnd.uc keeps them in a separate pane for exactly this reason).
        app.combat.skillBar.register(all.filter(
          s => skillType(s.id, s.passive) !== 'PASSIVE' && !s.disabled));
        // decode our skills' effects (and shots, potions, level up) between frames
        app.combat.skillFx.warm(all.filter(s => !s.passive).map(({ id, level }) => ({ id, level })))
          .catch(error => console.warn('Skill effect warm-up:', error));
      });
      app.world.net.on('acquireSkillList', msg => app.ui.skillTrainWnd?.list(msg));
      app.world.net.on('acquireSkillInfo', msg => app.ui.skillTrainWnd?.details(msg));
      app.world.net.on('acquireSkillDone', () => app.ui.skillTrainWnd?.done());
      app.world.net.on('hennaInfo', msg => { app.ui.hennaWnd?.update(msg); app.ui.inventory?.render(); });
      app.world.net.on('hennaEquipList', msg => app.ui.hennaWnd?.list('equip', msg));
      app.world.net.on('hennaUnequipList', msg => app.ui.hennaWnd?.list('unequip', msg));
      app.world.net.on('hennaItemInfo', msg => app.ui.hennaWnd?.details('equip', msg));
      app.world.net.on('hennaUnequipInfo', msg => app.ui.hennaWnd?.details('unequip', msg));
      app.world.net.on('recipeBook', msg => app.ui.recipeWnd?.book(msg));
      app.world.net.on('recipeMakeInfo', msg => app.ui.recipeWnd?.info(msg));
      app.world.net.on('storageMaxCount', msg => { app.ui.recipeWnd?.capacities(msg); app.ui.inventory?.definirLimite(msg.inventory); });
      app.world.net.on('itemList', async (msg) => {
        const session = app.session.onlineGeneration;
        await app.ui.inventory.setItems(msg.items || []);
        if (!app.session.online || session !== app.session.onlineGeneration) return;
        app.combat.refreshWeaponGate();
        app.combat.refreshShotMarks();   // object ids change when a stack splits or is consumed
        app.combat.autoShots.evaluate();
        app.ui.shortcutWnd?.refreshItems();
        app.combat.refreshPotionMarks();
        // servidor answers shop transactions with a FULL ItemList (no InventoryUpdate)
        if (app.ui.shopWnd) app.ui.shopWnd.onInvUpdate?.();
        if (app.ui.storeWnd) app.ui.storeWnd.onInvUpdate?.();
        if (app.ui.multiSellWnd) app.ui.multiSellWnd.onInvUpdate?.();
        app.ui.marketWnd?.onInvUpdate();
        if (app.ui.warehouseWnd) app.ui.warehouseWnd.onInvUpdate?.();
        app.ui.questWnd?.onInvUpdate();
        app.ui.recipeWnd?.onInvUpdate();
      });
      app.world.net.on('questList', (msg) => {
        if (app.ui.questWnd) app.ui.questWnd.setQuests(msg.quests || []);
      });
      app.world.net.on('questMark', msg => {
        if (app.session.online && app.session.selfId != null) app.ui.questMark?.show(msg.questId);
      });
      // M9 party ops: full snapshot replace + in-place status + incoming invite
      app.world.net.on('party', (msg) => {
        if (app.ui.partyWnd) app.ui.partyWnd.setMembers(msg.members || []);
      });
      app.world.net.on('partyMemberStatus', (msg) => {
        if (app.ui.partyWnd) app.ui.partyWnd.updateMember(msg);
      });
      app.world.net.on('partyAsk', (msg) => {
        if (app.ui.partyWnd) app.ui.partyWnd.showAsk(msg.from, msg.loot);
      });
      // M14 clan ops: clanInfo/clanMembers are full snapshots (queued after
      // enterWorld, re-emitted on every change); clanAsk is the incoming invite.
      app.world.net.on('clanInfo', (msg) => {
        app.ui.trainerClanInfo = msg.id ? msg : null;
        if (app.ui.clanWnd) app.ui.clanWnd.setClan(msg);
        // Trainer scripts read the current resource when their window is shown;
        // an unrelated clan update must not rebuild its tree and reset scrolling.
      });
      app.world.net.on('clanMembers', (msg) => {
        if (app.ui.clanWnd) app.ui.clanWnd.setMembers(msg.members || []);
      });
      app.world.net.on('clanAsk', (msg) => {
        if (app.ui.clanWnd) app.ui.clanWnd.showAsk(msg.from, msg.clanName);
      });
      app.world.net.on('buffs', (msg) => {
        if (app.ui.abnormalWnd) app.ui.abnormalWnd.setEffects(msg.effects || []);
        syncToggleMarks();
      });
      app.world.net.on('buffUpdate', (msg) => {
        if (app.ui.abnormalWnd) app.ui.abnormalWnd.applyUpdate(msg.add || [], msg.remove || []);
        syncToggleMarks();
      });
      app.world.net.on('targetBuffs', () => {});
      app.world.net.on('skillCoolTime', (msg) => {
        for (const s of msg.skills || []) {
          // SkillCoolTime(0xc1): reuse + remaining in SECONDS (gateway M10) —
          // the sweep drains remaining/reuse, so both are converted
          const total = (s.reuse || 0) * 1000;
          const left = (s.remaining != null ? s.remaining : s.reuse || 0) * 1000;
          app.combat.skillBar.setReuse(s.id, total, left);
        }
      });
      // Shop: the server opens the window by sending the list (merchant bypass
      // flows through the dialog's 'bypass' op; nothing client-side to open)
      app.world.net.on('buyList', (msg) => {
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        if (app.ui.shopWnd) app.ui.shopWnd.openBuy(msg.items || [], msg.money);
      });
      app.world.net.on('sellList', (msg) => {
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        if (app.ui.shopWnd) app.ui.shopWnd.openSell(msg.items || [], msg.money);
      });
      // M15 multisell: the merchant bypass drives it server-side (nothing
      // client-side to open); multisellList opens/fills the window — a re-sent
      // list replaces the content. Retail HIDES the inventory when the window
      // shows (MultiSellWnd.uc:289-303); close sends nothing (no close packet).
      app.world.net.on('market', (msg) => {
        // VIP do servidor (.vstore vip) vem pelo mesmo pacote do Market
        if (msg.data?.t === 'vip') { app.ui.charPanel?.setVip(msg.data); return; }
        if (msg.data?.t === 'adm') { onAdminPanelData(msg.data); return; }
        app.ui.marketWnd?.onData(msg.data);
      });
      app.world.net.on('multisellList', (msg) => {
        if (!app.ui.multiSellWnd) return;
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        app.ui.multiSellWnd.openList(msg.listId, msg.items || []);
      });
      // M16 warehouse: the keeper's DepositP/WithdrawP bypass drives the server
      // (through the dialog's 'bypass' op; nothing client-side to open) — the
      // whDeposit/whWithdraw lists open the window. Retail HIDES the inventory
      // when it shows (WarehouseWnd.uc:351-354). An EMPTY warehouse answers
      // WithdrawP with sysMsg 282 only — no op, no window. Results arrive ONLY
      // via invUpdate (server truth — failures are sysMsg lines in chat).
      app.world.net.on('whDeposit', (msg) => {
        if (!app.ui.warehouseWnd) return;
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        app.ui.warehouseWnd.openDeposit(msg);
      });
      app.world.net.on('whWithdraw', (msg) => {
        if (!app.ui.warehouseWnd) return;
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        app.ui.warehouseWnd.openWithdraw(msg);
      });
      // M12 trade: tradeStart opens the window (and retail HIDES the inventory/
      // shop windows, TradeWnd.uc:184-199); tradeOwn/tradeOther are the ONLY
      // pane truth; tradeEnd closes. Refuse surfaces only as sysMsg 119 in chat.
      app.world.net.on('tradeAsk', (msg) => {
        if (app.ui.tradeWnd) app.ui.tradeWnd.showAsk(msg.from);
      });
      app.world.net.on('tradeStart', (msg) => {
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        if (app.ui.shopWnd) app.ui.shopWnd.hide();
        if (app.ui.tradeWnd) app.ui.tradeWnd.start(msg);
      });
      app.world.net.on('tradeOwn', (msg) => {
        if (app.ui.tradeWnd) app.ui.tradeWnd.addOwn(msg.items || []);
      });
      app.world.net.on('tradeOther', (msg) => {
        if (app.ui.tradeWnd) app.ui.tradeWnd.addOther(msg.items || []);
      });
      app.world.net.on('tradeEnd', (msg) => {
        if (app.ui.tradeWnd) app.ui.tradeWnd.end(msg.reason);
      });
      // M13 private stores: storeMsgSell/storeMsgBuy open the MANAGE views,
      // playerStore opens the OBSERVER view (someone's store), storeState tracks
      // my own store's lifecycle. Retail HIDES the inventory when the store
      // window opens (PrivateShopWnd.uc:870-873). Results (item/adena movement)
      // arrive ONLY via invUpdate — failures are sysMsg lines in chat.
      app.world.net.on('storeMsgSell', (msg) => {
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        if (app.ui.storeWnd) app.ui.storeWnd.openManageSell(msg);
      });
      app.world.net.on('storeMsgBuy', (msg) => {
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        if (app.ui.storeWnd) app.ui.storeWnd.openManageBuy(msg);
      });
      app.world.net.on('playerStore', (msg) => {
        if (app.ui.inventory) app.ui.inventory.toggle(false);
        if (app.ui.storeWnd) app.ui.storeWnd.openObserver(msg);
        // Atualiza balão flutuante na cabeça do vendedor/comprador
        if (app.ui.storePlates && msg.id) {
          const getPos = () => app.combat.entityHeadPos(msg.id);
          app.ui.storePlates.setStore(msg.id, msg.type || 'sell', msg.title || 'Private Store', getPos);
        }
      });
      app.world.net.on('storeState', (msg) => {
        app.session.selfStoreOpen = !!msg.open;
        if (msg.open) app.combat.setSelfSitting(true);
        if (app.ui.storeWnd) app.ui.storeWnd.setStoreState(msg);
        if (!msg.open && app.ui.storePlates && app.session.selfId) {
          app.ui.storePlates.removeStore(app.session.selfId);
        }
      });

      // --- Canonical original Duel System Events (ExDuel*) ---
      app.world.net.on('duelAsk', (msg) => {
        if (app.ui.duelAskWnd) app.ui.duelAskWnd.ask(msg.requestor, msg.isPartyDuel);
      });
      app.world.net.on('duelReady', (msg) => {
        app.ui.screenMessageHUD?.show({ text: 'DUELO: PREPARE-SE!', time: 2000 });
        app.ui.chat.addSystem('Duelo: prepare-se!');
      });
      app.world.net.on('duelStart', (msg) => {
        app.ui.screenMessageHUD?.show({ text: '3... 2... 1... LUTEM!', time: 2500 });
        app.ui.chat.addSystem('O duelo começou!');
      });
      app.world.net.on('duelEnd', (msg) => {
        app.ui.screenMessageHUD?.show({ text: 'DUELO ENCERRADO', time: 2500 });
        app.ui.chat.addSystem('O duelo acabou.');
      });
      // Despachante central (js/actions.js): replica o DoAction do cliente original.
      // main.js só injeta o que a tabela precisa.
      initActions({
        net: app.world.net,
        isOnline: () => app.session.online,
        isMobile: app.assets.MOBILE_CLIENT,
        getTarget: () => {
          const t = app.combat.combat.target;
          if (!t || t.id == null || app.combat.combat.targetId == null) return null;
          const e = t.id !== app.session.selfId ? app.world.entities.getEntity(t.id) : null;
          return { id: t.id, name: t.name, kind: t.id === app.session.selfId ? 'player' : (e ? e.kind : null) };
        },
        getPet: () => {
          const e = app.pets.current && app.world.entities.getEntity(app.pets.current.id);
          return e ? { id: e.id, pos: threeToL2(e.group.position) } : null;
        },
        getDrops: () => app.world.entities.all().filter(e => e.kind === 'drop').map(e => {
          const p = threeToL2(e.group.position);
          return { id: e.id, x: p.x, y: p.y };
        }),
        sysMsg: (id, fallback) => app.combat.localSysMsg(id, fallback),
        say: (text) => app.ui.chat.addSystem(text),
        toggleSit: () => app.combat.toggleSit(),
        selectNextTarget: () => app.combat.selectNextTarget(),
        pickUpNearest: () => app.combat.pickUpNearest(),
        assistTarget: () => app.combat.assistTarget(),
        openPartyMatch: () => { if (app.ui.partyMatchWnd) app.ui.partyMatchWnd.toggle(); },
        requestStoreManage,
        levantarPara,
        notePlayerAction: (kind) => app.skillEvents.notePlayerAction(kind),
      });
    },
  };
}
