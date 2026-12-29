// abnormalvfx.js — persistent abnormal-state visuals of an actor, driven by the
// server mask (UserInfo / CharInfo / NpcInfo, gateway field `abnormal`).

import * as THREE from 'three';
import { L2_TO_M } from './coords.js';

export const ABNORMAL_BITS = Object.freeze({
  BLEEDING: 0x1, POISON: 0x2, FIRE: 0x4, WATER: 0x8, WIND: 0x10, SOIL: 0x20,
  STUN: 0x40, SLEEP: 0x80, SILENCE: 0x100, ROOT: 0x200, PARALYZE: 0x400,
  FLESH_STONE: 0x800, BIGHEAD: 0x2000, FIRE_AREA: 0x4000, STEALTH: 0x100000,
});

// anchor: e_bone (head), centre (Actor.Location) or feet. `every` = the DOT
// respawn period set by *::Init (3.0, first one immediate). Silent Dark emptied
// a_u000_a (poison), so only its sound remains.
const DOT = { cls: 'a_u001_a', anchor: 'centre', size: 'body', every: 3 };
const EFFECTS = [
  [ABNORMAL_BITS.BLEEDING, DOT], [ABNORMAL_BITS.FIRE, DOT],
  [ABNORMAL_BITS.WATER, DOT], [ABNORMAL_BITS.WIND, DOT],
  [ABNORMAL_BITS.POISON, { every: 3, anchor: 'centre', sound: 'skillsound.curse_poison_shot' }],
  [ABNORMAL_BITS.SOIL, { ...DOT, cls: 'a_u008_a', sound: 'skillsound3.soil_shot' }],
  [ABNORMAL_BITS.FIRE_AREA, { cls: 'a_u007_a', anchor: 'centre', size: 'radius', every: 3 }],
  [ABNORMAL_BITS.STUN, { cls: 'a_u002_a', anchor: 'head' }],
  [ABNORMAL_BITS.SLEEP, { cls: 'a_u004_a', anchor: 'head' }],
  [ABNORMAL_BITS.SILENCE, { cls: 'a_u005_a', anchor: 'head' }],
  [ABNORMAL_BITS.ROOT, { cls: 'a_u006_a', anchor: 'feet', size: 'radius' }],
];

// e_bone socket origin on Bip01_head: (0,0,7.2..9.7) UU, above the head (equipment.js).
// APawn (00010.c:5846-5895): looped while the hero bit is on, scale radius/9,
// attached to the actor; it is not an abnormal state, so death keeps it.
const HERO_AURA = { cls: 'e_u091_aura', anchor: 'centre', size: 'radius', onCorpse: true };

const E_BONE_UP = 8.5 * L2_TO_M;
let _player = {};
/** main.js injects {playEffectClass(name, opts) -> {stop()}, playSound(ref, position)}. */
export function setAbnormalEffectPlayer(player) { _player = player || {}; }

export class AbnormalVFXManager {
  constructor(actor) {
    this.actor = actor; // Character or NPC/player entity
    this.mask = 0;
    this.effects = new Map(); // bit -> effect instance
    this.originalMaterials = new Map();
  }

  setMask(mask) {
    mask = this.actor.dead ? 0 : mask >>> 0;
    if (this.mask === mask) return;
    this.mask = mask;
    for (const [bit, spec] of EFFECTS) this._syncEffect(bit, () => this._createClassVFX(spec));
    this._syncEffect(ABNORMAL_BITS.BIGHEAD, () => this._createBigHeadVFX());
    this._syncEffect(ABNORMAL_BITS.STEALTH, () => this._createStealthVFX());
    this._syncEffect(ABNORMAL_BITS.PARALYZE, () => this._createParalyzeVFX());
    this._syncEffect(ABNORMAL_BITS.FLESH_STONE, () => this._createFleshStoneVFX());
  }

  setHero(hero) {
    const fx = this.effects.get('hero');
    if (hero && !fx) this.effects.set('hero', this._createClassVFX(HERO_AURA));
    else if (!hero && fx) {
      fx.destroy();
      this.effects.delete('hero');
    }
  }

  _syncEffect(bit, factory) {
    const active = (this.mask & bit) !== 0;
    if (active && !this.effects.has(bit)) {
      const fx = factory();
      if (fx) this.effects.set(bit, fx);
    } else if (!active && this.effects.has(bit)) {
      const fx = this.effects.get(bit);
      fx.destroy();
      this.effects.delete(bit);
    }
  }

  // The handle follows the anchor and retires itself once the actor dies, is
  // hidden or leaves the scene (follow() returns null).
  _createClassVFX(spec) {
    const at = new THREE.Vector3();
    const head = spec.anchor === 'head' ? this._findHeadBone() : null;
    let ended = false, handle = null, clock = spec.every || 0;
    const follow = () => {
      const { group, dead } = this.actor;
      if (ended || (dead && !spec.onCorpse) || !group.parent || group.visible === false) return null;
      if (head) {
        head.getWorldPosition(at);
        at.y += E_BONE_UP;
        return at;
      }
      at.copy(group.position);
      // a missing e_bone falls back to the collision centre (Actor.Location)
      if (spec.anchor !== 'feet') at.y += (this.actor.collisionHeight || 23) * L2_TO_M;
      return at;
    };
    const spawn = () => {
      const position = follow();
      if (!position) return false;
      if (spec.sound) _player.playSound?.(spec.sound, position);
      if (spec.cls) {
        const radius = this.actor.collisionRadius || 9, height = this.actor.collisionHeight || 23;
        const scale = spec.size === 'radius' ? radius / 9
          : spec.size === 'body' ? Math.max(1, Math.sqrt(radius * height / 207)) : 1;
        handle = _player.playEffectClass?.(spec.cls, { position, follow, scale }) || null;
      }
      return true;
    };
    const fx = {
      update: (dt) => {
        if (spec.every) {
          clock += dt;
          if (clock >= spec.every && spawn()) clock %= spec.every;
        } else if (!handle || handle.done) spawn();
      },
      destroy: () => { ended = true; handle?.stop(); },
    };
    fx.update(0);
    return fx;
  }

  // --- BIGHEAD: Escala 2.0x no osso da cabeça ---
  _createBigHeadVFX() {
    const headBone = this._findHeadBone();
    if (headBone) headBone.scale.set(2.0, 2.0, 2.0);
    return {
      update: () => {
        if (headBone) headBone.scale.set(2.0, 2.0, 2.0);
      },
      destroy: () => {
        if (headBone) headBone.scale.set(1.0, 1.0, 1.0);
      }
    };
  }

  // --- STEALTH: Camuflagem translúcida (opacidade 0.25) ---
  _createStealthVFX() {
    this._setOpacity(0.25);
    if (this.actor.shadow) this.actor.shadow.setVisible(false);
    return {
      update: () => {},
      destroy: () => {
        this._restoreOpacity();
        if (this.actor.shadow) this.actor.shadow.setVisible(true);
      }
    };
  }

  // --- PARALYZE: Trava esqueleto ---
  _createParalyzeVFX() {
    if (this.actor.mixer) this.actor.mixer.timeScale = 0;
    return {
      update: () => { if (this.actor.mixer) this.actor.mixer.timeScale = 0; },
      destroy: () => { if (this.actor.mixer) this.actor.mixer.timeScale = 1.0; }
    };
  }

  // --- FLESH_STONE: Petrificação cinza ---
  _createFleshStoneVFX() {
    if (this.actor.mixer) this.actor.mixer.timeScale = 0;
    this._setStoneMaterial();
    return {
      update: () => { if (this.actor.mixer) this.actor.mixer.timeScale = 0; },
      destroy: () => {
        if (this.actor.mixer) this.actor.mixer.timeScale = 1.0;
        this._restoreMaterials();
      }
    };
  }

  _findHeadBone() {
    let bone = null;
    this.actor.group.traverse(child => {
      if (child.isBone && (child.name.toLowerCase().replace(/[ _]/g, '') === 'bip01head')) {
        bone = child;
      }
    });
    return bone;
  }

  _setOpacity(op) {
    this.actor.group.traverse(child => {
      if (child.isMesh && child.material) {
        if (!this.originalMaterials.has(child.id)) {
          this.originalMaterials.set(child.id, { transparent: child.material.transparent, opacity: child.material.opacity });
        }
        child.material.transparent = true;
        child.material.opacity = op;
      }
    });
  }

  _restoreOpacity() {
    this.actor.group.traverse(child => {
      if (child.isMesh && child.material && this.originalMaterials.has(child.id)) {
        const orig = this.originalMaterials.get(child.id);
        child.material.transparent = orig.transparent;
        child.material.opacity = orig.opacity;
      }
    });
  }

  _setStoneMaterial() {
    this.actor.group.traverse(child => {
      if (child.isMesh && child.material) {
        if (!this.originalMaterials.has(child.id)) {
          this.originalMaterials.set(child.id, child.material.clone());
        }
        child.material.color = new THREE.Color(0x71717a);
        child.material.roughness = 0.95;
      }
    });
  }

  _restoreMaterials() {
    this.actor.group.traverse(child => {
      if (child.isMesh && child.material && this.originalMaterials.has(child.id)) {
        child.material = this.originalMaterials.get(child.id);
      }
    });
  }

  update(dt) {
    if (this.actor.dead && this.mask) { this.setMask(0); return; }
    for (const fx of this.effects.values()) fx.update(dt);
  }

  destroy() {
    for (const fx of this.effects.values()) fx.destroy();
    this.effects.clear();
    this.mask = 0;
  }
}
