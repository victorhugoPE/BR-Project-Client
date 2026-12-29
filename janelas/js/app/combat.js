// combat.js — combat feedback, automatic shots and potions, sitting, target choice, skills
// Part of the client's glue (see main.js). Owns app.combat: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { modificadoresDaMagia } from '../ponte/forcar.js';
import * as THREE from 'three';
import { installCameraInspection } from '../camera-inspection.js';
import { threeToL2 } from '../coords.js';
import { nearestTapTarget } from '../tap-assist.js';
import { CombatUI, bindProjection, installCombatFeedback } from '../combat.js';
import { SkillBar, SkillFx, SkillClass } from '../skills.js';
import { itemMeta, sysMsgMeta, skillAnimInfo, skillAnimLoaded, shotMeta } from '../gamedata.js';
import { AutoShots } from '../auto-shots.js';
import { AutoPotions } from '../auto-potions.js';
import { isBeneficialAnim } from '../skillfx_anim.js';
import { audio } from '../audio.js';
import { setAbnormalEffectPlayer } from '../abnormalvfx.js';
import { gameSound } from '../gamesound.js';
import { isAttackableNpc } from '../line-of-sight.js';
import { WeaponGate } from '../weapongate.js';

export function createCombat(app) {
  let combat;
  let cameraInspection;
  let combatFeedback;

  // head position (for HP bars / damage floats) of an entity, or null
  const _headPos = new THREE.Vector3();
  // Shots the server has confirmed as automatic, by ITEM id. The shortcut bar
  // marks by inventory objectId, so the mapping is recomputed rather than stored:
  // a stack can be split or consumed and its object ids change under us.
  // Last right-hand item id seen on a charSheet. null until the first one, so
  // logging in wearing a sword does not play an equip sound for gear you were
  // already holding.
  app.combat.lastRhand = null;
  // scratch for the drop sound's world position (audio.playAt snapshots it)
  const activeShotItems = new Set();
  let autoShots;
  // Auto-poção de HP/MP/CP pela porcentagem escolhida (js/auto-potions.js).
  // Só roda com um personagem no mundo (autoPotionsLive), nunca com o status
  // velho de uma sessão anterior.
  app.combat.autoPotionsLive = false;
  const AUTO_POTION_TICK_MS = 500;
  const AUTO_POTION_LABEL = { hp: 'HP', mp: 'MP', cp: 'CP' };
  let autoPotions;

  // Sentar/Levantar (acao 0). O servidor leva ~2,5 s na transicao (tarefa de
  // sentar/levantar do servidor): toques repetidos nesse intervalo seriam
  // alternancias inesperadas, entao sao ignorados.
  const SIT_TRANSITION_MS = 2500;
  let selfSitBusyUntil = 0;
  let lastSitHintAt = 0;

  // Toque assistido (celular): folga em volta de monstros, NPCs e jogadores, como
  // a roda de skills aceita toque um pouco fora do botao (tap-assist.js).
  const _tapV = new THREE.Vector3();

  // Next Target (DoAction 4, nwindow (200, alvo) -> GetNextEnemy):
  // entre as criaturas NPC vivas e atacaveis dentro do raio, o mais perto que
  // esteja mais longe que o alvo atual; no fim da lista volta ao mais perto.
  // So seleciona. O original usa raio 200 (GetNextEnemy(200), unidades L2 3D),
  // mas com isso quase nunca havia um segundo monstro no raio e o botao "nao
  // trocava" (dono, 2026-12-12). AUTHORED: raio 900, o ciclo parte do alvo
  // atual (nao de uma memoria que envelhece quando o jogador clica em outro).
  const NEXT_TARGET_RADIUS = 900;   // unidades L2 (original: 200)

  // Retail Pick Up (DoAction 5, nwindow): o drop mais próximo a até
  // 200 unidades recebe Action — o servidor anda até ele e o pega.
  const PICKUP_RANGE = 200;

  // --- M4 skills & items ---------------------------------------------------------

  // loot UX: clicking a corpse sends Action (the `target` op) — in L2,
  // Action on a corpse/drop walks there and picks it up. No separate op
  // exists in the bridge contract (confirmed in gateway/src/bridge.js).
  const LOOT_OP = 'target';
  let skillFx;
  let weaponGate;
  let skillBar;

  function refreshShotMarks() {
    if (!app.ui.shortcutWnd) return;
    const oids = new Set();
    for (const itemId of activeShotItems) {
      for (const oid of app.ui.inventory.objectIdsForItem(itemId)) oids.add(oid);
    }
    app.ui.shortcutWnd.setActiveShots(oids);
  }

  function refreshPotionMarks() {
    app.ui.shortcutWnd?.setActivePotions(app.combat.autoPotionsLive ? autoPotions.activeItemIds() : new Set());
    if (app.ui.autoPotionWnd?.visible) app.ui.autoPotionWnd.render();
  }

  function tickAutoPotions() {
    if (app.session.online && app.combat.autoPotionsLive) autoPotions.tick();
  }

  function entityHeadPos(id) {
    // the local player is not in the EntityManager (main.js keeps it as a
    // separate Character) — resolve self the same way skills.js entityPos does
    if (id === app.session.selfId && app.world.character) {
      _headPos.copy(app.world.character.group.position);
      _headPos.y += (app.world.character.heightM || 1.75) * 1.1;
      return _headPos;
    }
    const e = app.world.entities.getEntity(id);
    if (!e) return null;
    _headPos.copy(e.group.position);
    _headPos.y += (e.heightM || 1.75) * 1.1;
    return _headPos;
  }

  function clickEntity(id) {
    const e = app.world.entities.getEntity(id);
    if (!e) return;
    // ground drop: a single click walks there and picks it up (Action on a
    // drop — the bridge routes target{id} to pickup server-side)
    if (e.kind === 'drop') {
      if (app.session.online) app.world.net.send(LOOT_OP, { id });
      return;
    }
    if (e.dead) {
      // M4 loot UX: click a corpse -> loot op (F key does the same)
      if (app.session.online) app.world.net.send(LOOT_OP, { id });
      return;
    }
    if (combat.targetId === id) {
      // already targeted: second click interacts — attackable targets keep
      // the combat path; non-attackable NPCs (server type != Monster, from
      // the server XMLs via /gamedata/npcgrp.json) open the dialog instead
      if (!app.session.online) return;
      if (e.kind === 'npc') {
        // atacável (flag NpcInfo, senão npcType Monster) ataca; o resto fala
        if (!isAttackableNpc(e)) {
          app.world.net.send('talk', { id });
        } else {
          app.skillEvents.notePlayerAction('attack');
          app.world.net.send('attack', { id });
        }
      } else if (e.kind === 'player') {
        // M13: a second click on a player sends Action (the talk op) — server
        // Player.onAction opens the private store when the target runs one
        // (playerStore arrives), follows otherwise. Retail never attacks a
        // player without ctrl; 'attack' stays for monsters/NPCs.
        app.world.net.send('talk', { id });
      } else {
        app.skillEvents.notePlayerAction('attack');
        app.world.net.send('attack', { id });
      }
    } else {
      combat.setTarget(id, e.name || `#${id}`,
        { kind: e.kind, level: e.level ?? null, color: e.kind === 'npc' && e.level != null && combat.self
          ? (combat.self.level ?? 1) - e.level : null,
          noMp: e.kind === 'npc' && isAttackableNpc(e), own: app.combatEvents.isOwnPawn(id, e) });
      if (app.session.online) app.world.net.send('target', { id });
    }
  }

  function toggleSit() {
    if (!app.session.online || !app.world.character || app.world.character.dead) return false;
    const now = performance.now();
    if (now < selfSitBusyUntil) return false;
    selfSitBusyUntil = now + SIT_TRANSITION_MS;
    app.playerState.beforeSit();
    app.world.net.send('action', { actionId: 0 });
    return true;
  }

  // Entrada de movimento (manche, WASD, toque no chao) enquanto sentado:
  // levanta uma vez em vez de ignorar em silencio. Loja privada nao levanta.
  function requestStandUp() {
    if (!app.session.selfSitting || app.session.selfStoreOpen) return false;
    return toggleSit();
  }

  // Toque no chao sentado: so avisa (retail nao levanta sozinho); o manche/WASD
  // e que levantam.
  function hintSittingOnce() {
    sittingBlocksCast();
  }

  function setSelfSitting(on) {
    app.session.selfSitting = on;
    app.ui.actionWnd?.setSitting(on);
    app.ui.shortcutWnd?.setSitting(on);
  }

  // Habilidade enquanto sentado: o servidor so responde ActionFailed.
  function sittingBlocksCast() {
    if (!app.session.selfSitting) return false;
    const now = performance.now();
    if (now - lastSitHintAt > 1500) { lastSitHintAt = now; app.ui.chat.addSystem('Você está sentado.'); }
    return true;
  }

  function tapScreenPoint(pos, up) {
    _tapV.copy(pos);
    _tapV.y += up;
    _tapV.project(app.view.camera);
    if (_tapV.z < -1 || _tapV.z > 1) return null;   // atras da camera / fora do alcance
    // mesma convenção do clique (pointerup): a imagem é espelhada em X
    return { x: (1 - _tapV.x) * 0.5 * app.shell.canvas.clientWidth, y: (1 - _tapV.y) * 0.5 * app.shell.canvas.clientHeight };
  }

  function tapAssistTarget(clientX, clientY) {
    const bodies = [];
    for (const en of app.world.entities.entities.values()) {
      if ((en.kind !== 'npc' && en.kind !== 'player') || en.dead || en._losHidden || !en.group?.visible) continue;
      const feet = tapScreenPoint(en.group.position, 0);
      const head = tapScreenPoint(en.group.position, (en.collisionHeight || 20) * 2 * 0.01);
      if (feet && head) bodies.push({ id: en.id, attackable: en.kind === 'npc' && isAttackableNpc(en), feet, head });
    }
    return nearestTapTarget(clientX, clientY, bodies);
  }

  function selectNextTarget() {
    if (!app.world.character) return;
    const me = threeToL2(app.world.character.group.position);
    const near = [];
    for (const e of app.world.entities.all()) {
      if (e.kind !== 'npc' || e.dead || !isAttackableNpc(e) || !e.group) continue;
      const p = threeToL2(e.group.position);
      const d = Math.hypot(p.x - me.x, p.y - me.y, p.z - me.z);
      if (d < NEXT_TARGET_RADIUS) near.push({ id: e.id, d });
    }
    near.sort((a, b) => a.d - b.d);
    const cur = near.find(n => n.id === combat.targetId);
    const others = near.filter(n => n.id !== combat.targetId);
    if (!others.length) {
      app.ui.chat.addSystem(cur ? 'Nenhum outro alvo por perto.' : 'Nenhum alvo por perto.');
      return;
    }
    const chosen = (cur && others.find(n => n.d > cur.d)) || others[0];
    // so seleciona: um clique no alvo ja marcado atacaria/falaria
    clickEntity(chosen.id);
  }

  function pickUpNearest() {
    if (!app.session.online || !app.world.character) return;
    const me = threeToL2(app.world.character.group.position);
    let best = null, bestD = PICKUP_RANGE;
    for (const e of app.world.entities.all()) {
      if (e.kind !== 'drop') continue;
      const p = threeToL2(e.group.position);
      const d = Math.hypot(p.x - me.x, p.y - me.y);
      if (d <= bestD) { best = e; bestD = d; }
    }
    if (best) app.world.net.send(LOOT_OP, { id: best.id });
  }

  // Retail Assist (DoAction 6, nwindow): seleciona o alvo do alvo.
  function assistTarget() {
    const t = combat.targetId != null ? app.world.entities.getEntity(combat.targetId) : null;
    const tid = t?.selectedTargetId;
    if (tid == null || tid === app.session.selfId || tid === combat.targetId || !app.world.entities.getEntity(tid)) return;
    clickEntity(tid);
  }

  // Jogador selecionado (nome), para as ações por nome: troca, convite, expulsar.
  function targetedPlayerName() {
    const t = combat.target;
    const e = t && t.id !== app.session.selfId ? app.world.entities.getEntity(t.id) : null;
    return e && e.kind === 'player' && t.name ? t.name : null;
  }

  function localSysMsg(id, fallback) {
    sysMsgMeta().then(meta => {
      const m = meta && meta[String(id)];
      const text = m?.text || fallback;
      if (text) app.ui.chat.addSystem(text);
    });
  }

  function refreshWeaponGate() {
    if (!app.ui.inventory) return;
    weaponGate.update([...app.ui.inventory.items.values()]);
    if (app.ui.skillWnd) app.ui.skillWnd.setWeaponGate(weaponGate);
    if (app.ui.shortcutWnd) app.ui.shortcutWnd.setWeaponGate(weaponGate);
  }

  // loot toasts (kept from the retired panel): shown on invUpdate 'add'
  function lootToast(text) {
    const host = document.getElementById('loot-toasts');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'loot-toast';
    el.textContent = text;
    host.appendChild(el);
    setTimeout(() => el.classList.add('show'), 16);
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 400); }, 2600);
  }

  Object.assign(app.combat, {
    activeShotItems, refreshShotMarks, AUTO_POTION_LABEL, refreshPotionMarks, tickAutoPotions,
    entityHeadPos, clickEntity, toggleSit, requestStandUp, hintSittingOnce, setSelfSitting,
    tapAssistTarget, selectNextTarget, pickUpNearest, assistTarget, localSysMsg, LOOT_OP,
    refreshWeaponGate, lootToast,
  });

  return {
    start() {
      // --- M3 combat ---------------------------------------------------------------

      combat = app.combat.combat = new CombatUI();
      cameraInspection = app.combat.cameraInspection = installCameraInspection(location.search, () => ({
        character: app.world.character, target: app.world.entities.getEntity(combat.targetId), online: app.session.online, tile: app.world.currentTile,
        followCameraActive: !!(app.world.character && app.world.terrain && !(app.shell.inspectionCameraPose && !app.session.online)),
      }));
      if (cameraInspection) app.view.followCam.onFrame = sample => cameraInspection.capture(sample);
      bindProjection(app.view.camera, app.shell.canvas);
      // GHOST NPC fix, client half — the four combat ops the gateway used to drop
      // (moveToPawn / target_lost / autoAttack / stopMove). All the logic lives in
      // js/combat.js; this is only the wire. See installCombatFeedback's comment for
      // the measurement that motivated it.
      combatFeedback = app.combat.combatFeedback = installCombatFeedback(app.world.net, {
        combat, entities: app.world.entities, character: () => app.world.character, selfId: () => app.session.selfId,
        onSelfMoveToPawn: (msg, pawnKnown = true) => {
          cameraInspection?.record('moveToPawn', { id: msg.id, targetId: msg.targetId,
            distance: msg.distance, origin: [msg.x, msg.y, msg.z] });
          // an unknown pawn cannot be followed: keep walking instead of stopping in the wrong place
          if (pawnKnown) app.navigation.cancelFineNavigation('server-pursuit');
          else app.navigation.snapSelfIfFar(msg);
          app.navigation.rememberServerPosition(msg);
        },
        onSelfStopMove: msg => {
          cameraInspection?.record('stopMove', { id: msg.id, origin: [msg.x, msg.y, msg.z] });
          app.navigation.applySelfStopMove(msg);
        },
      });
      // Liga sozinho o soulshot/spiritshot do grade da arma (js/auto-shots.js).
      autoShots = app.combat.autoShots = new AutoShots({
        send: (itemId, enable) => { if (app.session.online) app.world.net.send('autoShot', { itemId, enable }); },
        getActive: () => activeShotItems,
        getItems: () => (app.ui.inventory ? [...app.ui.inventory.items.values()] : []),
        loadShots: shotMeta,
        loadItemMeta: itemMeta,
      });
      autoPotions = app.combat.autoPotions = new AutoPotions({
        send: (objectId) => { if (app.session.online && app.combat.autoPotionsLive) app.world.net.send('useItem', { objectId }); },
        getItems: () => (app.ui.inventory ? [...app.ui.inventory.items.values()] : []),
        getStats: () => combat?.self,
      });
      // HoT acabou, reuse venceu e o HP não mudou: sem StatusUpdate novo, então
      // também confere num relógio.
      setInterval(tickAutoPotions, AUTO_POTION_TICK_MS);

      document.getElementById('respawn-btn').addEventListener('click', () => {
        // respawn{} -> RequestRestartPoint(to village). The gateway guards the
        // dead state server-side and answers with revive + selfStatus + a
        // teleport-style move op (handled in the revive/move handlers below).
        if (app.session.online) app.world.net.send('respawn', document.getElementById('respawn-btn').dataset.tipo ? { type: 0 } : {});
      });

      skillFx = app.combat.skillFx = new SkillFx(app.view.scene, {
        getEntity: id => id === app.session.selfId ? app.world.character : app.world.entities.getEntity(id),
        // one shot sound per cast, at the release (not per MagicSkillLaunched)
        onShotSound: ({ skillId, level, casterId }) => {
          const p = entityHeadPos(casterId);
          if (p) gameSound.shot(skillId, p, level, app.skillEvents.skillCasterVoiceIndex(casterId));
        },
        onImpactSound: (skillId, level, pos) => gameSound.impact(skillId, pos, level),
      });
      app.world.entities.setEffectPlayer((name, opts) => skillFx.vfx.playEffectClass(name, opts));
      setAbnormalEffectPlayer({
        playEffectClass: (name, opts) => skillFx.vfx.playEffectClass(name, opts),
        playSound: (ref, pos) => audio.playAt(ref, pos),
      });
      // Weapon-dependent skill gating (server weaponsAllowed; js/weapongate.js):
      // grays + blocks skills whose weapon condition doesn't match the equipped
      // weapon, refreshed from every itemList/invUpdate (weapon swap re-enables
      // instantly) and consulted again at cast time.
      weaponGate = app.combat.weaponGate = new WeaponGate();
      skillBar = app.combat.skillBar = new SkillBar(
        document.getElementById('skill-bar'),
        document.getElementById('cast-bar'),
        document.getElementById('cast-fill'),
        document.getElementById('cast-name'),
        document.getElementById('cast-icon'),
        document.getElementById('cast-level'),
        {
          onCast: (skillId) => {
            if (!app.session.online) return false;
            if (sittingBlocksCast()) return false;
            // weapon condition mismatch: send nothing (retail behavior — the
            // server would answer ActionFailed + sysMsg 113 S1_CANNOT_BE_USED)
            if (weaponGate.loaded && !weaponGate.allows(skillId)) return false;
            // server target routing (skillweapons.json targets): SELF skills cast on
            // the caster even while a mob is targeted — no targetId is sent, so
            // the bridge never re-targets for them
            // Target routing. skillclass.json (tools/dat/export_skillclass.py) is
            // the decoded source; weaponGate's `targets` map is the same server
            // column and stays as the fallback while skillclass is still loading.
            const cls = SkillClass.get(skillId);
            const tgtType = (cls && cls.t)
              || (weaponGate.loaded ? weaponGate.targetType(skillId) : null);
            if (tgtType === 'GROUND') { app.playerState.aimGround(skillId); return true; }
            const selfTarget = tgtType === 'SELF';
            let targetId = !selfTarget && combat.targetId != null ? combat.targetId : null;
            // Retail auto-targets SELF when a beneficial ONE-target skill is cast
            // with nothing targeted — without it server answers a bare actionFailed
            // (no sysMsg), which reads as "skills don't cast".
            //
            // "Beneficial" is now the SERVER'S OWN FLAG — L2Skill.isOffensive(),
            // which is the exact boolean TargetOne.meetCastConditions branches on
            // to decide whether a target is legal. It replaces
            // skillfx_anim.isBeneficialAnim(anim === 'D' || 'A'), a proxy read off
            // the skillgrp animation letter. The proxy's correlation was real but
            // it was a proxy: of the 230 ONE-target skills server marks
            // non-offensive it recognised only 50, missing 180 — including
            // Battle Heal (1015, anim 'j') and Recharge (1013, anim 'G'), the two
            // most-cast single-target support skills in the game. It produced no
            // false positives (0 offensive ONE-target skills carry D or A), so the
            // decoded flag is a strict superset.
            if (targetId == null && app.session.selfId != null && tgtType === 'ONE') {
              const beneficial = cls ? !cls.off : (() => {
                const meta = skillAnimLoaded();
                const entry = meta && skillAnimInfo(meta, skillId,
                  (skillBar.skills.get(skillId) || {}).level || 1);
                return !!(entry && isBeneficialAnim(entry.anim));
              })();
              if (beneficial) targetId = app.session.selfId;
            }
            app.skillEvents.notePlayerAction('cast');
            app.world.net.send('useSkill', {
              skillId,
              ...(targetId != null ? { targetId } : {}),
              ...modificadoresDaMagia(),
            });
          },
        },
      );
    },
  };
}
