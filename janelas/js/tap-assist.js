// tap-assist.js — folga de toque no celular (dono, 2026-12-12 e 2026-12-21).
// Se o dedo não acertou o cilindro de ninguém, vale quem estiver mais perto
// dele na tela, medido até o CORPO (segmento pés–cabeça), não só até o centro:
// de perto o corpo é grande e tocar na borda dele também conta. O desktop
// continua com o clique exato do original.

export const TAP_SLOP_MONSTER_PX = 40;   // monstro atacável (o valor que já valia)
export const TAP_SLOP_FRIENDLY_PX = 28;  // NPC de cidade e jogador: menor, para ainda dar para andar entre eles
export const TOUCH_MOVE_PX = 14;         // o dedo escorrega; o mouse continua em 5
export const MOUSE_MOVE_PX = 5;

/** Quanto o ponteiro pode andar e ainda ser um toque, e não um arrasto. */
export const tapMoveLimit = (pointerType) => (pointerType === 'touch' ? TOUCH_MOVE_PX : MOUSE_MOVE_PX);

/** Distância (px) de um ponto ao segmento a–b. */
export function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** bodies: [{ id, attackable, feet:{x,y}, head:{x,y} }] em px de tela → id | null. */
export function nearestTapTarget(x, y, bodies) {
  let best = null, bestD = Infinity;
  for (const b of bodies) {
    const d = distToSegment(x, y, b.feet.x, b.feet.y, b.head.x, b.head.y);
    if (d < (b.attackable ? TAP_SLOP_MONSTER_PX : TAP_SLOP_FRIENDLY_PX) && d < bestD) { bestD = d; best = b.id; }
  }
  return best;
}
