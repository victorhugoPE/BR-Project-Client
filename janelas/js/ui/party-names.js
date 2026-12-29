// Names the party matching and command channel windows show. Locations are the
// server's "bbs" regions (game/data/xml/restartPointAreas.xml).

export const LOCATIONS = Object.freeze({
  1: 'Talking Island', 2: 'Gludin / Gludio', 3: 'Vila Elfo Negro', 4: 'Vila Élfica', 5: 'Dion / Floran',
  6: 'Giran', 7: 'Zona Neutra', 8: 'Vila Orc', 9: 'Vila Anã', 10: 'Oren', 11: 'Hunters Village',
  12: 'Heine', 13: 'Aden', 14: 'Rune', 15: 'Goddard', 16: 'Schuttgart',
});
export const locationName = id => LOCATIONS[id] || 'Outra região';

export const LOOT_RULES = Object.freeze(['Quem achar', 'Aleatório', 'Aleatório + spoil', 'Por turno', 'Por turno + spoil']);

let classes = null;
let loading = null;
/** Calls `done` once the class table is here (at once when it already is). */
export function loadClassNames(done) {
  if (classes) return;
  loading ||= fetch('/ui/classnames.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  loading.then((c) => { if (c && !classes) classes = c.classes; if (classes) done(); });
}
export const className = id => classes?.[String(id)]?.name || '';

/** Element with a class and safe text. */
export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function button(label, onClick, { disabled = false } = {}) {
  const b = el('button', 'ar-party-extra-btn', label);
  b.type = 'button';
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}
