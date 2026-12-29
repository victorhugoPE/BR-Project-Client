// cylinder-collision.js — UPrimitive::LineCheck (original client
// Port canônico do Lineage2JS (collision-primitive.ts) para Three.js ES6 no cliente anterior.
// Algoritmo analítico de intersecção linha-cilindro vertical (Z-up) em unidades L2.
'use strict';

/**
 * Objeto reutilizável para retorno de colisão sem alocações no loop quente.
 */
export const tmpCylinderHit = {
  time: 1.0,
  normal: { x: 0, y: 0, z: 0 },
  item: -1,
  distance: 0,
  point: { x: 0, y: 0, z: 0 }
};

/**
 * Testa a intersecção de um raio/segmento de reta com um cilindro alinhado verticalmente (Z-up).
 * Implementa fielmente a lógica de UPrimitive::LineCheck da UE2 com precisão Math.fround.
 *
 * @param {Object} cylinder { center: {x, y, z}, radius: number, halfHeight: number }
 * @param {Object} start Ponto inicial do raio {x, y, z} em unidades L2
 * @param {Object} end Ponto final do raio {x, y, z} em unidades L2
 * @param {Object} [extent=null] Extensão do raio {x, y, z} para swept-cylinder (opcional)
 * @param {number} [maxTime=1.0] Tempo máximo normalizado [0..1]
 * @returns {typeof tmpCylinderHit | null}
 */
export function queryCylinderLineCheck(cylinder, start, end, extent = null, maxTime = 1.0) {
  const extX = extent ? Math.fround(extent.x || 0) : 0;
  const extY = extent ? Math.fround(extent.y || 0) : 0;
  const extZ = extent ? Math.fround(extent.z || 0) : 0;

  const startX = Math.fround(start.x), startY = Math.fround(start.y), startZ = Math.fround(start.z);
  const endX = Math.fround(end.x), endY = Math.fround(end.y), endZ = Math.fround(end.z);
  const centerX = Math.fround(cylinder.center.x), centerY = Math.fround(cylinder.center.y), centerZ = Math.fround(cylinder.center.z);

  const dx = endX - startX;
  const dy = endY - startY;
  const dz = endZ - startZ;
  const x = startX - centerX;
  const y = startY - centerY;

  const radius = Math.fround(Math.fround(cylinder.radius) + extX);
  const radiusY = Math.fround(Math.fround(cylinder.radius) + extY);
  const halfHeight = Math.fround(Math.fround(cylinder.halfHeight) + extZ);
  const top = Math.fround(centerZ + halfHeight);
  const bottom = Math.fround(centerZ - halfHeight);

  // 1. Rejeição rápida de AABB nos 3 eixos (Bounding Box culling)
  if (startX > centerX + radius && endX > centerX + radius) return null;
  if (startX < centerX - radius && endX < centerX - radius) return null;
  if (startY > centerY + radiusY && endY > centerY + radiusY) return null;
  if (startY < centerY - radiusY && endY < centerY - radiusY) return null;
  if (startZ > top && endZ > top) return null;
  if (startZ < bottom && endZ < bottom) return null;

  let t0 = 0.0;
  let t1 = 1.0;

  // 2. Teste analítico das tampas planas superior e inferior (plano Z)
  if (startZ > top && endZ < top) {
    const time = (top - startZ) / dz;
    if (time > t0) {
      t0 = Math.fround(time);
      tmpCylinderHit.normal.x = 0;
      tmpCylinderHit.normal.y = 0;
      tmpCylinderHit.normal.z = 1;
    }
  } else if (startZ < top && endZ > top) {
    t1 = Math.min(t1, Math.fround((top - startZ) / dz));
  }

  if (startZ < bottom && endZ > bottom) {
    const time = (bottom - startZ) / dz;
    if (time > t0) {
      t0 = Math.fround(time);
      tmpCylinderHit.normal.x = 0;
      tmpCylinderHit.normal.y = 0;
      tmpCylinderHit.normal.z = -1;
    }
  } else if (startZ > bottom && endZ < bottom) {
    t1 = Math.min(t1, Math.fround((bottom - startZ) / dz));
  }

  if (t0 >= t1) return null;

  // 3. Teste analítico radial no plano XY (projeção 2D de círculo)
  const a = Math.fround(dx * dx + dy * dy);
  const b = Math.fround(2 * (x * dx + y * dy));
  const c = Math.fround(x * x + y * y - radius * radius);

  // Caso especial canônico da UE2: O raio se inicia DENTRO do cilindro radialmente
  if (c < 1.0 && startZ > bottom && startZ < top) {
    if (Math.fround(dx) * x + Math.fround(dy) * y >= Math.fround(-0.1)) return null;
    const nx = Math.fround(x), ny = Math.fround(y);
    const lengthSq = nx * nx + ny * ny;
    if (lengthSq < 1e-8) {
      tmpCylinderHit.normal.x = 0;
      tmpCylinderHit.normal.y = 0;
      tmpCylinderHit.normal.z = 0;
    } else {
      const scale = Math.fround(1 / Math.sqrt(lengthSq));
      tmpCylinderHit.normal.x = Math.fround(nx * scale);
      tmpCylinderHit.normal.y = Math.fround(ny * scale);
      tmpCylinderHit.normal.z = 0;
    }
    tmpCylinderHit.time = 0;
    tmpCylinderHit.item = 0;
    tmpCylinderHit.point.x = startX;
    tmpCylinderHit.point.y = startY;
    tmpCylinderHit.point.z = startZ;
    tmpCylinderHit.distance = 0;
    return tmpCylinderHit;
  }

  let discriminant = Math.fround(b * b - 4 * a * c);
  if (discriminant < 0) return null;

  if (a <= 9.99999905104687e-9) {
    if (c > 0) return null;
  } else {
    discriminant = Math.fround(Math.sqrt(discriminant));
    const inv2a = Math.fround(0.5 / a);
    t1 = Math.min(t1, Math.fround((discriminant - b) * inv2a));
    const time = -(discriminant + b) * inv2a;

    if (time > t0) {
      t0 = Math.fround(time);
      const hitX = Math.fround(Math.fround(dx) * t0 + startX) - centerX;
      const hitY = Math.fround(Math.fround(dy) * t0 + startY) - centerY;
      const lengthSq = hitX * hitX + hitY * hitY;
      const scale = lengthSq < 1e-8 ? 1 : 1 / Math.sqrt(lengthSq);
      tmpCylinderHit.normal.x = Math.fround(hitX * scale);
      tmpCylinderHit.normal.y = Math.fround(hitY * scale);
      tmpCylinderHit.normal.z = 0;
    }
    if (t0 >= t1) return null;
  }

  // Clamping e viés de tempo canônico da UE2 (-0.001)
  const finalTime = Math.max(0, Math.min(1, Math.fround(t0 - Math.fround(0.001))));
  if (finalTime > maxTime) return null;

  tmpCylinderHit.time = finalTime;
  tmpCylinderHit.item = 0;
  tmpCylinderHit.point.x = startX + dx * finalTime;
  tmpCylinderHit.point.y = startY + dy * finalTime;
  tmpCylinderHit.point.z = startZ + dz * finalTime;
  tmpCylinderHit.distance = Math.hypot(dx * finalTime, dy * finalTime, dz * finalTime);

  return tmpCylinderHit;
}
