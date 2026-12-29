// Browser combat sound presentation. Bindings preserve original references
// and skill row/layer/gain data; native skill sound selection is verified by
// tools/ui/check_cast_sound_native.py. Event timing, spatial audio, NPC bank
// policy and weapon gain assumptions are separate parity gaps (see callsites).

import { audio, AUDIO_PRIORITY } from './audio.js';
import { skillSoundPhase, skillSoundVoice } from './skillsound-binding.js';

const BINDINGS_URL = '/audio/bindings.json';

// Authored names with no object of that exact name; the same sound ships under
// the corrected spelling / sibling bank. antaras_creak and antars_ground_wave
// have no counterpart and stay silent.
const SOUND_ALIAS = {
  'skillsound4.doublewind_explotion': 'skillsound4.doublewind_explosion',
  'skillsound.fiend_wind_explotion': 'skillsound2.fiend_wind_explotion',
};
// SocialAction 15: APawn::SpawnNTransientEffect(0x4e22) reads
// GetSkillSoundData(0x4e22 = 20002) -> SkillSound.levelup (engine 00023.c).
const LEVEL_UP_SOUND_ID = 20002;
// Item skills with no visual object in the original, hence no sound
// 3.2).
const isMuted = (skillId, level) => skillId === 2320 || skillId === 2094 || (skillId === 2036 && level === 2);

export class GameSound {
  constructor() {
    this.names = null;
    this.npc = null;
    this.skillSoundIndex = null;
    this.weapon = null;
    this.ready = false;
    // npcId per entity id, so a hit on entity 268435 can find its creature's
    // sound bank — the attack event only carries entity ids.
    this._npcOf = new Map();
    this._weaponId = 0;      // our own equipped weapon, for our own hit sounds
    this._generation = 0;
    this._timers = new Set();
    this._castSounds = new Map();   // casterId -> playing start-sound handles
  }

  // fetchAsset: the same scheduler-backed loader audio.init() takes (P3).
  async load({ fetchAsset = null } = {}) {
    try {
      const res = await (fetchAsset
        ? fetchAsset(BINDINGS_URL, { priority: AUDIO_PRIORITY, essential: true })
        : fetch(BINDINGS_URL));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const b = await res.json();
      this.names = b.names.map(n => SOUND_ALIAS[n.toLowerCase()] || n);
      this.npc = b.npc;
      this.skillSoundIndex = { ...b, names: this.names };
      this.weapon = b.weapon;
      this.ready = true;
    } catch (err) {
      console.warn('[gamesound] no bindings, combat will be silent:', err.message);
      this.ready = false;
    }
    return this.ready;
  }

  _refs(indices) {
    if (!indices || !indices.length) return null;
    return indices.map(i => this.names[i]);
  }

  // ---- entity bookkeeping ----------------------------------------------

  // Called on addNpc so later hits can resolve the creature's sound bank, and
  // so its sounds are already decoded before the first blow lands.
  trackNpc(entityId, npcId) {
    if (!this.ready || npcId == null) return;
    this._npcOf.set(entityId, npcId);
    const rec = this.npc[String(npcId)];
    if (!rec) return;
    const warm = [];
    for (const k of ['a', 'd', 'm']) {
      const refs = this._refs(rec[k]);
      if (refs) warm.push(...refs);
    }
    audio.prefetch(warm);
  }

  forget(entityId) { this._npcOf.delete(entityId); }
  clear() {
    this._generation++;
    for (const timer of this._timers) clearTimeout(timer);
    this._timers.clear();
    this._npcOf.clear();
    this._castSounds.clear();
  }

  // Retire pending positional audio decoding when the world/session changes.
  // This does not stop audio already playing (stopCast does, per caster).
  _sessionGuard() {
    const generation = this._generation;
    return () => generation === this._generation;
  }

  setWeapon(itemId) {
    this._weaponId = itemId || 0;
    if (!this.weapon) return;
    const rec = this.weapon[String(this._weaponId)];
    if (rec) audio.prefetch(this._refs(rec.h) || []);
  }

  // ---- combat -----------------------------------------------------------

  // A landed blow: the impact on the victim plus the victim's reaction. When
  // WE are the attacker the weapon's own impact sound plays too — that is the
  // sound the player is listening for, and it comes from the weapon table, not
  // the target.
  //
  // Everything here is the HIT, so it waits the server's hitDelay (the same
  // moment the damage float appears) and a miss plays none of it. The
  // attacker's own impact bank is npcgrp attack_sound — ItemSound.fist_* /
  // sword_* / spear_* / hammer_*, the same family as weapongrp item_sound —
  // so it sounds at the victim, whoever the victim is (the local player
  // included). It used to play as a "swing" at the attacker on packet
  // arrival, ~1 s before the blow. No player defense/damage-voice bank is
  // exported to bindings.json yet, so a player victim hears only the blow.
  attack(msg, pos, selfId) {
    if (!this.ready || !pos || msg.miss) return;
    const at = { x: pos.x, y: pos.y, z: pos.z };   // callers reuse scratch vectors
    const isCurrent = this._sessionGuard();
    const hit = () => this._hit(msg, at, selfId, isCurrent);
    if (!(msg.hitDelay > 0)) { hit(); return; }
    const timer = setTimeout(() => {
      this._timers.delete(timer);
      if (isCurrent()) hit();
    }, msg.hitDelay);
    this._timers.add(timer);
  }

  _hit(msg, pos, selfId, isCurrent) {
    const npcId = this._npcOf.get(msg.targetId);
    const rec = npcId != null ? this.npc[String(npcId)] : null;
    if (rec) {
      const opts = { volume: rec.v, radius: rec.r, isCurrent }; // npcgrp's own
      audio.playOneOf(this._refs(rec.d), pos, opts);   // impact on the hide
      audio.playOneOf(this._refs(rec.m), pos, opts);   // the creature's cry
    }

    const atkNpc = this._npcOf.get(msg.id);
    const atkRec = atkNpc != null ? this.npc[String(atkNpc)] : null;
    if (atkRec) audio.playOneOf(this._refs(atkRec.a), pos,
      { volume: atkRec.v, radius: atkRec.r, isCurrent });   // its weapon landing

    if (msg.id === selfId && this._weaponId) {
      const w = this.weapon[String(this._weaponId)];
      // AUTHORED volume and radius: weapongrp gives item_sound its four
      // impact names but no volume and no radius for them, and bindings.json
      // therefore ships none. Nothing decoded fixes these two numbers.
      if (w) audio.playOneOf(this._refs(w.h), pos,
        { volume: 250, radius: 40, isCurrent });
    }
  }

  // Existing death presentation reuses the creature's damage bank. Its
  // native selection policy and timing still need source call-site proof.
  die(entityId, pos) {
    this.stopCast(entityId);
    if (!this.ready || !pos) return;
    const npcId = this._npcOf.get(entityId);
    const rec = npcId != null ? this.npc[String(npcId)] : null;
    if (rec) {
      audio.playOneOf(this._refs(rec.m), pos,
                      { volume: rec.v, radius: rec.r, isCurrent: this._sessionGuard() }); // npcgrp's own
    }
    this.forget(entityId);
  }

  // ---- skills -----------------------------------------------------------

  // Native PlaySkillSound visits all three source layers of the requested
  // phase, in order. The DAT loader transposes what the old parser calls
  // spell/shot/exp groups: each group is one complete three-phase layer.
  // Sound row selection has original last-exact / first-level-one precedence;
  // visual Agent lookup remains a separate exact-level rule.
  // The caller (skills.js clock) owns the timing. Ordinary voice identity must be supplied explicitly.
  _play(phase, skillId, pos, level, meshType, casterId = null) {
    if (!this.ready || !pos || isMuted(skillId, level)) return false;
    const type = { c: 1, s: 2, x: 3 }[phase];
    const sounds = skillSoundPhase(this.skillSoundIndex, skillId, level, type);
    if (sounds === null) return false;
    const isCurrent = this._sessionGuard();
    const handles = sounds.map(sound => audio.playAt(sound.ref, pos,
      { volume: sound.volume, radius: sound.radius, isCurrent }));
    const voice = skillSoundVoice(this.skillSoundIndex, skillId, level, type, meshType);
    if (voice) handles.push(audio.playAt(voice.ref, pos,
      { volume: voice.volume, radius: voice.radius, isCurrent }));
    if (casterId != null) {
      const live = (this._castSounds.get(casterId) || []).filter(h => !h.done);
      this._castSounds.set(casterId, live.concat(handles.filter(Boolean)));
    }
    return sounds.length > 0 || voice !== null;
  }

  /** Start-of-cast sound. With casterId it can be interrupted by stopCast();
   *  omit it for bodyless item skills, which do not die with a cast. */
  cast(skillId, pos, level, meshType, casterId = null) {
    return this._play('c', skillId, pos, level, meshType, casterId);
  }

  /** Native StopSpellSound: MagicSkillCanceled or death of the caster. */
  stopCast(casterId) {
    for (const h of this._castSounds.get(casterId) || []) h.stop();
    this._castSounds.delete(casterId);
  }

  /** Shot sound + throw voice, once per cast (the caller owns the clock). */
  shot(skillId, casterPos, level, voiceIndex) {
    return this._play('s', skillId, casterPos, level, voiceIndex);
  }

  /** SocialAction sound; only the level up (15) has a sound entry. */
  social(actionId, pos) {
    return actionId === 15 && this._play('c', LEVEL_UP_SOUND_ID, pos, 1);
  }

  /** Explosion (type 3) sound, timed by the caller at projectile arrival. */
  impact(skillId, pos, level) { return this._play('x', skillId, pos, level); }

  // ---- items ------------------------------------------------------------

  equip(itemId) {
    if (!this.ready) return;
    const rec = this.weapon[String(itemId)];
    if (rec && rec.e != null) audio.play2D(this.names[rec.e], { bus: 'ui' });
  }
}

export const gameSound = new GameSound();

// Existing interface filename mappings are retained for compatibility.
// Original assets establish these names, but filenames alone do not prove
// native UI event bindings or the default-window sound policy below.
export const UI_SOUND = {
  click:          'interfacesound.click_01',
  questAccept:    'interfacesound.quest_accept_01',
  // Retained asset reference; this module has no verified event binding for it.
  scShot01:       'interfacesound.sc_shot_01',
  open:           'interfacesound.system_open_01',
  close:          'interfacesound.system_close_01',
};

// Window -> existing [open, close] pair. These filename-based assignments and
// inherited fallback require native UI call-site verification. They are not
// covered by the native skill-sound row/layer proof.
export const UI_WINDOW_SOUND = {
  _default:      ['interfacesound.system_open_01',     'interfacesound.system_close_01'],
  InventoryWnd:  ['interfacesound.inventory_open_01',  'interfacesound.inventory_close_01'],
  WorldMapWnd:   ['interfacesound.map_open_01',        'interfacesound.map_close_01'],
  CharSheet:     ['interfacesound.charstat_open_01',   'interfacesound.charstat_close_01'],
};
