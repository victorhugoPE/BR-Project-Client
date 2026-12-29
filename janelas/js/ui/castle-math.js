// Pure rules of the siege and manor windows (no DOM), shared with their test.

export const MAX_D = 2147483647;

// castles.xml / clanHalls.xml of the server
const CASTLES = ['Gludio', 'Dion', 'Giran', 'Oren', 'Aden', 'Innadril', 'Goddard', 'Rune', 'Schuttgart'];
const HALLS = {
  21: 'Fortress of Resistance', 34: 'Devastated Castle', 35: 'Bandit Stronghold',
  62: 'Rainbow Springs Chateau', 63: 'Wild Beast Reserve', 64: 'Fortress of the Dead',
};
export const CASTLE_IDS = CASTLES.map((_, i) => i + 1);

export const castleName = id => CASTLES[id - 1] || `Castelo ${id}`;
export const residenceName = (id, kind) => (kind === 'castle' ? castleName(id) : HALLS[id] || `Sede ${id}`);

export const fmt = n => Math.round(n).toLocaleString('pt-BR');

export function dateText(epochSeconds) {
  if (!(epochSeconds > 0)) return 'A definir';
  const d = new Date(epochSeconds * 1000);
  const two = n => String(n).padStart(2, '0');
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function countdownText(seconds) {
  const s = Math.floor(seconds);
  if (!(s > 0)) return '-';
  const days = Math.floor(s / 86400), hours = Math.floor(s / 3600) % 24, minutes = Math.floor(s / 60) % 60;
  if (days) return `${days}d ${hours}h ${minutes}min`;
  if (hours) return `${hours}h ${minutes}min`;
  return `${minutes}min ${s % 60}s`;
}

/** Typed quantity -> whole number in 0..max. */
export function parseQty(text, max = MAX_D) {
  const n = Number(String(text).replace(/\D/g, ''));
  return Math.min(n, max, MAX_D);
}

/** RequestBuySeed: price*count and the total must fit a signed 32-bit int. */
export function buyTotal(rows, money) {
  const total = rows.reduce((sum, r) => sum + r.price * r.qty, 0);
  let error = '';
  if (total > MAX_D) error = 'Valor acima do limite de uma compra.';
  else if (total > money) error = 'Adena insuficiente.';
  return { total, error };
}

/** RequestProcureCropList: 5% fee per crop sold to another castle. */
export function sellTotal(rows, hereManorId) {
  let value = 0, fee = 0;
  for (const r of rows) {
    const line = r.price * r.qty;
    value += line;
    if (r.manorId !== hereManorId) fee += Math.floor(line * 0.05);
  }
  return { value, fee };
}

/** What the server silently drops from RequestSetSeed / RequestSetCrop. */
export function settingError({ sales, price }, { limit, minPrice, maxPrice }) {
  if (!sales) return '';
  if (sales > limit) return `Quantidade máxima: ${fmt(limit)}.`;
  if (price < minPrice || price > maxPrice) return `Preço entre ${fmt(minPrice)} e ${fmt(maxPrice)}.`;
  return '';
}

/** ask: 1 buy, 2 sell, 3 seeds, 4 crops, 7 seed setup, 8 crop setup, 9 crop offers. */
export const manorBypass = (ask, state = -1, time = 0) => `manor_menu_select?ask=${ask}&state=${state}&time=${time}`;
