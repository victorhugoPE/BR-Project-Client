// Character/pet action ids BRProject's RequestActionUse (0x45) really handles
// (runImpl switch). Any other id only draws "Unhandled action type" server-side,
// so the bridge never sends it.
'use strict';

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

const PLAYER_ACTIONS = [0, 1, 10, 28, 37, 38, 51, 61];
const PET_ACTIONS = [15, 16, 17, 19, 21, 22, 23, 52, 53, 54];
const PET_SKILL_ACTIONS = [
  32, 36, 39, ...range(41, 48),
  1000, 1001, ...range(1003, 1017), ...range(1031, 1040),
];
const ACTION_USE_IDS = new Set([...PLAYER_ACTIONS, ...PET_ACTIONS, ...PET_SKILL_ACTIONS]);

const NAME_RE = /^[A-Za-z0-9]{1,16}$/;
const isValidName = (n) => typeof n === 'string' && NAME_RE.test(n);
const isObjectId = (n) => Number.isInteger(n) && n > 0 && n <= 0x7fffffff;

module.exports = { ACTION_USE_IDS, isValidName, isObjectId };
