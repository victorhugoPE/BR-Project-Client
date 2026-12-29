// combat-events.js — server messages of combat: target, status, attack, death
// Part of the client's glue (see main.js). Owns app.combatEvents: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { l2ToThree, l2HeadingToThreeYaw } from '../coords.js';
import { createSysMsgFloats } from '../combat-sysmsg-floats.js';
import { npcAttackEffect, adjustAttackerLocation } from '../skills.js';
import { gameSound } from '../gamesound.js';
import { isAttackableNpc } from '../line-of-sight.js';
import { expFraction } from '../ui/statuswnd.js';

export function createCombatEvents(app) {
  // --- M3 combat ops ------------------------------------------------------------
  // Remember our own last skill target so sysMsg damage floats land on it.
  const noteSelfSkillTarget = (msg) => {
    if (app.combat.skillFx.isShot(msg.skillId)) return;   // a shot targets the caster, not a victim
    // a potion mid-cast (cast_style 0 on ourselves) does not move the spell's damage onto us
    if (msg.targetId === app.session.selfId && app.combat.skillFx.isBodyless(msg.skillId, msg.level)) return;
    if (msg.casterId === app.session.selfId && msg.targetId) app.combat.combat.lastSelfSkill = { targetId: msg.targetId, t: performance.now() };
  };
  // Mobile: linha de XP de 0,5 px em toda a borda de baixo da tela (dono, 2026-12-20).
  let mobileXpFill = null;
  // StartRotating / FinishRotating {id, heading, side, speed}: turn the pawn
  // toward the heading through its facing order (desiredYaw, TURN_RATE).
  const rotatePawn = (msg) => {
    if (msg?.heading == null) return;
    const pawn = msg.id === app.session.selfId ? app.world.character : app.world.entities.getEntity(msg.id);
    if (pawn && !pawn.dead) pawn.desiredYaw = l2HeadingToThreeYaw(msg.heading);
  };

  // Ourselves, our pet or our servitor: the target window shows their HP.
  function isOwnPawn(id, e) {
    return app.session.selfId != null && (id === app.session.selfId || id === app.pets.current?.id || e?.ownerId === app.session.selfId || e?.summonerId === app.session.selfId);
  }

  // The target's NpcInfo arrived after target_ok: real name, kind and MP rule.
  function refreshTargetFromEntity(id) {
    const e = app.world.entities.getEntity(id);
    if (!e || !e.name) return;
    const prev = app.combat.combat.targetWnd?.target;
    app.combat.combat.setTarget(id, e.name, { kind: e.kind, level: e.level ?? prev?.level ?? null,
      color: prev?.color ?? null, noMp: e.kind === 'npc' && isAttackableNpc(e), own: isOwnPawn(id, e) });
  }

  function paintMobileXpBar(fraction) {
    if (fraction == null) return;
    if (!mobileXpFill) {
      const bar = document.createElement('div');
      bar.id = 'mobile-xp-bar';
      bar.setAttribute('aria-hidden', 'true');
      mobileXpFill = document.createElement('i');
      bar.appendChild(mobileXpFill);
      document.body.appendChild(bar);
    }
    mobileXpFill.style.width = `${(fraction * 100).toFixed(2)}%`;
  }

  Object.assign(app.combatEvents, {
    isOwnPawn, refreshTargetFromEntity,
  });

  return {
    start() {
      app.world.net.on('skillCast', noteSelfSkillTarget);
      app.world.net.on('skillLaunch', noteSelfSkillTarget);
      app.world.net.on('skillCast', app.skillEvents.noteSelfCast);
      app.world.net.on('skillCancel', app.skillEvents.noteSelfCastCancel);
      app.world.net.on('target_ok', (msg) => {
        const e = app.world.entities.getEntity(msg.id);
        // target_ok.color is the raw server MyTargetSelected color:
        // viewerLevel - targetLevel for attackable targets, 0 otherwise
        // (gateway/README.md). Used directly as the con-color diff.
        const color = typeof msg.color === 'number' ? msg.color
          : (e && e.level != null && app.combat.combat.self ? (app.combat.combat.self.level ?? 1) - e.level : null);
        const derivedLevel = (e && e.level != null) ? e.level
          : (app.combat.combat.self?.level != null && typeof color === 'number' ? Math.max(1, app.combat.combat.self.level - color) : null);
        app.combat.combat.setTarget(msg.id, (e && e.name) || (msg.id === app.session.selfId && app.session.selfName) || `#${msg.id}`,
          // Unknown object: only server-side targeting (the server autofarm, on
          // monsters) reaches one; the gateway asks RequestReload and addNpc then
          // refreshes the window (refreshTargetFromEntity).
          { kind: e ? e.kind : 'npc', level: derivedLevel, color, noMp: e ? (e.kind === 'npc' && isAttackableNpc(e)) : msg.id !== app.session.selfId, own: isOwnPawn(msg.id, e) });
      });
      app.world.net.on('target_lost', () => {
        app.combat.combat.clearTarget();
      });
      app.world.net.on('status', (msg) => {
        app.combat.combat.updateStatus(msg.id, msg.hp, msg.maxHp, msg.mp, msg.maxMp);
        if (msg.id === app.session.selfId) app.ui.recipeWnd?.updateMp(msg);
      });
      app.world.net.on('selfStatus', (msg) => {
        app.combat.combat.updateSelf(msg);
        app.combat.tickAutoPotions();
        if (app.ui.statusWnd) app.ui.statusWnd.update({ ...msg, name: app.session.selfName });
        // barra de EXP verde sob os atalhos (desktop): mesmo cálculo da StatusWnd
        if (msg.exp != null && app.ui.shortcutWnd) {
          app.ui.shortcutWnd.setExp(expFraction(msg.exp, msg.level ?? app.ui.statusWnd?.level));
        }
        if (msg.exp != null && app.assets.MOBILE_CLIENT) paintMobileXpBar(expFraction(msg.exp, msg.level ?? app.ui.statusWnd?.level));
        app.ui.recipeWnd?.updateMp(msg);
      });
      app.world.net.on('attack', (msg) => {
        // Whoever attacks us stays visible to line-of-sight hiding for a while, even a
        // stationary archer/mage behind cover (line-of-sight.js isEngagedWith).
        if (msg.targetId === app.session.selfId && msg.id !== app.session.selfId) {
          const ATTACKER_ENGAGED_MS = 10000;
          const attacker = app.world.entities.getEntity?.(msg.id);
          if (attacker && typeof performance !== 'undefined') {
            attacker._engagedUntil = performance.now() + ATTACKER_ENGAGED_MS;
          }
        }
        // OnAttack -> AdjustPawnLocation(attacker, x, y, z) before the swing (remote
        // attackers only; a gross error > 2 m snaps, the movement code owns the rest)
        if (msg.id !== app.session.selfId) {
          const mover = app.world.entities.getEntity(msg.id);
          if (adjustAttackerLocation(mover, msg, (x, y, z) => l2ToThree(x, y, z),
            (x, z, y) => app.world.heightRouter.heightAtWorld(x, z, y))) app.world.entities.noteSnap?.(mover);
          else app.world.entities.glideTo?.(msg.id, msg, app.world.heightRouter);
        }
        // ONE swing per Attack packet (its first hit; a dual's 2nd op must not
        // restart it), scaled so the clip's AttackShot contact lands at hitDelay —
        // the same moment the float, impact and sound below fire. Retail
        // fires them all on that notify (UAnimNotify_AttackShot -> Action_Attack).
        const swing = { hitDelay: msg.hitDelay, attackType: msg.attackType };
        const firstHit = !(msg.hitIndex > 0);
        if (firstHit) app.world.entities.attackFlash(msg.id, msg.targetId, swing);
        if (firstHit && msg.id === app.session.selfId && app.world.character && !app.world.character.dead) {
          // OnAttack turns the attacker toward its victim (DesiredRotation), standing too
          app.world.character.attackSwing(app.world.entities.getEntity?.(msg.targetId), swing);
        }
        app.world.entities.retireNpcWait(msg.targetId, 'incoming-attack');
        app.world.entities.hitReaction?.(msg, app.session.selfId, app.world.character);   // trunk bends at contact
        // tell the SystemMessage float machine which SM 35/36 this blow already owes
        (app.combat.combat.sysFloats ??= createSysMsgFloats()).onAttack({
          attackerIsSelf: msg.id === app.session.selfId,
          targetIsSelf: msg.targetId === app.session.selfId,
          miss: !!msg.miss,
          hitDelayMs: msg.hitDelay > 0 ? msg.hitDelay : 0,
        });
        // damage float over the victim (self included: the op carries targetId)
        const pos = app.combat.entityHeadPos(msg.targetId);
        // Blows on us use the "received" style, drawn here at hitDelay. The
        // matching SM 36 (damage received) does arrive too, and sysFloats swallows
        // it (owed by onAttack targetIsSelf above): exactly one 'recv' float per hit.
        if (pos) app.combat.combat.damage(pos, msg.targetId === app.session.selfId && !msg.miss ? { ...msg, kind: 'recv' } : msg);
        // the blow, at hitDelay and never on a miss: impact on the victim + its
        // cry, the attacker's weapon landing (npcgrp attack_sound / our weapon)
        if (pos) gameSound.attack(msg, pos, app.session.selfId);
        // the blow's visual: the attacker's npcgrp attack_effect on the victim's
        // centre at hitDelay; a bow blow flies LineageEffect.NArrow there instead
        const hitAttacker = msg.id === app.session.selfId ? null : app.world.entities.getEntity(msg.id);
        app.combat.skillFx.attackHit(msg, {
          effect: hitAttacker?.kind === 'npc' && hitAttacker.npcId != null ? npcAttackEffect(hitAttacker.npcId) : null,
          bow: msg.attackType === 'BOW',
        });
        // soulshot: the SS bit rides the blow (Attack.HITFLAG_SS). The activation
        // itself arrives earlier as MagicSkillUse(player, player, shotId) (see the
        // 'skillCast' handler: hand flash); this is the victim-side hit effect.
        if (msg.soulshot) {
          // retail APawn::AttackedNotify: e_u028_c on the victim, facing the
          // attacker, when the blow lands (same class for every ssGrade)
          app.combat.skillFx.soulshotHit(msg);
        }
        if (msg.targetId === app.session.selfId && app.world.character) {
          const attacker = app.world.entities.getEntity(msg.id);
          if (attacker) app.ui.targetAgressionWnd?.addAggressor({ id: msg.id, name: attacker.name, level: attacker.level, kind: attacker.kind });
        }
      });
      // SetupGauge: the server's own bar for this player (cast / breath / feed).
      app.world.net.on('gauge', (msg) => {
        app.combat.skillBar.startGauge(msg);
      });
      app.world.net.on('startRotating', rotatePawn);
      app.world.net.on('finishRotating', rotatePawn);
      // TargetSelected {id, targetId, x, y, z}: another pawn's target. No UI shows
      // it yet, so it is kept on the entity.
      app.world.net.on('targetSelected', (msg) => {
        const pawn = app.world.entities.getEntity(msg.id);
        if (pawn) pawn.selectedTargetId = msg.targetId ?? null;
      });
      app.world.net.on('die', (msg) => {
        const deathPos = app.combat.entityHeadPos(msg.id);
        if (deathPos) gameSound.die(msg.id, deathPos);   // before the entity is torn down
        app.combat.skillFx.cancel(msg.id);                          // a dead caster releases nothing
        app.world.entities.die(msg.id, msg);
        app.combat.combat.markDead(msg.id);
        if (msg.id === app.session.selfId && app.world.character) {
          app.navigation.cancelFineNavigation('death');
          // a corpse keeps no walk order: a leftover click target would make
          // Character.update's moving branch override the death clip every frame
          // (and the model would keep sliding while dead)
          app.world.character.clearTarget();
          app.navigation.moveQueue.length = 0;
          app.movement.pendingGoal = null;
          app.movement.wasdLeg = null;
        }
      });
      app.world.net.on('revive', (msg) => {
        app.world.entities.revive(msg.id);
        app.combat.combat.markRevived(msg.id);
        if (msg.id === app.session.selfId && app.world.character) {
          app.navigation.cancelFineNavigation('revive');
          // self respawn: clear the death overlay NOW (the selfStatus hp>0 right
          // behind confirms it) and free the model — the respawn teleport arrives
          // as a regular move op, and a leftover walk target would adopt it as a
          // walk order instead of snapping to the new position
          document.getElementById('death-overlay').classList.remove('visible');
          app.world.character.clearTarget();
          app.navigation.moveQueue.length = 0;
          app.movement.pendingGoal = null;
          app.movement.wasdLeg = null;
        }
      });

      app.shell.onlineToggle.addEventListener('change', () => app.connection.setOnline(app.shell.onlineToggle.checked));
    },
  };
}
