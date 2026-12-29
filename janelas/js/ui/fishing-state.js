// What the fishing panel knows, rebuilt from each ExFishing* message (no DOM here).

const PUMP = 1, REEL = 2;

function actionResult(prevHp, msg) {
  const verb = msg.anim === PUMP ? 'Puxou' : 'Recolheu';
  if (msg.goodUse === 1) {
    return { ok: true, text: `${verb}: -${Math.max(0, prevHp - msg.hp)} de vida${msg.penalty ? ' (penalidade)' : ''}` };
  }
  if (msg.goodUse === 2) return { ok: false, text: `${verb} errado: peixe +${Math.max(0, msg.hp - prevHp)}` };
  return { ok: false, text: 'O peixe resistiu' };
}

export function reduceFishing(state, msg) {
  if (msg.op === 'fishingStart') {
    return { phase: 'wait', nightLure: msg.nightLure, championship: msg.championship, result: null };
  }
  if (msg.op === 'fishingCombat') {
    // the fish escapes past twice its starting hp (FishingStance.changeHp)
    return { ...state, phase: 'fight', hp: msg.hp, max: msg.hp * 2, time: msg.time, mode: msg.mode,
      deceptive: msg.deceptive, result: null };
  }
  if (msg.op === 'fishingHp') {
    if (state?.phase !== 'fight') return state;
    return { ...state, hp: msg.hp, time: msg.time, mode: msg.mode, deceptive: msg.deceptive,
      result: msg.anim ? actionResult(state.hp, msg) : state.result };
  }
  return msg.op === 'fishingEnd' ? null : state;
}

export function fishingView(state) {
  if (state.phase !== 'fight') return { phase: 'wait', title: 'Esperando o peixe morder…' };
  const reel = (state.mode === 1) !== state.deceptive;
  const mood = state.deceptive ? 'enganando' : state.mode === 1 ? 'lutando' : 'parado';
  return {
    phase: 'fight', title: 'Fisgou!', hint: `Peixe ${mood}: ${reel ? 'Recolher' : 'Puxar'}`,
    bar: Math.min(100, Math.max(0, (state.hp / state.max) * 100)),
  };
}

// Three.js units are 100 L2 units, so a character is only ~0.46 tall. The line leaves
// the rod a bit ahead of the body, towards the bobber.
export function rodTip(feet, bobber) {
  const dx = bobber.x - feet.x, dz = bobber.z - feet.z, d = Math.hypot(dx, dz) || 1;
  const round = v => Math.round(v * 1000) / 1000;
  return { x: round(feet.x + (dx / d) * 0.2), y: round(feet.y + 0.4), z: round(feet.z + (dz / d) * 0.2) };
}
