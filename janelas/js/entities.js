// Ponte: no lugar do EntityManager 3D do cliente anterior fica a tabela de seres (ponte/seres.js).
import { getModelIdForChar } from './character-class.js';
export { Seres as EntityManager } from './ponte/seres.js';

export function pickModelId(manifest, race, classId, sex) { return getModelIdForChar(race, sex, classId); }
export function warmPlayerCastMetadata() { return Promise.resolve(); }
export function applyRiderState() {}
export function applyRide() {}
export function syncCubics() {}
export const cubicEffectPlayer = {};
