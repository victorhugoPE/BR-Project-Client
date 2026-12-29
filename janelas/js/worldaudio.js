// The world's own soundscape: zone music and placed ambient emitters.
//
// `assets/world/<tile>/audio.json` is written by tools/world/audio_extract.py
// out of the retail `.unr` tiles — the same actors the 2006 client reads. Two
// kinds live in it:
//
//   ambient  AmbientSoundObject actors: a sound, a world position, an audible
//            radius, a volume, a pitch, and a day/night/water type. There are
//            172,253 of them across the 100 tiles — around 1,700 on a single
//            tile. That number is the whole design problem here.
//   music    MusicVolume brushes: a BSP box and a track. Standing inside one is
//            what starts a town's theme in retail, and the boxes overlap, so
//            "which song" is a containment test, not a nearest-neighbour one.
//
// Why emitters are culled rather than all started: every live one is a looping
// AudioBufferSourceNode plus a PannerNode, and the panner is HRTF — a few
// thousand of those would cost more CPU than the renderer. Only emitters whose
// own radius actually reaches the listener are candidates, and of those we keep
// the MAX_LIVE nearest. That is not a quality compromise: a sound whose radius
// does not reach you is silent by the game's own definition, and the retail
// client does the same thing for the same reason.
//
// Re-evaluated at 4 Hz, not per frame. A footstep's worth of movement cannot
// change which emitters are audible, and the diffing allocates.

import * as THREE from 'three';
import { l2ToThree } from './coords.js';
import { audio, RADIUS_UNIT, DEFAULT_RADIUS } from './audio.js';
import { L2_TO_M } from './coords.js';
import { clockHour } from './gameclock-link.js';

const MAX_LIVE = 16;          // concurrent ambient loops
// AUTHORED poll rate: how often the listener's position is re-tested
// against every emitter. Retail does this in its own render loop; there is
// no client-side number to port.
const UPDATE_HZ = 4;
// AUTHORED 15% overshoot before an emitter stops, so a listener standing on
// the boundary does not stutter it on and off. Retail's own emitter culling
// is inside the engine and was not decoded.
const HYSTERESIS = 1.15;

// AmbientSoundType, from Engine.u's ASType1 enum:
// 0 Always, 1 Day, 2 Night, 3 Water. Retail picks day/night emitters by the
// game clock: IsSoundNight is true outside
// [6.001, 23.999] and IsSoundDay outside (0.001, 5.999) — night sounds play
// from 0h to 6h, day sounds the rest of the day.
const TYPE_ALWAYS = 0, TYPE_DAY = 1, TYPE_NIGHT = 2;
// AUTHORED crossfade (s) when the set switches at 0h/6h; retail cuts.
export const DAY_NIGHT_CROSSFADE_S = 3;

export const isSoundDay = hour => !(hour > 0.001 && hour < 5.999);
export const isSoundNight = hour => !(hour >= 6.001 && hour <= 23.999);

// Whether an emitter of `type` plays at `hour`. With night sounds disabled
// the day set always plays (the pre-clock behaviour).
export function ambientTypeActive(type, hour, nightSounds = true) {
  if (type === TYPE_DAY) return nightSounds ? isSoundDay(hour) : true;
  if (type === TYPE_NIGHT) return nightSounds ? isSoundNight(hour) : false;
  return true;   // Always, Water
}

// Which of a MusicVolume's tracks plays. original client
// FL2GameData::GetMusicName(nMusicID)) returns
// tracks[appRand() % count]: musicinfo.dat gives 266 of its 358 ids more
// than one track, and the engine draws one each time it (re)starts a
// volume's music. `rand` is the shared Core.appRand stream (native-random.js).
// Not ported: the engine's re-pick after a track ends inside the same volume
// (its silence timer is not decoded); here the chosen track loops.
export function pickZoneSong(songs, rand) {
  if (!songs?.length) return null;
  return songs[rand() % songs.length];
}

export class WorldAudio {
  constructor() {
    this.tile = null;
    this.ambient = [];        // { key, sound, pos: Vector3, radius, volume, pitch, type }
    this.music = [];          // { songs, min: Vector3, max: Vector3 }
    this.live = new Set();    // keys currently looping
    this._acc = 0;
    this._song = null;
    this._volume = null;      // the MusicVolume entry the listener is in
    this.nightSounds = true;
    this._phase = null;       // which day/night sets are active, for the crossfade
    this.hourSource = clockHour;
  }

  // Atmosfera tab: false keeps the day set at every hour.
  setNightSoundsEnabled(on) { this.nightSounds = !!on; }

  // Swap to a tile's soundscape. Stops everything the previous tile started —
  // an emitter is meaningless once its tile is unloaded.
  async load(tile, baseUrl = '/scenes') {
    if (this.tile === tile) return;
    this.stopAll();
    this.tile = tile;
    this.ambient = [];
    this.music = [];

    let data;
    try {
      const res = await audio._fetch(`${baseUrl}/${tile}/audio.json`, { signal: null, essential: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (err) {
      // Tiles converted before audio_extract.py ran simply have no soundscape.
      console.warn(`[worldaudio] ${tile}: ${err.message}`);
      return;
    }
    if (this.tile !== tile) return;   // a newer tile landed while we fetched

    for (let i = 0; i < (data.ambient || []).length; i++) {
      const a = data.ambient[i];
      const t = a.type == null ? TYPE_ALWAYS : a.type;
      this.ambient.push({
        type: t,
        key: `${tile}:${i}`,
        sound: a.sound,
        pos: l2ToThree(a.position[0], a.position[1], a.position[2]),
        // radius/volume/pitch are null where the actor omitted the property;
        // audio_extract.py deliberately does not invent UE2 class defaults, so
        // the fallbacks belong here, at the point of use. The radius fallback
        // is original client's GAudioDefaultRadius (80.0f) — the driver's own default,
        // not a chosen number.
        radius: a.radius == null ? DEFAULT_RADIUS : a.radius,
        // AUTHORED volume fallback: unlike the radius above, original client
        // exports no default volume, and an AmbientSoundObject that omits
        // SoundVolume leaves us nothing to read.
        volume: a.volume == null ? 250 : a.volume,
        pitch: a.pitch == null ? 1 : a.pitch,
      });
    }

    for (const m of (data.music || [])) {
      const songs = m.songs && m.songs.length ? m.songs : (m.song ? [m.song] : []);
      if (!songs.length || !m.bounds) continue;
      const lo = l2ToThree(m.bounds.min[0], m.bounds.min[1], m.bounds.min[2]);
      const hi = l2ToThree(m.bounds.max[0], m.bounds.max[1], m.bounds.max[2]);
      // l2ToThree negates Y, so the box corners swap on that axis.
      this.music.push({
        songs,
        min: new THREE.Vector3(Math.min(lo.x, hi.x), Math.min(lo.y, hi.y), Math.min(lo.z, hi.z)),
        max: new THREE.Vector3(Math.max(lo.x, hi.x), Math.max(lo.y, hi.y), Math.max(lo.z, hi.z)),
      });
    }
  }

  stopAll() {
    audio.abortPending();     // the old tile's emitter downloads are stale
    audio.ambientStopAll();
    this.live.clear();
    this._song = null;
    this._volume = null;
  }

  // `pos` is the listener in three-space (the character, not the camera — the
  // player's body is what stands inside a music volume).
  update(dt, pos) {
    if (!audio.ready || !audio.unlocked || !pos) return;
    this._acc += dt;
    if (this._acc < 1 / UPDATE_HZ) return;
    this._acc = 0;

    this._updateMusic(pos);
    this._updateAmbient(pos);
  }

  _updateMusic(pos) {
    // Boxes overlap (a town interior sits inside a town-wide volume); the
    // smallest containing box is the most specific and wins.
    let best = null, bestVol = Infinity;
    for (const m of this.music) {
      if (pos.x < m.min.x || pos.x > m.max.x) continue;
      if (pos.z < m.min.z || pos.z > m.max.z) continue;
      // Y is deliberately ignored: the brushes are waist-high in places and a
      // player standing on a roof or in a cellar is still in the same zone.
      const vol = (m.max.x - m.min.x) * (m.max.z - m.min.z);
      if (vol < bestVol) { best = m; bestVol = vol; }
    }
    // A track is picked when the listener enters a different volume, as the
    // engine does (see pickZoneSong). Staying inside one never re-picks.
    if (best === this._volume) return;
    this._volume = best;
    const song = best ? pickZoneSong(best.songs, () => audio.nativeRandom?.nextInt() ?? 0) : null;
    if (song === this._song) return;
    this._song = song;
    audio.music(song);        // null crossfades to silence
  }

  _updateAmbient(pos) {
    const hour = this.hourSource();
    const day = ambientTypeActive(TYPE_DAY, hour, this.nightSounds);
    const night = ambientTypeActive(TYPE_NIGHT, hour, this.nightSounds);
    const phase = (day ? 1 : 0) | (night ? 2 : 0);
    // The pass that sees the sets switch fades its starts/stops.
    const fade = this._phase !== null && phase !== this._phase ? DAY_NIGHT_CROSSFADE_S : 0;
    this._phase = phase;
    const want = [];
    for (const a of this.ambient) {
      if ((a.type === TYPE_DAY && !day) || (a.type === TYPE_NIGHT && !night)) continue;
      const d = a.pos.distanceTo(pos);
      // Same unit rule as audio.playAt, from the same source: the sound driver
      // multiplies SoundRadius by original client's GAudioMaxRadiusMultiplier (50).
      const reach = a.radius * RADIUS_UNIT * L2_TO_M;
      const limit = this.live.has(a.key) ? reach * HYSTERESIS : reach;
      if (d <= limit) want.push({ a, d });
    }
    want.sort((p, q) => p.d - q.d);
    const keep = new Set();
    for (let i = 0; i < Math.min(MAX_LIVE, want.length); i++) keep.add(want[i].a.key);

    for (const key of this.live) {
      if (!keep.has(key)) { audio.ambientStop(key, fade); this.live.delete(key); }
    }
    for (let i = 0; i < Math.min(MAX_LIVE, want.length); i++) {
      const a = want[i].a;
      if (this.live.has(a.key)) continue;
      this.live.add(a.key);
      audio.ambientStart(a.key, a.sound, a.pos,
                         { volume: a.volume, radius: a.radius, fadeIn: fade });
    }
  }

  // for verification
  get liveCount() { return this.live.size; }
  get currentSong() { return this._song; }
}

export const worldAudio = new WorldAudio();
