// Native (engine-compiled) skill effects: data loading and pure planning.
//
// The original client picks a skill's visual in three ways (doc/specs/
// skills-fx-silent-dark/PLANO.md section 1): a SkillVisualEffect Agent (the
// only path skillvfx.js plays by itself), then, for skills WITHOUT an Agent,
//   cast_style == 0  -> APawn::SpawnNTransientEffect  (items, scrolls, shots)
//   cast_style != 0  -> APawn::SkillEffectInit/PreShot/Shot/Explosion/
//                       Channeling + UnionDDTarget  (legacy switches by id)
// Both tables are compiled into original client; tools/dat/ extracts them into
//   /gamedata/skillfx-native.json  (l2-interlude-skillfx-native-v1)
//   /gamedata/soulshot.json        (l2-interlude-soulshot-v1)
// This module only loads those two files and turns a row of them into a plan.
// It has no three.js dependency, so node tests can drive it directly; the
// drawing and the timeline live in skillvfx.js.
//
// A missing or malformed file degrades to "no native effect" with ONE console
// warning; nothing here ever throws into the packet handlers.

import { assetVersionsReady, versionedAssetUrl } from './asset-versions.js';
import { skillAnimMeta, skillAnimInfo } from './gamedata.js';

export const SOULSHOT_URL = '/gamedata/soulshot.json';
export const NATIVE_FX_URL = '/gamedata/skillfx-native.json';
const SOULSHOT_FORMAT = 'l2-interlude-soulshot-v1';
const NATIVE_FX_FORMAT = 'l2-interlude-skillfx-native-v1';

// soulshot.int section order = the AnimType (weapongrp `handness`) index the
// engine reads LH/RH with (report 01 section 1.3; equipment.js stanceFor uses
// the same domain). Index -> section key of soulshot.json `hands`.
export const WEAPON_KEYS = Object.freeze(['HAND', '1HS', '2HS', 'DUAL', 'POLE', 'BOW', 'THROW', 'DUALFIST']);
// APawn::SpawnNTransientEffect, per hand: 0 -> OnBooks, 1 -> OnSticks only when
// the hand mesh is longer than 12 (unknown length counts as long, default 30).
export const STICKS_MIN_LENGTH_UU = 12;
export const STICKS_DEFAULT_LENGTH_UU = 30;
// LH + OnBooks: RelativeRotation = FRotator(0, 0x4000, 0) = yaw 90 degrees.
export const BOOKS_LEFT_YAW = Math.PI / 2;
// APawn::GetLHandBoneName / GetRHandBoneName (equipment.js header).
export const HAND_BONES = Object.freeze({ lh: 'Weapon_L_Bone', rh: 'Weapon_R_Bone' });

// ---- loading ---------------------------------------------------------------

const defaultFetchJson = (url) => assetVersionsReady()
  .then(() => fetch(versionedAssetUrl(url)))
  .then(r => (r.ok ? r.json() : null));
let _loaders = { fetchJson: defaultFetchJson, skillAnim: () => skillAnimMeta() };
let _data = { soulshot: null, native: null, anim: null };
let _promise = null;
const _warned = new Set();

export function warnOnce(key, message) {
  if (_warned.has(key)) return;
  _warned.add(key);
  console.warn(message);
}

/** Test/embedding hook: replace the fetchers; forgets everything loaded. */
export function setNativeFxLoaders(overrides = {}) {
  _loaders = { fetchJson: defaultFetchJson, skillAnim: () => skillAnimMeta(), ...overrides };
  _data = { soulshot: null, native: null, anim: null };
  _promise = null;
  _warned.clear();
}

async function loadOne(url, format) {
  let json = null;
  try { json = await _loaders.fetchJson(url); } catch { json = null; }
  if (json && typeof json === 'object' && json.format === format) return json;
  warnOnce(url, json
    ? `[skillfx] ${url}: unexpected format ${JSON.stringify(json.format)}, native effects of this kind disabled`
    : `[skillfx] ${url} unavailable, native effects of this kind disabled`);
  return null;
}

/** Lazy, cached, never rejects. Resolves to the same object nativeFxData()
 *  returns afterwards. */
export function loadNativeFxData() {
  if (!_promise) {
    _promise = Promise.all([
      loadOne(SOULSHOT_URL, SOULSHOT_FORMAT),
      loadOne(NATIVE_FX_URL, NATIVE_FX_FORMAT),
      Promise.resolve().then(() => _loaders.skillAnim()).catch(() => null),
    ]).then(([soulshot, native, anim]) => {
      _data = { soulshot, native, anim: anim || null };
      return _data;
    });
  }
  return _promise;
}

/** What has loaded so far (nulls until loadNativeFxData() settles). */
export function nativeFxData() { return _data; }

// ---- cast_style / resolution --------------------------------------------

/** skillgrp cast_style of one exact skill level, or null when unknown. skillanim
 *  carries it as `style` (tools/dat/build_skillanim.py). */
export function castStyleOf(anim, skillId, level) {
  const row = skillAnimInfo(anim, skillId, level);
  return row && Number.isInteger(row.style) ? row.style : null;
}

// APawn::InitSkillProcess (engine 00002.c:7689-7766): seconds between the shot
// and the end of the hit time. `flyingTime` is the Agent's (null = no Agent).
// native-castschedule.js applies the same rule to the body clips, so the effect
// clock and the animated release meet on the same instant.
const MIN_SHOT_LEAD_S = 0.15, PROJECTILE_LEAD_S = 0.4;
export function shotLead(style, flyingTime = null) {
  if (flyingTime != null) {
    if (flyingTime >= MIN_SHOT_LEAD_S) return flyingTime;
    return style === 3 ? 0 : MIN_SHOT_LEAD_S;
  }
  if ([2, 5, 8, 10].includes(style)) return PROJECTILE_LEAD_S;
  if (style === 3 || style === 12) return 0;
  return style === 14 ? 2 : MIN_SHOT_LEAD_S;
}

// AnimNotify_Channeling sits 2.667 s into castLong (3.833 s) on all 14 player
// models; both follow the 0.2 s tween.
const CAST_TWEEN_S = 0.2, CHANNEL_NOTIFY_S = 2.667, CHANNEL_PHASE_S = 3.833;
/** {at, life} in seconds of a cast's ChannelingActions; null when the shot comes
 *  first. life: TriggerChanneling, ShotTime - end of phase 0 + 0.4667. */
export function channelPlan(shotTime, rate = 1) {
  const r = rate > 0 ? rate : 1;
  const at = (CAST_TWEEN_S + CHANNEL_NOTIFY_S) / r;
  if (!(shotTime > at)) return null;
  return { at, life: Math.max(0.1, shotTime - (CAST_TWEEN_S + CHANNEL_PHASE_S) / r + 0.46666667) };
}

// ---- native placement ---------------------------------------------------------
//
// skillfx-native.json carries per effect `at` ('feet' | 'head' of the collision
// cylinder, absent = centre), `fw` (PHYS_Trailer: follows the actor), `off`
// ([radii ahead, radii aside, heights up]), `size` and `life`. The points the
// compiled code computes by itself are here, read from the spawn call sites of
// original client (per note):
//   front  radii ahead of the actor      back  radii from the target toward the caster
//   up     cylinder heights              on    the actor really used
const FRONT_1 = Object.freeze({ front: 1 });
const FRONT_2 = Object.freeze({ front: 2 });
const BURST_1 = Object.freeze({ on: 'caster', front: 1 });
const BURST_2 = Object.freeze({ on: 'caster', front: 2 });
const CONTACT = Object.freeze({ on: 'target', back: 0.5 });
const FEET = Object.freeze({ up: -1, fw: 1 });
const NATIVE_POINT = Object.freeze({
  // RelativeTrailOffset.X = CollisionRadius (0x1f8067, 0x1f43c5) or twice it (0x1f8df0)
  m_u000_b: FRONT_1, m_u026_b: FRONT_1, m_u037_b: FRONT_1, m_u038_b: FRONT_1, m_u039_b: FRONT_1,
  m_u024_a: FRONT_2, m_u025_a: FRONT_2, m_u027_a: FRONT_2, m_u028_a: FRONT_2, m_u034_a: FRONT_2, m_u800_a: FRONT_2,
  m_u006_b: Object.freeze({ up: 1 }),                               // 0x1f7d8c
  m_u037_a: FEET, m_u039_a: FEET, e_u011_a: FEET,                   // 0x1f43c5, 00010.c:12495
  m_u037_c: BURST_1, m_u039_c: BURST_1,                             // 0x207e32, 0x20100c
  m_u024_b: BURST_2, m_u025_b: BURST_2, m_u034_b: BURST_2,          // 0x209ac8, 0x209e3c, 0x202528
  p_u004_a: CONTACT, m_u019_b: CONTACT, m_u031_b: CONTACT, s_u015_b: CONTACT,   // 0x208e27, 0x209427
  s_u019_b: CONTACT, s_u020_b: CONTACT, s_u513_c: CONTACT, s_u509_d: CONTACT,   // 0x1fefa7, 0x1ffc58, 0x1fdbc2
  m_u021_b: Object.freeze({ up: -1 }),                              // 0x207182
  s_u007_b: Object.freeze({ up: 1 }),                               // 0x202c33
  m_u003_c: Object.freeze({ on: 'target', up: 1, fw: 1 }),          // 0x20bb26
  m_u030_b: Object.freeze({ on: 'caster', up: 2 }),                 // 0x202153
  e_u005_a: Object.freeze({ on: 'caster' }),                        // retry.c:4408, stays at the departure point
  // the drain flies from the victim back to the caster, from rest (retry.c:4926-4990)
  m_u003_b: Object.freeze({ drain: true, speed: 0.1, accel: 450 }),
});
// SkillEffectExplosion: on the hit actor, 1.2 radii back along the flight, except
// these, trailed on its Location (0x1e64da, 0x1e7650).
const EXPLOSION_BACK = 1.2;
const EXPLOSION_ON_BODY = new Set(['m_u006_e', 's_u015_b']);
// SkillEffectInit writes ShotTime into the LifeSpan (+0xe8) of what sits on a bone,
// of what floats ahead of the caster and of these: gone at the shot, no fade.
const ENDS_AT_SHOT = new Set(['e_u031_a', 'm_u006_b']);
const HEIGHT_OF = { feet: -1, head: 1, 1: -1, 3: 1 };
// AdjustparticleLife(10): what the crystals start with before the engine
// stretches them to their song (whose length the browser does not have).
const SONG_LIFE_S = 10;

/** Resolved placement of one table effect in `phase` (init | channel | preShot |
 *  shot | explosion | union | transient). */
export function nativePlacement(effect, phase) {
  const own = NATIVE_POINT[effect.cls] || {};
  const up = HEIGHT_OF[effect.at] ?? effect.off?.[2] ?? own.up ?? 0;
  if (phase === 'explosion') {
    const onBody = up !== 0 || EXPLOSION_ON_BODY.has(effect.cls);
    return { on: effect.on === 'caster' ? 'caster' : 'target', up, front: 0,
      back: onBody ? 0 : EXPLOSION_BACK, follow: onBody, size: 1, life: null };
  }
  return { on: own.on || effect.on || 'caster', up, front: effect.off?.[0] ?? own.front ?? 0,
    untilShot: phase === 'init' && !!(effect.bone || own.front || ENDS_AT_SHOT.has(effect.cls)),
    back: own.back || 0, follow: !!(effect.fw ?? own.fw), size: effect.size ?? 1,
    life: effect.life === 'sound' ? SONG_LIFE_S : effect.life ?? null,
    ...(own.drain ? { drain: true, speed: own.speed, accel: own.accel } : {}) };
}

// The flying skill arrow: a mesh projectile (DrawType DT_Mesh, no emitters), held
// by the pawn from AttackPreShot and released by the shot (0x1fd93e).
export const ARROW_CLASS = 's_u003_d';

const levelApplies = (entry, level) => !Array.isArray(entry?.levels) || entry.levels.includes(level);
const effectList = (v) => (Array.isArray(v) ? v.filter(e => e && typeof e.cls === 'string' && e.cls) : []);

export const LEGACY_PHASES = Object.freeze(['init', 'channel', 'preShot', 'shot', 'explosion', 'union']);

/** The native effect plan of a skill that has NO SkillVisualEffect.
 *    cast_style 0  -> {kind:'transient', effects}      (played once, no launch phase)
 *    cast_style !=0 -> {kind:'legacy', init, channel, preShot, shot, explosion, union}
 *  null when there is nothing to play (unknown level/style, no table row, level
 *  not covered by the row) -- the skill then stays without a visual. */
export function resolveNativeSkill(native, anim, skillId, level) {
  if (!native || !Number.isInteger(skillId) || !Number.isInteger(level)) return null;
  const style = castStyleOf(anim, skillId, level);
  if (style === null) return null;
  const key = String(skillId);
  if (style === 0) {
    const row = native.transient?.[key];
    if (!row || !levelApplies(row, level)) return null;
    const effects = effectList(row.effects);
    return effects.length ? { kind: 'transient', style, effects } : null;
  }
  let row = native.legacy?.[key];
  if (row?.variants) row = row.variants.find(v => levelApplies(v, level));   // 5007 Frintessa, by level
  if (!row || !levelApplies(row, level)) return null;
  const plan = { kind: 'legacy', style };
  let any = false;
  for (const phase of LEGACY_PHASES) {
    plan[phase] = effectList(row[phase]);
    if (plan[phase].length) any = true;
  }
  return any ? plan : null;
}

// ---- social actions ----------------------------------------------------------

// UGameEngine::OnSocialAction (engine 00006.c:29120): these SocialAction ids
// are not emotes but APawn::SpawnNTransientEffect calls. 15 -> 0x4e22, which
// jumps to the 0x84a case (LineageEffect.e_u004_a, level up); 16 -> 0x4e24
// (e_u091_a, noblesse/subclass). A monster/pet only takes 15. 17 (cursed
// weapon level up, 0x4e25) needs the weapon id and attach bones: not ported.
const SOCIAL_EFFECTS = Object.freeze({ 15: 'e_u004_a', 16: 'e_u091_a' });

/** Effect class for a SocialAction id, or null when it is an ordinary emote.
 *  Both sit on the actor's feet and follow it (00008.c:26600-26640). */
export function socialEffectClass(actionId, { isNpc = false } = {}) {
  if (isNpc && actionId !== 15) return null;
  return SOCIAL_EFFECTS[actionId] ?? null;
}

// ---- shots -----------------------------------------------------------------

/** {kind:'soulshot'|'spiritshot', grade, blessed?} for one of the shot skill ids. */
export function shotInfo(soulshot, skillId) {
  const row = soulshot?.shots?.[String(skillId)];
  return row && (row.kind === 'soulshot' || row.kind === 'spiritshot') && Number.isInteger(row.grade) ? row : null;
}

const stripPackage = (cls) => String(cls || '').split('.').pop();

/** Every class an activation flash can use, for preloading. */
export function shotFlashClasses(soulshot) {
  const out = new Set();
  for (const rows of Object.values(soulshot?.effects || {})) for (const row of rows || []) {
    for (const type of ['sticks', 'books']) if (row?.[type]) out.add(stripPackage(row[type]));
  }
  return [...out];
}

/** The activation flash of one shot for one wielded weapon: one entry per hand
 *  (LH first, then RH, as APawn::SpawnNTransientEffect does), each
 *    {hand:'lh'|'rh', type:'sticks'|'books', cls, bone, yaw, sticksLength|null}
 *  `handness` is the right-hand weapon's AnimType (weapongrp handness 0..7;
 *  null/undefined = nothing wielded = HAND). `lengthUU` is the hand mesh length
 *  when known; unknown counts as long (the engine default 30). Empty when the
 *  table has no row for it -- never invented.
 *  `occupied` ({lh, rh} booleans) says which hands hold a mesh: the engine
 *  spawns nothing on a hand without one (00008.c:26675-26688, the hand-mesh
 *  lookup falls through when it finds none). Omitted = both hands count. */
export function planShotFlash(soulshot, info, { handness = null, lengthUU = null, occupied = null } = {}) {
  if (!soulshot || !info) return [];
  const rows = soulshot.effects?.[info.kind];
  const row = Array.isArray(rows) ? rows.find(r => r?.grade === info.grade) : null;
  if (!row) return [];
  const idx = Number.isInteger(handness) ? handness : 0;
  const hands = soulshot.hands || {};
  const slot = hands[WEAPON_KEYS[idx]] ?? hands[String(idx)] ?? null;
  if (!slot) return [];
  const out = [];
  for (const hand of ['lh', 'rh']) {
    const v = slot[hand];
    if (v !== 0 && v !== 1) continue;                    // -1 (or absent): nothing in this hand
    if (occupied && !occupied[hand]) continue;           // empty hand: the engine finds no mesh
    const sticks = v === 1 && (lengthUU == null || lengthUU > STICKS_MIN_LENGTH_UU);
    const type = sticks ? 'sticks' : 'books';
    const cls = stripPackage(row[type]);
    if (!cls) continue;
    out.push({
      hand, type, cls, bone: HAND_BONES[hand],
      yaw: hand === 'lh' && type === 'books' ? BOOKS_LEFT_YAW : 0,
      sticksLength: sticks ? (lengthUU ?? STICKS_DEFAULT_LENGTH_UU) : null,
    });
  }
  return out;
}
