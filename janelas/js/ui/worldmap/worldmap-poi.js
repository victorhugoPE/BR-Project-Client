// Mapa do mundo — pontos de interesse: leitura, tipos, camadas, busca e filtro por zoom.

// `alias`: outras palavras que o jogador digita na busca
export const TYPE_INFO = Object.freeze({
  town:       { label: 'Cidade',           layer: 'towns',    prio: 0, color: '#fff6df' },
  castle:     { label: 'Castelo',          layer: 'towns',    prio: 2, color: '#f3d796' },
  epic:       { label: 'Chefe épico',      layer: 'bosses',   prio: 3, color: '#ffb35c', alias: 'raid boss' },
  raid:       { label: 'Chefe',            layer: 'bosses',   prio: 4, color: '#ff9c8c', alias: 'raid boss' },
  village:    { label: 'Vila',             layer: 'towns',    prio: 1, color: '#fff6df' },
  dungeon:    { label: 'Masmorra',         layer: 'dungeons', prio: 5, color: '#b9c9ff' },
  hunting:    { label: 'Zona de caça',     layer: 'hunting',  prio: 6, color: '#cfe8a8' },
  gatekeeper: { label: 'Teleporte',        layer: 'services', prio: 7, color: '#d9d2ff' },
  shop:       { label: 'Loja',             layer: 'services', prio: 8, color: '#ffe08a' },
  landmark:   { label: 'Ponto de interesse', layer: 'towns',  prio: 9, color: '#e8e2d0' },
});

/** Camadas que o jogador liga/desliga (rótulos em pt-BR); `icon` faz a legenda do menu. */
export const LAYERS = Object.freeze([
  { id: 'towns', label: 'Cidades e castelos', icon: 'town' },
  { id: 'services', label: 'Gatekeepers e lojas', icon: 'gatekeeper' },
  { id: 'hunting', label: 'Zonas de caça', icon: 'hunting' },
  { id: 'dungeons', label: 'Masmorras', icon: 'dungeon' },
  { id: 'bosses', label: 'Chefes', icon: 'raid' },
  { id: 'live', label: 'Jogadores e monstros', icon: null },
]);

export const typeInfo = (t) => TYPE_INFO[t] || TYPE_INFO.landmark;

/** Remove acentos e caixa para comparar texto. */
export function norm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

// Gatekeeper e lojas, do mais procurado ao menos. No mapa vale a função; o nome do NPC aparece no cartão.
const SERVICES = {
  Gatekeeper:        { role: 'Gatekeeper', icon: 'gatekeeper' },
  Warehouse:         { role: 'Armazém',    icon: 'warehouse' },
  'Armor Merchant':  { role: 'Armaduras',  icon: 'armor' },
  'Weapon Merchant': { role: 'Armas',      icon: 'weapon' },
  Grocer:            { role: 'Mercearia',  icon: 'shop' },
  Blacksmith:        { role: 'Ferreiro',   icon: 'smith' },
  Priest:            { role: 'Templo',     icon: 'temple' },
};
const SERVICE_ORDER = Object.keys(SERVICES);
const SAME_ROOM = 700;       // 7 m: mesma sala ou balcão vizinho

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const isService = (p) => p.type === 'gatekeeper' || p.type === 'shop';
export const isTown = (p) => p.type === 'town' || p.type === 'village';

/** Lojas da mesma sala: posição de cada uma na fila (`i`, centrada em 0) para os ícones ficarem lado a lado. */
function shopRows(list) {
  const rooms = [], rows = new Map();
  for (const p of list) {
    if (p.type !== 'shop') continue;
    const room = rooms.find(r => r[0].town === p.town && distance(r[0], p) <= SAME_ROOM);
    if (room) room.push(p); else rooms.push([p]);
  }
  for (const room of rooms) {
    if (room.length < 2) continue;
    const mean = (k) => room.reduce((s, p) => s + p[k], 0) / room.length;
    const gap = Math.min(...room.flatMap((a, n) => room.slice(n + 1).map(b => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)))));
    room.sort((a, b) => a.x - b.x || a.y - b.y)
      .forEach((p, n) => rows.set(p, { x: mean('x'), y: mean('y'), i: n - (room.length - 1) / 2, gap }));
  }
  return rows;
}

/** Aceita só entradas com nome e coordenadas finitas; guarda texto normalizado. */
export function preparePois(list) {
  const valid = (Array.isArray(list) ? list : []).filter(p => p && p.name && Number.isFinite(p.x) && Number.isFinite(p.y));
  const keepers = valid.filter(p => p.type === 'gatekeeper'), rows = shopRows(valid);
  const out = valid.map(p => {
    const service = isService(p) ? SERVICES[p.title] || { role: p.title || p.name, icon: p.type } : null;
    return {
      ...p,
      ...service,
      row: rows.get(p) || null,
      tier: Number.isInteger(p.tier) ? Math.min(2, Math.max(0, p.tier)) : 1,
      key: norm([p.name, service?.role, p.title, p.town].filter(Boolean).join(' ')),
      info: typeInfo(p.type),
      // de perto o ícone dá lugar ao do gatekeeper que fica no mesmo ponto; sobra o nome
      yields: isTown(p) || (p.type === 'landmark' && keepers.some(k => distance(k, p) <= SAME_ROOM)),
    };
  });
  return out.sort((a, b) => a.tier - b.tier || a.info.prio - b.info.prio || SERVICE_ORDER.indexOf(a.title) - SERVICE_ORDER.indexOf(b.title)
    || (b.level || b.levelMax || 0) - (a.level || a.levelMax || 0));
}

const loading = new Map();
/** Lê os pontos uma vez só (mapa e radar dividem a lista); null se falhar, e a próxima chamada tenta de novo. */
export function loadPois(url) {
  if (!loading.has(url)) {
    loading.set(url, fetch(url, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(doc => { const list = preparePois(doc?.pois); if (!list.length) throw new Error('lista vazia'); return list; })
      .catch(() => { loading.delete(url); return null; }));
  }
  return loading.get(url);
}

/** Texto do nível: "40" para chefe, "20-30" para zona. */
export function levelText(p) {
  if (Number.isFinite(p.level) && p.level > 0) return String(p.level);
  if (Number.isFinite(p.levelMin) && Number.isFinite(p.levelMax) && p.levelMax > 0) {
    return p.levelMin === p.levelMax ? String(p.levelMax) : `${p.levelMin}-${p.levelMax}`;
  }
  return '';
}

/** Cidades, vilas e castelos usam a letra de destaque (maiúsculas, serifada). */
export const isPlaceName = (p) => isTown(p) || p.type === 'castle';

/** Nome sem o nível; loja e gatekeeper mostram a função. */
export const nameText = (p) => p.role || p.name;

/** Nome curto das cidades, para o mundo inteiro: "Town of Giran" vira "Giran". */
export const shortName = (p) => nameText(p).replace(/^Town of /, '').replace(/ Township$/, '');

/** Nome + nível quando há. */
export function labelText(p) {
  const lv = levelText(p);
  return lv ? `${nameText(p)}  ${lv}` : nameText(p);
}

/** Busca por nome (e tipo): começa-com antes de contém; no máximo `limit`. */
export function searchPois(pois, query, limit = 8) {
  const q = norm(query);
  if (q.length < 2) return [];
  const starts = [], has = [];
  for (const p of pois) {
    const i = p.key.indexOf(q);
    if (i === 0 || p.key.includes(` ${q}`)) starts.push(p);
    else if (i > 0 || norm(`${p.info.label} ${p.info.alias || ''}`).includes(q)) has.push(p);
    if (starts.length >= limit) break;
  }
  return [...starts, ...has].slice(0, limit);
}

/** POIs que passam camada ligada + camada de zoom. */
export function filterPois(pois, layers, tier) {
  return pois.filter(p => p.tier <= tier && layers[p.info.layer] !== false);
}
