// Damage-float state machine driven by SystemMessages.
//
// The server server sends, for one blow, a short sequence:
//   SM 44 (critical hit) or SM 1280 (magic critical) -> SM 35 ("You hit for N")
//   SM 36 (name, N)                                  -> damage received
//   SM 139 / 158 (resisted / attack failed), SM 1996 (blocked) -> a word
//   SM 95 (exp, sp), 45 (exp), 331 (sp)              -> what a kill gave
// and the 'attack' op already draws the auto-attack number. So this module
// only turns the SystemMessages into float events, and skips the ones an
// earlier 'attack' op already accounted for: a counted auto-attack hit owes one
// SM 35 (and a counted hit on self owes one SM 36), and that owed message is
// swallowed instead of drawn a second time.
//
// Pure: no DOM, no clock of its own. `now` returns milliseconds.

const CRIT_PENDING_MS = 1000;   // SM 44/1280 applies only to the SM 35 right after it
const EXPECT_GRACE_MS = 500;    // slack past hitDelay before an owed message is abandoned

const SM_CRIT_PHYS = 44;
const SM_CRIT_MAGIC = 1280;
const SM_HIT = 35;
const SM_RECV = 36;
// The words Silent Dark writes (interface.u, DamageLiteAni.HandleSystemMessage).
// It also counts SM 361 "Over-hit!" as a critical; server sends that one AFTER the
// killing blow (MonsterInstance), so here it would colour the next hit: left out.
const WORDS = { 139: 'resist', 158: 'resist', 1996: 'block' };
// EXP/SP gained -> [params index, kind]; EXP last, so it is drawn on top.
const GAINS = { 95: [[1, 'sp'], [0, 'exp']], 45: [[0, 'exp']], 331: [[0, 'sp']] };

// Keep only the owed deadlines still in the future, and report whether one of
// them is owed right now (consuming the earliest).
function consumeOne(deadlines, t) {
  const live = deadlines.filter(until => until > t);
  return live.length ? { owed: true, rest: live.slice(1) } : { owed: false, rest: [] };
}

function numberParam(params, index) {
  const raw = params[index];
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Floats for the EXP/SP of a SystemMessage: [{ kind: 'exp' | 'sp', value }], empty for any other message. */
export function gainFloats(id, params = []) {
  return (GAINS[id] || [])
    .map(([index, kind]) => ({ kind, value: numberParam(params, index) }))
    .filter(gain => gain.value > 0);
}

export function createSysMsgFloats({ now = () => Date.now() } = {}) {
  let pendingCrit = null;   // { kind: 'phys' | 'magic', until }
  let owedHits = [];        // deadlines: SM 35 owed to our own counted auto-hits
  let owedRecv = [];        // deadlines: SM 36 owed to counted hits on self

  function onAttack({ attackerIsSelf = false, targetIsSelf = false, miss = false, hitDelayMs = 0 } = {}) {
    if (miss) return;
    const t = now();
    const until = t + Math.max(0, Number(hitDelayMs) || 0) + EXPECT_GRACE_MS;
    if (attackerIsSelf) owedHits = [...owedHits.filter(d => d > t), until];
    if (targetIsSelf) owedRecv = [...owedRecv.filter(d => d > t), until];
  }

  function onSysMsg(id, params = []) {
    if (WORDS[id]) return { kind: WORDS[id] };
    const t = now();
    if (id === SM_CRIT_PHYS || id === SM_CRIT_MAGIC) {
      pendingCrit = { kind: id === SM_CRIT_PHYS ? 'phys' : 'magic', until: t + CRIT_PENDING_MS };
      return null;
    }
    if (id === SM_HIT) {
      const crit = pendingCrit && pendingCrit.until > t ? pendingCrit.kind : null;
      pendingCrit = null;
      const { owed, rest } = consumeOne(owedHits, t);
      owedHits = rest;
      const value = numberParam(params, 0);
      if (owed || value === null) return null;
      const kind = crit === 'phys' ? 'crit' : crit === 'magic' ? 'mcrit' : 'hit';
      return { kind, value };
    }
    if (id === SM_RECV) {
      const { owed, rest } = consumeOne(owedRecv, t);
      owedRecv = rest;
      const value = numberParam(params, 1);
      if (owed || value === null) return null;
      return { kind: 'recv', value };
    }
    return null;
  }

  return { onAttack, onSysMsg };
}
