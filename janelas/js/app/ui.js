// ui.js — references to the windows, dev bar and chat
// Part of the client's glue (see main.js). Owns app.ui: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { COMANDOS_DO_SERVIDOR } from '../ponte/comandos.js';
import { syncNameplateAnchor } from '../nameplate-anchor.js';
import { ChatBox } from '../chat.js';
import { makeLabel } from '../labels.js';
import { NAME_COLOR } from '../nameplates.js';
import { TutorialEvents } from '../ui/tutorialwnd.js';

export function createUi(app) {
  // --- Phase C.1: the retail player status window ------------------------------
  // Built from Interface.xdat geometry + the client's own art once the skin
  // has loaded (see boot()). Null until then; every call site guards.
  app.ui.statusWnd = null;
  app.ui.skillWnd = null;
  app.ui.skillTrainWnd = null;
  app.ui.hennaWnd = null;
  app.ui.recipeWnd = null;
  app.ui.trainerClanInfo = null; // authoritative clan snapshot for this online session
  app.ui.actionWnd = null;
  app.ui.minimapWnd = null;
  app.ui.radarWnd = null;     // HUD radar, top-right (radarwnd.js)
  app.ui.questWnd = null;
  app.ui.questMark = null;
  app.ui.partyWnd = null;
  app.ui.clanWnd = null;
  app.ui.marketWnd = null;
  app.ui.adminPanel = null;     // AdminPanelWnd, criada na primeira resposta do //admin
  app.ui.autoPotionWnd = null;
  app.ui.abnormalWnd = null;
  app.ui.shopWnd = null;
  app.ui.tradeWnd = null;
  app.ui.storeWnd = null;
  app.ui.multiSellWnd = null;
  app.ui.warehouseWnd = null;
  app.ui.calculatorWnd = null;
  app.ui.petStatusWnd = null;
  app.ui.macroWnd = null;
  app.ui.optionWnd = null;
  app.ui.itemEnchantWnd = null;
  app.ui.petWnd = null;
  // comandos de chat -> id de actionname.json
  const CHAT_ACTIONS = {
    '/sit': 0, '/stand': 0, '/walk': 1, '/run': 1,
    '/socialhello': 12, '/socialvictory': 13, '/socialcharge': 14, '/socialyes': 24,
    '/socialno': 25, '/socialbow': 26, '/socialunaware': 29, '/socialwaiting': 30,
    '/sociallaugh': 31, '/socialapplause': 33, '/socialdance': 34, '/socialsorrow': 35,
  };
  app.ui.boardWnd = null;
  app.ui.itemVariationWnd = null;
  app.ui.screenMessageHUD = null;
  app.ui.zoneTitleWnd = null;
  const zoneTitlePos = {};
  app.ui.raidBossInfoWnd = null;
  app.ui.petitionWnd = null;
  app.ui.sevenSignsWnd = null;
  app.ui.partyMatchWnd = null;
  app.ui.commandChannelHUD = null;
  app.ui.heroTowerWnd = null;
  app.ui.targetAgressionWnd = null;
  app.ui.chatBubbleHUD = null;
  app.ui.duelAskWnd = null;
  app.ui.storePlates = null;
  app.ui.menuMasterWnd = null;
  app.ui.charPanel = null;   // janela Personagem do mobile (Status/Clã/Quest/Macros)
  app.ui.servicesPanel = null;   // janela Serviços do mobile (Teleporte/Suporte Mágico/Itens Shop)
  app.ui.vstorePanel = null;     // Loja Valliance do mobile (botão V; serviços da NPC Tereza)
  app.ui.deskServices = null;    // desktop: botões Teleporte/Buffer à direita (abrem no NpcDialog)
  app.ui.autofarmToggle = null;  // mobile AUTOFARM controller (hold the wheel centre; state = UserInfo team)
  app.ui.inPeaceZone = false;    // ExSetCompassZoneCode: zona de paz (cidade)
  app.ui.menuWnd = null;
  app.ui.systemMenuWnd = null;
  let hudEl;
  const DEV_KEY = 'brpc.devbar';
  let devOnlyEls;

  // ChatWnd is constructed in boot() — its chrome needs Layout/Skin/Font
  // resident first. Handlers below reference `chat` but only run afterwards.
  app.ui.chat = null;

  app.ui.inventory = null;   // InventoryWnd, constructed in boot (needs skin/layout)
  app.ui.npcDialog = null;     // NpcDialog, constructed in boot (needs skin/layout)
  app.ui.tutorialWnd = null;
  let tutorialEvents;

  // The retail shortcut bar (replaces BOTH invented bars: the M4 palette and
  // the M5 hotbar). Skills/items assign from the SkillWnd or inventory by
  // drag&drop or right-click; F1..F12 (and Digit1-0 as an AUTHORED alias,
  // see the keymap) trigger the current page's slots.
  app.ui.shortcutWnd = null;

  function ensureSelfNameplate() {
    if (!app.world.character || !app.world.character.group || !app.session.selfName) return;
    const oldLabel = app.world.character.group.getObjectByName('self-nameplate-anchor');
    if (oldLabel) app.world.character.group.remove(oldLabel);
    const h = app.world.character.heightM || 1.75;
    const label = makeLabel(app.session.selfName, NAME_COLOR, Math.min(1, Math.max(0.25, h / 1.85)));
    label.name = 'self-nameplate-anchor';
    label.userData.nameplate.kind = 'self';
    if (app.session.selfTitle) {
      label.userData.nameplate.title = app.session.selfTitle;
      label.userData.nameplate.titleColor = '#facc15'; // subtítulo dourado acima do nome
    }
    label.userData.anchorFallbackY = h * 1.25;
    syncNameplateAnchor(app.world.character, label);
    app.world.character.group.add(label);
    app.world.character.selfNameplate = label;
  }

  function setDevBar(on) {
    hudEl.classList.toggle('dev-visible', on);
    for (const el of devOnlyEls) el.style.display = on ? '' : 'none';
    try { localStorage.setItem(DEV_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  }

  // One-time nudge so the dev-bar key is discoverable instead of tribal
  // knowledge.
  function showDevHint() {
    const tip = document.createElement('div');
    tip.id = 'dev-hint';
    tip.textContent = '` — show / hide the dev bar (not part of the retail UI)';
    document.body.appendChild(tip);
    setTimeout(() => tip.classList.add('fade'), 4000);
    setTimeout(() => tip.remove(), 5200);
  }

  function makeChat() {
    app.ui.chat = new ChatBox(
      document.getElementById('chat'),
      document.getElementById('chat-log'),
      document.getElementById('chat-input'),
      {
        onSend: ({ channel = 0, text, target, gmCommand }) => {
          // "//<cmd>" from chat.js: canonical Interlude SendBypassBuildCmd (0x5b)
          // Automatically executes admin commands and displays server-returned NpcHtmlMessage.
          if (gmCommand) {
            if (app.session.online) {
              app.world.net.send('adminCommand', { command: gmCommand });
            } else {
              app.ui.chat.addSystem('GM commands need the server — tick Online.');
            }
            return;
          }
          if (!text) return;
          if (Object.hasOwn(COMANDOS_DO_SERVIDOR, text)) {
            if (app.session.online) app.world.net.send('userCommand', { id: COMANDOS_DO_SERVIDOR[text] });
            return;
          }
          // '/trade' with no message body (chat.js parses '/trade <msg>' as
          // channel 8) invites the CURRENT PLAYER target, like the retail
          // trade action — server TradeRequest is name-based (M12)
          // /mount, /dismount, /mountdismount: RequestActionUse 38 (server decides)
          if (text === '/mount' || text === '/dismount' || text === '/mountdismount') {
            app.windowEvents.useAction(38);
            return;
          }
          // /sit /stand (0), /walk /run (1) e sociais -> despachante central
          const chatAction = CHAT_ACTIONS[text.toLowerCase()];
          if (chatAction != null) {
            app.windowEvents.useAction(chatAction);
            return;
          }
          if (text === '/calc' || text === '/calculate') {
            if (app.ui.calculatorWnd) app.ui.calculatorWnd.toggle();
            return;
          }
          if (text === '/macro' || text === '/macros') {
            if (app.ui.macroWnd) app.ui.macroWnd.toggle();
            return;
          }
          if (text === '/opt' || text === '/option' || text === '/options') {
            if (app.ui.optionWnd) app.ui.optionWnd.toggle();
            return;
          }
          if (text === '/bbs' || text === '/board') {
            if (app.ui.boardWnd) app.ui.boardWnd.toggle();
            return;
          }
          if (text === '/pet') {
            if (app.ui.petWnd) app.ui.petWnd.toggle();
            return;
          }
          if (text === '/trade') {
            const t = app.combat.combat.target;
            const e = t && t.id !== app.session.selfId ? app.world.entities.getEntity(t.id) : null;
            if (app.session.online && e && e.kind === 'player' && t.name) {
              app.world.net.send('tradeRequest', { name: t.name });
            } else {
              app.ui.chat.addSystem('Target a player first');
            }
            return;
          }
          if (app.session.online && app.world.net.send('say', { channel, text, ...(target ? { target } : {}) })) return;
          app.ui.chat.addSystem('not connected — message not sent');
        },
      },
    );
  }

  Object.assign(app.ui, {
    ensureSelfNameplate, zoneTitlePos, setDevBar, makeChat,
  });

  return {
    start1() {
      hudEl = app.ui.hudEl = document.getElementById('hud');
      // dev-only controls hidden in the collapsed (mini) state; the Online label
      // and the settings button stay reachable
      devOnlyEls = [
        hudEl.querySelector('.brand'),
        app.shell.scenePicker.parentElement,
        app.shell.charPicker.parentElement,
        app.shell.statusEl,
      ];
      {
        const forced = new URLSearchParams(location.search).get('dev') === '1';
        const stored = '0';
        hudEl.classList.toggle('dev-visible', forced || stored !== '0');
        hudEl.style.right = 'auto';   // hug the corner, never the top-center docks
        if (!forced && stored !== '1') {
          for (const el of devOnlyEls) el.style.display = 'none';   // mini default
        }
        if (stored === null) showDevHint();
      }

      // The help strip is AUTHORED — no retail equivalent. Dismissible via its
      // close button; the dismissal persists per browser.
      {
        const helpEl = document.getElementById('help');
        let helpOff = false;
        try { helpOff = localStorage.getItem('brpc.helptext') === '0'; } catch { /* ignore */ }
        if (helpOff) helpEl.classList.add('hidden');
        document.getElementById('help-close').addEventListener('click', () => {
          helpEl.classList.add('hidden');
          try { localStorage.setItem('brpc.helptext', '0'); } catch { /* ignore */ }
        });
      }
    },

    start2() {
      tutorialEvents = app.ui.tutorialEvents = new TutorialEvents(eventId => {
        if (app.session.online) app.world.net.send('tutorialEvent', { eventId });
      });
    },
  };
}
