// actions.js — despachante central das ações (botões da ActionWnd, barra de
// atalhos, roda mobile, PetWnd, comandos de chat).
//
// Replica o switch do DoAction do cliente original (nwindow,
// porta de referência: L2Unity L2Commands.PlanAction): cada id de
// actionname.json vira ou uma ação local do cliente, ou uma op específica da
// ponte, ou o genérico `action {actionId, ctrl, shift}` (= RequestActionUse).
//
// main.js só injeta o que a tabela precisa via initActions().

let deps = null;

/** Estado das teclas modificadoras (para atalhos F1..F12 / cliques sem evento). */
const modifiers = { ctrl: false, shift: false };
let trackerInstalled = false;

function installModifierTracker() {
  if (trackerInstalled || typeof window === 'undefined') return;
  trackerInstalled = true;
  const sync = (e) => { modifiers.ctrl = !!(e.ctrlKey || e.metaKey); modifiers.shift = !!e.shiftKey; };
  window.addEventListener('keydown', sync, true);
  window.addEventListener('keyup', sync, true);
  window.addEventListener('blur', () => { modifiers.ctrl = false; modifiers.shift = false; });
}

/** Modificadores atuais; no mobile (sem teclado) ficam sempre falsos. */
export function currentModifiers(e) {
  if (deps?.isMobile) return { ctrl: false, shift: false };
  if (e && (e.ctrlKey != null || e.shiftKey != null)) {
    return { ctrl: !!(e.ctrlKey || e.metaKey), shift: !!e.shiftKey };
  }
  return { ctrl: modifiers.ctrl, shift: modifiers.shift };
}

/**
 * @param {object} d
 *   net              — { send(op, fields) }
 *   isOnline()       — conectado ao gateway
 *   isMobile         — cliente mobile (ctrl/shift sempre falsos)
 *   getTarget()      — { id, name, kind } do alvo atual, ou null
 *   getPet()         — { id, pos:{x,y} } do pet/servitor, ou null (pos em L2)
 *   getDrops()       — [{ id, x, y }] drops no chão (coordenadas L2)
 *   sysMsg(id, fb)   — mostra a mensagem de sistema `id` (fb = texto PT-BR)
 *   say(text)        — linha de sistema no chat
 *   toggleSit, selectNextTarget, pickUpNearest, assistTarget, openPartyMatch,
 *   requestStoreManage(kind), notePlayerAction(kind)
 */
export function initActions(d) {
  deps = d;
  installModifierTracker();
}

const SOCIAL_IDS = new Set([12, 13, 14, 24, 25, 26, 29, 30, 31, 33, 34, 35]);
const PET_PICKUP_RANGE = 200;

// ids que o gateway/servidor não atende: mensagem local, nada é enviado
const WEB_UNAVAILABLE = new Set([55, 57]);
const MANUFACTURE = new Set([37, 51]);

export const UNAVAILABLE_ACTION_IDS = WEB_UNAVAILABLE;

const MSG = {
  webUnavailable: 'Não disponível no cliente web.',
  rejected: 'Ação não disponível neste servidor.',
  needTarget: 'Selecione um alvo primeiro.',
  needPlayer: 'Selecione um jogador primeiro.',
  noPet: 'Você não tem um animal de estimação ou servitor invocado.',
};

function playerTarget() {
  const t = deps.getTarget();
  return t && t.kind === 'player' && t.name ? t : null;
}

// Tabela: id -> (ctx) => void. ctx = { id, ctrl, shift, net }
const TABLE = {
  2() { // Attack: sem alvo, nada; Ctrl = ataque forçado (mesma op `attack` do cliente)
    const t = deps.getTarget();
    if (!t) { deps.say(MSG.needTarget); return; }
    deps.notePlayerAction?.('attack');
    deps.net.send('attack', { id: t.id });
  },
  3() { // Exchange
    const p = playerTarget();
    if (!p) { deps.sysMsg(109, MSG.needPlayer); return; }
    deps.net.send('tradeRequest', { name: p.name });
  },
  0() { deps.toggleSit(); },   // Sentar/Levantar: com debounce da transicao (~2,5 s)
  4() { deps.selectNextTarget(); },
  5() { deps.pickUpNearest(); },
  6() { deps.assistTarget(); },
  7() { // Invite
    const p = playerTarget();
    if (!p) { deps.sysMsg(185, MSG.needPlayer); return; }
    deps.net.send('partyInvite', { name: p.name });
  },
  8() { deps.net.send('partyLeave'); },
  9() { // Dismiss
    const p = playerTarget();
    if (!p) { deps.sysMsg(187, MSG.needPlayer); return; }
    deps.net.send('partyKick', { name: p.name });
  },
  10() { deps.requestStoreManage('sell'); },
  28() { deps.requestStoreManage('buy'); },
  11() { deps.openPartyMatch(); },
  18() { // Pet Pickup: drop mais próximo do PET (≤200) -> petPickup
    const pet = deps.getPet();
    if (!pet) { deps.say(MSG.noPet); return; }
    let best = null, bestD = PET_PICKUP_RANGE;
    for (const drop of deps.getDrops()) {
      const dist = Math.hypot(drop.x - pet.pos.x, drop.y - pet.pos.y);
      if (dist <= bestD) { best = drop; bestD = dist; }
    }
    if (best) deps.net.send('petPickup', { itemId: best.id });
  },
  40() { // Recommend
    const t = deps.getTarget();
    if (!t) { deps.sysMsg(242, 'Selecione um alvo.'); return; }
    if (t.kind !== 'player') { deps.sysMsg(144, 'Alvo inválido.'); return; }
    deps.net.send('recommend', { targetId: t.id });
  },
  50() { // Change Party Leader
    const p = playerTarget();
    if (!p) { deps.sysMsg(1400, MSG.needPlayer); return; }
    deps.net.send('partyLeader', { name: p.name });
  },
  56() { // Command Channel Invite
    const p = playerTarget();
    if (!p) { deps.sysMsg(50, MSG.needPlayer); return; }
    deps.net.send('ccInvite', { name: p.name });
  },
  58() { const p = playerTarget(); if (p) deps.net.send('duelStart', { name: p.name, party: 0 }); },
  60() { const p = playerTarget(); if (p) deps.net.send('duelStart', { name: p.name, party: 1 }); },
  59() { deps.net.send('duelSurrender', {}); },
};

/**
 * Executa a ação `id` (actionname.json). `opts.ctrl/shift` vêm do evento de
 * clique ou do rastreador de teclas; no mobile são falsos.
 */
export function dispatchAction(id, opts = {}) {
  try {
    return dispatchActionUnsafe(id, opts);
  } catch (err) {
    console.error('dispatchAction falhou', id, err);
    try { deps?.say('Erro ao executar a ação.'); } catch { /* sem chat */ }
    return false;
  }
}

function dispatchActionUnsafe(id, opts) {
  if (!deps || !deps.isOnline()) return false;
  id = Number(id);
  if (!Number.isFinite(id)) return false;
  const mods = currentModifiers(opts.event);
  const ctx = {
    ctrl: deps.isMobile ? false : (opts.ctrl ?? mods.ctrl),
    shift: deps.isMobile ? false : (opts.shift ?? mods.shift),
  };

  if (WEB_UNAVAILABLE.has(id)) { deps.say(MSG.webUnavailable); return false; }
  if (MANUFACTURE.has(id)) {
    deps.levantarPara(() => deps.net.send('action', { actionId: id, ctrl: ctx.ctrl, shift: ctx.shift }));
    return true;
  }
  if (SOCIAL_IDS.has(id)) { deps.net.send('action', { actionId: id }); return true; }
  const handler = TABLE[id];
  if (handler) { handler(ctx); return true; }
  // genérico: RequestActionUse(id, ctrl, shift) — 0, 1, 38, pet/summon, skills de pet
  deps.net.send('action', { actionId: id, ctrl: ctx.ctrl, shift: ctx.shift });
  return true;
}

/** Resposta `{op:'actionRejected', actionId}` do gateway. */
export function onActionRejected() {
  deps?.say(MSG.rejected);
}
