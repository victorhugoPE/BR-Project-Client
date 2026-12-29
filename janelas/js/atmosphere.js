// atmosphere.js — what the OptionWnd "Atmosfera" tab controls, in one place.
//
// Settings (persisted by OptionWnd under brpc_options):
//   atmoEnabled      master: on = atmosphere follows the clock; off = fixed
//                    noon exactly as before day/night existed
//   atmoMode         'client' (panel drives the clock; default for now) |
//                    'server' (0xEC ClientSetTime / 0xF8 SSQInfo drive it)
//   atmoHour         0..24 slider (eases there over a few seconds)
//   atmoSpeed        game hours per real hour: 6 (retail), 60, 600, 0 (paused)
//   atmoNightLights  -> nightLights.setEnabled(b)            (night-lights module)
//   atmoNightSounds  -> worldAudio.setNightSoundsEnabled(b)  (world audio)
//   atmoStarsMoon, atmoFog -> daynight.js
//   atmoRain         EXTRA, not retail (rain.js)
//   atmoRainMode     garoa | leve | moderada | forte | tempestade (rain.js RAIN_MODES)
//   atmoSky          'dinamico' (sky-dynamic.js, EXTRA) | 'original' (sky.js backdrop)
//   atmoClouds       auto | limpo | poucas | muitas | nublado (dynamic sky only)
//   atmoFogMode      auto (padrão) | desligada | limpa | leve | neblina | densa | original (fog-atmos.js)
// Every change is also broadcast as window event 'atmosphere-change'
// ({ detail: settings }) so modules that load later can hook in.

import { gameClock, RETAIL_TIME_RATIO } from './gameclock.js';
import { RAIN_MODES, DEFAULT_RAIN_MODE } from './rain.js';

export const ATMO_DEFAULTS = Object.freeze({
  atmoEnabled: true,
  atmoMode: 'client',
  atmoHour: 12,
  atmoSpeed: RETAIL_TIME_RATIO,
  atmoNightLights: true,
  atmoNightSounds: true,
  atmoStarsMoon: true,
  atmoFog: true,
  atmoRain: false,
  atmoRainMode: DEFAULT_RAIN_MODE,
  atmoSky: 'dinamico',
  atmoClouds: 'auto',
  atmoFogMode: 'auto',   // dono 2026-12-18: névoa ligada por padrão (desktop e celular); desliga nas opções
});

export const ATMO_PRESETS = Object.freeze({
  dia: { hour: 12, rain: false },
  tarde: { hour: 19.5, rain: false },
  noite: { hour: 1, rain: false },
  chuva: { hour: null, rain: true, rainMode: 'moderada' },
  garoa: { hour: null, rain: true, rainMode: 'garoa' },
  seco: { hour: null, rain: false },
});

const SSQ_ENV = { 256: 0, 257: 1, 258: 2 };

export class AtmosphereController {
  constructor({
    dayNight = null, rain = null, clock = gameClock, getSky = () => null,
    getNightLights = () => null, getWorldAudio = () => null, urlPinsHour = false,
  } = {}) {
    this.dayNight = dayNight;
    this.rain = rain;
    this.clock = clock;
    this.getSky = getSky;
    this.getNightLights = getNightLights;
    this.getWorldAudio = getWorldAudio;
    this.urlPinsHour = urlPinsHour;
    this.settings = { ...ATMO_DEFAULTS };
  }

  get serverMode() {
    return this.settings.atmoEnabled && this.settings.atmoMode === 'server';
  }

  applyAll(all) {
    for (const key of Object.keys(ATMO_DEFAULTS)) {
      if (key in all) this.settings[key] = all[key];
    }
    this._applyClock({ initial: true });
    this._applyToggles();
  }

  // -> true when the key belonged to the atmosphere tab
  applySetting(key, val, all = {}) {
    if (key === 'atmoPreset') { this.preset(val, all); return true; }
    if (!(key in ATMO_DEFAULTS)) return false;
    this.settings[key] = val;
    if (key === 'atmoHour') {
      if (this.settings.atmoEnabled && !this.serverMode) this.clock.setHour(Number(val), { smooth: true });
    } else if (key === 'atmoEnabled' || key === 'atmoSpeed' || key === 'atmoMode') {
      this._applyClock({ initial: false });
    }
    this._applyToggles();
    return true;
  }

  // Dia / Tarde / Noite / Chuva. Returns the settings it changed so the
  // window can show them.
  preset(name, all = {}) {
    const p = ATMO_PRESETS[name];
    if (!p) return {};
    const changed = {};
    if (p.hour !== null) {
      changed.atmoHour = p.hour;
      this.settings.atmoHour = p.hour;
      if (!this.settings.atmoEnabled) { changed.atmoEnabled = true; this.settings.atmoEnabled = true; }
      if (this.settings.atmoMode === 'server') { changed.atmoMode = 'client'; this.settings.atmoMode = 'client'; }
      this._applyClock({ initial: false });
      this.clock.setHour(p.hour, { smooth: true });
    }
    changed.atmoRain = p.rain;
    this.settings.atmoRain = p.rain;
    if (p.rainMode) { changed.atmoRainMode = p.rainMode; this.settings.atmoRainMode = p.rainMode; }
    this._applyToggles();
    Object.assign(all, changed);
    return changed;
  }

  _applyClock({ initial }) {
    const s = this.settings;
    const clock = this.clock;
    if (!s.atmoEnabled) {
      // fixed noon, as before
      clock.setFrozen(true);
      clock.setHour(12);
      this.dayNight?.setEnabled(false);
      return;
    }
    this.dayNight?.setEnabled(true);
    if (s.atmoMode === 'server') {
      clock.setTimeScale(RETAIL_TIME_RATIO);
      clock.setFrozen(false);
      return;     // the next 0xEC places the clock
    }
    const speed = Number(s.atmoSpeed);
    if (speed > 0) clock.setTimeScale(speed);
    clock.setFrozen(!(speed > 0));
    if (initial && !this.urlPinsHour) clock.setHour(Number(s.atmoHour));
  }

  _applyToggles() {
    const s = this.settings;
    const on = s.atmoEnabled;
    this.dayNight?.setStarsMoon(s.atmoStarsMoon);
    this.dayNight?.setFogByHour(s.atmoFog);
    const rainMode = RAIN_MODES[s.atmoRainMode] ? s.atmoRainMode : DEFAULT_RAIN_MODE;
    this.dayNight?.setRain(on && s.atmoRain, RAIN_MODES[rainMode].overcast);
    this.rain?.setMode?.(rainMode);
    this.rain?.setEnabled(on && s.atmoRain);
    const sky = this.getSky();
    sky?.setCloudMode?.(s.atmoClouds);
    sky?.setMode?.(s.atmoSky);
    sky?.setFogMode?.(s.atmoFogMode);
    this.getNightLights()?.setEnabled?.(on && s.atmoNightLights);
    const audio = this.getWorldAudio();
    audio?.setNightSoundsEnabled?.(on && s.atmoNightSounds);
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('atmosphere-change', { detail: { ...s } }));
    }
  }

  // 0xEC ClientSetTime — honoured only in 'server' mode.
  onServerTime({ minutes, ratio } = {}) {
    this.lastServerTime = { minutes, ratio };
    if (!this.serverMode) return false;
    this.clock.sync(minutes, ratio);
    return true;
  }

  // 0xF8 SSQInfo — Seven Signs sky, honoured only in 'server' mode.
  onSsqSky({ value } = {}) {
    this.lastSsqSky = value;
    if (!this.serverMode || !(value in SSQ_ENV)) return false;
    this.dayNight?.setEnvType(SSQ_ENV[value]);
    return true;
  }
}
