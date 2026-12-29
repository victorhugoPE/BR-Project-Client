// Mounts (strider / wyvern), as the original client does them.
//
// Engine evidence section A):
//   UGameEngine::OnRide   isRiding 0 -> RiderEnd; type 1 -> RiderEnter(1);
//                         type 2 -> RiderEnd if already on a strider, then
//                         RiderEnter(2). Type 3 (wolf) and anything else is
//                         ignored by Interlude.
//   APawn::RiderEnter     spawns LineageMonster.strider|wyvern at the rider,
//                         AttachToBone(rider, "Bone15"), both play their wait.
//   APawn::RiderEnd       detaches, restores the rider, destroys the mount.
//   Pawn.RiderWaitAnimName/Run/Atk/Death/DeathWait [1|2] all name the SAME
//   clip (Strider_<Prefix> / wyvern_<Prefix>): the rider holds one static
//   pose whatever the mount does. The body glTFs carry it as the clips
//   'riderStrider' / 'riderWyvern' (tools/anim/recover_rider_clips.py).
//
// Port model: the rider's Character stays the movement/picking/nameplate
// authority. The mount model is a child of the rider's group, and the rider's
// body root is re-parented under the mount's Bone15 with an identity
// transform (the engine attaches with no relative offset). The mount plays
// wait / run / atk01 / death from the rider's motion state.
//
// No THREE import here: scene-graph work goes through the Object3D-shaped
// objects the rider and the injected loader provide (so node:test can fake them).

export const MOUNT_STRIDER = 1;
export const MOUNT_WYVERN = 2;
export const RIDER_CLIPS = Object.freeze({ [MOUNT_STRIDER]: 'riderStrider', [MOUNT_WYVERN]: 'riderWyvern' });
export const MOUNT_BONE = 'Bone15';

const LOOP_ONCE = 2200, LOOP_REPEAT = 2201;   // THREE.LoopOnce / LoopRepeat
const FADE = 0.2;
const MOVING_SPEED = 0.04;                    // m/s, same threshold as Character.update
const RATE_MIN = 0.5, RATE_MAX = 2;

/** Interlude only rides types 1 and 2. */
export function isSupportedMountType(type) {
  return type === MOUNT_STRIDER || type === MOUNT_WYVERN;
}

/** What a (type, npcId) snapshot asks of a rider that currently has `current`
 *  ({type, npcId}|null): 'none' | 'enter' | 'exit' | 'switch'. Unsupported
 *  non-zero types are ignored (no-op), like OnRide. */
export function mountTransition(current, type, npcId) {
  if (!type) return current ? 'exit' : 'none';
  if (!isSupportedMountType(type) || !(npcId > 0)) return 'none';
  if (!current) return 'enter';
  if (current.type === type && current.npcId === npcId) return 'none';
  return 'switch';
}

let mountLoader = null;
/** fn(npcId, type) -> Promise<{root, bone, actions, mixer, scale, dispose?}>; set by entities.js. */
export function setMountLoader(fn) { mountLoader = typeof fn === 'function' ? fn : null; }

/** Mount animation for a rider state. attack is a one-shot requested by the rider. */
export function mountClipFor({ dead, speed }) {
  if (dead) return 'die';
  return speed > MOVING_SPEED ? 'run' : 'idle';
}

export class Mount {
  constructor(rider, { load = null } = {}) {
    this.rider = rider;
    this.load = load;
    this.current = null;          // {type, npcId} as asked for
    this.model = null;            // loaded mount ({root, bone, actions, mixer, scale})
    this.attachedBody = null;     // rider body root currently under the bone
    this._saved = null;
    this._generation = 0;
    this._clip = null;
    this._action = null;
    this._attackUntil = 0;
  }

  get active() { return !!this.current; }

  /** RiderEnter. Returns false for a no-op (unsupported type / same mount). */
  enter(type, npcId) {
    const what = mountTransition(this.current, type, npcId);
    if (what === 'none') return false;
    if (what === 'switch') this.exit();
    this.current = { type, npcId };
    const clip = RIDER_CLIPS[type];
    this.rider.ridePose = clip;
    // a model that is already loaded restarts in the pose now
    this.rider.play?.('idle', 0.1);
    const generation = ++this._generation;
    const load = this.load || mountLoader;
    if (!load) return true;
    Promise.resolve().then(() => load(npcId, type)).then(model => {
      if (generation !== this._generation || !this.current) { model?.dispose?.(); return; }
      if (!model) { this.exit(); return; }
      this.model = model;
      this.rider.group.add(model.root);
      this._tryAttach();
      this._playMount('idle', true);
    }).catch(error => {
      if (generation === this._generation) {
        console.warn(`mount npc ${npcId} failed:`, error && error.message);
        this.exit();
      }
    });
    return true;
  }

  /** RiderEnd: restore the rider, drop the mount. */
  exit() {
    if (!this.current && !this.model) return false;
    this._generation++;
    const rider = this.rider;
    if (this.attachedBody) this._detach();
    const model = this.model;
    if (model) {
      model.root.parent?.remove(model.root);
      if (model.mixer) { model.mixer.stopAllAction?.(); model.mixer.uncacheRoot?.(model.root); }
      model.dispose?.();
    }
    this.model = null;
    this.current = null;
    this._clip = null; this._action = null; this._attackUntil = 0;
    rider.ridePose = null;
    rider.play?.('idle', 0.1);
    return true;
  }

  dispose() { this.exit(); this.rider = null; }

  /** Rider swung / was told to attack: the mount plays atk01 once. */
  onRiderAttack(durationMs = 600) {
    if (!this.model) return;
    this._attackUntil = now() + durationMs;
    this._playMount('attack', false);
  }

  _tryAttach() {
    const model = this.model, body = this.rider.model;
    if (!model || !body || !model.bone || this.attachedBody === body) return;
    if (this.attachedBody) this._detach();
    this._saved = {
      position: { x: body.position.x, y: body.position.y, z: body.position.z },
      scale: { x: body.scale.x, y: body.scale.y, z: body.scale.z },
    };
    model.bone.add(body);
    // identity local transform (AttachToBone has no offset); the mount root's
    // visual scale also reaches the bone, so give it back to keep the rider's size
    const s = model.scale > 0 ? model.scale : 1;
    body.position.set(0, 0, 0);
    body.scale.set(this._saved.scale.x / s, this._saved.scale.y / s, this._saved.scale.z / s);
    this.attachedBody = body;
  }

  _detach() {
    const body = this.attachedBody, saved = this._saved;
    this.attachedBody = null; this._saved = null;
    if (!body || !saved) return;
    // a reloaded body already lives under the group; only restore a still-attached one
    if (this.rider.model === body) {
      this.rider.group.add(body);
      body.position.set(saved.position.x, saved.position.y, saved.position.z);
      body.scale.set(saved.scale.x, saved.scale.y, saved.scale.z);
    }
  }

  _playMount(name, force) {
    const actions = this.model && this.model.actions;
    const action = actions && (actions[name] || (name === 'run' ? actions.walk : null) || actions.idle);
    if (!action) return;
    if (action === this._action && !force) return;
    action.reset();
    if (name === 'die' || name === 'attack') {
      action.setLoop(LOOP_ONCE, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(LOOP_REPEAT, Infinity);
    }
    action.setEffectiveWeight(1).fadeIn(FADE).play();
    if (this._action && this._action !== action) this._action.fadeOut(FADE);
    this._action = action;
    this._clip = name;
  }

  /** Called from Character.update after the rider's own step. */
  update(dt) {
    if (!this.model) return;
    this._tryAttach();
    const rider = this.rider;
    const attacking = this._attackUntil > now() && !rider.dead;
    if (!attacking) {
      this._attackUntil = 0;
      const want = mountClipFor({ dead: rider.dead, speed: rider.speed || 0 });
      this._playMount(want, false);
      if (want === 'run' && this._action) {
        const nominal = rider.runSpeed > 0 ? rider.runSpeed : 0;
        const rate = nominal > 0 ? rider.speed / nominal : 1;
        this._action.timeScale = Math.max(RATE_MIN, Math.min(RATE_MAX, rate));
      } else if (want === 'idle' && this._action) this._action.timeScale = 1;
    }
    const animDt = rider._animDt === undefined ? dt : rider._animDt;
    if (animDt !== null && this.model.mixer) this.model.mixer.update(animDt);
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Idempotent snapshot sync (CharInfo / UserInfo / enterWorld): the rider ends
 *  up mounted exactly as (type, npcId) says. Unsupported non-zero types do nothing. */
export function syncMount(rider, type, npcId, opts = {}) {
  if (!rider) return null;
  const t = type | 0, npc = npcId | 0;
  if (!rider.mount) {
    if (!t) return null;
    if (!isSupportedMountType(t) || !(npc > 0)) return null;
    rider.mount = new Mount(rider, opts);
  }
  const what = mountTransition(rider.mount.current, t, npc);
  if (what === 'exit') rider.mount.exit();
  else if (what === 'enter' || what === 'switch') rider.mount.enter(t, npc);
  return rider.mount;
}

/** Ride op {riding, mountType, npcId}: RiderEnd on !riding, RiderEnter otherwise. */
export function applyRide(rider, msg, opts = {}) {
  if (!msg) return null;
  return syncMount(rider, msg.riding ? msg.mountType : 0, msg.riding ? msg.npcId : 0, opts);
}
