// windows-hud.js — creates menus, inventory, target, shortcut bar and the mobile panels
// Part of the client's glue (see main.js). Owns app.windowsHud: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { InventoryWnd } from '../ui/inventorywnd.js';
import { ShortcutWnd } from '../ui/shortcutwnd.js';
import { isShot } from '../gamedata.js';
import { pickPotion } from '../auto-potions.js';
import { AutoPotionWnd } from '../ui/autopotionwnd.js';
import { MenuWnd, SystemMenuWnd } from '../ui/menuwnd.js';
import { TargetStatusWnd } from '../ui/targetstatuswnd.js';
import { SilentTargetStatusWnd } from '../ui/targetstatuswnd-silent.js';
import { NpcDialog } from '../ui/npcdialog.js';
import { TutorialWnd } from '../ui/tutorialwnd.js';
import { MenuMasterWnd } from '../ui/menumasterwnd.js';
import { CharPanelWnd } from '../ui/charpanelwnd.js';
import { ServicesPanelWnd, VSTORE_TABS } from '../ui/servicespanel.js';
import { createAutofarmToggle } from '../ui/autofarm-toggle.js';

export function createWindowsHud(app) {
  // Menus, inventory, target, NPC dialog and shortcut bar
  function mountMenusAndHud() {
    app.windowsMain.windows.mount('MenuMasterWnd', MenuMasterWnd, w => { app.ui.menuMasterWnd = w; }, () => {
      app.ui.menuMasterWnd = new MenuMasterWnd(document.body, {
        getSubWindow: (id) => {
          if (id === 'skills') return app.ui.skillWnd;
          if (id === 'actions') return app.ui.actionWnd;
          if (id === 'clan') return app.ui.clanWnd;
          if (id === 'quest') return app.ui.questWnd;
          return null;
        }
      });
    });

    // the invite row follows the current target (target + invite flow)
    const _combatSetTarget = app.combat.combat.setTarget.bind(app.combat.combat);

    app.combat.combat.setTarget = (id, name, opts) => {
      _combatSetTarget(id, name, opts);
      if (app.ui.partyWnd) app.ui.partyWnd.refreshInvite();
      if (app.ui.clanWnd) app.ui.clanWnd.refreshInvite();
    };

    const _combatClearTarget = app.combat.combat.clearTarget.bind(app.combat.combat);

    app.combat.combat.clearTarget = () => {
      _combatClearTarget();
      if (app.ui.partyWnd) app.ui.partyWnd.refreshInvite();
      if (app.ui.clanWnd) app.ui.clanWnd.refreshInvite();
    };

    // StatusWnd.uc OnLButtonDown: clicking the window targets yourself
    app.ui.statusWnd.onSelfTargetClick(() => {
      if (app.session.online && app.session.selfId != null) app.world.net.send('target', { id: app.session.selfId });
    });

    app.windowsMain.windows.mount('SystemMenuWnd', SystemMenuWnd, w => { app.ui.systemMenuWnd = w; }, () => {
      // MenuWnd (bottom-right, retail default) + SystemMenuWnd (centered).
      // Button behavior mirrors MenuWnd.uc / SystemMenuWnd.uc; rows with no
      // backend are disabled inside the window (see js/ui/menuwnd.js).
      app.ui.systemMenuWnd = new SystemMenuWnd(document.body, {
        onAction: (id) => {
          const abrir = { btnBBS: () => app.ui.boardWnd?.toggle(), btnMacro: () => app.ui.macroWnd?.toggle(),
            btnHelpHtml: () => app.ui.abrirAjuda?.(), btnPetition: () => app.ui.petitionWnd?.toggle() }[id];
          if (abrir) {
            app.ui.systemMenuWnd.toggle(false);
            abrir();
          }
          else if (id === 'btnOption') {
            app.ui.systemMenuWnd.toggle(false);
            app.ui.optionWnd?.toggle();
          }
          else if (id === 'btnRestart') {
            app.ui.systemMenuWnd.toggle(false);
            app.confirms.requestRestart();   // volta à seleção, sem sair da conta
          }
          else if (id === 'btnQuit') {
            app.ui.systemMenuWnd.toggle(false);
            app.connection.confirmQuit();
          }
        },
      });
    });

    app.windowsMain.windows.mount('MenuWnd', MenuWnd, w => { app.ui.menuWnd = w; }, () => {
      app.ui.menuWnd = new MenuWnd(document.body, {
        onAction: (id) => {
          if (id === 'BtnCharInfo') app.sheet.sheetPanel.toggle();
          else if (id === 'BtnInventory') app.ui.inventory.toggle();
          else if (id === 'BtnMap' && app.ui.minimapWnd) app.ui.minimapWnd.toggle();
          else if (id === 'BtnSystemMenu') app.ui.systemMenuWnd.toggle();
          else if (id === 'BtnActions') app.ui.actionWnd?.toggle();
          else if (id === 'BtnSkills') app.ui.skillWnd?.toggle();
          else if (id === 'BtnQuest') app.ui.questWnd?.toggle();
          else if (id === 'BtnClan') app.ui.clanWnd?.toggle();
          else if (id === 'BtnMacro') app.ui.macroWnd?.toggle();
          else if (id === 'BtnFriends') app.friends.toggle();
          else if (id === 'BtnMarket') app.ui.marketWnd?.toggle();
        },
      });
    });

    app.windowsMain.windows.mount('InventoryWnd', InventoryWnd, w => { app.ui.inventory = w; }, () => {
      app.ui.inventory = new InventoryWnd(document.body, {
        onUse: (oid) => { if (app.session.online) app.world.net.send('useItem', { objectId: oid }); },
        onDestroy: (oid, count) => { if (app.session.online) app.world.net.send('destroyItem', { objectId: oid, count }); },
        onCrystallize: (oid, count) => { if (app.session.online) app.world.net.send('crystallizeItem', { objectId: oid, count }); },
        onDrop: oid => app.playerState.drop(oid),
        getItems: () => app.ui.inventory ? [...app.ui.inventory.items.values()] : [],
        getCharSheet: () => app.sheet.charSheetData,
        getHenna: () => app.ui.hennaWnd?.state?.snapshot,
        getHennaData: () => app.ui.hennaWnd?.data,
      });
    }, { essential: true });

    // Silent Dark target window (owner trial, 2026-12-22); ?target=cliente brings the previous one back.
    const TargetWnd = new URLSearchParams(location.search).get('target') === 'cliente' ? TargetStatusWnd : SilentTargetStatusWnd;

    app.windowsMain.windows.mount('TargetWnd', TargetWnd, w => { app.combat.combat.targetWnd = w; }, () => {
      app.combat.combat.targetWnd = new TargetWnd(document.body, {
        onClose: () => {
          app.combat.combat.clearTarget();
          if (app.world.character) app.world.character.clearTarget();
          if (app.session.online) app.world.net.send('target', { id: 0 });
        }
      });
    }, { essential: true });

    app.windowsMain.windows.mount('NpcDialog', NpcDialog, w => { app.ui.npcDialog = w; }, () => {
      app.ui.npcDialog = new NpcDialog(document.body, {
        onBypass: (command) => { if (app.session.online) app.world.net.send('bypass', { command }); },
      });
    });

    app.windowsMain.windows.mount('TutorialWnd', TutorialWnd, w => { app.ui.tutorialWnd = w; }, () => {
      app.ui.tutorialWnd = new TutorialWnd(document.body, {
        onLink: command => { if (app.session.online) app.world.net.send('tutorialLink', { command }); },
        onQuestion: markId => { if (app.session.online) app.world.net.send('tutorialQuestionMark', { markId }); },
        getAnchor: () => app.ui.chat?.root || null,
      });
    });

    app.windowsMain.windows.mount('ShortcutWnd', ShortcutWnd, w => { app.ui.shortcutWnd = w; }, () => {
      app.ui.shortcutWnd = new ShortcutWnd(document.body, {
        onRegister: fields => app.session.online && app.world.net.send('shortcutRegister', fields),
        onDelete: fields => app.session.online && app.world.net.send('shortcutDelete', fields),
        onUseSkill: (id) => { if (app.session.online) app.combat.skillBar.castSkill(id); },
        onUseItem: (oid) => {
          if (!app.session.online) return;
          // A shot is not "used" by clicking it — the click toggles automatic
          // use, which is a different packet entirely (RequestAutoSoulShot vs
          // UseItem). Retail behaves the same way; sending UseItem here would
          // burn a single shot and never turn automation on.
          const it = app.ui.inventory.items.get(oid);
          if (it && isShot(it.itemId)) {
            const enable = !app.combat.activeShotItems.has(it.itemId);
            app.combat.autoShots.noteManual(it.itemId, enable);
            app.world.net.send('autoShot', { itemId: it.itemId, enable });
            return;
          }
          app.world.net.send('useItem', { objectId: oid });
        },
        onUseAction: (id) => app.windowEvents.useAction(id),
        getRecipe: id => app.ui.recipeWnd?.shortcutInfo(id),
        getMacro: id => app.friends.macroInfo(id),
        onUseMacro: id => app.session.online && app.friends.useMacro(id),
        canAssignRecipe: id => app.ui.recipeWnd?.canAssignShortcut(id),
        onUseRecipe: id => app.session.online && app.ui.recipeWnd?.useShortcut(id),
        onNote: (text) => app.ui.chat.addSystem(text),
        onPotionToggle: (kind) => {
          if (!app.session.online || !app.combat.autoPotionsLive) return;
          const on = app.combat.autoPotions.toggle(kind);
          app.combat.refreshPotionMarks();
          app.ui.chat.addSystem(`Auto-poção de ${app.combat.AUTO_POTION_LABEL[kind]} ${on ? 'ligada' : 'desligada'}.`);
        },
        onPotionOpen: () => app.ui.autoPotionWnd?.open(),
      });
    }, { essential: true });

    app.windowsMain.windows.mount('AutoPotionWnd', AutoPotionWnd, w => { app.ui.autoPotionWnd = w; }, () => {
      app.ui.autoPotionWnd = new AutoPotionWnd(document.body, {
        getThreshold: kind => app.combat.autoPotions.threshold(kind),
        onThreshold: (kind, pct) => app.combat.autoPotions.setThreshold(kind, pct),
        getPotion: kind => pickPotion(kind, app.ui.inventory ? [...app.ui.inventory.items.values()] : []),
        isEnabled: kind => app.combat.autoPotions.isEnabled(kind),
      });
    });

    // the lock button blocks dragging (Option.ini default: unlocked)
    app.ui.shortcutWnd.root.addEventListener('pointerdown', (e) => {
      if (app.ui.shortcutWnd.locked) e.stopImmediatePropagation();
    }, true);

    app.world.mobileControls.shortcutWnd = app.ui.shortcutWnd;

    app.world.mobileControls.syncSkillWheel();
  }

  // Mobile: janela Personagem em tela cheia (Status, Clã, Quest, Macros), serviços e loja
  function mountMobilePanels() {
    app.windowsMain.windows.mount('CharPanelWnd', CharPanelWnd, w => { app.ui.charPanel = w; }, () => {
      app.ui.charPanel = new CharPanelWnd(document.body, {
        statusSrc: app.sheet.sheetPanel.sources,
        getWindow: (id) => (id === 'clan' ? app.ui.clanWnd : id === 'quest' ? app.ui.questWnd : id === 'macros' ? app.ui.macroWnd : null),
        getCharacter: () => app.world.character,
        getPaperdoll: () => app.sheet.charSheetData?.paperdoll,
        sendBypass: (command) => { if (app.session.online) app.world.net.send('bypass', { command }); return app.session.online; },
        sendChat: (text) => { if (app.session.online) app.world.net.send('say', { channel: 0, text }); return app.session.online; },
        isOnline: () => app.session.online,
      });
    });
    app.windowsMain.windows.mount('ServicesPanelWnd', ServicesPanelWnd, w => { app.ui.servicesPanel = w; }, () => {
      app.ui.servicesPanel = new ServicesPanelWnd(document.body, {
        sendChat: (text) => { if (app.session.online) app.world.net.send('say', { channel: 0, text }); return app.session.online; },
        sendBypass: (command) => { if (app.session.online) app.world.net.send('bypass', { command }); return app.session.online; },
        isOnline: () => app.session.online,
      });
      app.ui.servicesPanel.setPeace(app.ui.inPeaceZone);
    });
    // Loja Valliance: botão V no canto inferior direito abre a janela
    app.windowsMain.windows.mount('VStorePanel', ServicesPanelWnd, w => { app.ui.vstorePanel = w; }, () => {
      app.ui.vstorePanel = new ServicesPanelWnd(document.body, {
        id: 'brpc-vstore',
        title: 'Loja Valliance',
        tabs: VSTORE_TABS,
        requirePeace: false,
        showCoins: true,
        sideHint: 'Serviços pagos com Donate Coin.',
        sendChat: (text) => { if (app.session.online) app.world.net.send('say', { channel: 0, text }); return app.session.online; },
        sendBypass: (command) => { if (app.session.online) app.world.net.send('bypass', { command }); return app.session.online; },
        isOnline: () => app.session.online,
      });
      const vstoreBtn = document.createElement('button');
      vstoreBtn.type = 'button';
      vstoreBtn.id = 'mobile-vstore-btn';
      vstoreBtn.setAttribute('aria-label', 'Loja Valliance');
      vstoreBtn.innerHTML = '<img src="ui/branding/v-emblem.png" alt="">';
      vstoreBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      vstoreBtn.addEventListener('click', () => app.ui.vstorePanel.toggle());
      document.body.appendChild(vstoreBtn);
    });
  }

  function mountAutofarm() {
    // AUTOFARM (dono, 2026-12-16): segurar o botão central da roda liga/desliga
    // (.farmmobile on/off); o toque rápido continua sendo a skill. O estado
    // aceso vem do servidor (team do UserInfo) e aparece como um anel girando
    // sobre o centro da roda, numa camada com a mesma posição/escala do canvas.
    const farmFx = document.createElement('div');
    farmFx.id = 'wheel-autofarm-fx';
    farmFx.className = 'touch-mobile-actions';
    farmFx.setAttribute('aria-hidden', 'true');
    farmFx.innerHTML = '<i class="waf-ring"></i>';
    document.body.appendChild(farmFx);
    // Mesma fase do anel do V da loja (owner, 2026-12-16): as duas animações
    // vstore-ring (3 s) passam a ter o mesmo startTime.
    const syncFarmRing = () => {
      const vstoreBtn = document.getElementById('mobile-vstore-btn');
      const ring = farmFx.querySelector('.waf-ring');
      let mine = null, theirs = null;
      for (const a of document.getAnimations()) {
        if (a.animationName !== 'vstore-ring') continue;
        if (a.effect?.target === ring) mine = a;
        else if (a.effect?.target === vstoreBtn) theirs = a;
      }
      if (mine && theirs && theirs.startTime != null) mine.startTime = theirs.startTime;
    };
    app.ui.autofarmToggle = createAutofarmToggle({
      send: (text) => { if (app.session.online) app.world.net.send('say', { channel: 0, text }); return app.session.online; },
      onChange: ({ on, pending }) => {
        farmFx.classList.toggle('is-on', on);
        farmFx.classList.toggle('is-pending', pending);
        if (on || pending) requestAnimationFrame(syncFarmRing);
      },
    });
    app.world.mobileControls.onCoreHold = () => app.ui.autofarmToggle.tap();
  }

  Object.assign(app.windowsHud, {
    mountMenusAndHud, mountMobilePanels, mountAutofarm,
  });

  return {};
}
