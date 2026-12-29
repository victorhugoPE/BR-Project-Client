// Party members and server radar marks, drawn by both the radar and the world map.
// L2 coordinates. app/party-extra.js writes; the maps only read.
import { L2_TO_M } from '../coords.js';
import { drawDot, MAP_COLORS } from './worldmap/worldmap-symbols.js';

// RadarControl actions (BRProject RadarList): add, delete one, delete all
const SHOW_REMOVE = 1;
const SHOW_CLEAR = 2;
// the server never removes a mark the player reached: the client drops it, as retail does
export const ARRIVE_UNITS = 150;

let party = [];          // [{id, x, y, z}], without ourselves
const marks = [];        // [{x, y, z}]

export const partyPositions = () => party;
export const radarMarks = () => marks;
export function setPartyPositions(list) { party = list; }

export function radarControl({ show, x, y, z }) {
  if (show === SHOW_CLEAR) { marks.length = 0; return; }
  const i = marks.findIndex(m => m.x === x && m.y === y && m.z === z);
  if (show === SHOW_REMOVE) { if (i >= 0) marks.splice(i, 1); }
  else if (i < 0) marks.push({ x, y, z });
}

/** `p` = the character's three.js position. */
export function arriveAt(p) {
  for (let i = marks.length - 1; i >= 0; i--) {
    if (Math.hypot(marks[i].x - p.x / L2_TO_M, marks[i].y + p.z / L2_TO_M) < ARRIVE_UNITS) marks.splice(i, 1);
  }
}

export function clearOverlay() {
  party = [];
  marks.length = 0;
}

/** Server mark: red diamond with a light centre; `d` = half width. */
export function drawQuestMark(ctx, x, y, d) {
  ctx.beginPath();
  ctx.moveTo(x, y - d); ctx.lineTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.closePath();
  ctx.lineWidth = 3; ctx.strokeStyle = MAP_COLORS.outline; ctx.stroke();
  ctx.fillStyle = MAP_COLORS.quest; ctx.fill();
  drawDot(ctx, x, y, d * 0.3, MAP_COLORS.self);
}
