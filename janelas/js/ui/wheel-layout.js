// wheel-layout.js — arranjo das rodas de skills do mobile (dono, 2026-12-20).
//
// Até duas rodas: a principal (centro = ATK/magia, slots 1–8) e, opcional, uma
// segunda à esquerda (centro = próximo alvo, slots 9–16). Cada roda tem a sua
// escala (cresce/encolhe inteira) e o seu tamanho: pequena = 6 slots, grande = 8.
// Com uma roda só, o botão de girar troca o banco 1–8 / 9–16; com duas, a
// segunda roda usa os slots do banco 2 e o botão some.
//
// Posição (dono): as rodas moram no quadrante BR da grade 3x3 do mobile
// (mobile-layout.js). O CENTRO de cada roda nunca sai do BR; os slots podem
// passar da borda, mas nada sai da tela. O jogador move pelos deslizantes da
// tela de edição: posição horizontal (a roda, ou o par) e altura de cada roda.
// Com duas rodas elas podem ficar separadas ou juntas (a segunda encosta na
// principal sem tocar em slot nem consumível). Tudo salvo no aparelho.

export const WHEEL_LAYOUT_KEY = 'brpc.wheels.v1';
export const SCALE_MIN = 0.75;
export const SCALE_MAX = 1.15;
export const SECOND_BANK = 8;                 // a segunda roda começa no slot 9

const ORBIT_R = 96, SLOT_R = 25, SLOT_HIT = 29, CORE_R = 46, CORE_HIT = 52;
const GAP = 8;                                // folga entre as rodas separadas (px lógicos)
const JOIN_MARGIN = 4;                        // juntas: distância mínima entre botões
const PAD = 14;                               // borda do canvas (sombras/brilho)
const SCREEN_MARGIN = 10;                     // nada encosta na borda da tela
// Em volta da roda principal (relativo ao ATK, px lógicos): consumíveis nos
// cantos e o botão de banco embaixo à esquerda — as mesmas posições de antes.
const CONSUMABLES = [[0, -132, -137, 'HP'], [1, 132, -137, 'MP'], [2, -132, 117, 'Shots'], [3, 132, 117, 'Buff']];
const BANK_BTN = { dx: -136, dy: 63, radius: 18, hitRadius: 30 };
// Onde a principal ficava (ATK a 160x145 px lógicos do canto inferior direito).
const DEFAULT_CORE_FROM_CORNER = { x: 160, y: 145 };
// Slot 1 no quadrante inferior esquerdo, depois no sentido horário.
const ANGLES = {
  8: [135, 180, 225, 270, 315, 0, 45, 90],
  6: [120, 180, 240, 300, 0, 60],
};

export const DEFAULT_WHEEL_LAYOUT = Object.freeze({
  count: 1,
  join: false,
  x: null,                                    // 0..1 dentro do BR (null = posição de sempre)
  wheels: Object.freeze([
    Object.freeze({ scale: 1, slots: 8, y: null }),
    Object.freeze({ scale: 0.85, slots: 8, y: null }),
  ]),
});

const clampScale = (s) => Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, Number(s) || 1)) * 100) / 100;
const unit = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null
  : Math.round(Math.min(1, Math.max(0, Number(v))) * 1000) / 1000);

/** Normaliza qualquer coisa (salva, de versão velha, digitada) num arranjo válido. */
export function sanitizeWheelLayout(raw) {
  const d = DEFAULT_WHEEL_LAYOUT;
  const src = raw && typeof raw === 'object' ? raw : {};
  const wheels = [0, 1].map((i) => {
    const w = (Array.isArray(src.wheels) && src.wheels[i]) || d.wheels[i];
    return { scale: clampScale(w.scale ?? d.wheels[i].scale), slots: w.slots === 6 ? 6 : 8, y: unit(w.y) };
  });
  return { count: src.count === 2 ? 2 : 1, join: src.join === true, x: unit(src.x), wheels };
}

export function loadWheelLayout(storage = globalThis.localStorage) {
  try { return sanitizeWheelLayout(JSON.parse(storage?.getItem(WHEEL_LAYOUT_KEY) || 'null')); }
  catch { return sanitizeWheelLayout(null); }
}

export function saveWheelLayout(layout, storage = globalThis.localStorage) {
  const clean = sanitizeWheelLayout(layout);
  try { storage?.setItem(WHEEL_LAYOUT_KEY, JSON.stringify(clean)); } catch { /* modo privado */ }
  return clean;
}

/** Tela de referência quando não há janela (testes): 874x402, sem bordas. */
export function defaultWheelEnv(W = 874, H = 402, S = 0.77) {
  const cw = Math.round(W / 3), ch = Math.round(H / 3);
  return { W, H, S, BR: { x: 2 * cw, y: 2 * ch, w: W - 2 * cw, h: H - 2 * ch } };
}

// ---- peças de cada roda, relativas ao próprio centro (px lógicos) ----------
function wheelParts({ scale, count, bank, wheel, core }) {
  const parts = ANGLES[count].map((angle, i) => {
    const a = (angle * Math.PI) / 180;
    return {
      id: `slot-${bank + i}`, type: 'skill', wheel, slotIndex: bank + i,
      x: ORBIT_R * scale * Math.cos(a), y: ORBIT_R * scale * Math.sin(a),
      radius: Math.round(SLOT_R * scale), hitRadius: Math.round(SLOT_HIT * scale),
      label: String(bank + i + 1), pressed: false,
    };
  });
  const k = core === 'target' ? 0.85 : 1;
  parts.push(core === 'target'
    ? { id: 'target', type: 'target', wheel, x: 0, y: 0, radius: Math.round(CORE_R * scale * k),
      hitRadius: Math.round(CORE_HIT * scale * k), label: 'Alvo', pressed: false }
    : { id: 'attack', type: 'attack', wheel, x: 0, y: 0, radius: Math.round(CORE_R * scale),
      hitRadius: Math.round(CORE_HIT * scale), label: 'Attack', icon: '/ui/icons/attack_action.png',
      isAction: true, pressed: false });
  return parts;
}

function mainParts(cfg) {
  const m = cfg.wheels[0];
  const parts = wheelParts({ scale: m.scale, count: m.slots, bank: 0, wheel: 0, core: 'attack' });
  for (const [i, x, y, label] of CONSUMABLES) {
    parts.push({ id: `consumable-${i}`, type: 'consumable', consumableIndex: i, wheel: 0, x, y,
      radius: 16, hitRadius: 22, label, pressed: false });
  }
  if (cfg.count === 1) {
    parts.push({ id: 'bank', type: 'rotate', wheel: 0, x: BANK_BTN.dx, y: BANK_BTN.dy,
      radius: BANK_BTN.radius, hitRadius: BANK_BTN.hitRadius, label: 'Banco', pressed: false });
  }
  return parts;
}

const secondParts = (cfg) => {
  const w = cfg.wheels[1];
  return wheelParts({ scale: w.scale, count: w.slots, bank: SECOND_BANK, wheel: 1, core: 'target' });
};

const extent = (parts) => parts.reduce((e, p) => ({
  l: Math.min(e.l, p.x - p.radius), r: Math.max(e.r, p.x + p.radius),
  t: Math.min(e.t, p.y - p.radius), b: Math.max(e.b, p.y + p.radius),
}), { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity });

function touches(a, b, dx, dy) {
  for (const p of a) for (const q of b) {
    if (Math.hypot(p.x + dx - q.x, p.y + dy - q.y) < p.radius + q.radius + JOIN_MARGIN) return true;
  }
  return false;
}

/** Distância horizontal (px lógicos, negativa = à esquerda) do centro da
 *  segunda roda até o ATK. Separadas: como antes; juntas: o mais perto possível
 *  sem nenhum botão encostar, na altura relativa pedida. */
function secondOffset(cfg, main, second, dy) {
  const R2 = (ORBIT_R + SLOT_HIT) * cfg.wheels[1].scale;
  const apart = -(160 + R2 + GAP / 2);
  if (!cfg.join) return apart;
  for (let dx = -10; dx > apart; dx -= 2) if (!touches(second, main, dx, dy)) return dx;
  return apart;
}

// sem espaço (lo > hi): fica no limite que mantém a roda inteira na tela
const clamp = (v, lo, hi) => (lo > hi ? hi : Math.min(hi, Math.max(lo, v)));

/**
 * Onde as rodas ficam na tela. env = { W, H, S, BR:{x,y,w,h} } (S = px de tela
 * por px lógico). Retorna o retângulo do canvas em px de tela (left, top,
 * width, height), o tamanho lógico (canvasW/H), os slots em px lógicos dentro
 * do canvas e a posição resolvida (x, y0, y1 de 0 a 1 dentro do BR).
 */
export function buildWheelGeometry(layout, env = defaultWheelEnv()) {
  const cfg = sanitizeWheelLayout(layout);
  const { W, H, S, BR } = env;
  const main = mainParts(cfg);
  const second = cfg.count === 2 ? secondParts(cfg) : [];
  const em = extent(main), es = second.length ? extent(second) : null;

  // limites do CENTRO de cada roda: dentro do BR e com a roda inteira na tela
  const lim = (e) => ({
    x0: Math.max(BR.x, SCREEN_MARGIN - e.l * S), x1: Math.min(BR.x + BR.w, W - SCREEN_MARGIN - e.r * S),
    y0: Math.max(BR.y, SCREEN_MARGIN - e.t * S), y1: Math.min(BR.y + BR.h, H - SCREEN_MARGIN - e.b * S),
  });
  // sem espaço para as duas regras: vale "nada sai da tela" (limite de baixo/direita)
  let cramped = false;
  const fit = (l) => {
    if (!l) return l;
    if (l.x0 > l.x1 || l.y0 > l.y1) cramped = true;
    return { x0: Math.min(l.x0, l.x1), x1: l.x1, y0: Math.min(l.y0, l.y1), y1: l.y1 };
  };
  const lm = fit(lim(em)), ls = es ? fit(lim(es)) : null;
  const toU = (v, a, b) => (b > a ? (v - a) / (b - a) : 1);
  const fromU = (u, a, b) => a + (b - a) * u;

  // alturas: padrão = onde a principal sempre ficou; a segunda alinhada a ela
  const defY = clamp(H - SCREEN_MARGIN - DEFAULT_CORE_FROM_CORNER.y * S, lm.y0, lm.y1);
  const y0 = cfg.wheels[0].y == null ? defY : fromU(cfg.wheels[0].y, lm.y0, lm.y1);
  const y1 = !ls ? y0 : cfg.wheels[1].y == null ? clamp(y0, ls.y0, ls.y1) : fromU(cfg.wheels[1].y, ls.y0, ls.y1);
  let dx = ls ? secondOffset(cfg, main, second, (y1 - y0) / S) * S : 0;
  if (ls) {
    // tela estreita: separadas não cabem com os dois centros no BR -> a segunda
    // chega mais perto só o necessário (nunca mais que "juntas")
    const need = ls.x0 - lm.x1;
    if (dx < need) {
      const joined = cfg.join ? dx : secondOffset({ ...cfg, join: true }, main, second, (y1 - y0) / S) * S;
      dx = Math.min(Math.max(dx, need), joined);
    }
  }

  // horizontal: a posição é da principal; com duas, o par anda junto e a
  // segunda (à esquerda) também não pode deixar o BR
  let xl = lm.x0, xh = lm.x1;
  if (ls) { xl = Math.max(xl, ls.x0 - dx); xh = Math.min(xh, ls.x1 - dx); }
  if (xl > xh) { xl = xh; cramped = true; }
  const defX = clamp(W - SCREEN_MARGIN - DEFAULT_CORE_FROM_CORNER.x * S, xl, xh);
  const x0 = cfg.x == null ? defX : fromU(cfg.x, xl, xh);
  const x1 = x0 + dx;

  // tudo em px lógicos da tela, depois recorta o canvas em volta
  const placed = [
    ...main.map(p => ({ ...p, sx: x0 / S + p.x, sy: y0 / S + p.y })),
    ...second.map(p => ({ ...p, sx: x1 / S + p.x, sy: y1 / S + p.y })),
  ];
  const box = placed.reduce((e, p) => ({
    l: Math.min(e.l, p.sx - p.radius), r: Math.max(e.r, p.sx + p.radius),
    t: Math.min(e.t, p.sy - p.radius), b: Math.max(e.b, p.sy + p.radius),
  }), { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity });
  const ox = Math.floor(box.l - PAD), oy = Math.floor(box.t - PAD);
  const canvasW = Math.ceil(box.r + PAD) - ox, canvasH = Math.ceil(box.b + PAD) - oy;
  const slots = placed.map(({ sx, sy, ...p }) => ({ ...p, x: Math.round(sx - ox), y: Math.round(sy - oy) }));
  return {
    left: ox * S, top: oy * S, width: canvasW * S, height: canvasH * S, scale: S,
    cramped,                                  // tela pequena demais para todas as regras
    canvasW, canvasH, slots,
    placement: { x: toU(x0, xl, xh), y0: toU(y0, lm.y0, lm.y1), y1: ls ? toU(y1, ls.y0, ls.y1) : null },
    centers: [{ x: x0, y: y0 }, ...(ls ? [{ x: x1, y: y1 }] : [])],
  };
}

/** Números (0..15) dos slots que a tela de edição mostra. Uma roda: os dois
 *  bancos (o botão de girar troca entre eles); duas: os da tela. */
export function activeWheelSlots(layout) {
  const cfg = sanitizeWheelLayout(layout);
  const out = [];
  for (let i = 0; i < cfg.wheels[0].slots; i++) out.push(i);
  const n2 = cfg.count === 2 ? cfg.wheels[1].slots : cfg.wheels[0].slots;
  for (let i = 0; i < n2; i++) out.push(SECOND_BANK + i);
  return out;
}

/** Pergaminhos de escape e de ressurreição que estão na bag (dono,
 *  2026-12-20): Scroll of Escape (todas as variantes: Blessed, Clan Hall,
 *  Castle, evento…) e Scroll of Resurrection (normal, Blessed, de pet…).
 *  items = Map objectId -> {itemId, count}; nameOf(itemId) -> nome. */
export const WHEEL_SCROLL_RE = /scroll of escape|scroll of resurrection|resurrection scroll|escape scroll/i;
export function wheelScrolls(items, nameOf) {
  const out = [];
  for (const [objectId, it] of items || []) {
    const name = nameOf(it.itemId) || '';
    if (WHEEL_SCROLL_RE.test(name) && (it.count ?? 1) > 0) out.push({ objectId, itemId: it.itemId, name, count: it.count ?? 1 });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
