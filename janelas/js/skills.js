// M4/M5: casting bar + per-skill cooldown state + skill visual effects.
// The retail shortcut UI lives in js/ui/shortcutwnd.js; the invented
// 10-slot palette that used to render here is deleted. What remains is
// what other UI needs: castSkill() (the click), finishCast(), the reuse
// sweep data, and the casting bar.
//
// Everything here is now anchored to a packet timeline recorded from the
// running server (gateway/test/capture-skills.js, JSON alongside it):
//   MagicSkillUse  hitTime + reuseDelay in ms; hitTime 0 / reuse 0 for
//                  toggles and instant skills
//   SetupGauge     the cast bar, sent ONLY when hitTime > 410
//   MagicSkillLaunched  at hitTime-400 — NOT the end of the cast
//   effects        at hitTime
//   ActionFailed   NOT an abort (a move click during a cast produces one
//                  while the cast runs on to completion)
//   MagicSkillCanceled  IS the abort (gateway op `skillCancel`)

export class SkillBar {
  constructor(rootEl, castBarEl, castFillEl, castNameEl, castIconEl, castLevelEl, { onCast } = {}) {
    // rootEl is legacy (the deleted palette container); may be null
    this.castBar = castBarEl;
    this.castFill = castFillEl;
    this.castName = castNameEl;
    this.castIcon = castIconEl;
    this.castLevel = castLevelEl;
    this.onCast = onCast || (() => {});
    this.skills = new Map();   // skillId -> {level, cooling, timer}
    this.cast = null;          // {skillId, t0, hitTime, raf, timer, level, icon}
    this.reuse = new Map();    // skillId -> {t0, total} ms (sweep overlays)
  }

  /** Server-authoritative reuse (skillCoolTime op — total/left in ms
   *  after the caller's unit conversion) or the cast lock's own hitTime;
   *  the windows sweep their overlays off this. */
  setReuse(skillId, ms, leftMs = ms) {
    if (!(ms > 0)) return;
    this.reuse.set(skillId, { t0: performance.now() - (ms - leftMs), total: ms });
  }

  /** {frac, left} for an active cooldown, else null. */
  reuseLeft(skillId, now = performance.now()) {
    const r = this.reuse.get(skillId);
    if (!r) return null;
    const left = r.total - (now - r.t0);
    if (left <= 0) { this.reuse.delete(skillId); return null; }
    return { frac: left / r.total, left };
  }

  register(skills) {
    this.skills.clear();
    for (const s of skills) this.skills.set(s.id, { level: s.level, cooling: false, timer: null });
  }

  /** The click gate. There is no cooldown gate here, on purpose.
   *
   *  What used to be here was a `cooling` flag set on the click and cleared
   *  either by skillLaunch or by a 3000 ms fallback timer. Both numbers were
   *  invented, and the first one is actively wrong: skillLaunch arrives at
   *  hitTime-400 (captured live — Wind Strike, 6253 ms hitTime, launch at
   *  +5851 ms), which is 3.5 s before its 9380 ms reuse is up, so the slot
   *  re-enabled itself long before the skill was really ready.
   *
   *  Refusing the click on the SERVER's reuse instead would also be wrong.
   * server has a system message for exactly this case — 48 S1_PREPARED_FOR_REUSE,
   *  sent from CreatureCast.canAttemptCast when isSkillDisabled — and captured
   *  live: a second Heal inside its 15633 ms reuse answered sysMsg 48 +
   *  ActionFailed. A message the server only ever needs if the client sends
   *  the request is evidence that the retail client sends it. So the click
   *  goes out and the server decides; `reuse` stays what it is, the data
   *  behind the sweep overlays. */
  castSkill(skillId) {
    return this.onCast(skillId) !== false;
  }

  /** Called from the skillLaunch handler. Nothing to unlock any more — the
   *  reuse sweep is server-sourced and expires on its own — so this only
   *  drops an entry the server has reported as having no reuse at all. */
  finishCast(skillId) {
    const r = this.reuse.get(skillId);
    if (r && r.total <= 0) this.reuse.delete(skillId);
  }

  /** server sends SetupGauge(BLUE, hitTime) — and schedules the cast at all —
   *  only when hitTime > 410; at or below that CreatureCast.doCast sets
   *  _hitTime = 0 and the launch fires immediately, so retail draws NO bar.
   *  Toggles and instant/triggered skills come through with hitTime 0 exactly
   *  (captured live: Vicious Stance, Relax, and the level-up skills 2278/2282
   *  all arrive as MagicSkillUse hitTime=0 reuse=0). */
  static get MIN_GAUGE_MS() { return 410; }

  // casting bar for the local player's in-flight cast
  startCastBar(skillId, level, hitTime, name, icon, elapsedMs = 0) {
    this.stopCastBar();
    // No invented duration. `hitTime || 1000` used to turn every toggle press
    // and every server-side instant skill into a phantom 1-second cast bar for
    // a skill the player never pressed.
    if (!(hitTime > SkillBar.MIN_GAUGE_MS)) return;
    const elapsed = Math.min(Math.max(0, elapsedMs || 0), hitTime);
    const cast = this.cast = { skillId, level, t0: performance.now() - elapsed, hitTime, icon };
    // NOTE: the cast no longer seeds `reuse`. It used to call
    // setReuse(skillId, hitTime) as a stand-in, which put a 1-second cooldown
    // sweep on toggles (reuse is genuinely 0 there) and a hitTime-long one on
    // anything the server had not yet described. Reuse comes from the server:
    // skillCast.reuse (MagicSkillUse) and skillCoolTime (SkillCoolTime).
    this.castLevel.textContent = level > 1 ? `L${level}` : '';
    this.labelCast(name, icon);
    this.castBar.classList.add('visible');
    // main.js dispatches server cancellation directly. Expiration also has
    // a timer because animation frames stop in background tabs. Both callbacks
    // belong to this cast and cannot stop a newer cast if already queued.
    cast.timer = setTimeout(() => {
      if (this.cast === cast) this.stopCastBar();
    }, hitTime - elapsed);
    const tick = () => {
      if (this.cast !== cast) return;
      const f = Math.min(1, (performance.now() - cast.t0) / cast.hitTime);
      this.castFill.style.width = (f * 100).toFixed(1) + '%';
      if (f < 1) cast.raf = requestAnimationFrame(tick);
      else this.stopCastBar();
    };
    tick();
  }

  /** Name and icon of the running cast; main.js fills them in once the skill
   *  metadata is there, the bar itself never waits for it. */
  labelCast(name, icon) {
    if (!this.cast) return;
    this.cast.icon = icon;
    this.castName.textContent = name || `Skill #${this.cast.skillId}`;
    if (icon) {
      if (!this.castIcon.querySelector('img')) {
        const img = document.createElement('img');
        img.alt = '';
        this.castIcon.appendChild(img);
      }
      this.castIcon.querySelector('img').src = icon;
      this.castIcon.classList.remove('fallback');
    } else {
      if (this.castIcon.querySelector('img')) this.castIcon.querySelector('img').remove();
      this.castIcon.classList.add('fallback');
    }
  }

  stopCastBar() {
    if (this.cast?.raf != null) cancelAnimationFrame(this.cast.raf);
    if (this.cast?.timer != null) clearTimeout(this.cast.timer);
    this.cast = null;
    this.castBar.classList.remove('visible');
    this.castIcon.classList.add('fallback');
    if (this.castIcon.querySelector('img')) this.castIcon.querySelector('img').remove();
    this.castLevel.textContent = '';
  }

  /** SetupGauge (gateway op 'gauge' {color, time, maxTime}, ms): the server's
   *  own bar for this player. time = what remains, maxTime = the whole bar.
   *  A cast's gauge goes in the bar MagicSkillUse already drew (name + icon)
   *  and is skipped while that cast runs; any other gauge (a cast whose
   *  MagicSkillUse is still resolving its name, breath, pet feed...) uses the
   *  same bar, unnamed. skillCast replacing it later is intended. */
  startGauge({ color, time, maxTime } = {}) {
    const total = maxTime > 0 ? maxTime : time;
    if (!(time > 0) || !(total > 0)) return false;
    if (this.cast && this.cast.skillId != null && color === 'blue') return false;
    this.startCastBar(null, 0, total, ' ', null, total - Math.min(time, total));
    if (!this.cast) return false;
    this.castName.textContent = '';
    this.cast.gauge = color || null;
    return true;
  }

  /** Call only from an explicit cancellation event. main.js filters the
   * caster and retains the existing server system-message compatibility rule.
   *  A bare ActionFailed carries no cancellation evidence. */
  cancelCast() {
    const id = this.cast && this.cast.skillId;
    this.stopCastBar();
    if (id != null) this.finishCast(id);
  }

  clear() {
    this.skills.clear();
    this.reuse.clear();
    this.stopCastBar();
  }
}

// The skill CLASSIFICATION (kind / target / retail tooltip numbers) lives in
// js/skillclass.js so it can be imported without three.js -- verify_skillclass
// runs it in plain node. Re-exported here because main.js and the UI already
// import from this module.
export { SkillClass, loadSkillClass, skillClassLoaded, setSkillClassData }
  from './skillclass.js';

// L2 units -> metres (1 UU = 0.01 m).
const UU = 0.01;
// Fallback CollisionRadius/CollisionHeight (L2 units) for an actor that carries
// none. Remote entities get theirs from the packet (entities.js). The local
// character has no collision field on its own object yet, so it uses this
// documented human-fighter default until main.js wires the charSheet values.
// Unverified from memory; check against a live charSheet before relying on it.
const DEFAULT_COLLISION = Object.freeze({ radius: 9, height: 23 });
function collisionSize(actor) {
  const r = actor?.collisionRadius, h = actor?.collisionHeight;
  return {
    radius: r > 0 ? r : DEFAULT_COLLISION.radius,
    height: h > 0 ? h : DEFAULT_COLLISION.height,
  };
}

// Explicitly bound original skill effects; legacy flash calls are no-ops.
let _activeFx = null;   // the live SkillFx (registered at construction)

/** The SkillFx instance main.js created — for modules that must spawn an
 *  effect without going through main.js's handlers. */
export function activeSkillFx() { return _activeFx; }

// A MagicSkillLaunched this late after the shot belongs to nothing.
const LATE_LAUNCH_MS = 1500;
// The first warm-up leaves the network to the world that is still loading.
const WARM_DELAY_MS = 4000;
// Without a rendered frame for this long (tab in the background) effects would
// pile up and burst on return: nothing is started meanwhile.
const STALLED_MS = 2000;
// Items whose effect must not wait for a download the first time (potions, herbs,
// elixirs, scrolls of escape / resurrection), level 1.
const WARM_ITEM_SKILLS = [2005, 2011, 2012, 2013, 2014, 2031, 2032, 2034, 2035, 2036, 2037, 2038, 2040, 2041,
  2042, 2043, 2044, 2045, 2049, 2060, 2062, 2166, 2169, 2170, 2177, 2178, 2213, 2214, 2286, 2287, 2288, 2289];
const WARM_CLASSES = ['e_u004_a', 'e_u091_a', SOULSHOT_HIT_EFFECT];   // level up, noblesse, soulshot hit

/**
 * One clock per cast, in time, for every caster (us, other players, NPCs) with or
 * without a body animation:
 *
 *   MagicSkillUse        t0       casting effects
 *   t0 + channel notify           channeling effects (426, 427, 1419...)
 *   t0 + hitTime - lead  shot     ShotActions + shot sound, once
 *   arrival (or FlyingTime)       explosion + impact sound, once
 *
 * `lead` is InitSkillProcess's (native-fxplan.js shotLead), the same the body clips
 * use, so the release meets the hands. MagicSkillLaunched fires nothing: it adds
 * the associated actors (AddAssociatedActorNotify). MagicSkillCanceled, death or
 * the caster leaving drop the casting effects, their pending delays and the shot.
 * cast_style 0 (potion, herb, cubic, blessed scroll) is a loose effect that never
 * touches the cast in progress.
 */
export class SkillFx {
  constructor(scene, { getEntity = () => null, onShotSound = () => {}, onImpactSound = () => {} } = {}) {
    this.scene = scene;
    this.fx = [];                       // compatibility: no authored sprites
    this.vfx = new SkillVfx(scene);
    this.vfx.preloadArrow?.();   // boot: the first bow shot must not wait for the arrow mesh
    this.getEntity = getEntity;
    this.onShotSound = onShotSound;
    this.onImpactSound = onImpactSound;
    this.index = null;
    this.ready = vfxIndex().then(index => { this.index = index; return index; });
    this.casts = new Map();             // casterId -> cast in progress (kept briefly after its shot)
    this.generation = 0;
    this.castGeneration = new Map();
    this._warmed = new Set();
    _activeFx = this;
  }

  /** cast_style 0: no body, bar, cancel nor launch phase. */
  isBodyless(skillId, level) {
    return castStyleOf(nativeFxData().anim, skillId, level) === 0;
  }

  /** Is anything drawn at MagicSkillUse of this exact skill level? The item sound
   *  of a cast_style 0 skill plays only then (00008.c:27085-27110). */
  hasVisual(skillId, level) {
    if (this.vfx.has(skillId, level)) return true;
    return !!this.vfx._nativePlan?.(skillId, level);
  }

  /** The gateway events skillCast / skillLaunch, in packet order. Resolves to
   *  whether the event had a visual or a cast to join. */
  async handle(msg) {
    if (!msg || !['skillCast', 'skillLaunch'].includes(msg.op)) return false;
    if (this.isShot(msg.skillId)) return false;   // a shot never touches the cast state
    const receivedAt = performance.now();
    if (!this.index) {
      // Boot: the tables are still loading. A newer cast or a cancel retires it.
      const generation = this.generation;
      if (msg.op === 'skillCast') this.cancel(msg.casterId);
      const cast = this.castGeneration.get(msg.casterId), actor = this.getEntity(msg.casterId);
      await this.ready;
      if (generation !== this.generation || cast !== this.castGeneration.get(msg.casterId)
          || actor !== this.getEntity(msg.casterId)) return false;
    }
    return msg.op === 'skillCast' ? this._begin(msg, receivedAt) : this._associate(msg);
  }

  _begin(msg, t0) {
    const { casterId, skillId, level } = msg;
    if (performance.now() - this.vfx.last > STALLED_MS) return false;
    const anchors = { caster: this._anchor(casterId), target: this._anchor(msg.targetId), casterId };
    if (this.isBodyless(skillId, level)) {
      return !!anchors.caster.pos() && this.vfx.transient(skillId, anchors, level);
    }
    this.cancel(casterId);
    if (!anchors.caster.pos()) return false;
    const style = castStyleOf(nativeFxData().anim, skillId, level);
    const shotTime = Math.max(0, (msg.hitTime || 0) / 1000 - shotLead(style, flyingTime(skillId, level)));
    const rate = style === 13 ? 1 : this.getEntity(casterId)?.skillSpeedRate;
    const channel = this.vfx.channels(skillId, level) ? channelPlan(shotTime, rate) : null;
    this.casts.set(casterId, { skillId, level, style, anchors, channel, mainId: msg.targetId,
      channelAt: channel ? t0 + channel.at * 1000 : Infinity, shotAt: t0 + shotTime * 1000,
      targets: new Map(), served: null, shot: null, fired: false });
    return this.vfx.cast(skillId, anchors, level, shotTime);
  }

  /** MagicSkillLaunched: one packet per target. */
  _associate(msg) {
    const cast = this.casts.get(msg.casterId);
    if (!cast || cast.skillId !== msg.skillId || cast.targets.has(msg.targetId)) return false;
    const target = this._anchor(msg.targetId);
    if (!target.pos()) return false;
    cast.targets.set(msg.targetId, target);
    if (cast.style === 12) this.vfx.union(cast.skillId, { ...cast.anchors, target }, cast.level);
    // after the shot: only the bOnMultiTarget actions, and never twice on one actor
    else if (cast.fired && !cast.served.has(msg.targetId)) cast.shot?.addTarget?.(target);
    return true;
  }

  _shoot(cast) {
    const { skillId, level, anchors } = cast;
    cast.fired = true;
    cast.served = new Set(cast.targets.size ? cast.targets.keys() : [cast.mainId]);
    this.onShotSound({ skillId, level, casterId: anchors.casterId });
    cast.shot = this.vfx.launch(skillId, anchors, level, { targets: [...cast.targets.values()],
      onImpact: pos => this.onImpactSound(skillId, level, pos) });
    if (!cast.shot) this._soundOnlyImpact(cast);
  }

  /** A skill without any visual still has its impact sound, at the target. */
  _soundOnlyImpact({ skillId, level, anchors }) {
    const p = anchors.target.centre();
    if (p) this.onImpactSound(skillId, level, p);
  }

  _tick(now) {
    for (const [casterId, cast] of this.casts) {
      if (cast.fired) {
        if (now > cast.shotAt + LATE_LAUNCH_MS) this.casts.delete(casterId);
        continue;
      }
      if (!cast.anchors.caster.pos() || cast.anchors.caster.dead()) { this.cancel(casterId); continue; }
      if (now >= cast.channelAt) {
        cast.channelAt = Infinity;
        this.vfx.channel(cast.skillId, cast.anchors, cast.level, cast.channel.life);
      }
      if (now >= cast.shotAt) this._shoot(cast);
    }
  }

  /** Decode ahead of time the textures of `skills` ([{id, level}], our own list)
   *  and, the first time, of the shots, the usual potions and scrolls and the level
   *  up, a few per idle slot. */
  async warm(skills = []) {
    const first = !this._warmed.size;
    const own = skills.concat(first ? WARM_ITEM_SKILLS.map(id => ({ id, level: 1 })) : [])
      .filter(({ id, level }) => !this._warmed.has(`${id}_${level}`));
    if (!own.length) return;
    for (const { id, level } of own) this._warmed.add(`${id}_${level}`);
    await this.ready;
    if (first) await new Promise(resolve => setTimeout(resolve, WARM_DELAY_MS));
    const classes = first ? [...WARM_CLASSES, ...shotFlashClasses(nativeFxData().soulshot)] : [];
    await warmInIdle(await skillTextures(own, classes));
  }

  _anchor(id, actor = this.getEntity(id)) {
    const current = () => actor && this.getEntity(id) === actor;
    // Retail Actor.Location is the collision cylinder CENTRE; the feet sit at
    // Location.Z - CollisionHeight. group.position is the feet.
    const size = () => collisionSize(current() ? actor : null);
    return {
      pos: () => current() ? actor.group.position : null,
      centre: () => {
        const p = current() ? actor.group.position : null;
        return p ? { x: p.x, y: p.y + size().height * UU, z: p.z } : null;
      },
      get radius() { return size().radius * UU; },
      get height() { return size().height * UU; },
      yaw: () => current() ? actor.group.rotation.y : null,
      node: name => current() ? findBone(actor.group, name) : null,
      dead: () => !current() || !!actor.dead,
      // AnimType (weapongrp handness) of the wielded right-hand weapon; null
      // when nothing is hung on the hand (equipment.js keeps a stale value).
      weaponHandness: () => (current() && actor.weapon?.object ? actor.weapon.handness ?? null : null),
      // Which hands hold a mesh (shot flash needs one). Right: the weapon.
      // Left: the off-hand item (shield / second blade), or the weapon itself
      // for a bow, which retail holds in the left hand (soulshot.int BOW = LH only).
      handsOccupied: () => {
        if (!current()) return { lh: false, rh: false };
        const wielded = !!actor.weapon?.object;
        return { rh: wielded, lh: !!actor.offhand?.object || (wielded && actor.weapon.handness === 5) };
      },
      // monster skeletons: hand sockets fall back to their own weapon bones
      ...(actor?.kind === 'npc' ? { handSockets: NPC_HAND_SOCKETS } : {}),
    };
  }

  /** Bow shot origin: the first ARROW_SOCKETS bone found, else the centre. */
  _arrowOrigin(anchor) {
    return {
      origin: () => {
        for (const name of ARROW_SOCKETS) {
          const bone = anchor.node(name);
          if (bone?.getWorldPosition) {
            const p = bone.getWorldPosition(new THREE.Vector3());
            return { x: p.x, y: p.y, z: p.z };
          }
        }
        return anchor.centre();
      },
    };
  }

  /** One engine effect class at a world point (ground-drop e_u056_*). */
  groundEffect(cls, pos) {
    if (!cls || !pos) return null;
    return this.vfx.playEffectClass(cls, { position: { x: pos.x, y: pos.y, z: pos.z } });
  }

  /** Collision-cylinder centre of an actor (retail Actor.Location), or null. */
  centreOf(id) {
    const actor = this.getEntity(id);
    return actor ? this._anchor(id, actor).centre() : null;
  }

  /** SocialAction 15/16 (level up / noblesse): the engine transient effect
   *  on that actor. False for ordinary emotes or an unknown actor. */
  socialEffect(msg) {
    const actor = this.getEntity(msg?.id);
    if (!actor) return false;
    return this.vfx.social(msg.actionId, this._anchor(msg.id, actor), { isNpc: actor.kind === 'npc' });
  }

  /** Is this skill id a soulshot/spiritshot activation? */
  isShot(skillId) { return !!this.vfx.isShot?.(skillId); }

  /** MagicSkillUse of a shot: the activation flash on the caster's hands and
   *  nothing else (no cancel of a running cast, no cast bar/animation, no
   *  charged state). Returns false when the id is not a shot. */
  shotFlash(msg) {
    if (!msg || !this.isShot(msg.skillId)) return false;
    return this.vfx.shot(msg.skillId, this._anchor(msg.casterId));
  }

  /** One blow's visual (UGameEngine::OnAttack): the attacker's attack_effect
   *  on the victim's centre when the damage lands (packet + hitDelay), never
   *  on a miss; a BOW blow flies NArrow instead and the impact rides its
   *  arrival. `effect` is the attacker's npcgrp attack_effect (or null), and
   *  may be a promise: the schedule is still measured from this call. */
  attackHit(msg, { effect = null, bow = false, meshUrl } = {}) {
    if (!msg) return null;
    const t0 = performance.now();
    const hitDelay = msg.hitDelay > 0 ? msg.hitDelay : 0;
    const target = this._anchor(msg.targetId);
    if (!target.pos()) return null;
    const land = (name) => { if (!msg.miss && name) this.vfx.impact(name, target); };
    if (bow) {
      const attacker = this._anchor(msg.id);
      if (attacker.pos()) {
        let name = null;
        Promise.resolve(effect).then(n => { name = n; }, () => {});
        // SetAtkArrow: DrawScale x sqrt(r*h/207) from the ATTACKER's cylinder (UU)
        const scale = arrowScale(attacker.radius / UU, attacker.height / UU);
        const plan = this.vfx.arrow({ from: this._arrowOrigin(attacker), to: target,
          hitDelayMs: hitDelay, meshUrl, onArrive: () => land(name), scale });
        console.debug('[arrow]', { attacker: msg.id, target: msg.targetId, hitDelay, scale, plan });
        return plan;
      }
    }
    Promise.resolve(effect).then((name) => {
      if (msg.miss || !name) return;
      const at = t0 + hitDelay;
      if (at > performance.now()) this.vfx.pending.push({ at, fn: () => land(name) });
      else land(name);
    }, () => {});
    return { impactAt: t0 + hitDelay };
  }

  // Legacy calls carry no original binding and must never create a flash.
  flash() {}

  /** A soulshot-charged blow (Attack hit flag 0x10): the retail victim-side
   *  SS effect (SkillVfx.soulshotImpact, e_u028_c for every grade) when the
   *  blow lands (packet + hitDelay). APawn::AttackedNotify mode 0 does not
   *  gate it on the miss bit, so a missed SS blow shows it too. */
  soulshotHit(msg) {
    if (!msg?.soulshot) return null;
    const target = this._anchor(msg.targetId), attacker = this._anchor(msg.id);
    if (!target.pos()) return null;
    const at = performance.now() + (msg.hitDelay > 0 ? msg.hitDelay : 0);
    const play = () => this.vfx.soulshotImpact(target, attacker);
    if (at > performance.now()) this.vfx.pending.push({ at, fn: play });
    else play();
    return { impactAt: at };
  }

  update() {
    this._tick(performance.now());
    this.vfx.update();
  }

  /** MagicSkillCanceled, death, or a newer cast: the casting effects, their
   *  pending delays and an unfired shot go; what already left the hands stays. */
  cancel(casterId) {
    const cast = this.casts.get(casterId);
    if (cast) this.casts.delete(casterId);
    this.vfx?.cancel?.(casterId);
    this.castGeneration.set(casterId, (this.castGeneration.get(casterId) || 0) + 1);
  }

  clear() {
    this.generation++;
    this.castGeneration.clear();
    this.casts.clear();
    this.vfx.clear();
  }
}

/** UE names ignore case and the glTF exporter turns spaces into '_', so a bone
 *  is looked up by exact name first, then normalised (Bip01_head, bip01_r_foot,
 *  'Bip01 R Finger1'). */
function findBone(root, name) {
  const exact = root.getObjectByName(name);
  if (exact || !root.traverse) return exact || null;
  const key = name.toLowerCase().replaceAll(' ', '_');
  let found = null;
  root.traverse((o) => { if (!found && o.name && o.name.toLowerCase().replaceAll(' ', '_') === key) found = o; });
  return found;
}

import { SkillVfx, vfxIndex, flyingTime, skillTextures, warmInIdle,
  NPC_HAND_SOCKETS, ARROW_SOCKETS, SOULSHOT_HIT_EFFECT, arrowScale } from './skillvfx.js';
import { nativeFxData, castStyleOf, shotLead, channelPlan, shotFlashClasses } from './native-fxplan.js';
import './skillvfx-native.js';   // installs the native-effect methods on SkillVfx
import * as THREE from 'three';

/** UGameEngine::OnAttack calls AdjustPawnLocation(attacker, x, y, z) before
 *  the swing. Same rule as EntityManager.stopRemote: only a gross error
 *  (> snapM metres, 200 UU) moves the drawn attacker; a small one is left to
 *  the movement code. `toThree(x,y,z)` maps L2 UU to scene metres and
 *  `groundY(x,z,y)` re-seats the feet. Returns true when it moved the pawn. */
export function adjustAttackerLocation(pawn, msg, toThree, groundY = null, snapM = 2) {
  if (!pawn?.group || !['x', 'y', 'z'].every(k => Number.isFinite(msg?.[k]))) return false;
  const p = toThree(msg.x, msg.y, msg.z);
  if (pawn.group.position.distanceTo(p) <= snapM) return false;
  pawn.group.position.x = p.x;
  pawn.group.position.z = p.z;
  pawn.group.position.y = groundY?.(p.x, p.z, p.y) ?? p.y;
  return true;
}

// npcId -> npcgrp attack_effect ('LineageEffect.p_u002_a' on 6517 of the 6519
// rows). Same URL entities.js fetches, so the browser serves it from cache.
let _npcAttackEffects = null;
export function npcAttackEffect(npcId) {
  if (!_npcAttackEffects) {
    _npcAttackEffects = fetch('/gamedata/npcgrp.json')
      .then(r => (r.ok ? r.json() : null))
      .then((rows) => {
        const map = new Map();
        for (const row of Array.isArray(rows) ? rows : []) {
          if (row && row.attack_effect) map.set(String(row.npc_id), row.attack_effect);
        }
        return map;
      })
      .catch(() => new Map());
  }
  return _npcAttackEffects.then(map => map.get(String(npcId)) || null);
}
