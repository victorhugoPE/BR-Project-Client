// Ponte: efeitos de magia são do motor. O `SkillFx` do cliente anterior (skills.js) segue valendo para
// o que as janelas precisam: tiro automático, barra de conjuração e cancelamentos.
import { loadNativeFxData, nativeFxData, shotInfo } from './native-fxplan.js';

export const NPC_HAND_SOCKETS = Object.freeze({});
export const ARROW_SOCKETS = Object.freeze([]);
export const SOULSHOT_HIT_EFFECT = '';
export const arrowScale = () => 1;
export const flyingTime = () => null;
export const skillTextures = () => Promise.resolve([]);
export const warmInIdle = () => {};
export function vfxIndex() { return loadNativeFxData().then(() => new Map()).catch(() => new Map()); }

export class SkillVfx {
  constructor() { this.pending = []; }
  get last() { return performance.now(); }
  isShot(skillId) { return !!shotInfo(nativeFxData().soulshot, skillId); }
  has() { return false; }
  shot(msg) { return this.isShot(msg); }
  channels() { return null; }
  cast() { return false; }
  transient() { return false; }
  union() {}
  launch() { return null; }
  channel() {}
  playEffectClass() { return null; }
  social() { return false; }
  arrow() { return null; }
  impact() {}
  soulshotImpact() {}
  preloadArrow() {}
  preload() { return Promise.resolve(); }
  update() {}
  cancel() {}
  clear() { this.pending.length = 0; }
}
