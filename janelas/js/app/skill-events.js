// skill-events.js — server messages of skills, items used and stance
// Part of the client's glue (see main.js). Owns app.skillEvents: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { onActionRejected } from '../actions.js';
import { skillMeta, skillInfo, itemMeta, itemInfo } from '../gamedata.js';
import { gameSound } from '../gamesound.js';
import { ordinaryPlayerVoiceMeshType } from '../skillsound-binding.js';

export function createSkillEvents(app) {
  // ActionFailed (0x25) carries no reason and cannot cancel a cast. It can
  // reject a movement request while casting continues. A failure correlated with a
  // player-initiated move/attack/cast surfaces ONE honest chat line. The
  // correlation guard matters: an UNSOLICITED actionFailed arrives right
  // after every enterWorld and must stay silent. Wording stays generic on
  // purpose — the op carries no reason.
  //
  // MEASURED 2026-08-08, and it kills the move line entirely: server answers an
  // ACCEPTED move order with ActionFailed too. editor/world/test/verify-move.js
  // drives a real session and logs both directions — every one of the eleven
  // move orders in a run was obeyed (MoveToLocation broadcast, server position
  // travelling toward the ordered point) AND was accompanied by exactly one
  // ActionFailed. So an ActionFailed correlated with a move order carries no
  // information about whether the move was refused, and turning it into
  // "Can't reach that." printed that line on literally every click — which is
  // what the owner's screenshot shows. The move entry is null: the op is still
  // noted (so a stale attack/cast line cannot claim the ActionFailed instead),
  // it simply says nothing.
  const ACTION_FEEDBACK_MS = 1500;   // correlation window after a player op
  const ACTION_FEEDBACK_LINE = {
    move: null,
    attack: 'Cannot see target.',
    cast: 'Casting failed.',
  };
  let lastPlayerAction = null;       // {t, kind} of the last initiated op
  let lastActionFeedbackAt = 0;      // spam guard (WASD streams move orders)
  // server also answers ActionFailed to a skill repeated mid-cast or while running
  // to the target: the cast line waits a moment and our MagicSkillUse cancels it.
  const CAST_FAIL_WAIT_MS = 500;
  let selfCastUntil = 0;
  let castFailTimer = null;

  // Missing/transformed/NPC identities get no voice.
  function skillCasterVoiceIndex(id) {
    const actor = id === app.session.selfId ? app.world.character : app.world.entities.getEntity(id);
    if (!actor || (id !== app.session.selfId && actor.kind !== 'player')) return null;
    return ordinaryPlayerVoiceMeshType(actor.modelId);
  }

  function onChangeWait(msg) {
    app.world.entities.setWaitType(msg.id, msg.waitType);
    if (msg.waitType !== 0 && msg.waitType !== 1) return; // special wait types unported
    if (msg.id === app.session.selfId) {
      const wasSitting = app.session.selfSitting;
      app.combat.setSelfSitting(msg.waitType === 0);
      // anima primeiro: avisos de UI abaixo nunca podem impedir a pose
      if (app.world.character) app.world.character.setWaitType(msg.waitType);
      // o travamento de 2,5 s so comeca nos toques do proprio jogador (toggleSit);
      // o eco do servidor nao o renova
      if (app.session.selfSitting) {
        app.navigation.cancelFineNavigation('sitting');
        app.movement.wasdLeg = null; app.world.character?.clearTarget();
        if (!wasSitting && !app.session.selfStoreOpen) {
          const hint = 'Sentado — toque em Sentar/Levantar para levantar';
          app.ui.chat.addSystem(hint);
        }
      }
    }
  }

  function noteSelfCast(msg) {
    if (msg.casterId !== app.session.selfId || app.combat.skillFx.isShot(msg.skillId)
      || (msg.targetId === app.session.selfId && app.combat.skillFx.isBodyless(msg.skillId, msg.level))) return;
    clearTimeout(castFailTimer);
    selfCastUntil = performance.now() + (msg.hitTime || 0);
  }

  function noteSelfCastCancel(msg) { if (msg.casterId === app.session.selfId) selfCastUntil = 0; }

  function runningToTarget() {
    if (app.world.character?.target) return true;
    const pawn = app.world.character?.targetPawn?.group?.position;
    return !!pawn && Math.hypot(pawn.x - app.world.character.group.position.x,
      pawn.z - app.world.character.group.position.z) > app.world.character.approachDistance;
  }

  function notePlayerAction(kind) {
    lastPlayerAction = { t: performance.now(), kind };
  }

  Object.assign(app.skillEvents, {
    skillCasterVoiceIndex, noteSelfCast, noteSelfCastCancel, notePlayerAction,
  });

  return {
    start() {
      app.world.net.on('actionRejected', () => onActionRejected());
      app.world.net.on('invUpdate', async (msg) => {
        const session = app.session.onlineGeneration;
        await app.ui.inventory.applyUpdate(msg.updated || []);
        if (!app.session.online || session !== app.session.onlineGeneration) return;
        app.ui.shortcutWnd?.refreshItems();
        app.world.mobileControls?.syncSkillWheel();   // quantidade dos itens na roda (pergaminhos)
        app.combat.refreshWeaponGate();
        app.combat.autoShots.evaluate();
        app.combat.refreshPotionMarks();
        if (app.ui.shopWnd) app.ui.shopWnd.onInvUpdate?.();
        if (app.ui.storeWnd) app.ui.storeWnd.onInvUpdate?.();
        if (app.ui.multiSellWnd) app.ui.multiSellWnd.onInvUpdate?.();
        app.ui.marketWnd?.onInvUpdate();
        if (app.ui.warehouseWnd) app.ui.warehouseWnd.onInvUpdate?.();
        app.ui.questWnd?.onInvUpdate();
        app.ui.recipeWnd?.onInvUpdate();
        for (const u of msg.updated || []) {
          if (u.change === 'add' || u.change === 1) {
            itemMeta().then(meta => {
              if (!app.session.online || session !== app.session.onlineGeneration) return;
              app.combat.lootToast(`Looted: ${itemInfo(meta, u.itemId).name}${u.count > 1 ? ' ×' + u.count : ''}`);
            });
          }
        }
      });
      app.world.net.on('skillCast', async (msg) => {
        // Soulshot/spiritshot activation: MagicSkillUse(player, player, shotId, 1,
        // hitTime 0). Flash on the hands + the cast sound; no cast animation, bar or
        // cast state (retail never calls SetMagicInfo for these ids).
        if (app.combat.skillFx.shotFlash(msg)) {
          const shotPos = app.combat.entityHeadPos(msg.casterId);
          if (shotPos) gameSound.shot(msg.skillId, shotPos, msg.level, skillCasterVoiceIndex(msg.casterId));
          return;
        }
        // cast_style 0 (potion, herb, cubic, blessed scroll): a loose effect and its
        // sound. The cast in progress, its bar, the body and the walk go on.
        if (app.combat.skillFx.isBodyless(msg.skillId, msg.level)) {
          app.combat.skillFx.handle(msg).catch(error => console.warn('Skill effect:', error));
          const at = app.combat.skillFx.hasVisual(msg.skillId, msg.level) ? app.combat.entityHeadPos(msg.casterId) : null;
          // the engine reads the level 1 sound row; 2036 has its own row per level
          if (at) gameSound.cast(msg.skillId, at, msg.skillId === 2036 ? msg.level : 1, null);
          if (msg.casterId === app.session.selfId && msg.reuse > 0) app.combat.skillBar.setReuse(msg.skillId, msg.reuse);
          return;
        }
        // Item-triggered spells also arrive here without an outgoing useSkill.
        // Once our cast starts, automatic route probes must not issue a new move.
        if (msg.casterId === app.session.selfId) app.navigation.cancelFineNavigation('server-cast');
        // effects and shot/impact sounds run on SkillFx's clock, the gesture on the body's
        app.combat.skillFx.handle(msg).catch(error => console.warn('Skill effect:', error));
        app.world.entities.skillFlash(msg.casterId, msg);
        const castPos = app.combat.entityHeadPos(msg.casterId);
        if (castPos) gameSound.cast(msg.skillId, castPos, msg.level, skillCasterVoiceIndex(msg.casterId), msg.casterId);
        if (msg.casterId === app.session.selfId) {
          // MagicSkillUse turns the caster toward its target (DesiredRotation)
          if (app.world.character && !app.world.character.dead) app.world.character.faceTarget?.(app.world.entities.getEntity?.(msg.targetId));
          // per-cast reuse: server sends NO SkillCoolTime on cast — the reuse
          // delay rides inside MagicSkillUse itself (ms, gateway M10 bridge)
          if (msg.reuse > 0) app.combat.skillBar.setReuse(msg.skillId, msg.reuse);
          app.combat.skillBar.startCastBar(msg.skillId, msg.level, msg.hitTime, ' ', null);   // on packet time
          const bar = app.combat.skillBar.cast;
          const info = skillInfo(await skillMeta(), msg.skillId, msg.level);
          if (bar && app.combat.skillBar.cast === bar) app.combat.skillBar.labelCast(info.name, info.icon);   // cancelled or replaced meanwhile: nothing
        }
      });
      app.world.net.on('skillLaunch', (msg) => {
        app.world.entities.retireNpcWait(msg.targetId, 'incoming-skill');
        app.combat.skillBar.finishCast(msg.skillId);
        // One packet per target: it only names who the shot reaches (SkillFx clock).
        app.combat.skillFx.handle(msg).catch(error => console.warn('Skill effect:', error));
      });
      // MagicSkillCanceled names the interrupted caster. Remote cancellations
      // retire that actor's work without changing the local player's cast bar.
      app.world.net.on('skillCancel', (msg) => {
        app.combat.skillFx.cancel(msg.casterId);
        gameSound.stopCast(msg.casterId);
        app.world.entities.cancelCast(msg.casterId);
        app.world.entities.getEntity(msg.casterId)?.cancelSkill?.();   // a monster's cast clip
        if (msg.casterId === app.session.selfId) app.combat.skillBar.cancelCast();
      });
      // ExAutoSoulShot — the server confirming a shot toggle. It answers only on
      // success (RequestAutoSoulShot returns silently when the item is missing or
      // the player is dead/trading), so this, not the click, is the truth.
      app.world.net.on('autoShotState', (msg) => {
        if (msg.enabled) app.combat.activeShotItems.add(msg.itemId);
        else app.combat.activeShotItems.delete(msg.itemId);
        app.combat.autoShots.onServerState(msg.itemId, !!msg.enabled);
        app.combat.refreshShotMarks();
        itemMeta().then(meta => {
          app.ui.chat.addSystem(`${itemInfo(meta, msg.itemId).name}: `
            + (msg.enabled ? 'automatic use enabled' : 'automatic use disabled'));
        });
      });
      // Social action broadcast (gateway op socialAction{id, actionId}, decoded
      // from gameclient 0x2d — bridge.js:1398 has been forwarding actionId all
      // along). actionId IS the emote: actionname.dat defines twelve (type 2..13)
      // and each has its own retail clip. This handler used to drop the field on
      // the floor — socialFlash(msg.id) and emote('dance') — so eleven of the
      // twelve danced. Both calls now take the id and resolve it through the
      // model's own PcSocialAnimName table (character.js socialClip).
      app.world.net.on('socialAction', (msg) => {
        // 15/16 are effects, not emotes (level up / noblesse): skills.js socialEffect
        const effectAt = app.combat.skillFx.socialEffect(msg) ? app.combat.skillFx.centreOf(msg.id) : null;
        if (effectAt) gameSound.social(msg.actionId, effectAt);
        app.world.entities.socialFlash(msg.id, msg.actionId);
        // the local player is not in the EntityManager (see entities.skillFlash)
        if (msg.id === app.session.selfId && app.world.character) app.world.character.socialEmote(msg.actionId);
      });
      // ChangeWaitType broadcast (gateway op changeWait{id, waitType}): sit/stand
      // toggle state — waitType 0 = sitting, 1 = standing (server ChangeWaitType).
      app.world.net.on('changeWait', (msg) => {
        // Um erro aqui (ex.: um aviso de UI) não pode deixar o estado de sentar pela metade.
        try { onChangeWait(msg); } catch (err) { console.error('[changeWait]', err); }
      });
      // ChangeMoveType broadcast (walk/run toggle) — authoritative for remotes.
      app.world.net.on('changeMove', (msg) => app.world.entities.setMoveMode(msg.id, msg.running));
      app.world.net.on('actionFailed', () => {
        const now = performance.now();
        if (!lastPlayerAction || now - lastPlayerAction.t > ACTION_FEEDBACK_MS) return;
        const line = ACTION_FEEDBACK_LINE[lastPlayerAction.kind];
        if (line === null) return;       // move: not a refusal, see the table above
        const casting = lastPlayerAction.kind === 'cast';
        if (casting && (now < selfCastUntil || runningToTarget())) return;
        if (now - lastActionFeedbackAt < 2000) return;
        const say = () => { lastActionFeedbackAt = performance.now(); app.ui.chat.addSystem(line || "Can't do that."); };
        if (!casting) { say(); return; }
        clearTimeout(castFailTimer);
        castFailTimer = setTimeout(say, CAST_FAIL_WAIT_MS);
      });
    },
  };
}
