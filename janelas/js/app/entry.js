// entry.js — character creation, selection and entering the world
// Part of the client's glue (see main.js). Owns app.entry: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { l2ToThree, l2HeadingToThreeYaw } from '../coords.js';
import { pickModelId } from '../entities.js';
import { itemMeta, loadItemIconPack, sysStringMeta, sysMsgMeta } from '../gamedata.js';
import { openCharSelectScreen } from '../ui/charselect-screen.js';
import { openCharCreateScreen } from '../ui/charcreate-screen.js';

export function createEntry(app) {
  // --- character creation overlay -------------------------------------------
  // Tela própria (js/ui/charcreate-screen.js), no padrão da seleção de
  // personagem. Conta sem personagens (auth_ok{chars:[]}) abre direto aqui, com
  // "Sair"; com personagens, "Voltar" reabre a seleção. charCreateOk NÃO fecha a
  // tela: ela segue mostrando "Personagem criado!" até o auth_ok atualizado abrir
  // a seleção (continueAfterAuth -> closeCharCreate), sem intervalo vazio.
  app.entry.ccOverlay = null;
  let pendingNewCharName = null;   // nome recém-criado: pré-seleciona na seleção

  // --- character select overlay ----------------------------------------------
  // Every nonempty account gets a character selector: a fullscreen overlay
  // (same inline-style pattern as the
  // char-create overlay above) listing each character for click-to-enter,
  // plus a "＋ Create new character" button (closes this, opens the
  // char-create overlay) and a dismiss back to offline. This also permits
  // creating the second character on an account with only one character.
  // Zero chars opens char-create; ?cc=0 explicitly retains first-char
  // auto-entry for legacy clients. A refreshed auth_ok during the session (after a
  // successful createChar on a multi-char account) re-opens the select
  // overlay with the updated list instead of auto-entering.
  // Nomes de classe: tabela completa em /ui/classnames.json (js/ui/charselect-screen.js).
  app.entry.csOverlay = null;
  let csOpenGeneration = 0;
  let csLastSlot;   // slot escolhido na última tela de seleção (preservado entre refreshes)
  let lastAuthChars = [];   // última lista do auth_ok (Voltar da criação reabre a seleção)
  let lastAuthCharCount = 0;

  function openCharCreate(hasChars = lastAuthCharCount > 0, handlers = {}) {
    if (app.entry.ccOverlay) return;
    app.session.setStatus('online: create your character…');
    // Conta sem personagens vem direto do login: body.in-login-mode esconde tudo
    // que não é #login-screen (index.html), inclusive esta tela.
    document.body.classList.remove('in-login-mode');
    app.entry.ccOverlay = openCharCreateScreen({
      hasChars,
      onCreate: handlers.onCreate || ((p) => {
        pendingNewCharName = p.name;
        app.world.net.send('createChar', p);
      }),
      onBack: handlers.onBack || (() => {
        if (lastAuthCharCount > 0) { closeCharCreate(); openCharSelect(lastAuthChars); }
        else { app.connection.clearResume(); location.reload(); }
      }),
    });
  }

  function closeCharCreate() {
    if (app.entry.ccOverlay) { app.entry.ccOverlay.remove(); app.entry.ccOverlay = null; }
  }

  function closeCharSelect() {
    ++csOpenGeneration;
    if (app.entry.csOverlay) { csLastSlot = app.entry.csOverlay.getSelectedSlot?.(); app.entry.csOverlay.remove(); app.entry.csOverlay = null; }
  }

  async function openCharSelect(chars) {
    closeCharSelect();
    const request = csOpenGeneration, session = app.session.onlineGeneration;
    app.session.setStatus('online: select a character…');
    if (request !== csOpenGeneration || session !== app.session.onlineGeneration || !app.session.online) return;

    // Remove a tela de login ao abrir a seleção de personagens
    const loginScr = document.getElementById('login-screen');
    if (loginScr) loginScr.remove();
    document.body.classList.remove('in-login-mode');

    mountCharSelect(chars);
  }

  // "Sair" volta à tela de login: apaga a chave de retomada do F5 (senão a página
  // reentraria direto no mundo) e recarrega a página.
  function mountCharSelect(chars, handlers = {}) {
    // Preserva o slot escolhido quando o auth_ok de atualização (excluir/restaurar/criar) recria a tela
    closeCharSelect();
    const newSlot = pendingNewCharName
      ? chars.find(c => String(c.name).toLowerCase() === pendingNewCharName.toLowerCase())?.slot : undefined;
    pendingNewCharName = null;
    const selectedSlot = handlers.selectedSlot ?? newSlot ?? csLastSlot;
    app.entry.csOverlay = openCharSelectScreen({
      chars,
      selectedSlot,
      onDelete: handlers.onDelete || ((slot) => app.world.net.send('deleteChar', { slot })),
      onRestore: handlers.onRestore || ((slot) => app.world.net.send('restoreChar', { slot })),
      onEnter: handlers.onEnter || ((c) => {
        app.streaming.beginLoginCurtain();
        closeCharSelect();
        app.ui.chat.addSystem(`entering world as ${c.name}…`);
        app.session.setStatus('online: entering world…');
        app.world.net.send('enterChar', { slot: c.slot ?? 0 });
      }),
      onCreate: handlers.onCreate || (() => { closeCharSelect(); openCharCreate(true); }),
      onExit: handlers.onExit || (() => { app.connection.clearResume(); location.reload(); }),
    });
  }

  function continueAfterAuth(chars) {
    lastAuthChars = chars; lastAuthCharCount = chars.length;
    if (!chars.length) { closeCharSelect(); openCharCreate(false); return; }
    closeCharCreate();   // refreshed auth_ok after a successful createChar
    app.ui.chat.addSystem(`logged in (${chars.length} character${chars.length === 1 ? '' : 's'})`);
    // The selector stays reachable even with one character; it also re-opens
    // with the updated list when a refreshed auth_ok arrives mid-session
    // (char #2+ created from the select screen's create button)
    if (app.world.CC_ENABLED) { openCharSelect(chars); return; }
    closeCharSelect();
    app.streaming.beginLoginCurtain();
    app.session.setStatus('online: entering world…');
    app.world.net.send('enterChar', { slot: chars[0].slot ?? 0 });
  }

  Object.assign(app.entry, {
    openCharCreate, closeCharCreate, closeCharSelect, mountCharSelect, continueAfterAuth,
  });

  return {
    start() {
      app.world.net.on('charCreateOk', () => {
        app.entry.ccOverlay?.createOk?.();
        app.ui.chat.addSystem('Personagem criado!');
        app.session.setStatus('online: refreshing character list…');
      });
      app.world.net.on('charCreateFail', (msg) => {
        pendingNewCharName = null;
        app.entry.ccOverlay?.createFail?.(msg);
      });

      app.world.net.on('charDeleteResult', msg => app.entry.csOverlay?.deleteResult?.(msg));
      app.world.net.on('charRestoreResult', msg => app.entry.csOverlay?.restoreResult?.(msg));
      app.world.net.on('auth_ok', (msg) => {
        if (!app.session.online) return;
        const chars = msg.chars || [];
        if (app.connection.resumeAttempt) {
          // F5: o mesmo personagem entra direto, sem seleção nem lobby
          const { slot, select } = app.connection.resumeAttempt;
          app.connection.resumeAttempt = null;
          // Voltou à seleção (RequestRestart): a mesma tela do login, sem a etapa de servidor.
          if (select) { app.connection.dismissLoginScreen(); continueAfterAuth(chars); return; }
          if (chars.some(c => (c.slot ?? 0) === slot)) {
            closeCharSelect();
            document.getElementById('login-screen')?.remove();
            document.body.classList.remove('in-login-mode');
            // O F5 não passa por dismissLoginScreen: monta aqui os controles mobile
            // (joystick, roda, botão de tela cheia). Idempotente; no desktop não faz nada.
            app.world.mobileControls?.activateGameplayControls?.();
            app.streaming.beginLoginCurtain();
            app.session.setStatus('online: entering world…');
            app.world.net.send('enterChar', { slot });
            return;
          }
        }
        if (app.connection.loginServerStep && document.getElementById('login-screen')) {
          // Login pela caixa: primeiro a escolha do servidor, na mesma caixa.
          app.connection.pendingAuthChars = chars;
          app.connection.loginServerStep.show();
          return;
        }
        continueAfterAuth(chars);
      });
      app.world.net.on('enterWorld', async (msg) => {
        const session = app.session.onlineGeneration, entry = ++app.session.worldEntryGeneration;
        const isCurrentSession = () => app.session.online && session === app.session.onlineGeneration
          && entry === app.session.worldEntryGeneration;
        if (!isCurrentSession()) return;
        // Shops and inventory open at once: icons and texts are already here.
        loadItemIconPack(); itemMeta(); sysStringMeta(); sysMsgMeta();
        // shots ligados são do personagem que entra: o servidor reenvia os dele
        app.combat.activeShotItems.clear();
        app.combat.autoShots.reset();
        closeCharSelect();
        document.body.classList.remove('in-login-mode');
        if (app.view.sky) app.view.sky.visible = true;
        if (app.view.skyLayers && app.view.skyLayers.group) app.view.skyLayers.group.visible = true;
        // Jogando com o personagem real: a troca de Scene/Character/conta é do
        // servidor, não do jogador. Esconde os controles de dev ao entrar no mundo.
        for (const id of ['scene-picker', 'char-picker', 'account-input', 'password-input']) {
          const el = document.getElementById(id);
          if (el) { const lbl = el.closest('label') || el; lbl.style.display = 'none'; }
        }
        const npcEntry = app.session.npcWorldEntry = app.world.entities.beginNpcWorldEntry(isCurrentSession);
        // An outstanding picker/boot model belongs to the previous view. Even if
        // the current visible model already matches, that pending load must retire.
        ++app.session.characterLoadGeneration;
        if (app.session.characterLoading) app.shell.curtain.hide(app.session.characterCurtainToken);
        app.session.characterLoading = false;
        app.streaming.beginLoginCurtain();   // normally already up since the "enter" click
        const c = msg.char || {};
        if (typeof app.world.noteSelfRider === 'function') app.world.noteSelfRider({ mountType: c.mountType, mountNpcId: c.mountNpcId, cubics: c.cubics });
        app.sheet.applySelfAppearance(null, c);
        app.navigation.cancelFineNavigation('world-entry');
        app.session.selfServerPosition = ['x', 'y', 'z'].every(k => Number.isInteger(c[k]))
          ? { x: c.x, y: c.y, z: c.z } : null;
        app.session.selfId = c.id ?? app.session.selfId;
        app.session.selfName = c.name || app.session.selfName;
        // auto-poção: tudo ligado ao entrar, com as porcentagens deste personagem
        app.combat.autoPotions.reset(app.session.selfName);
        app.combat.autoPotionsLive = true;
        app.combat.refreshPotionMarks();
        app.session.selfTitle = c.title || (typeof app.session.selfTitle !== 'undefined' ? app.session.selfTitle : '');
        if (typeof app.assets.worldStore !== 'undefined') app.assets.worldStore.handleEnterWorld(msg);
        const tile = app.connection.tileNameFor(c.x || 0, c.y || 0);
        if (tile === app.world.currentTile && app.world.terrain?.def?.tile === tile)
          app.world.entities.setNpcWorldScene(app.world.terrain, npcEntry);
        // The boot model is always human_fighter_m: re-pick the self model for
        // the char actually entered (race/classId/sex ride enterWorld since
        // 2026-08-03) and reload when it differs. loadCharacter preserves the
        // old model's position/heading; the server-authoritative position block
        // below then re-applies both, so movement/animation continue untouched.
        // Appearance is replayed from the latest received fields after adoption.
        // The appearance resolver admits only independently source-backed variants.
        // It loads IN PARALLEL with the scene (analise 07: it used to start only
        // after the whole tile, ~0.6 s on the critical path).
        const wantId = app.world.manifest.length ? pickModelId(app.world.manifest, c.race, c.classId, c.sex) : null;
        const selfModelP = wantId && wantId !== app.world.selfModelId
          ? app.characterLoad.loadCharacter(wantId, { isCurrentSession }) : Promise.resolve(true);
        if (app.world.availableScenes.includes(tile) && tile !== app.world.currentTile) {
          app.shell.scenePicker.value = tile;
          await app.sceneLoad.loadScene(tile, { isCurrentSession });
          if (!isCurrentSession()) return;
        }
        const selfModelLoaded = await selfModelP;
        if (!isCurrentSession()) return;
        if (!selfModelLoaded) {
          app.shell.curtain.showError('Could not load your character.', () => location.reload());
          return;
        }
        if (!isCurrentSession()) return;
        app.sheet.applySelfAppearance(app.world.character);
        if (app.world.character && app.world.terrain) {
          l2ToThree(c.x || 0, c.y || 0, c.z || 0, app.world.character.group.position);
          // server z is authoritative: the geodata layer NEAREST to it (bridges
          // keep their floor; without geodata the older max() rule applies
          const p = app.world.character.group.position;
          p.y = app.world.terrain.geodata
            ? (app.world.terrain.heightAtWorld(p.x, p.z, (c.z || 0) * 0.01) ?? (c.z || 0) * 0.01)
            : Math.max(app.world.terrain.heightAtWorld(p.x, p.z) ?? -Infinity, (c.z || 0) * 0.01);
          app.world.character.group.rotation.y = l2HeadingToThreeYaw(c.heading);
          app.world.character.clearTarget();
          if (app.sheet.charSheetData && !app.world.character.nativeCast && !app.world.character.nativeWait)
            app.world.character.setWaitType(app.session.selfSitting ? 0 : 1, {snapshot:true, initial:!app.session.selfSitting});
          app.movement.pendingGoal = null;   // server-placed spawn: no click route survives it
          app.session.selfPlacementGeneration = entry;
        }
        if (app.ui.statusWnd) app.ui.statusWnd.setName(app.session.selfName);
        app.ui.ensureSelfNameplate();
        // Reveal once this tile is the adopted center (now, or after a retry).
        app.streaming.markLoginPlaced(app.world.availableScenes.includes(tile) ? tile : app.world.currentTile);
        app.session.setStatus(`online: ${app.session.selfName} @ ${app.world.currentTile}`);
        app.ui.chat.addSystem(`entered world as ${app.session.selfName} (${app.world.currentTile})`);
      });
    },
  };
}
