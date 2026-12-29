// input.js — mouse, touch and keyboard
// Part of the client's glue (see main.js). Owns app.input: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import * as THREE from 'three';
import { threeToL2 } from '../coords.js';
import { tapMoveLimit } from '../tap-assist.js';
import { pickPawn, pickStaticCollision, isPickBlockerMaterial, nearestHit, resolveWalkClick, PICK_RANGE, PICK_SHIFT_START } from '../picking.js';
import { WndMgr } from '../ui/wndmgr.js';

export function createInput(app) {
  // --- input ------------------------------------------------------------------

  // left-click = walk here (raycast onto terrain). Right/middle drag is the
  // camera, handled inside FollowCamera.
  let downPos = null;

  // --- Silent Dark Cursor Engine: hover-state dinâmico sobre entidades ---
  let lastCursorCheck = 0;
  let CAM_KEY_YAW_RATE;

  function wasdDir() {
    // Mobile input is already a continuous camera-relative vector. Do not
    // quantize it through the four keyboard booleans.
    if (app.world.mobileControls?.active) {
      const mobileDir = app.world.mobileControls.getMoveDirection();
      if (mobileDir) return mobileDir;
    }
    if (!app.world.keys.size) return null;
    const f = (app.world.keys.has('KeyW') ? 1 : 0) - (app.world.keys.has('KeyS') ? 1 : 0);
    const r = (app.world.keys.has('KeyD') ? 1 : 0) - (app.world.keys.has('KeyA') ? 1 : 0);
    if (!f && !r) return null;
    // camera-relative: forward = away from camera (followCam.yaw direction)
    const yaw = app.view.followCam.yaw;
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new THREE.Vector3(fwd.z, 0, -fwd.x);
    // A = esquerda, D = direita na tela (dono, 2026-12-19). A tela é espelhada
    // (setCanvasMirror), então +right já é a direita que o jogador vê.
    return fwd.multiplyScalar(f).add(right.multiplyScalar(r)).normalize();
  }

  function keyCameraTurn(dt) {
    if (app.world.mobileControls?.active) return;
    const turn = (app.world.keys.has('KeyE') ? 1 : 0) - (app.world.keys.has('KeyQ') ? 1 : 0);
    if (turn) app.view.followCam.yaw += turn * CAM_KEY_YAW_RATE * dt;
  }

  Object.assign(app.input, {
    wasdDir, keyCameraTurn,
  });

  return {
    start() {
      app.shell.canvas.addEventListener('pointerdown', e => {
        if (e.button === 0) downPos = { x: e.clientX, y: e.clientY };
      });
      app.shell.canvas.addEventListener('pointerup', e => {
        if (e.button !== 0 || !downPos) return;
        const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        downPos = null;
        if (moved > tapMoveLimit(e.pointerType) || !app.world.terrain || !app.world.character) return;

        const ndc = new THREE.Vector2(
          -((e.clientX / app.shell.canvas.clientWidth) * 2 - 1),
          -(e.clientY / app.shell.canvas.clientHeight) * 2 + 1,
        );
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, app.view.camera);

        // Retail places pawns and world geometry in the same nearest-hit query.
        // Source range/Shift start are in L2 units; Three.js uses metres. Neither
        // nameplate sprites nor the former authored 40px radius are pick targets.
        ray.near = e.shiftKey ? PICK_SHIFT_START * 0.01 : 0;
        ray.far = PICK_RANGE * 0.01;
        // Every visible world surface occludes: ground, props, deco and BSP of this
        // tile and of each loaded neighbour. Flames and cutout foliage do not.
        const worldTargets = [app.world.terrain.mesh, ...app.world.terrain.pickBlockers(),
          ...(app.world.neighbors ? app.world.neighbors.pickBlockers() : [])].filter(Boolean);
        const isGround = h => /^(terrain$|neighbor-)/.test(h.object.name || '');
        const isOccluder = h => h.face && (isGround(h) || isPickBlockerMaterial(h.object.material));
        // Face normal in world space; instanced props use their instance matrix.
        const worldNormalOf = h => {
          const m = new THREE.Matrix4();
          if (h.instanceId != null) { h.object.getMatrixAt(h.instanceId, m); m.premultiply(h.object.matrixWorld); }
          else m.copy(h.object.matrixWorld);
          return new THREE.Vector3().copy(h.face.normal)
            .applyMatrix3(new THREE.Matrix3().getNormalMatrix(m)).normalize();
        };
        const kindOf = h => {
          if (isGround(h)) return 'terrain';
          for (let o = h.object; o; o = o.parent) if (o === app.world.terrain.bsp?.group) return 'bsp';
          return 'prop';
        };
        const origin = { x: ray.ray.origin.x * 100, y: -ray.ray.origin.z * 100,
          z: ray.ray.origin.y * 100 };
        const direction = { x: ray.ray.direction.x, y: -ray.ray.direction.z,
          z: ray.ray.direction.y };
        const propHit = pickStaticCollision(origin, direction, app.world.staticCollision, { shift: e.shiftKey });
        // All candidates in metres (three.js units); source props are converted.
        const candidates = worldTargets.length
          ? ray.intersectObjects(worldTargets, true).filter(isOccluder).map(h => ({
            distance: h.distance, point: h.point, normal: worldNormalOf(h), kind: kindOf(h),
          }))
          : [];
        if (propHit) candidates.push({ distance: propHit.distance * 0.01,
          point: new THREE.Vector3(propHit.point.x * 0.01, propHit.point.z * 0.01, -propHit.point.y * 0.01),
          normal: propHit.normal ? new THREE.Vector3(propHit.normal.x, propHit.normal.z, -propHit.normal.y) : null,
          kind: 'prop', prop: propHit });
        const hit = nearestHit(candidates);
        app.world.lastWorldPick = { pixel: [e.clientX, e.clientY], tile: app.world.currentTile,
          surface: hit ? hit.kind : null,
          actor: hit?.prop ? hit.prop.actor : null, mesh: hit?.prop ? hit.prop.mesh : null,
          triangle: hit?.prop ? hit.prop.triangle : null,
          l2: hit ? threeToL2(hit.point) : null };
        app.world.pickingInspection?.update(app.world.staticCollision, app.world.lastWorldPick, app.world.staticWorldSource?.summary);

        if (app.session.online && app.world.entities.entities.size) {
          const pawns = [], dropMeshes = [];
          for (const en of app.world.entities.entities.values()) {
            if (en.kind === 'drop') {
              en.group.traverse(o => { if (o.isMesh) dropMeshes.push(o); });
              continue;
            }
            const feet = en.group.position;
            pawns.push({ id: en.id, dead: en.dead, loading: false,
              collisionRadius: en.collisionRadius || 8, collisionHeight: en.collisionHeight || 20,
              // Native actor Location is the cylinder center. Grounded visual feet
              // plus packet H is provisional until native collision placement is
              // ported; raw packet Z itself must not be used as that center.
              center: { x: feet.x * 100, y: -feet.z * 100,
                z: feet.y * 100 + en.collisionHeight } });
          }
          const drop = ray.intersectObjects(dropMeshes, false)[0];
          const worldDistance = hit ? hit.distance * 100 : Infinity;
          const pawn = pickPawn(origin, direction, pawns, {
            shift: e.shiftKey, selfId: app.world.net.selfId, worldDistance,
          });
          const dropDistance = drop && drop.distance * 100 < worldDistance
            ? drop.distance * 100 : Infinity;
          if (pawn && pawn.distance < dropDistance) { app.combat.clickEntity(pawn.id); return; }
          if (dropDistance < Infinity) {
            let o = drop.object;
            while (o && o.userData.entityId == null) o = o.parent;
            if (o) { app.combat.clickEntity(o.userData.entityId); return; }
          }
          // Celular: o toque errou o corpo — assume quem estiver mais perto do dedo
          if (app.assets.MOBILE_CLIENT) {
            const assisted = app.combat.tapAssistTarget(e.clientX, e.clientY);
            if (assisted != null) { app.combat.clickEntity(assisted); return; }
          }
        }

        // Upward-facing surface normals gate a walkable click candidate; world-hit
        // occlusion is preserved because this tests only the nearest hit.
        // A non-walkable nearest hit (wall, roof, prop face) ignores the click.
        // Boats: a click on the deck walks on board (0x5C); a click on the world
        // while aboard a resting boat gets off there (0x43).
        if (app.session.online && app.world.vehicles.boats.size && !app.world.character.dead) {
          const deckHit = app.world.vehicles.raycastDeck(ray);
          const worldDist = hit ? hit.distance : Infinity;
          if (deckHit && deckHit.distance <= worldDist + 0.05
              && app.world.vehiclePassengers.clickDeck(deckHit.boatId, deckHit.point)) return;
          if (app.world.vehiclePassengers.aboard && hit && app.world.vehiclePassengers.leaveTo(threeToL2(hit.point))) return;
          if (app.world.vehiclePassengers.aboard) return;   // no ground walking while on a ship
        }
        // Doors: clicking an animated door acts on its server objId (Action / force attack).
        if (app.session.online && app.world.doors.visuals.size) {
          const door = app.world.doors.raycast(ray);
          if (door && door.distance <= (hit ? hit.distance : Infinity) + 0.05) {
            app.world.net.send(door.autoAttackable && app.world.doors.selectedId === door.objId ? 'attack' : 'target', { id: door.objId });
            app.world.doors.selectedId = door.objId;
            return;
          }
        }
        const walkHit = resolveWalkClick(candidates);
        if (walkHit && !app.world.character.dead) {
          const accepted = app.movement.walkToServer(walkHit.point, { normal: walkHit.normal });
          if (!accepted) app.navigation.hideClickMark();
          // Original UInput::Exec PLAYERPAWNMOVETO reports bit1 after its MTL
          // dispatch, excluding Shift/action-target branches. Camera and server
          // movement updates are not ground-click tutorial events.
          if (app.session.online && !e.shiftKey) app.ui.tutorialEvents.occurred(1);
        }
      });
      app.shell.canvas.addEventListener('pointermove', e => {
        const now = performance.now();
        if (now - lastCursorCheck < 40) return; // limitador de taxa (25 Hz suficiente para cursor suave)
        lastCursorCheck = now;
        if (!app.session.online || !app.world.entities || !app.world.entities.entities.size) {
          if (app.shell.canvas.className) app.shell.canvas.className = '';
          return;
        }
        // Se estiver arrastando com botão direito/meio, mantém default
        if (e.buttons > 1) {
          if (app.shell.canvas.className) app.shell.canvas.className = '';
          return;
        }
        const ndc = new THREE.Vector2(
          -((e.clientX / app.shell.canvas.clientWidth) * 2 - 1),
          -(e.clientY / app.shell.canvas.clientHeight) * 2 + 1,
        );
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, app.view.camera);
        ray.far = PICK_RANGE * 0.01;

        const pawns = [], dropMeshes = [];
        for (const en of app.world.entities.entities.values()) {
          if (en.kind === 'drop') {
            en.group.traverse(o => { if (o.isMesh) dropMeshes.push(o); });
            continue;
          }
          const feet = en.group.position;
          pawns.push({
            id: en.id, kind: en.kind, dead: en.dead,
            collisionRadius: en.collisionRadius || 8,
            collisionHeight: en.collisionHeight || 20,
            center: { x: feet.x * 100, y: -feet.z * 100, z: feet.y * 100 + en.collisionHeight },
          });
        }
        const origin = { x: ray.ray.origin.x * 100, y: -ray.ray.origin.z * 100, z: ray.ray.origin.y * 100 };
        const direction = { x: ray.ray.direction.x, y: -ray.ray.direction.z, z: ray.ray.direction.y };
        const pawn = pickPawn(origin, direction, pawns, { shift: false, selfId: app.world.net.selfId, worldDistance: Infinity });

        if (pawn) {
          const target = app.world.entities.getEntity(pawn.id);
          if (target) {
            app.view.actorHighlight?.setHover(target);
            if (target.kind === 'monster' || target.kind === 'player') {
              if (app.shell.canvas.className !== 'cursor-attack') app.shell.canvas.className = 'cursor-attack';
              return;
            }
            if (target.kind === 'npc') {
              if (app.shell.canvas.className !== 'cursor-interact') app.shell.canvas.className = 'cursor-interact';
              return;
            }
            if (target.kind === 'door' || target.kind === 'prop') {
              if (app.shell.canvas.className !== 'cursor-select') app.shell.canvas.className = 'cursor-select';
              return;
            }
          }
        }
        app.view.actorHighlight?.clear();
        const drop = dropMeshes.length ? ray.intersectObjects(dropMeshes, false)[0] : null;
        if (drop) {
          if (app.shell.canvas.className !== 'cursor-pickup') app.shell.canvas.className = 'cursor-pickup';
          return;
        }
        if (app.shell.canvas.className) app.shell.canvas.className = '';
      });

      window.addEventListener('keydown', e => {
        if (e.target?.matches?.('#login-account, #login-password, #account-input, #password-input')) return;
        // F1..F12 trigger the shortcut bar's current page (retail behavior —
        // wins over the old F1-attack binding; double-click still attacks).
        // This guard runs BEFORE chat.isTyping on purpose: browsers reserve
        // several F-keys (F1 help, F5 reload, F11 fullscreen, F12 devtools) and
        // losing the page to F5 mid-sentence is worse than losing the key —
        // preventDefault ALWAYS; the bar itself fires only when not typing.
        if (/^F([1-9]|1[0-2])$/.test(e.code)) {
          if (!app.ui.chat.isTyping && app.ui.shortcutWnd) app.ui.shortcutWnd.triggerF(Number(e.code.slice(1)) - 1);
          e.preventDefault();   // browsers reserve F-keys (help, reload, devtools)
          return;
        }
        if (app.ui.chat.isTyping) return;   // chat input handles its own keys
        // Modo CHAT (botão no chat): tecla de texto vai direto para o campo e
        // WASD/atalhos de letra não agem; o caractere cai no campo recém-focado.
        if (app.session.online && app.ui.chat.keyMode === 'chat' && e.key.length === 1
            && !e.ctrlKey && !e.metaKey && !e.altKey) {
          app.ui.chat.open();
          return;
        }
        // Shortcut bar page navigation: Minus to cycle pages backward,
        // Equal to cycle pages forward (retail uses these keys as authored).
        if (e.code === 'Minus' && !e.ctrlKey) {
          if (app.ui.shortcutWnd) app.ui.shortcutWnd.flipPage(-1);
          e.preventDefault();
          return;
        }
        if (e.code === 'Equal') {
          if (app.ui.shortcutWnd) app.ui.shortcutWnd.flipPage(1);
          e.preventDefault();
          return;
        }
        // Shortcut bar expansion toggle: Ctrl+Minus to cycle expand states
        if (e.code === 'Minus' && e.ctrlKey) {
          if (app.ui.shortcutWnd) app.ui.shortcutWnd.toggleExpand();
          e.preventDefault();
          return;
        }
        if (e.code === 'Escape') {
          // retail order: Esc closes the topmost open window first (WndMgr tracks
          // visibility + the z-stack); only with no window open does it clear the
          // target. (Chat's own Esc closes the input inside chat.js — its keydown
          // stops propagation, so it never reaches this handler.)
          const magia = app.combat.skillBar.cast;   // a azul sem nome é a magia que ainda não chegou
          if (app.session.online && magia && (magia.skillId != null || magia.gauge === 'blue')) {
            app.world.net.send('cancelTarget', {});
            return;
          }
          if (!WndMgr.closeTopmost()) {
            if (app.combat.combat.targetId != null) app.combat.combat.clearTarget();
            // RequestTargetCancel: the server drops the target too (local clear kept)
            if (app.session.online) app.world.net.send('cancelTarget', {});
          }
          return;
        }
        if (e.code === 'Enter') {
          if (app.session.online) { app.ui.chat.open(); e.preventDefault(); }
          return;
        }
        if (e.code === 'KeyF') {
          // loot current target corpse
          if (app.session.online && app.combat.combat.targetId != null) {
            const t = app.world.entities.getEntity(app.combat.combat.targetId);
            if (t && t.dead) app.world.net.send(app.combat.LOOT_OP, { id: app.combat.combat.targetId });
          }
          return;
        }
        if (e.code === 'Backquote') {
          // dev bar toggle — AUTHORED key (no retail binding; F9 is retail slot 9
          // and must reach the shortcut bar above)
          return;
        }
        // OptionWnd Dual-OS shortcut: Shift+Cmd+E (Mac) or Shift+Alt+E (Windows)
        if (e.code === 'KeyE' && e.shiftKey && (e.metaKey || e.altKey)) {
          if (app.ui.optionWnd) app.ui.optionWnd.toggle();
          e.preventDefault();
          return;
        }

        // Mac Native Cmd+ Shortcuts (metaKey) and Retail Alt+ keymap.
        // Dual-OS support: on macOS e.metaKey triggers the windows comfortably.
        if (e.metaKey || e.altKey) {
          switch (e.code) {
            case 'KeyU':
              if (app.ui.questWnd) app.ui.questWnd.toggle();
              break;
            case 'KeyK':
              if (e.metaKey && app.ui.targetAgressionWnd) { app.ui.targetAgressionWnd.toggle(); e.preventDefault(); return; }
              if (app.ui.skillWnd) app.ui.skillWnd.toggle();
              break;
            case 'KeyT': app.sheet.sheetPanel.toggle(); break;               // retail "Character Status" (our CharSheet)
            case 'KeyV': app.ui.inventory.toggle(); break;                // InventoryWnd
            case 'KeyX': if (app.ui.systemMenuWnd) app.ui.systemMenuWnd.toggle(); break;  // SystemMenuWnd
            case 'KeyC': if (app.ui.actionWnd) app.ui.actionWnd.toggle(); break; // ActionWnd
            // ClanWnd: the same 5-reference set puts the clan window on Alt+N / Cmd+N
            case 'KeyJ': if (app.ui.raidBossInfoWnd) app.ui.raidBossInfoWnd.toggle(); break;   // Raid Boss Info
            case 'KeyH': if (app.ui.petitionWnd) app.ui.petitionWnd.toggle(); break;           // GM Petition Support
            case 'KeyS': if (app.ui.sevenSignsWnd) app.ui.sevenSignsWnd.toggle(); break;       // Seven Signs Records
            case 'KeyL': if (app.ui.partyMatchWnd) app.ui.partyMatchWnd.toggle(); break;       // Party Matching
            case 'KeyY': if (app.ui.heroTowerWnd) app.ui.heroTowerWnd.toggle(); break;         // Monument of Heroes
            case 'KeyN': if (app.ui.clanWnd) app.ui.clanWnd.toggle(); break;
            case 'KeyM': if (app.ui.minimapWnd) app.ui.minimapWnd.toggle(); break;
            case 'KeyR': if (app.ui.macroWnd) app.ui.macroWnd.toggle(); break;   // MacroListWnd
            case 'KeyO': if (app.ui.optionWnd) app.ui.optionWnd.toggle(); break; // OptionWnd
            case 'KeyB': if (app.ui.boardWnd) app.ui.boardWnd.toggle(); break;   // Community Board
            case 'KeyP': if (app.ui.petWnd) app.ui.petWnd.toggle(); break;       // Pet / Servitor
            default: return;
          }
          e.preventDefault();
          return;
        }
        // retail Tab also opens the inventory (5 refs); safe here because
        // chat.isTyping returned earlier, so chat focus is untouched
        if (e.code === 'Tab') {
          app.ui.inventory.toggle();
          e.preventDefault();
          return;
        }
        if (/^Digit[0-9]$/.test(e.code)) {
          // AUTHORED convenience alias: Digit1..0 trigger shortcut slots 1..10 —
          // retail itself is F-key only, but browsers eat some F-keys and the
          // old invented hotbar trained this habit (documented in the keymap).
          if (app.ui.shortcutWnd) app.ui.shortcutWnd.triggerF((Number(e.code[5]) + 9) % 10);
          return;
        }
        if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(e.code)) app.world.keys.add(e.code);
      });
      window.addEventListener('keyup', e => app.world.keys.delete(e.code));

      // Q/E giram a câmera em volta do personagem (dono, 2026-12-19): Q no sentido
      // anti-horário, E no horário, vistos de cima. yaw maior = horário na tela
      // (igual a arrastar o mouse para a direita).
      // Velocidade do original: LineagePawn.KayboardRotationRate.Yaw = 10000 unidades
      // de rotator por segundo (LineageWarrior.u; original client Pawn tick :
      // yaw += 10000 x DeltaTime x dir, linear, sem aceleração) = 54,9°/s.
      CAM_KEY_YAW_RATE = 10000 / 65536 * Math.PI * 2;   // 0,9587 rad/s
    },
  };
}
