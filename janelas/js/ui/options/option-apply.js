// Applies one OptionWnd setting to the running client: DOM opacity, the
// post-processing pipeline (shader-compat) and the audio buses.
// Keys handled elsewhere (atmosphere, camera, nameplates…) go through the
// window's onSettingChange callback in main.js.

import { updateShaderParams } from '../../shader-compat.js';
import { audio } from '../../audio.js';

// settings key → AudioEngine bus ('master' is the engine's master gain)
const AUDIO_BUS = {
  audioMaster: 'master', audioMusic: 'music', audioSfx: 'sfx',
  audioAmbient: 'ambient', audioUi: 'ui', audioVoice: 'voice',
};

function applyAudio(key, s) {
  const levelKey = key.endsWith('Mute') ? key.slice(0, -4) : key;
  const bus = AUDIO_BUS[levelKey];
  if (!bus) return false;
  const muted = !!s[`${levelKey}Mute`];
  audio.setVolume(bus, muted ? 0 : Number(s[levelKey]));
  return true;
}

function applyOpacity(key, val) {
  if (key === 'chatOpacity') {
    const bg = `rgba(8, 11, 16, ${val})`;
    const barBg = `linear-gradient(180deg, rgba(30, 41, 59, ${val}), rgba(15, 23, 42, ${val}))`;
    const chatEl = document.getElementById('chat');
    if (chatEl) {
      chatEl.style.opacity = '1';
      // Mobile (pedido do dono): acima da barra de abas o chat fica sem fundo,
      // então a opacidade só vale para a barra de abas.
      const isMobile = document.body.classList.contains('mobile-mode');
      if (isMobile) {
        chatEl.style.removeProperty('background-color');
        document.getElementById('chat-head')?.style.removeProperty('background');
      } else {
        chatEl.style.setProperty('background-color', bg, 'important');
        document.getElementById('chat-head')?.style.setProperty('background', barBg, 'important');
      }
      document.getElementById('chat-tabs')?.style.setProperty('background', `rgba(10, 14, 22, ${val})`, 'important');
    }
    const sysEl = document.getElementById('l2-systemmsgwnd');
    if (sysEl) {
      sysEl.style.opacity = '1';
      sysEl.style.setProperty('background-color', bg, 'important');
    }
  } else if (key === 'shortcutOpacity') {
    const plates = document.querySelectorAll('#l2-shortcutwnd .shortcut-page, [id^="l2-shortcutwnd"] .shortcut-page');
    for (const p of plates) p.style.backgroundColor = `rgba(8, 11, 16, ${val})`;
  } else if (key === 'windowsOpacity') {
    const bg = `rgba(8, 11, 16, ${val})`;
    for (const w of document.querySelectorAll('.silent-dark, .l2wnd')) {
      if (w.id === 'chat' || w.id === 'l2-systemmsgwnd' || w.id.startsWith('l2-shortcutwnd') || w.id === 'l2-optionwnd') continue;
      w.style.setProperty('background-color', bg, 'important');
    }
  } else {
    return false;
  }
  return true;
}

// Each shader group: the keys that feed it and how they map to its params.
const SHADER_GROUPS = [
  ['postProcess', { postProcessEnabled: 'enabled' }],
  ['bloom', { bloomShader: 'enabled', bloomIntensity: 'intensity', bloomThreshold: 'threshold', bloomKnee: 'knee' }],
  ['dither', { ditherShader: 'enabled' }],
  ['waterCaustics', { waterCaustics: 'enabled', causticsStrength: 'strength', causticsSpeed: 'speed' }],
  ['atmosphere', { atmosphereFog: 'enabled', atmosphereDensity: 'density' }],
  ['heatHaze', { heatHaze: 'enabled', heatHazeStrength: 'strength' }],
  ['fxaa', { fxaaShader: 'enabled', fxaaThreshold: 'edgeThreshold' }],
  ['acesTonemap', { acesTonemap: 'enabled', exposure: 'exposure', contrast: 'contrast', saturation: 'saturation' }],
  ['vignette', { vignette: 'enabled', vignetteDarkness: 'darkness' }],
  ['triplanarTerrain', { triplanarTerrain: 'enabled' }],
];

function applyShader(key, s) {
  const group = SHADER_GROUPS.find(([, map]) => key in map);
  if (!group) return false;
  const [name, map] = group;
  const params = {};
  for (const [k, param] of Object.entries(map)) {
    params[param] = param === 'enabled' ? !!s[k] : Number(s[k]);
  }
  updateShaderParams(name, params);
  return true;
}

/** @param {string} key  @param {*} val  @param {Record<string, *>} settings (already holds val) */
export function applySetting(key, val, settings) {
  if (key === 'showFps') {
    const meter = document.getElementById('fps-meter');
    if (meter) meter.style.display = val ? 'block' : 'none';
    return;
  }
  if (applyAudio(key, settings)) return;
  if (applyOpacity(key, val)) return;
  applyShader(key, settings);
}
