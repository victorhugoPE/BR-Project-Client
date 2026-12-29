// Market numbers shown before the player confirms. The server recomputes all
// of them; these only have to match it (same fee rounding as
// MarketListing.feeFor in server: nearest ticket).

const EQUIPMENT = new Set(['weapon', 'armor', 'accessory', 'shield']);

/** Whole number in 1..max from an input value, or null. */
export function parseCount(value, max) {
  const s = String(value ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= max ? n : null;
}

/** Fee percent for an item: high for equipment from +N or augmented. */
export function feePctFor(item, rules) {
  const equipment = EQUIPMENT.has(item.type);
  const high = item.augmented || (equipment && (item.enchant || 0) >= rules.highFeeMinEnchant);
  return high ? rules.feePctHigh : rules.feePct;
}

export function saleQuote(count, unit, feePct) {
  const total = count * unit;
  const fee = Math.floor((total * feePct + 50) / 100);
  return { unit, count, total, fee, net: total - fee };
}

/** Unit price from a total typed by the player (rounded down, at least 1). */
export function unitFromTotal(total, count) {
  return Math.max(1, Math.floor(total / count));
}

/** Inventory items the player may try to list (the server checks the rest). */
export function sellableItems(items, rules) {
  const blocked = new Set(rules.blacklist || []);
  // type2 3 == quest item (Item.TYPE2_QUEST), never tradeable
  return items.filter(i => !i.equipped && i.type2 !== 3 && i.itemId !== rules.ticketId && !blocked.has(i.itemId));
}
