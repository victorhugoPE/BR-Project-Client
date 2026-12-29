// Título e brasões das placas de nome dos jogadores. O dono do estado é
// app/clan-extra.js; nameplates.js só lê (e pinta quando a chave muda).

const players = new Map();   // objectId -> entry
let self = null;
let crestOf = () => null;    // (kind, crestId) -> data URL or null

function build({ title = '', crestId = 0, allyCrestId = 0 }) {
  const clan = crestId ? crestOf('clan', crestId) : null;
  const ally = allyCrestId ? crestOf('ally', allyCrestId) : null;
  return { title, crestId, allyCrestId, clan, ally,
    key: `${clan ? crestId : 0}|${ally ? allyCrestId : 0}` };
}

export function setCrestLookup(fn) { crestOf = fn; }
export function setPlayerPlate(id, info) { players.set(id, build(info)); }
export function setSelfPlate(info) { self = build(info); }
export function setPlayerTitle(id, title) {
  const cur = players.get(id);
  if (cur) cur.title = title;   // unknown id: a monster or summon, app/player-state.js
}
export function setSelfTitle(title) { if (self) self.title = title; }
export function forgetPlate(id) { players.delete(id); }
export function clearPlates() { players.clear(); self = null; }
/** A crest image arrived: fill it in wherever it is worn. */
export function refreshPlates() {
  for (const [id, info] of players) players.set(id, build(info));
  if (self) self = build(self);
}

export function plateExtraOf(id, isSelf) {
  if (isSelf) return self;
  return id == null ? undefined : players.get(id);
}

/** Crest images at the left of the name, after the siege icon when there is one. */
export function paintCrests(p, extra, hasRelation) {
  // runs every frame for every plate: compare, never build a string
  const key = extra ? extra.key : '';
  if ((p.crestKey === key && p.crestShift === hasRelation) || (!p.crestEl && (!extra || key === '0|0'))) return;
  p.crestKey = key;
  p.crestShift = hasRelation;
  if (!p.crestEl) {
    p.crestEl = document.createElement('div');
    p.crestEl.className = 'ar-clan-extra-crests';
    p.nameEl.parentNode.appendChild(p.crestEl);
  }
  p.crestEl.classList.toggle('ar-clan-extra-crests-shift', !!hasRelation);
  p.crestEl.replaceChildren(...[extra?.ally, extra?.clan].filter(Boolean).map((url) => {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    return img;
  }));
}
