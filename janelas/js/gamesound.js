// Ponte: os sons de combate, magia e criaturas são do motor. As tabelas dos sons das janelas
// seguem sendo as do cliente anterior.
export { UI_SOUND, UI_WINDOW_SOUND } from './gamesound-base.js';

export const gameSound = {
  ready: false,
  load: () => Promise.resolve(false),
  setWeapon() {},
  equip() {},
  trackNpc() {},
  forget() {},
  clear() {},
  attack() {},
  die() {},
  shot() {},
  cast() {},
  stopCast() {},
  impact() {},
  social() {},
};
