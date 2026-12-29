// Auto potions: usa sozinho a poção de HP, MP ou CP quando o status cai até a
// porcentagem escolhida, e continua usando (a cada reuse) enquanto ficar abaixo.
//
// Poções e reuses vêm do datapack do servidor (game/data/items, reuse_delay):
// Greater Healing 1539 / Healing 1061 / Lesser Healing 1060 = 10 s (HoT 2037),
// Mana Potion 728 = 2 s (BRProject, skill 7104; no servidor era sem reuse), Mana Drug 726 =
// 15 s, Greater CP 5592 / CP 5591 = 0,5 s. A lista vai da mais forte para a
// mais fraca; a primeira que estiver na bolsa é a usada.
//
// Ligado/desligado vale pela sessão (ao entrar no jogo tudo liga de novo, como
// pediu o dono); as porcentagens ficam salvas por personagem no localStorage.

export const POTION_KINDS = ['hp', 'mp', 'cp'];

export const AUTO_POTIONS = {
  hp: [{ id: 1539, reuse: 10000 }, { id: 1061, reuse: 10000 }, { id: 1060, reuse: 10000 }],
  mp: [{ id: 728, reuse: 2000 }, { id: 726, reuse: 15000 }],
  cp: [{ id: 5592, reuse: 500 }, { id: 5591, reuse: 500 }],
};

export const DEFAULT_PCT = 50;
export const MIN_PCT = 5;
export const MAX_PCT = 95;
// Poção de 0,5 s: espera o StatusUpdate chegar
// antes de usar outra, senão gastaria várias pela mesma queda.
const MIN_GAP_MS = 1000;
const STORAGE_PREFIX = 'brpc.autoPotion.';

const STAT = { hp: ['hp', 'maxHp'], mp: ['mp', 'maxMp'], cp: ['cp', 'maxCp'] };
const KIND_OF = new Map();
for (const kind of POTION_KINDS) for (const p of AUTO_POTIONS[kind]) KIND_OF.set(p.id, { kind, reuse: p.reuse });

export function potionKindOf(itemId) {
  return KIND_OF.get(itemId)?.kind ?? null;
}

export function clampPct(pct) {
  const n = Math.round(Number(pct));
  if (!Number.isFinite(n)) return DEFAULT_PCT;
  return Math.min(MAX_PCT, Math.max(MIN_PCT, n));
}

/** A poção mais forte deste tipo que existe na bolsa, ou null. */
export function pickPotion(kind, items) {
  for (const p of AUTO_POTIONS[kind] || []) {
    const it = (items || []).find(i => i && i.itemId === p.id && i.count > 0);
    if (it) return it;
  }
  return null;
}

/** Quais poções usar agora: [{kind, itemId, objectId}]. */
export function planPotionUse({ stats, items, enabled, thresholds, readyAt, now }) {
  const out = [];
  if (!stats || !(stats.hp > 0)) return out;   // morto ou sem status ainda
  for (const kind of POTION_KINDS) {
    if (!enabled[kind]) continue;
    const [curKey, maxKey] = STAT[kind];
    const cur = stats[curKey], max = stats[maxKey];
    if (!(max > 0) || !(cur < max) || cur * 100 > thresholds[kind] * max) continue;
    if (now < (readyAt[kind] || 0)) continue;
    const it = pickPotion(kind, items);
    if (it) out.push({ kind, itemId: it.itemId, objectId: it.objectId });
  }
  return out;
}

export class AutoPotions {
  /** deps: send(objectId), getItems(), getStats(), now(), storage (localStorage). */
  constructor({ send, getItems, getStats, now = () => performance.now(), storage = globalThis.localStorage } = {}) {
    this.send = send;
    this.getItems = getItems;
    this.getStats = getStats;
    this.now = now;
    this.storage = storage;
    this.charKey = '';
    this.enabled = { hp: true, mp: true, cp: true };
    this.thresholds = { hp: DEFAULT_PCT, mp: DEFAULT_PCT, cp: DEFAULT_PCT };
    this.readyAt = {};
  }

  /** Novo personagem no mundo: tudo ligado e as porcentagens dele. */
  reset(charKey = '') {
    this.charKey = String(charKey || '');
    this.enabled = { hp: true, mp: true, cp: true };
    this.readyAt = {};
    this.thresholds = { hp: DEFAULT_PCT, mp: DEFAULT_PCT, cp: DEFAULT_PCT };
    const saved = this._load();
    for (const kind of POTION_KINDS) if (saved && saved[kind] != null) this.thresholds[kind] = clampPct(saved[kind]);
  }

  isEnabled(kind) { return !!this.enabled[kind]; }
  threshold(kind) { return this.thresholds[kind]; }

  toggle(kind) {
    if (!POTION_KINDS.includes(kind)) return false;
    this.enabled[kind] = !this.enabled[kind];
    if (this.enabled[kind]) this.tick();
    return this.enabled[kind];
  }

  setThreshold(kind, pct) {
    if (!POTION_KINDS.includes(kind)) return;
    this.thresholds[kind] = clampPct(pct);
    this._save();
  }

  /** Item ids que os slots devem mostrar como ativados. */
  activeItemIds() {
    const ids = new Set();
    const items = this.getItems() || [];
    for (const kind of POTION_KINDS) {
      if (!this.enabled[kind]) continue;
      const it = pickPotion(kind, items);
      if (it) ids.add(it.itemId);
    }
    return ids;
  }

  tick() {
    const now = this.now();
    const plan = planPotionUse({ stats: this.getStats(), items: this.getItems() || [],
      enabled: this.enabled, thresholds: this.thresholds, readyAt: this.readyAt, now });
    for (const use of plan) {
      this.readyAt[use.kind] = now + Math.max(KIND_OF.get(use.itemId)?.reuse || 0, MIN_GAP_MS);
      this.send(use.objectId);
    }
  }

  _load() {
    if (!this.charKey) return null;
    try { return JSON.parse(this.storage?.getItem(STORAGE_PREFIX + this.charKey) || 'null'); }
    catch { return null; }
  }

  _save() {
    if (!this.charKey) return;
    try { this.storage?.setItem(STORAGE_PREFIX + this.charKey, JSON.stringify(this.thresholds)); }
    catch { /* storage cheio ou bloqueado: vale só nesta sessão */ }
  }
}
