// M3 combat UI: target frame (top-center), floating damage numbers,
// overhead HP bars for engaged entities, self status bar (bottom),
// death overlay. Pure DOM overlays; world positions are projected to
// screen each frame via the shared camera.

import * as THREE from 'three';
import { l2ToThree } from './coords.js';
import { viewSize } from './view-size.js';

// Authored UI constants with NO retail or server source — neither server nor any
// decoded client table carries them. Left as they were rather than tuned by
// feel; see the report's open questions for what evidence would settle them.
const HP_BAR_TTL = 8;           // s an engaged entity keeps its overhead bar
// Floating numbers: Silent Dark's DamageLiteAni ("Classic"), read from its interface.u.
const FLOAT_TTL_MS = 1100;      // ms until it has faded out (matches the CSS animations)
const MAX_FLOATS = 29;          // its pool of text boxes; with all of them busy a new number is dropped
const SCATTER_MIN = -50, SCATTER_RANGE = 90;   // px, -50 + Rand(90) on each axis
const FLOAT_WORDS = { miss: 'Miss', resist: 'Resist', block: 'Block' };
const CRITICAL_KINDS = new Set(['crit', 'mcrit', 'rcrit']);
// EXP/SP are ours (Silent Dark shows none): lines stacked over the head, no scatter,
// starting above the area where a blow we take can appear.
const GAIN_KINDS = new Set(['exp', 'sp']);
const GAIN_BASE_PX = 72, GAIN_ROW_PX = 24, GAIN_ROWS = 8, GAIN_STACK_MS = 400;

export class CombatUI {
  constructor() {
    this.target = null;         // {id, name, hp, maxHp, dead}
    this.hp = new Map();        // entity id -> {hp, maxHp, dead, lastHit}
    this.self = null;           // last selfStatus
    this.floats = [];           // active damage floats {el, world, t}
    this.bars = new Map();      // entity id -> {el, fill, world:Vector3}
    this.targetId = null;

    this.el = {
      overlays: document.getElementById('overlays'),
      floats: document.getElementById('damage-floats'),
      deathOverlay: document.getElementById('death-overlay'),
    };
    this._v = new THREE.Vector3();
    // The retail TargetStatusWnd drives the target display (assigned in
    // boot); falls back to no-op when unavailable.
    this.targetWnd = null;
    this.enabledFloats = true;
    this.disableMobCancelTarget = true;
  }

  // -- targeting ---------------------------------------------------------

  setTarget(id, name, opts = {}) {
    const oldId = this.targetId;
    if (oldId && oldId !== id) this._removeBar(oldId);
    this.targetId = id;
    const curHp = this.hp.get(id);
    const hp = curHp || { hp: opts.hp ?? 100, maxHp: opts.maxHp ?? 100, dead: false, lastHit: performance.now() / 1000 };
    if (!curHp) this.hp.set(id, hp);
    this.target = { id, name, hp: hp.hp, maxHp: hp.maxHp, dead: !!hp.dead };
    // No overhead HP bar any more (owner, 2026-12-16): the target window shows HP.
    if (this.targetWnd) {
      this.targetWnd.setTarget(id, name, opts);
      // Reseleção: o servidor só reenvia StatusUpdate quando o HP muda, então
      // repinta o último HP/MP conhecido (nunca um valor inventado).
      if (curHp && curHp.maxHp > 0) {
        this.targetWnd.updateStatus(curHp.dead ? 0 : curHp.hp, curHp.maxHp,
          curHp.dead ? 0 : (curHp.mp ?? 0), curHp.maxMp ?? 0);
      }
    }
  }

  setTargetColor(diff) {
    if (this.targetWnd) this.targetWnd.setColor(diff);
  }

  clearTarget() {
    if (this.targetId) this._removeBar(this.targetId);
    this.targetId = null;
    this.target = null;
    if (this.targetWnd) this.targetWnd.hide();
  }

  // -- status ops --------------------------------------------------------

  updateStatus(id, hp, maxHp, mp, maxMp) {
    const cur = this.hp.get(id) || {};
    this.hp.set(id, { ...cur, hp, maxHp, mp, maxMp, lastHit: performance.now() / 1000 });
    if (this.targetId === id && this.target) {
      this.target.hp = hp; this.target.maxHp = maxHp;
      if (this.targetWnd) this.targetWnd.updateStatus(hp, maxHp, mp, maxMp);
    }
  }

  // Phase C.1: the player status readout moved to the retail StatusWnd
  // (js/ui/statuswnd.js). CombatUI keeps the authoritative `self` payload and
  // owns the death overlay; rendering is the window's job. main.js forwards
  // the same payload to it.
  updateSelf(s) {
    this.self = s;
    if ((s.hp ?? 1) <= 0) this.showDeathOverlay();
    else this.el.deathOverlay.classList.remove('visible');
  }

  // -- combat events ------------------------------------------------------

  // A blow. `msg` is the gateway's attack op.
  //
  // TIMING: server broadcasts ONE Attack packet at the START of a swing carrying
  // every hit's damage, and applies those hits later — CreatureAttack schedules
  // them at timeAtk/2 for a melee weapon, timeAtk for a bow, timeAtk/4 and
  // timeAtk/2 for the two halves of a dual wield (timeAtk =
  // Formulas.calculateTimeBetweenAttacks = max(100, 500000/pAtkSpd)). The
  // target's HP, its StatusUpdate, and the "you hit for N" system message all
  // move at that later moment. Drawing the number the instant the packet
  // arrives put it a whole half-swing before the health bar moved, and made a
  // dual wield's two numbers land on top of each other instead of one after the
  // other. `hitDelay` is that offset, computed by the bridge from the packet's
  // own attacker (gateway/src/bridge.js hitDelays); null when the attacker was
  // never described to us, and then the blow shows immediately as before.
  damage(worldPos, msg = {}) {
    if (this.enabledFloats === false) return;
    const delay = msg.hitDelay > 0 ? msg.hitDelay : 0;
    const at = worldPos.clone();
    if (!delay) { this._spawnFloat(at, msg); return; }
    setTimeout(() => this._spawnFloat(at, msg), delay);
  }

  /** EXP/SP lines over the player: gains = gainFloats(...) of combat-sysmsg-floats.js. */
  gain(worldPos, gains) {
    if (this.enabledFloats === false) return;
    for (const { kind, value } of gains) this._spawnFloat(worldPos.clone(), { damage: value, kind });
  }

  // The `shield` flag deliberately gets no extra visual here: servidor's own
  // feedback for a successful block is SystemMessage 111
  // (SHIELD_DEFENCE_SUCCESSFULL, Formulas.calcShldUse), sent to the defender
  // and already rendered by the chat window, and a PERFECT block arrives as
  // damage 0. Anything else would be an invented effect.
  // kind: 'hit' | 'crit' | 'mcrit' | 'recv' | 'miss' | 'resist' | 'block' | 'exp' | 'sp'
  // (from SystemMessages); without it, the attack op's flags decide: miss, else
  // crit, else hit. A 'recv' blow with the critical flag becomes 'rcrit'.
  _spawnFloat(worldPos, { damage, critical, miss, kind }) {
    if (this.floats.length >= MAX_FLOATS) return;
    const k = kind === 'recv' && critical ? 'rcrit'
      : kind || (miss ? 'miss' : critical ? 'crit' : 'hit');
    const el = document.createElement('div');
    el.className = 'dmg-float ' + k;
    const body = document.createElement('div');   // CSS animates this one; el only follows the camera
    if (CRITICAL_KINDS.has(k)) {
      const label = document.createElement('span');
      label.className = 'dmg-float-label';
      label.textContent = 'CRITICAL';
      body.appendChild(label);
    }
    const isGain = GAIN_KINDS.has(k);
    body.appendChild(document.createTextNode(
      FLOAT_WORDS[k] || (isGain ? `+${damage} ${k.toUpperCase()}` : String(damage))));
    el.appendChild(body);
    this.el.floats.appendChild(el);
    const t0 = performance.now();
    const scatter = () => SCATTER_MIN + Math.floor(Math.random() * SCATTER_RANGE);
    // lines still close to the head push the next one up (several kills in one blow)
    const row = isGain ? this.floats.filter(f => f.isGain && t0 - f.t0 < GAIN_STACK_MS).length % GAIN_ROWS : 0;
    this.floats.push({ el, world: worldPos, t0, isGain,
      dx: isGain ? 0 : scatter(), dy: isGain ? -GAIN_BASE_PX - GAIN_ROW_PX * row : scatter() });
    setTimeout(() => {
      el.remove();
      this.floats = this.floats.filter(f => f.el !== el);
    }, FLOAT_TTL_MS);
  }

  markDead(id) {
    const cur = this.hp.get(id);
    if (cur) { cur.dead = true; cur.hp = 0; }
    if (this.targetId === id && this.target) {
      this.target.dead = true; this.target.hp = 0;
      if (this.targetWnd) this.targetWnd.updateStatus(0, this.target.maxHp, 0, 0);
    }
    this._removeBar(id);
  }

  markRevived(id) {
    const cur = this.hp.get(id);
    if (cur) cur.dead = false;
  }

  showDeathOverlay() {
    this.el.deathOverlay.classList.add('visible');
  }

  // -- overhead HP bars ---------------------------------------------------

  _ensureBar(id) {
    if (this.bars.has(id)) return;
    const el = document.createElement('div');
    el.className = 'hp-bar';
    const fill = document.createElement('div');
    fill.className = 'hp-bar-fill';
    el.appendChild(fill);
    this.el.overlays.appendChild(el);
    this.bars.set(id, { el, fill });
  }

  _removeBar(id) {
    const bar = this.bars.get(id);
    if (bar) { bar.el.remove(); this.bars.delete(id); }
  }

  clear() {
    this.clearTarget();
    this.hp.clear();
    for (const id of [...this.bars.keys()]) this._removeBar(id);
    this.el.deathOverlay.classList.remove('visible');
  }

  // -- per-frame projection -------------------------------------------------

  update(getEntityPos) {
    const now = performance.now() / 1000;
    // overhead bars above engaged entities
    for (const [id, bar] of this.bars) {
      const info = this.hp.get(id);
      const pos = getEntityPos(id);
      const expired = info && (now - info.lastHit > HP_BAR_TTL) && info.hp >= info.maxHp;
      if (!pos || !info || info.dead || expired) { this._removeBar(id); continue; }
      const p = project(pos, this._v);
      if (!p) {
        if (bar.shown !== false) { bar.el.style.display = 'none'; bar.shown = false; }
        continue;
      }
      // Style writes only when the value changed (identical output).
      if (bar.shown !== true) { bar.el.style.display = 'block'; bar.shown = true; }
      const tx = p.x - 25, ty = p.y;
      if (tx !== bar.tx || ty !== bar.ty) {
        bar.tx = tx; bar.ty = ty;
        bar.el.style.transform = `translate(${tx}px, ${ty}px)`;
      }
      const pct = Math.max(0, info.hp / info.maxHp * 100);
      if (pct !== bar.pct) {
        bar.pct = pct;
        bar.fill.style.width = pct + '%';
      }
    }
    // damage floats (CSS animates the rise; we only anchor them)
    for (const f of this.floats) {
      const p = project(f.world, this._v);
      if (p) {
        if (p.x !== f.tx || p.y !== f.ty) {
          f.tx = p.x; f.ty = p.y;
          f.el.style.transform = `translate(${p.x + f.dx}px, ${p.y + f.dy}px)`;
        }
      } else if (!f.hidden) { f.el.style.display = 'none'; f.hidden = true; }
    }
  }
}

// ---------------------------------------------------------------------------
// Approach / stance ops — the GHOST NPC fix, client half.
// ---------------------------------------------------------------------------
//
// MEASURED (gateway/test/repro-ghost-pair.js, against the live server with
// GW_TRACE=1): an attack on a mob that is outside physical attack range is
// answered by the server with exactly ONE packet, MoveToPawn(0x60), and
// nothing else — no Attack, no ActionFailed, no SystemMessage. servidor
// PlayerAI.thinkAttack:
//
//     if (_actor.getMove().maybeMoveToPawn(target, physicalAttackRange, shift))
//     { if (shift) { doIdleIntention(); clientActionFailed(); } return; }
//
// and gameclient.attackRequest correctly sends shift = 0, so that branch is
// silent by construction. The gateway used to drop 0x60, which is what made a
// perfectly healthy mob look like a ghost: target_ok came back, every swing
// went out, and the browser was told nothing whatsoever. The same objectIds
// answer every swing once the character is standing next to them.
//
// MoveToPawn is not a refusal. It is the server saying "your character is
// running to that thing" — so the honest fix is to RUN, exactly as retail
// does, not to print an invented apology. There is no retail system message
// on this branch and none is fabricated here.
//
// Two more packets rode the same hole and are handled here:
//   TargetUnselected(0x2a) — the server dropped our target. Leaving it on
// screen is a second silent swallow: server Creature.onAction takes the
//     `player.getTarget() != this` branch and merely RE-targets, so the next
//     swing is consumed as a targeting click.
//   AutoAttackStart/Stop(0x2b/0x2c) — the in-combat stance broadcast.
//
// install() takes the pieces it needs rather than importing main.js, so the
// wiring is one call and no module cycle.
// ctx: { combat, entities, character: () => Character|null, selfId: () => id }
// character and selfId are read through functions because main.js assigns both
// long after the handlers are registered.
export function installCombatFeedback(net, ctx) {
  const { combat, entities, character, selfId } = ctx;
  const state = { approachingId: null, approachDistance: 0, inCombat: new Set() };

  // Compatibility projection of the received approach distance. The native
  // client retains it in Pawn+0x6c4 and checks ReachedDestination before
  // continuing movement; its complete collision/height predicate is not yet
  // ported. See. 100 L2 units = 1 metre.
  const L2_TO_M = 0.01;
  const REMOTE_SNAP_M = 2;   // 200 UU, the OnMoveToPawn correction threshold

  const onMoveToPawn = (msg) => {
    // The initial source-only NPC loop cannot survive an unported movement
    // transition, even if the target has not arrived in this browser yet.
    entities.retireNpcWait(msg.id, 'move-to-pawn-transition');
    const me = selfId();
    const pawn = (msg.targetId === me) ? character() : entities.getEntity(msg.targetId);
    if (msg.id === me) ctx.onSelfMoveToPawn?.(msg, !!pawn?.group);
    else if (!entities.getEntity(msg.id)) entities.keepOrphanMove?.('moveToPawn', msg);
    if (!pawn || !pawn.group) return;
    const to = pawn.group.position;
    // Cálculo canônico do alcance de aproximação (original Fighter vs Mage)
    let stop = Math.max(0, (msg.distance || 0) * L2_TO_M);
    if (stop === 0 && msg.id !== me) {
      const mover = entities.getEntity(msg.id);
      if (mover) {
        const isMage = mover.isMage || (mover.attackRange && mover.attackRange > 150) ||
                       (mover.mAtkSpd > mover.pAtkSpd && mover.mAtkSpd > 250) ||
                       /mage|shaman|priest|wizard|caster|archer/i.test(mover.name || '');
        if (isMage) {
          const l2Range = mover.attackRange > 150 ? mover.attackRange : 600;
          stop = l2Range * L2_TO_M; // Alcance exato de conjuração da magia (6.0m..9.0m)
        } else {
          const mRad = (mover.collisionRadius || 20) * L2_TO_M;
          const tRad = (pawn.collisionRadius || 20) * L2_TO_M;
          stop = mRad + tRad + 0.40; // Alcance físico corpo-a-corpo canônico do original
        }
      }
    }

    if (msg.id !== me) {
      const mover = entities.getEntity(msg.id);
      if (!mover || !mover.group || mover.dead) return;
      // OnMoveToPawn: the position corrects only beyond 2 m (200 UU). The pursuit
      // then follows the pawn every frame (update() in character.js / entities.js),
      // keeps ChangeMoveType's stance, and does not end when the pawn is reached.
      if (msg.x != null && msg.y != null && msg.z != null) {
        const srv = l2ToThree(msg.x, msg.y, msg.z);
        if (mover.group.position.distanceTo(srv) > REMOTE_SNAP_M) {
          entities.noteSnap?.(mover);
          mover.group.position.x = srv.x;
          mover.group.position.z = srv.z;
        }
      }
      mover._orderAt = globalThis.performance?.now();
      mover.targetPawn = pawn;
      mover.approachDistance = stop;
      mover.target = null;
      mover.cancelActionForMove?.(mover.group.position.distanceTo(to) > stop);
      return;
    }

    const ch = character();
    if (msg.id !== me || !ch) return;
    // Our character: the server has already started walking us server-side.
    // Walk the local model to the same place WITHOUT sending a move order —
    // a moveTo here would be a second, competing order the server never asked
    // for (retail sends nothing back on MoveToPawn either).
    state.approachingId = msg.targetId;
    state.approachDistance = msg.distance;
    // Retail follows the pawn every tick (L2Unity PawnMotion.cs:119-129); the
    // goal used to be computed once, so a moving target was never reached.
    // Character.update re-aims each frame and stops 1 u inside the range
    // (Movement.cs:190 slack) so the server sees the pawn in range.
    const from = ch.group.position;
    if (Math.hypot(to.x - from.x, to.z - from.z) <= stop) state.approachingId = null;
    ch._orderAt = globalThis.performance?.now();
    ch.target = null;
    ch.targetPawn = pawn;
    ch.approachDistance = Math.max(0.01, stop - 0.01);
    ch.moveAnim = ch.moveMode;
    ch.finalSegment = true;
    // Self MoveToPawn has no speed correction (PawnMotion.cs:122-126): a
    // leftover AddMoveTo correction must not speed up the pursuit.
    ch._speedCorr = 0;
    ch._speedCorrLeft = 0;
  };
  net.on('moveToPawn', onMoveToPawn);
  entities.replayMoveToPawn = onMoveToPawn;   // a kept order, once the mover spawns

  net.on('target_lost', (msg) => {
    if (msg.id !== selfId()) return;
    if (combat.disableMobCancelTarget && combat.target && !combat.target.dead) {
      // Silent Dark AtkOptionWnd: preserva target de mob vivo em combate
      return;
    }
    state.approachingId = null;
    combat.clearTarget();
  });

  net.on('autoAttack', (msg) => {
    entities.retireNpcWait(msg.id, 'combat-mode-transition');
    if (msg.on) state.inCombat.add(msg.id);
    else state.inCombat.delete(msg.id);
    if (msg.id === selfId()) {
      state.selfInCombat = !!msg.on;
      if (!msg.on) state.approachingId = null;
    }
  });

  net.on('stopMove', (msg) => {
    entities.retireNpcWait(msg.id, 'stop-move-transition');
    if (msg.id !== selfId()) {
      const remote = entities.getEntity(msg.id);
      // Cancel the obsolete browser route. Native StopMove clears controller
      // orders, but does not directly zero Velocity or select Wait. Keep the
      // current pose/facing here: OnStopMove never reads the wire heading, and
      // its guarded position correction needs native collision/controller
      // state this compatibility mover does not have. Do not use place().
      //.
      if (remote?.kind === 'player') remote.clearTarget();
      else if (remote?.kind === 'npc') {
        remote.target = null;
        remote.targetPawn = null;
        if (remote.actions && !remote._busyClip?.()) {
          remote._play('idle');
        }
      }
      return;
    }
    const ch = character();
    if (ch) {
      state.approachingId = null;
      ch.clearTarget();
      ctx.onSelfStopMove?.(msg);
    }
  });

  // -- silence tripwire ----------------------------------------------------
  //
  // The defect this whole block exists for was invisible because nothing was
  // counting. Every outgoing attack op is now paired with whatever came back
  // for it, and a swing that gets NOTHING within SILENCE_MS is recorded as a
  // "silent swing". A silent swing is a bug by definition: server answers an
  // attack with a swing (Attack), an approach (MoveToPawn), or a refusal
  // (ActionFailed and/or SystemMessage) — there is no fourth outcome. The
  // counter is asserted at zero by editor/world/verify_ghostnpc.js.
  //
  // It observes net._emit instead of registering handlers, because
  // NetClient.on keeps ONE handler per op and `attack`/`sysMsg`/`actionFailed`
  // already belong to main.js. Nothing is printed to chat: no retail system
  // message exists for the approach branch, so inventing one would be a
  // fidelity regression. The player-visible cure is the character actually
  // running to the mob, which is what retail does with MoveToPawn.
  const SILENCE_MS = 4000;
  // Only ops that ARE an answer to an attack. `status` and `die` are
  // deliberately absent: they stream constantly from every creature in range,
  // so counting them would let ambient traffic mark a silent swing "answered"
  // and hide exactly the defect this counter exists to catch.
  const FEEDBACK_OPS = new Set([
    'attack', 'actionFailed', 'sysMsg', 'moveToPawn', 'target_lost', 'autoAttack',
  ]);
  state.swingsOut = 0;
  state.swingsAnswered = 0;
  state.silentSwings = 0;
  let pending = [];              // {t, id} attacks still waiting for an answer

  const origSend = net.send.bind(net);
  net.send = (op, fields = {}) => {
    const ok = origSend(op, fields);
    if (op === 'attack' && ok) {
      state.swingsOut++;
      pending.push({ t: performance.now(), id: fields.id });
    }
    return ok;
  };

  const origEmit = net._emit.bind(net);
  net._emit = (op, msg) => {
    if (pending.length && FEEDBACK_OPS.has(op)) {
      state.swingsAnswered += pending.length;
      pending = [];
    }
    return origEmit(op, msg);
  };

  state.sweepSilence = () => {
    const now = performance.now();
    const stale = pending.filter((p) => now - p.t > SILENCE_MS);
    if (stale.length) {
      state.silentSwings += stale.length;
      pending = pending.filter((p) => now - p.t <= SILENCE_MS);
      console.warn('[combat] attack with NO server answer at all:',
        stale.map((s) => s.id), '- this is the ghost-NPC defect');
    }
    return state.silentSwings;
  };
  state._sweepTimer = setInterval(state.sweepSilence, 1000);

  // verification handle (editor/world/verify_ghostnpc.js reads this)
  return state;
}

let _cam = null, _canvas = null;
export function bindProjection(camera, canvas) { _cam = camera; _canvas = canvas; }

const _proj = { x: 0, y: 0 };   // reused result: callers consume it immediately
function project(worldPos, v) {
  if (!_cam) return null;
  v.copy(worldPos).project(_cam);
  if (v.z > 1) return null;
  const view = viewSize(_canvas);
  _proj.x = (-v.x + 1) / 2 * view.w;
  _proj.y = (-v.y + 1) / 2 * view.h;
  return _proj;
}
