// Option definitions for OptionWnd: categories → sections → rows.
//
// Row fields:
//   type     'toggle' | 'slider' | 'choice' | 'actions' | 'status' | 'volume'
//   key      settings key (persisted in brpc_options)
//   label    row title;  desc  line under the title
//   needs    { key, text }  row is disabled while settings[key] is falsy and
//            its description becomes `text` (print: "Needs Enhanced lighting on")
//   volume   key = level (0..1), muteKey = per-bus mute flag
//
// Pure data except the few closures (format / status value / dynamic desc).

import { gameClock } from '../../gameclock.js';

export const fmtHour = (h) => {
  const m = Math.floor((((Number(h) % 24) + 24) % 24) * 60 + 1e-6);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const pct = v => `${Math.round(v * 100)}%`;
const POST = { key: 'postProcessEnabled', text: 'Needs Hardware shaders on' };
const needs = (key, name) => ({ key, text: `Needs ${name} on` });

// Presets carried over from the retired Shader Studio window (Shift+Cmd+D).
export const GRAPHICS_PRESETS = {
  retail: {
    label: 'Retail Interlude C6',
    values: {
      postProcessEnabled: true, bloomShader: true, bloomThreshold: 0.82, bloomKnee: 0.50,
      bloomIntensity: 0.60, fxaaShader: true, acesTonemap: false, atmosphereFog: false,
      heatHaze: false, vignette: false,
    },
  },
  cinematic: {
    label: 'Cinematic HDR',
    values: {
      postProcessEnabled: true, bloomShader: true, bloomThreshold: 0.78, bloomKnee: 0.45,
      bloomIntensity: 0.75, fxaaShader: true, acesTonemap: true, exposure: 1.08,
      contrast: 1.04, saturation: 1.08, atmosphereFog: false, heatHaze: false,
      vignette: true, vignetteDarkness: 0.22,
    },
  },
  mist: {
    label: 'Atmospheric Mist',
    values: {
      postProcessEnabled: true, atmosphereFog: true, atmosphereDensity: 0.35,
      bloomShader: true, bloomThreshold: 0.80, bloomIntensity: 0.50,
      acesTonemap: true, exposure: 1.02, contrast: 1.02,
    },
  },
  performance: {
    label: 'Pure Performance',
    values: { postProcessEnabled: false },
  },
};

const DISPLAY = [
  { title: 'Overlay', rows: [
    { type: 'toggle', key: 'showFps', label: 'FPS meter', desc: 'Frame rate, frame time and draw calls on the top bar.' },
  ] },
];

const GRAPHICS = [
  { title: 'Post-processing', rows: [
    { type: 'toggle', key: 'postProcessEnabled', label: 'Hardware shaders', desc: 'Master switch for every post-processing pass below. Off renders the scene directly.' },
  ] },
  { title: 'Colour & tone', rows: [
    { type: 'toggle', key: 'acesTonemap', label: 'Filmic tone mapping', desc: 'ACES filmic compression for bright skies and armour (shader_1.wgsl).', needs: POST },
    { type: 'slider', key: 'exposure', label: 'Exposure', desc: 'Overall picture brightness.', min: 0.6, max: 2.0, step: 0.05, format: v => `${v.toFixed(2)}x`, needs: needs('acesTonemap', 'Filmic tone mapping') },
    { type: 'slider', key: 'contrast', label: 'Contrast', desc: 'Filmic curve contrast.', min: 0.8, max: 1.4, step: 0.05, format: v => v.toFixed(2), needs: needs('acesTonemap', 'Filmic tone mapping') },
    { type: 'slider', key: 'saturation', label: 'Saturation', desc: 'Colour intensity after tone mapping. 100% is natural.', min: 0.7, max: 1.4, step: 0.05, format: pct, needs: needs('acesTonemap', 'Filmic tone mapping') },
  ] },
  { title: 'Bloom', rows: [
    { type: 'toggle', key: 'bloomShader', label: 'Bloom', desc: 'Soft halo around glows, weapons and highlights (bloom.wgsl).', needs: POST },
    { type: 'slider', key: 'bloomThreshold', label: 'Bloom threshold', desc: 'Brightness where highlights start to bloom.', min: 0.20, max: 0.90, step: 0.05, format: v => v.toFixed(2), needs: needs('bloomShader', 'Bloom') },
    { type: 'slider', key: 'bloomKnee', label: 'Soft-knee width', desc: 'How gently highlights fade into the bloom.', min: 0.1, max: 0.9, step: 0.05, format: v => v.toFixed(2), needs: needs('bloomShader', 'Bloom') },
    { type: 'slider', key: 'bloomIntensity', label: 'Bloom strength', desc: 'How much light the bloom adds.', min: 0.1, max: 2.5, step: 0.1, format: v => `${v.toFixed(1)}x`, needs: needs('bloomShader', 'Bloom') },
  ] },
  { title: 'Anti-aliasing', rows: [
    { type: 'toggle', key: 'fxaaShader', label: 'FXAA', desc: 'Smooths jagged edges on foliage and armour (fxaa.wgsl).', needs: POST },
    { type: 'slider', key: 'fxaaThreshold', label: 'FXAA sensitivity', desc: 'Lower finds finer edges. Original: 0.031.', min: 0.01, max: 0.10, step: 0.005, format: v => v.toFixed(3), needs: needs('fxaaShader', 'FXAA') },
    { type: 'toggle', key: 'ditherShader', label: 'Dithering', desc: 'Removes colour banding on dark ground and skies.', needs: POST },
  ] },
  { title: 'Screen', rows: [
    { type: 'toggle', key: 'vignette', label: 'Vignette', desc: 'Darkens the edges of the screen.', needs: POST },
    { type: 'slider', key: 'vignetteDarkness', label: 'Vignette darkness', min: 0.1, max: 0.6, step: 0.05, format: pct, needs: needs('vignette', 'Vignette') },
  ] },
];

const WORLD = [
  { title: 'Shadows', rows: [
    { type: 'toggle', key: 'shadows', label: 'Real-time shadows', desc: 'Dynamic shadows for characters and terrain. Costs GPU time.' },
  ] },
  { title: 'Terrain', rows: [
    { type: 'toggle', key: 'triplanarTerrain', label: 'Tri-planar blending', desc: 'Stops cliff textures from stretching on steep slopes (shader_11.wgsl).' },
    { type: 'toggle', key: 'grassFoliage', label: 'Grass & foliage', desc: 'Grass, flowers and small stones over the terrain.' },
  ] },
  { title: 'Water', rows: [
    { type: 'toggle', key: 'waterCaustics', label: 'Water caustics', desc: 'Light ripples on water surfaces (shader_43.wgsl).', needs: POST },
    { type: 'slider', key: 'causticsStrength', label: 'Caustics strength', min: 0.02, max: 0.30, step: 0.02, format: v => v.toFixed(2), needs: needs('waterCaustics', 'Water caustics') },
    { type: 'slider', key: 'causticsSpeed', label: 'Caustics wave speed', min: 0.5, max: 3.0, step: 0.1, format: v => `${v.toFixed(1)}x`, needs: needs('waterCaustics', 'Water caustics') },
  ] },
  { title: 'Air', rows: [
    { type: 'toggle', key: 'atmosphereFog', label: 'Distance fog', desc: 'Soft haze and horizon tint far away (shader_10.wgsl).', needs: POST },
    { type: 'slider', key: 'atmosphereDensity', label: 'Fog density', min: 0.05, max: 0.8, step: 0.05, format: pct, needs: needs('atmosphereFog', 'Distance fog') },
    { type: 'toggle', key: 'heatHaze', label: 'Heat haze', desc: 'Shimmering air in hot zones and spell areas (shader_12.wgsl).', needs: POST },
    { type: 'slider', key: 'heatHazeStrength', label: 'Haze distortion', min: 0.005, max: 0.05, step: 0.005, format: v => `${(v * 100).toFixed(1)}%`, needs: needs('heatHaze', 'Heat haze') },
  ] },
];

// Atmosfera: day/night (atmosphere.js applies every key; see its header).
const ATMO_CLOCK = { key: 'atmoEnabled', text: 'Needs Atmosfera segue o relógio on' };
const ATMOSPHERE = [
  { title: 'Ciclo dia/noite', rows: [
    { type: 'toggle', key: 'atmoEnabled', label: 'Atmosfera segue o relógio', desc: 'Ligado: céu, luz, névoa e lightmaps acompanham a hora do jogo. Desligado: meio-dia fixo.' },
    { type: 'status', label: 'Hora do jogo', value: () => `${fmtHour(gameClock.hour())}${gameClock.frozen() ? ' (pausado)' : ` ×${gameClock.timeScale()}`}` },
    { type: 'choice', key: 'atmoMode', label: 'Fonte do relógio', desc: 'Cliente: este painel controla a hora. Servidor: pacotes 0xEC ClientSetTime / 0xF8 SSQInfo.', options: [{ label: 'Cliente', value: 'client' }, { label: 'Servidor', value: 'server' }], needs: ATMO_CLOCK },
    { type: 'actions', key: 'atmoPreset', label: 'Predefinições', options: [
      { label: 'Dia (12h)', value: 'dia' }, { label: 'Tarde (19:30)', value: 'tarde' },
      { label: 'Noite (1h)', value: 'noite' }, { label: 'Chuva', value: 'chuva' },
      { label: 'Garoa', value: 'garoa' }, { label: 'Tempo seco', value: 'seco' },
    ] },
    { type: 'slider', key: 'atmoHour', label: 'Hora', min: 0, max: 24, step: 0.25, format: fmtHour,
      desc: s => (s.atmoMode === 'server' ? 'Em modo Servidor a hora vem do servidor.' : 'Transição suave de alguns segundos.'), needs: ATMO_CLOCK },
    { type: 'choice', key: 'atmoSpeed', label: 'Velocidade do tempo', desc: '×6 = original (1 h real = 6 h de jogo).', options: [
      { label: '×6', value: 6 }, { label: '×60', value: 60 }, { label: '×600', value: 600 }, { label: 'Pausado', value: 0 },
    ], needs: ATMO_CLOCK },
  ] },
  { title: 'Elementos', rows: [
    { type: 'toggle', key: 'atmoNightLights', label: 'Lâmpadas noturnas', desc: 'Luzes das casas acesas das 19h às 8h.' },
    { type: 'toggle', key: 'atmoNightSounds', label: 'Sons noturnos', desc: 'Ambiente noturno das 0h às 6h.' },
    { type: 'toggle', key: 'atmoStarsMoon', label: 'Estrelas e lua', desc: 'Estrelas e lua no céu noturno.' },
    { type: 'toggle', key: 'atmoFog', label: 'Névoa por hora', desc: 'A cor da névoa acompanha a hora do dia.' },
    { type: 'toggle', key: 'atmoRain', label: 'Chuva ou garoa', desc: 'Desligado: tempo seco. O modo é o da linha de baixo.' },
    { type: 'choice', key: 'atmoRainMode', label: 'Modo', desc: 'Garoa: fina, de ar embaçado e chão úmido. Chuva: céu fechado, poças e respingos.', options: [
      { label: 'Garoa', value: 'garoa' }, { label: 'Chuva', value: 'moderada' },
    ] },
  ] },
  { title: 'Céu e névoa', rows: [
    { type: 'choice', key: 'atmoSky', label: 'Tipo de céu', desc: 'Dinâmico (não original): nuvens em movimento, cor que segue o sol, estrelas e lua. Original: o fundo fixo do Interlude.', options: [
      { label: 'Dinâmico', value: 'dinamico' }, { label: 'Original', value: 'original' },
    ] },
    { type: 'choice', key: 'atmoClouds', label: 'Nuvens', desc: 'Automático: a cobertura muda sozinha com o tempo.', options: [
      { label: 'Automático', value: 'auto' }, { label: 'Limpo', value: 'limpo' }, { label: 'Poucas', value: 'poucas' },
      { label: 'Muitas', value: 'muitas' }, { label: 'Nublado', value: 'nublado' },
    ] },
    { type: 'choice', key: 'atmoFogMode', label: 'Névoa', desc: 'Automático (padrão): neblina no amanhecer, ar limpo à noite, mais densa na chuva. As outras são a névoa atmosférica (não original): mais densa nos vales, da cor do céu no horizonte; o que fica totalmente coberto pela névoa deixa de ser desenhado. Desligada: sem névoa. Original: névoa cinza linear do Interlude.', options: [
      { label: 'Desligada', value: 'desligada' }, { label: 'Automático', value: 'auto' }, { label: 'Limpa', value: 'limpa' }, { label: 'Leve', value: 'leve' },
      { label: 'Neblina', value: 'neblina' }, { label: 'Densa', value: 'densa' }, { label: 'Original', value: 'original' },
    ] },
  ] },
];

const EFFECTS = [
  { title: 'Combat', rows: [
    { type: 'toggle', key: 'damageFloats', label: 'Damage numbers', desc: 'Floating damage and critical numbers above characters.' },
  ] },
];

const INTERFACE = [
  { title: 'Transparency', rows: [
    { type: 'slider', key: 'chatOpacity', label: 'Chat background', desc: 'Background opacity of the chat and system message windows.', min: 0.3, max: 1.0, step: 0.05, format: pct },
    { type: 'slider', key: 'shortcutOpacity', label: 'Shortcut bar background', desc: 'Background opacity; icons stay at full brightness.', min: 0.3, max: 1.0, step: 0.05, format: pct },
    { type: 'slider', key: 'windowsOpacity', label: 'Game windows background', desc: 'Inventory, skills, status and action windows.', min: 0.4, max: 1.0, step: 0.05, format: pct },
  ] },
];

const NAMEPLATES = [
  { title: 'Names', rows: [
    { type: 'toggle', key: 'showSelfName', label: 'Own name', desc: 'Your name and title above your character.' },
    { type: 'toggle', key: 'showMobNames', label: 'Monster & NPC names', desc: 'Names and titles above non-players.' },
    { type: 'toggle', key: 'showDropNames', label: 'Item drop labels', desc: 'Item name and count on the ground.' },
  ] },
  { title: 'Chat', rows: [
    { type: 'toggle', key: 'chatBubbles', label: 'Chat bubbles', desc: 'Speech balloons above characters.' },
  ] },
];

const CAMERA = [
  { title: 'View', rows: [
    { type: 'slider', key: 'fov', label: 'Field of view', desc: 'Camera view angle. Original: 60°.', min: 45, max: 85, step: 5, format: v => `${v}°` },
  ] },
];

const GAMEPLAY = [
  { title: 'Controls', rows: [
    { type: 'toggle', key: 'enterChat', label: 'Enter to chat', desc: 'Press Enter to type, so letter and number keys stay free for shortcuts.' },
  ] },
  { title: 'Grupo', rows: [
    { type: 'choice', key: 'partyLoot', label: 'Saque ao convidar', desc: 'Regra do grupo que você formar.', options: [
      { label: 'Quem pega', value: 0 }, { label: 'Aleatório', value: 1 }, { label: 'Aleatório + spoil', value: 2 },
      { label: 'Por turno', value: 3 }, { label: 'Por turno + spoil', value: 4 },
    ] },
  ] },
  { title: 'Targeting', rows: [
    { type: 'toggle', key: 'autoTargetNext', label: 'Auto target on attack', desc: 'Attacking with no target picks the closest enemy.' },
    { type: 'toggle', key: 'disableMobCancelTarget', label: 'Keep target in combat', desc: 'Monsters cannot make you lose your target.' },
  ] },
];

// Buses of AudioEngine (js/audio.js BUSES) plus its master gain.
const AUDIO = [
  { title: 'Volume', rows: [
    { type: 'volume', key: 'audioMaster', muteKey: 'audioMasterMute', label: 'Master', desc: 'Every sound in the game.' },
    { type: 'volume', key: 'audioMusic', muteKey: 'audioMusicMute', label: 'Music', desc: 'Zone and server-requested music. Zero stops all music.' },
    { type: 'volume', key: 'audioSfx', muteKey: 'audioSfxMute', label: 'Sound effects', desc: 'Footsteps, combat, skills and monsters.' },
    { type: 'volume', key: 'audioAmbient', muteKey: 'audioAmbientMute', label: 'Ambient', desc: 'Map sounds: water, wind, birds, night.' },
    { type: 'volume', key: 'audioUi', muteKey: 'audioUiMute', label: 'Interface', desc: 'Clicks, window sounds and cooldown ready.' },
    { type: 'volume', key: 'audioVoice', muteKey: 'audioVoiceMute', label: 'Voice', desc: 'Spoken system messages and tutorial narration.' },
  ] },
  { title: 'Mute', rows: [
    { type: 'toggle', key: 'audioMasterMute', label: 'Mute all sounds', desc: 'Silences every bus without changing the saved volumes.' },
  ] },
];

const PRESETS = [
  { title: 'Graphics', rows: [
    { type: 'actions', key: 'graphicsPreset', label: 'Graphics preset', desc: 'Retail C6: soft bloom, no tone mapping. Cinematic: filmic tone + vignette. Mist: distance fog. Performance: no post-processing.',
      options: Object.entries(GRAPHICS_PRESETS).map(([value, p]) => ({ label: p.label, value })) },
  ] },
];

const DEVELOPER = [
  { title: 'Monitors', rows: [
    { type: 'toggle', key: 'targetAgressionTrack', label: 'Target aggression monitor', desc: 'Lists monsters currently targeting you (Cmd+T).' },
  ] },
];

export const CATEGORIES = [
  { id: 'display', label: 'Display', desc: 'Overlays drawn over the game.', sections: DISPLAY },
  { id: 'graphics', label: 'Graphics', desc: 'Post-processing shaders, colour and bloom.', sections: GRAPHICS },
  { id: 'world', label: 'World', desc: 'Shadows, terrain, water and air.', sections: WORLD },
  { id: 'atmosphere', label: 'Atmosfera', desc: 'Dia/noite, relógio do jogo, céu, lua, estrelas, névoa e chuva.', sections: ATMOSPHERE },
  { id: 'effects', label: 'Effects', desc: 'Skill and combat effects.', sections: EFFECTS },
  { id: 'interface', label: 'Interface', desc: 'Window transparency.', sections: INTERFACE },
  { id: 'nameplates', label: 'Nameplates', desc: 'Names above characters and items.', sections: NAMEPLATES },
  { id: 'camera', label: 'Camera', desc: 'How the camera sees the world.', sections: CAMERA },
  { id: 'gameplay', label: 'Gameplay', desc: 'Controls and targeting.', sections: GAMEPLAY },
  { id: 'audio', label: 'Audio', desc: 'Master volume and the five game buses.', sections: AUDIO },
  { id: 'presets', label: 'Presets', desc: 'One click, many settings.', sections: PRESETS },
  { id: 'developer', label: 'Developer', desc: 'Engine monitors.', sections: DEVELOPER, dev: true },
];

// Keys a row writes: the level and, for volume rows, the mute flag.
export function rowKeys(row) {
  if (row.type === 'volume') return [row.key, row.muteKey];
  return row.key && row.type !== 'actions' && row.type !== 'status' ? [row.key] : [];
}
