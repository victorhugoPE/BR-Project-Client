// sheet.js — character sheet, own appearance and the settings panel
// Part of the client's glue (see main.js). Owns app.sheet: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { deviceId } from '../net.js';
import { gameSound } from '../gamesound.js';
import { CharSheet } from '../charsheet.js';
import { isMysticClass } from '../character-class.js';

export function createSheet(app) {
  // --- M5: char sheet, shortcut bar, settings -----------------------------------

  app.sheet.charSheetData = null;
  app.sheet.selfAppearance = {};
  let sheetPanel;
  // Our own continuous states (AbnormalEffect mask, hero aura): kept because the
  // model can load after the packet.
  app.sheet.selfAbnormal = 0;
  app.sheet.selfHero = false;
  let settingsPanel;

  function applySelfEquipment(ch, paperdoll, { playEquipSound = false } = {}) {
    if (!ch || !paperdoll) return;
    const rh = paperdoll.rhand;
    if (rh !== app.combat.lastRhand) {
      if (playEquipSound && app.combat.lastRhand !== null && rh) gameSound.equip(rh);
      app.combat.lastRhand = rh;
    }
    ch.setWeapon(rh);
    ch.setOffhand(paperdoll.lhand);
    ch.setArmor(paperdoll);
    gameSound.setWeapon(rh);
  }

  function applySelfAppearance(ch, msg = null) {
    // Preserve only received fields. A later UserInfo can replace the entry
    // snapshot while its model is still loading; absent fields do not mean zero.
    for (const key of ['face', 'hairStyle', 'hairColor']) {
      if (msg && Object.prototype.hasOwnProperty.call(msg, key)) app.sheet.selfAppearance[key] = msg[key];
    }
    for (const key of ['paperdoll', 'appearanceItems']) {
      if (msg && Object.prototype.hasOwnProperty.call(msg, key)) {
        app.sheet.selfAppearance[key] = msg[key] ? { ...msg[key] } : msg[key];
      }
    }
    if (ch) ch.setAppearance(app.sheet.selfAppearance);
  }

  function applySelfStates() {
    app.world.character?.setAbnormalStatus?.(app.sheet.selfAbnormal);
    app.world.character?.abnormalVFX?.setHero(app.sheet.selfHero);
  }

  Object.assign(app.sheet, {
    applySelfEquipment, applySelfAppearance, applySelfStates,
  });

  return {
    start1() {
      app.view.followCam.onTutorialInput = bit => { if (app.session.online) app.ui.tutorialEvents.occurred(bit); };
      sheetPanel = app.sheet.sheetPanel = new CharSheet(
        document.getElementById('charsheet-panel'),
        {
          getSelf: () => app.combat.combat.self,
          getSheet: () => app.sheet.charSheetData,
          getEquipped: () => [...app.ui.inventory.items.values()].filter(it => it.equipped),
          // nome + classe para a linha de identidade da DetailStatusWnd (o
          // selfStatus não carrega nome; charSheet carrega classId)
          getChar: () => ({ name: app.session.selfName, classId: app.sheet.charSheetData?.classId }),
          // clã para a linha de pledge (trainerClanInfo = snapshot do clã da sessão)
          getClan: () => app.ui.trainerClanInfo,
        },
      );
      app.world.net.on('npcHtml', (msg) => {
        app.combat.cameraInspection?.record('npcHtml', { targetId: app.combat.combat.targetId });
        // aba "Cfgs do Player" (mobile) aberta: a página do .menu vai para ela
        if (app.ui.charPanel?.consumeServerHtml(msg.html || '')) return;
        // autofarm page answering a button tap (safety net: .farmmobile sends none)
        if (app.ui.autofarmToggle?.consumeHtml(msg.html || '')) return;
        if (app.ui.vstorePanel?.consumeServerHtml(msg.html || '')) return;
        if (app.ui.servicesPanel?.consumeServerHtml(msg.html || '')) return;
        if (app.ui.npcDialog) app.ui.npcDialog.showHtml(msg.html || '');
      });
      // zona atual (gateway repassa ExSetCompassZoneCode): serviços só na cidade
      app.world.net.on('zone', (msg) => {
        app.ui.inPeaceZone = !!msg.peace;
        app.ui.servicesPanel?.setPeace(app.ui.inPeaceZone);
        app.ui.deskServices?.setPeace(app.ui.inPeaceZone);
        app.view.atmosFog.setTown(app.ui.inPeaceZone);
        window.__mobileControls?.renderUtility?.();   // acende/apaga o ícone de Serviços
      });
      app.world.net.on('tutorialHtml', msg => app.ui.tutorialWnd?.showHtml(msg.html || ''));
      app.world.net.on('tutorialHtmlClose', () => app.ui.tutorialWnd?.closeHtml());
      app.world.net.on('tutorialQuestionMark', msg => app.ui.tutorialWnd?.showQuestion(msg.markId));
      app.world.net.on('tutorialEvent', msg => app.ui.tutorialEvents.arm(msg.eventId));
      app.world.net.on('charSheet', (msg) => {
        try {
          app.sheet.charSheetData = msg;
          if (msg.abnormal !== undefined) app.sheet.selfAbnormal = msg.abnormal;
          if (msg.hero !== undefined) app.sheet.selfHero = !!msg.hero;
          applySelfStates();
          app.ui.autofarmToggle?.setTeam(msg.team);
          // botão central do mobile: mago lança a magia principal (arte do cajado)
          app.world.mobileControls.setMage(msg.classId != null && isMysticClass(msg.classId));
          applySelfAppearance(app.world.character, msg);
          if (app.ui.inventory) app.ui.inventory.render();
          if (app.world.character) app.world.character.setSpeeds(msg);
          if (typeof app.world.noteSelfRider === 'function') app.world.noteSelfRider({ mountType: msg.mountType, mountNpcId: msg.mountNpcId, cubics: msg.cubics });
          // Skill effects anchor on the collision cylinder (skills.js collisionSize).
          if (app.world.character && Number.isFinite(msg.collisionRadius) && Number.isFinite(msg.collisionHeight)) {
            app.world.character.collisionRadius = msg.collisionRadius;
            app.world.character.collisionHeight = msg.collisionHeight;
          }
          applySelfEquipment(app.world.character, msg.paperdoll, { playEquipSound: true });
          if (app.session.online) app.combat.autoShots.setWeapon(msg.paperdoll?.rhand);
          // rosto da página Status (mobile): monta a foto em segundo plano para a
          // primeira abertura já encontrá-la pronta (só a primeira vez)
          app.ui.charPanel?.prewarmPortrait();
          if (app.world.character && !app.session.selfWaitInitialized) {
            app.world.character.setWaitType(app.session.selfSitting ? 0 : 1, {snapshot:true, initial:!app.session.selfSitting});
            app.session.selfWaitInitialized = true;
          }
          if (document.getElementById('charsheet-panel').classList.contains('visible')) {
            sheetPanel.render();
          }
        } catch (err) {
          console.error('[charSheet-debug-error]', err && err.stack);
        }
      });
    },

    start2() {
      app.combat.skillBar.onAssign = (data) => app.ui.shortcutWnd && app.ui.shortcutWnd.assignFirstFree(data);

      // settings / account panel
      settingsPanel = document.getElementById('settings-panel');
      settingsPanel.querySelector('.inv-close').addEventListener('click', () => {
        settingsPanel.classList.remove('visible');
      });
      document.getElementById('settings-btn').addEventListener('click', () => {
        document.getElementById('deviceid-text').textContent = deviceId();
        settingsPanel.classList.toggle('visible');
      });
      document.getElementById('deviceid-copy').addEventListener('click', async (e) => {
        const id = deviceId();
        try {
          await navigator.clipboard.writeText(id);
          e.target.textContent = 'Copied!';
        } catch {
          e.target.textContent = id.slice(0, 8) + '…';
        }
        setTimeout(() => { e.target.textContent = 'Copy'; }, 1500);
      });
    },
  };
}
