// Mapa do mundo — ícones desenhados em canvas e guardados como sprites (sem imagens externas).
// Forma por família: cidade/vila/castelo = quadrado; chefe = escudo; o resto = losango.

const DARK = 'rgba(20,16,11,0.94)', GOLD = '#c9a55a', GOLD_HI = '#f0d58f', PALE = '#efe7d3';

const diamond = (c, r) => { c.moveTo(0, -r); c.lineTo(r, 0); c.lineTo(0, r); c.lineTo(-r, 0); c.closePath(); };
const square = (c, r) => { c.rect(-r * 0.86, -r * 0.86, r * 1.72, r * 1.72); };
const shield = (c, r) => {
  c.moveTo(-r * 0.8, -r * 0.8); c.lineTo(0, -r * 0.95); c.lineTo(r * 0.8, -r * 0.8); c.lineTo(r * 0.76, r * 0.1);
  c.quadraticCurveTo(r * 0.55, r * 0.7, 0, r); c.quadraticCurveTo(-r * 0.55, r * 0.7, -r * 0.76, r * 0.1); c.closePath();
};

// Glifo de cada tipo, em coordenadas -1..1.
const house = (c) => { c.moveTo(-0.6, 0.6); c.lineTo(-0.6, -0.05); c.lineTo(0, -0.65); c.lineTo(0.6, -0.05); c.lineTo(0.6, 0.6); c.closePath(); };
const tower = (c) => {
  c.moveTo(-0.65, 0.65); c.lineTo(-0.65, -0.6); c.lineTo(-0.35, -0.6); c.lineTo(-0.35, -0.3); c.lineTo(-0.15, -0.3); c.lineTo(-0.15, -0.6);
  c.lineTo(0.15, -0.6); c.lineTo(0.15, -0.3); c.lineTo(0.35, -0.3); c.lineTo(0.35, -0.6); c.lineTo(0.65, -0.6); c.lineTo(0.65, 0.65); c.closePath();
};
const star = (c) => { for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 - Math.PI / 2, k = i % 2 ? 0.26 : 0.68; c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * k, Math.sin(a) * k); } c.closePath(); };
const arch = (c) => { c.moveTo(-0.5, 0.6); c.lineTo(-0.5, -0.05); c.arc(0, -0.05, 0.5, Math.PI, 0); c.lineTo(0.5, 0.6); c.closePath(); };
const swords = (c) => { c.moveTo(-0.5, -0.5); c.lineTo(0.5, 0.5); c.moveTo(0.5, -0.5); c.lineTo(-0.5, 0.5); };
const ring = (c) => { c.arc(0, 0, 0.5, 0, Math.PI * 2); };
const coin = (c) => { c.arc(0, 0, 0.42, 0, Math.PI * 2); };
const dot = (c) => { diamond(c, 0.36); };
const armor = (c) => { shield(c, 0.62); };
const sword = (c) => { c.moveTo(0.5, -0.5); c.lineTo(-0.5, 0.5); c.moveTo(-0.46, -0.06); c.lineTo(0.06, 0.46); };
const chest = (c) => { c.rect(-0.5, -0.46, 1, 0.2); c.rect(-0.42, -0.14, 0.84, 0.6); };
const hammer = (c) => { c.rect(-0.46, -0.5, 0.92, 0.38); c.rect(-0.1, -0.12, 0.2, 0.7); };
const cross = (c) => { c.rect(-0.12, -0.6, 0.24, 1.2); c.rect(-0.42, -0.3, 0.84, 0.24); };

const STYLES = {
  town:       { shape: square, glyph: tower, edge: PALE, ink: PALE, fill: true },
  village:    { shape: square, glyph: house, edge: PALE, ink: PALE, fill: true },
  castle:     { shape: square, glyph: tower, edge: GOLD, ink: GOLD_HI, fill: true },
  // chefes: escudo cheio e claro, para ler mesmo sem o nome
  epic:       { shape: shield, glyph: star, edge: '#fff0c4', ink: '#3a2205', fill: true, back: '#f2b441' },
  raid:       { shape: shield, glyph: star, edge: '#ffd9d0', ink: '#fff3ee', fill: true, back: '#d9402f' },
  dungeon:    { shape: diamond, glyph: arch, edge: GOLD, ink: '#b9c9ff', fill: true },
  hunting:    { shape: diamond, glyph: swords, edge: GOLD, ink: '#d6ecb0', fill: false },
  gatekeeper: { shape: diamond, glyph: ring, edge: GOLD, ink: '#cfc4ff', fill: false },
  shop:       { shape: diamond, glyph: coin, edge: GOLD, ink: GOLD_HI, fill: true },
  armor:      { shape: diamond, glyph: armor, edge: GOLD, ink: GOLD_HI, fill: true },
  weapon:     { shape: diamond, glyph: sword, edge: GOLD, ink: GOLD_HI, fill: false },
  warehouse:  { shape: diamond, glyph: chest, edge: GOLD, ink: GOLD_HI, fill: true },
  smith:      { shape: diamond, glyph: hammer, edge: GOLD, ink: GOLD_HI, fill: true },
  temple:     { shape: diamond, glyph: cross, edge: GOLD, ink: '#ffffff', fill: true },
  landmark:   { shape: diamond, glyph: dot, edge: GOLD, ink: PALE, fill: true },
};

function drawSprite(type, px, selected) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const c = cv.getContext('2d');
  const st = STYLES[type] || STYLES.landmark;
  const line = Math.max(1.2, px / 13);
  const r = px / 2 - line;
  c.translate(px / 2, px / 2);
  c.lineJoin = 'round'; c.lineCap = 'round';
  c.beginPath(); st.shape(c, r);
  c.lineWidth = line * 2; c.strokeStyle = 'rgba(8,6,3,0.75)'; c.stroke();   // contorno para destacar do terreno
  c.fillStyle = st.back || DARK; c.fill();
  c.lineWidth = line; c.strokeStyle = selected ? '#fffbe9' : st.edge; c.stroke();
  c.scale(r * 0.66, r * 0.66);
  c.beginPath(); st.glyph(c);
  if (st.fill) { c.fillStyle = st.ink; c.fill(); } else { c.lineWidth = 0.26; c.strokeStyle = st.ink; c.stroke(); }
  return cv;
}

/** Ícone do mapa como elemento, para a legenda das camadas e a lista da busca. */
export function iconElement(type, css = 18) {
  const cv = drawSprite(type, css * 2, false);
  cv.className = 'wm-ic';
  cv.style.width = cv.style.height = `${css}px`;
  cv.setAttribute('aria-hidden', 'true');
  return cv;
}

/** Nome do desenho de um ponto. */
export const iconOf = (p) => p.icon || p.type;

/** Cache de sprites por desenho e tamanho em pixels de dispositivo. */
export function createIconCache() {
  const map = new Map();
  return {
    get(type, cssSize, dpr, selected = false) {
      const px = Math.round(cssSize * dpr);
      const key = `${type}|${px}|${selected ? 1 : 0}`;
      let s = map.get(key);
      if (!s) { s = drawSprite(type, px, selected); map.set(key, s); }
      return s;
    },
    clear() { map.clear(); },
  };
}
