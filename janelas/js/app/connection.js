// connection.js — going online and offline, resume after F5, logout
// Part of the client's glue (see main.js). Owns app.connection: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { gatewayUrl, deviceId } from '../net.js';
import { showDisconnectOverlay, disconnectReason } from '../ui/disconnect-overlay.js';
import { audio } from '../audio.js';
import { confirmDialog, statusDialog } from '../ui/confirm-dialog.js';
import { createLogoutFlow } from '../ui/logout-flow.js';
import { gameSound } from '../gamesound.js';

export function createConnection(app) {
  // --- F5 sem novo login + tela de desconexão ----------------------------------
  // Ao entrar no mundo o gateway entrega à aba uma chave opaca (op 'session'),
  // guardada só nesta aba (sessionStorage sobrevive ao F5, não a outra aba). No
  // boot, com chave, a página reconecta e entra no mesmo slot sem a tela de login.
  const RESUME_KEY = 'brpc.resume';
  app.connection.resumeAttempt = null;        // { token, slot } enquanto o F5 retoma a sessão
  // Etapa de servidores na caixa de login: instalada pelo boot da tela de login.
  app.connection.loginServerStep = null;      // { show, stop, isOpen }
  app.connection.dismissLoginScreen = () => document.getElementById('login-screen')?.remove();
  app.connection.pendingAuthChars = null;     // personagens do auth_ok, à espera de "Entrar"
  let gatewayCloseReason = null;   // op 'disconnect' do gateway, antes de fechar
  let pageLeaving = false;         // F5/fechar aba: não mostrar a tela de desconexão

  // Botão Quit: pede o Logout (0x09) ao servidor. Ele recusa em combate (o
  // autofarm mantém o personagem em combate), pescando, na olimpíada etc. ou
  // aceita, e então chega disconnect{reason:'logout'} (acima). logout-flow.js
  // desliga o autofarm e repete o pedido até 30 s, com um painel visível
  // (o chat fica escondido no celular). Offline: só volta ao login.
  let quitDialog = null;
  let logoutFlow;

  // L2 world tile name for absolute L2 coords: tiles span 32768 units,
  // name = (20 + x/32768)_(18 + y/32768) (validated against tile-map.json,
  // e.g. 17_24 -> origin [-98304, 196608]).
  function tileNameFor(l2x, l2y) {
    return `${20 + Math.floor(l2x / 32768)}_${18 + Math.floor(l2y / 32768)}`;
  }

  function npcNames() {
    if (!app.session.npcNamesPromise) {
      app.session.npcNamesPromise = fetch('/gamedata/npcname.json')
        .then(r => r.json())
        .then(data => { app.session._cachedNpcNames = data; return data; })
        .catch(() => ({}));
    }
    return app.session.npcNamesPromise;
  }

  function resetOnlineSession() {
    audio.nativePacketAudio?.reset();
    audio.lastPacketSound = null;
    audio.lastPlayedPacketSound = null;
    app.session.selfPlacementGeneration = null;
    app.world.entities.resetNpcWorldEntry();
    app.session.npcWorldEntry = null;
    app.navigation.cancelFineNavigation('session-reset');
    app.entry.closeCharCreate();
    app.entry.closeCharSelect();
    app.session.selfServerPosition = null;
    app.session.selfWaitInitialized = false;
    app.combat.setSelfSitting(false);
    app.sheet.charSheetData = null;
    app.sheet.selfAbnormal = 0; app.sheet.selfHero = false;
    app.sheet.selfAppearance = {};
    app.world.character?.cancelAppearance();
    if (app.world.character) {
      app.world.character.sweepableRaw = null;
      app.world.character.sweepable = null;
    }
    ++app.session.onlineGeneration;
    ++app.session.characterLoadGeneration;
    app.combat.activeShotItems.clear();
    app.combat.autoShots.reset();
    app.combat.autoPotionsLive = false;
    app.combat.autoPotions.reset();
    app.ui.autoPotionWnd?.hide();
    app.combat.refreshPotionMarks();
    app.ui.questWnd?.reset();
    app.ui.questMark?.reset();
    app.ui.npcDialog?.close();
    app.ui.inventory?.resetSession();
    app.ui.shopWnd?.resetSession();
    app.ui.skillTrainWnd?.reset();
    app.ui.hennaWnd?.reset();
    app.ui.recipeWnd?.reset();
    app.ui.trainerClanInfo = null;
    app.world.character?.cancelCast();
    app.combat.skillFx.clear();
    app.combat.skillBar.clear();
    app.ui.skillWnd?.clear();
    app.ui.shortcutWnd?.reset();
    app.sceneLoad.clearSceneLoadFailures();
    app.world.pendingSceneSwitch = null;
    // A pending offline picker/boot scene also belongs to the previous mode:
    // connecting must not let it later replace the online player's map. The
    // already visible terrain remains alive until a fresh replacement adopts.
    if (app.world.sceneLoading) {
      ++app.sceneLoad.sceneLoadGeneration;
      app.sceneLoad.sceneLoadAbort?.abort();
      app.sceneLoad.sceneLoadAbort = null;
      app.world.sceneLoading = false;
      app.shell.curtain.hide(app.sceneLoad.sceneCurtainToken);
      app.sceneLoad.sceneCurtainToken = null;
    }
    if (app.session.characterLoading) app.shell.curtain.hide(app.session.characterCurtainToken);
    app.session.characterLoading = false;
    // A session that ends (or restarts) owns no curtain: never strand the
    // player behind it, whatever gate was open (4.10, disconnect mid-load).
    app.streaming.resetZone(null);
    app.streaming.resetStreamingGates('session-reset');
  }

  function setOnline(on) {
    resetOnlineSession();
    if (on) app.shell.inspectionCameraPose = null;
    app.ui.tutorialWnd?.reset();
    app.ui.tutorialEvents.reset();
    app.session.online = on;
    if (on) {
      app.ui.chat.addSystem(`connecting to ${gatewayUrl()}…`);
      app.session.setStatus('online: connecting…');
      app.world.net.connect();
    } else {
      app.world.net.disconnect();
      // De volta ao modo solo/dev: reexibe os controles de Scene/Character/conta.
      for (const id of ['scene-picker', 'char-picker', 'account-input', 'password-input']) {
        const el = document.getElementById(id);
        if (el) { const lbl = el.closest('label') || el; lbl.style.display = ''; }
      }
      app.entry.closeCharCreate();
      app.entry.closeCharSelect();
      app.world.entities.clear();
      app.combat.combat.clear();
      if (app.ui.inventory) app.ui.inventory.toggle(false);
      if (app.ui.storeWnd) app.ui.storeWnd.hide();
      app.combat.setSelfSitting(false);
      app.session.selfStoreOpen = false;
      app.sheet.sheetPanel.clear();
      if (app.ui.statusWnd) app.ui.statusWnd.clear();
      app.sheet.charSheetData = null;
      app.session.selfId = null;
      app.session.selfName = '';
      app.ui.chat.addSystem('offline mode (solo)');
      app.session.setStatus('solo');
    }
  }

  function readResume() {
    try {
      const r = JSON.parse(sessionStorage.getItem(RESUME_KEY) || 'null');
      return r && typeof r.token === 'string' && r.token
        ? { token: r.token, slot: r.slot | 0, ...(r.select === true && { select: true }) } : null;
    } catch { return null; }
  }

  function clearResume() { try { sessionStorage.removeItem(RESUME_KEY); } catch {} }

  // RestartResponse 1: a página recarrega direto na seleção, sem pedir a senha de novo.
  function returnToSelect(token) {
    if (token) try { sessionStorage.setItem(RESUME_KEY, JSON.stringify({ token, slot: 0, select: true })); } catch {}
    else clearResume();
    location.reload();
  }

  function requestQuit() {
    if (!app.session.online) { clearResume(); location.reload(); return; }
    logoutFlow.start();
  }

  // Confirmação antes de sair; só sai com "Sair". Usado pelo Quit do desktop
  // (SystemMenuWnd) e pelo "Sair do jogo" do MENU mobile.
  function confirmQuit() {
    confirmDialog({
      title: 'Sair do jogo', text: 'Tem certeza que deseja sair do jogo?',
      confirmLabel: 'Sair', cancelLabel: 'Cancelar',
    }).then(ok => { if (ok) requestQuit(); });
  }

  Object.assign(app.connection, {
    tileNameFor, npcNames, setOnline, readResume, clearResume, confirmQuit, returnToSelect,
  });

  return {
    start() {
      window.addEventListener('pagehide', () => { pageLeaving = true; });
      app.world.net.on('session', (msg) => {
        try { sessionStorage.setItem(RESUME_KEY, JSON.stringify({ token: msg.token, slot: msg.slot | 0 })); } catch {}
      });
      app.world.net.on('resume_ok', (msg) => { if (app.connection.resumeAttempt) app.connection.resumeAttempt.slot = msg.slot | 0; });
      app.world.net.on('disconnect', (msg) => {
        gatewayCloseReason = msg.reason || null;
        if (gatewayCloseReason === 'duplicate') clearResume();
        // Quit aceito pelo servidor (Logout -> LeaveWorld): volta à tela de login,
        // sem a retomada do F5 nem a tela de queda.
        if (gatewayCloseReason === 'logout') { clearResume(); location.reload(); }
      });
      logoutFlow = createLogoutFlow({
        sendLogout: () => { if (app.session.online) app.world.net.send('logout'); },
        stopAutofarm: () => { if (app.ui.autofarmToggle?.on) app.ui.autofarmToggle.tap(); },
        setStatus: (text) => {
          if (text == null) { quitDialog?.close(); quitDialog = null; return; }
          quitDialog ||= statusDialog({ title: 'Sair do jogo', onCancel: () => { quitDialog = null; logoutFlow.cancel(); } });
          quitDialog.setText(text);
        },
        onGiveUp: () => {
          app.ui.chat.addSystem('Não foi possível sair: você ainda está em combate.');
          confirmDialog({ title: 'Sair do jogo', text: 'Não foi possível sair: você ainda está em combate.', confirmLabel: 'OK', cancelLabel: 'Fechar' });
        },
      });

      app.world.net.on('open', () => {
        app.session.setStatus('online: logging in…');
        app.ui.chat.addSystem('connected, logging in…');
        gatewayCloseReason = null;
        if (app.connection.resumeAttempt) {
          // a chave é de uso único: a próxima chega quando o personagem entrar
          app.world.net.send('resume', { token: app.connection.resumeAttempt.token, deviceId: deviceId() });
          clearResume();
          return;
        }

        // Se a tela oficial de login estiver ativa, dispara o login com as credenciais digitadas
        if (document.getElementById('login-screen')) {
          const acc = document.getElementById('login-account')?.value?.trim();
          const pass = document.getElementById('login-password')?.value?.trim();
          if (acc && pass) {
            app.world.net.send('login', { account: acc, password: pass, deviceId: deviceId() });
          }
        }
      });
      app.world.net.on('close', (ev) => {
        const wasInWorld = app.session.online && app.session.selfId != null;
        resetOnlineSession();
        app.ui.tutorialWnd?.reset();
        app.ui.tutorialEvents.reset();
        if (!app.session.online) return;
        if (wasInWorld && !pageLeaving) {
          const reason = disconnectReason(gatewayCloseReason);
          showDisconnectOverlay(reason, {
            canReconnect: reason !== 'duplicate' && !!readResume(),
            onReconnect: () => location.reload(),
            onLogin: () => { clearResume(); location.reload(); },
          });
        }
        gatewayCloseReason = null;
        app.session.setStatus('online: disconnected');
        app.ui.chat.addSystem('connection lost');
        app.world.entities.clear();
        gameSound.clear();     // entity -> creature sound bindings die with the world
        app.session.selfId = null;
        // Until this was set, `online` stayed true after a drop: the world emptied,
        // every send silently no-opped, and nothing said why. The toggle now reflects
        // reality, so a player can see the state and reconnect.
        app.session.online = false;
        if (app.shell.onlineToggle) app.shell.onlineToggle.checked = false;
      });
      app.world.net.on('error', () => {
        app.ui.chat.addSystem(`cannot reach gateway (${app.world.net.url}) — is it running?`);
        app.session.setStatus('online: gateway unreachable');
      });
    },
  };
}
