// inspect.js — window.__world: what the tests and the debugging tools read
// Part of the client's glue (see main.js). Owns app.inspect: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { NavGrid } from '../geodata.js';
import { audio } from '../audio.js';
import { gameSound } from '../gamesound.js';
import { worldAudio } from '../worldaudio.js';
import { WndMgr } from '../ui/wndmgr.js';
import { questCond, questStarted } from '../ui/questwnd.js';

export function createInspect(app) {
  return {
    start() {
      // Compact read-only state for game smoke tests. Deliberately omit account
      // identifiers, packet history and connection credentials.
      window.render_game_to_text = () => JSON.stringify({
        mode: app.session.online ? (app.world.net.connected ? 'online' : 'connecting') : 'offline',
        tile: app.world.currentTile,
        status: app.shell.statusEl.textContent,
        coordinates: 'renderer units; x=L2 X*0.01, y=L2 Z*0.01 (up), z=-L2 Y*0.01',
        player: app.world.character ? {
          x: app.world.character.group.position.x,
          y: app.world.character.group.position.y,
          z: app.world.character.group.position.z,
        } : null,
        creatingCharacter: !!app.entry.ccOverlay,
        selectingCharacter: !!app.entry.csOverlay,
        packetAudio: audio.packetAudioState(),
        sourceWorld: app.world.staticWorldSource?.summary ?? null,
      });

      // verification hook
      window.__world = {
        get lastWorldPick() { return app.world.lastWorldPick; },
        get staticCollision() { return app.world.staticCollision && { tile: app.world.staticCollision.tile, triangleCount: app.world.staticCollision.triangleCount }; },
        get staticWorldSource() { return app.world.staticWorldSource?.summary ?? null; },
        scene: app.view.scene, camera: app.view.camera, renderer: app.view.renderer,
        get postPipeline() { return app.view.postPipeline; },
        hd: app.world.HD_ENABLED,
        audio, gameSound, worldAudio, worldLight: app.view.worldLight,
        // verification hook: verify_resilience.js drives a scene load whose fetch is
        // made to fail, to prove one bad request cannot strand the client
        loadScene: (tile, opts) => app.sceneLoad.loadScene(tile, opts),
        get terrain() { return app.world.terrain; },
        get character() { return app.world.character; },
        get selfModelId() { return app.world.selfModelId; },
        get neighbors() { return app.world.neighbors; },
        get currentTile() { return app.world.currentTile; },
        // neighbor-aware ground height (the walking router): answers across the
        // whole 3x3 window, not just the center tile
        heightAt(x, z, currentZ = null) { return app.world.heightRouter.heightAtWorld(x, z, currentZ); },
        net: {
          get connected() { return app.world.net.connected; },
          get online() { return app.session.online; },
          get selfId() { return app.session.selfId; },
          get url() { return app.world.net.url; },
          get log() { return app.world.net.log; },
          // verification helper: raw op send (walkTo is the movement equivalent)
          sendOp: (op, fields = {}) => app.world.net.send(op, fields),
          // verification helper: simulate an INBOUND op through the normal
          // dispatch + log (fixtures the mock does not implement, e.g. respawn)
          inject: (msg) => { app.world.net._log('in', msg); app.world.net._emit(msg.op, msg); },
        },
        // character-creation overlay state (verification); handle = módulo (createFail etc.)
        charCreate: { get open() { return !!app.entry.ccOverlay; }, get handle() { return app.entry.ccOverlay; } },
        // verificação: abre a criação sem gateway ({hasChars}: Voltar vs Sair)
        debugCharCreate: ({ hasChars = true } = {}) => {
          app.entry.closeCharCreate();
          app.entry.openCharCreate(hasChars, {
            onCreate: (p) => console.log('[debugCharCreate] create', JSON.stringify(p)),
            onBack: () => { app.entry.closeCharCreate(); console.log('[debugCharCreate] back'); },
          });
        },
        // character-select overlay state (verification)
        charSelect: { get open() { return !!app.entry.csOverlay; } },
        // verificação: abre a tela de seleção com dados falsos, sem rede
        debugCharSelect: (chars) => app.entry.mountCharSelect(chars, {
          onEnter: (c) => console.log('[debugCharSelect] enter', c.name),
          onCreate: () => console.log('[debugCharSelect] create'),
          onExit: () => console.log('[debugCharSelect] exit'),
        }),
        entities: app.world.entities,
        selectNextTarget: app.combat.selectNextTarget,
        get chat() { return app.ui.chat; },
        combat: app.combat.combat,
        combatFeedback: app.combat.combatFeedback,   // ghost-NPC verification: swing/answer/silence counters
        skillBar: app.combat.skillBar,
        skillFx: app.combat.skillFx,
        get weaponGate() { return app.combat.weaponGate; },
        get inventory() { return app.ui.inventory; },
        get shortcutWnd() { return app.ui.shortcutWnd; },
        get targetWnd() { return app.combat.combat.targetWnd; },
        get npcDialog() { return app.ui.npcDialog; },
        get charSheet() { return app.sheet.sheetPanel; },
        get statusWnd() { return app.ui.statusWnd; },
        get skillWnd() { return app.ui.skillWnd; },
        get actionWnd() { return app.ui.actionWnd; },
        get minimapWnd() { return app.ui.minimapWnd; },
        get questWnd() { return app.ui.questWnd; },
        questCond, questStarted,   // verification: server flags-dword math
        get partyWnd() { return app.ui.partyWnd; },
        get clanWnd() { return app.ui.clanWnd; },
        get charPanel() { return app.ui.charPanel; },
        get servicesPanel() { return app.ui.servicesPanel; },
        get vstorePanel() { return app.ui.vstorePanel; },
        get inPeaceZone() { return app.ui.inPeaceZone; },
        get marketWnd() { return app.ui.marketWnd; },
        get abnormalWnd() { return app.ui.abnormalWnd; },
        get shopWnd() { return app.ui.shopWnd; },
        get multiSellWnd() { return app.ui.multiSellWnd; },
        confirmQuit: app.connection.confirmQuit,
        restartToSelect: () => app.confirms.requestRestart(),
        get mobileControls() { return app.world.mobileControls; },
        get streamer() { return app.world.regionStreamer; },
        get tradeWnd() { return app.ui.tradeWnd; },
        get storeWnd() { return app.ui.storeWnd; },
        get warehouseWnd() { return app.ui.warehouseWnd; },
        get menuWnd() { return app.ui.menuWnd; },
        get systemMenuWnd() { return app.ui.systemMenuWnd; },
        get macroWnd() { return app.ui.macroWnd; },
        get friends() { return app.friends; },
        get petitionWnd() { return app.ui.petitionWnd; },
        get boardWnd() { return app.ui.boardWnd; },
        get raidBossInfoWnd() { return app.ui.raidBossInfoWnd; },
        get sevenSignsWnd() { return app.ui.sevenSignsWnd; },
        get heroTowerWnd() { return app.ui.heroTowerWnd; },
        get optionWnd() { return app.ui.optionWnd; },
        wndMgr: WndMgr,
        followCam: app.view.followCam,   // exposed for verification/camera staging
        setInventoryShowcaseState: app.view.setInventoryShowcaseState,
        rotateInventoryShowcase: app.view.rotateInventoryShowcase,
        zoomInventoryShowcase: app.view.zoomInventoryShowcase,
        // verification helper: world position -> screen px
        project(v) {
          const ndc = v.clone().project(app.view.camera);
          return {
            x: (-ndc.x + 1) / 2 * app.shell.canvas.clientWidth,
            y: (-ndc.y + 1) / 2 * app.shell.canvas.clientHeight,
            behind: ndc.z > 1,
          };
        },
        // verification helper: same as a terrain click, minus the raycast
        walkTo(v) {
          if (!app.world.character) return;
          app.movement.walkToServer(v);
        },
        // click-to-move internals (verification, read-only): the queued legs and
        // the geodata A* (findPath over the loaded tiles; NavGrid for synthetic
        // unit tests, pendingGoal = the click a re-path is still chasing)
        get moveQueue() { return app.navigation.moveQueue; },
        // move-destination marker — verification. null on a retail build, because
        // retail draws none; non-null only under ?markprojector=authored. See
        // js/markprojector.js.
        get clickMark() { return app.navigation.clickMark.debug; },
        nav: {
          findPath: (sx, sy, sz, gx, gy, gz) => app.navigation.nav.findPath(sx, sy, sz, gx, gy, gz),
          NavGrid,
          get pendingGoal() { return app.movement.pendingGoal; },
        },
        get los() { return app.display.los; },
        ready: false,
      };
    },
  };
}
