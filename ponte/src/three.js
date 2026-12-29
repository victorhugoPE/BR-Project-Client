// Substituto do pacote "three" para as janelas: só a matemática de vetor que elas usam.
// O resto é inerte e avisa uma vez no console. O desenho do mundo é do motor (Worker).
import { avisarUmaVez } from './aviso.js';

export class Vector2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  set(x, y) { this.x = x; this.y = y; return this; }
}

export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  setX(x) { this.x = x; return this; }
  setY(y) { this.y = y; return this; }
  setZ(z) { this.z = z; return this; }
  // `seguir` marca a posição de um ser: a projeção na tela vem do motor (tela.js). Numa
  // cópia, `base` guarda a altura dos pés, para saber quanto a janela subiu o ponto.
  copy(v) {
    this.x = v.x; this.y = v.y; this.z = v.z;
    this.seguir = v.seguir;
    this.base = v.seguir ? (v.base ?? v.y) : undefined;
    return this;
  }
  clone() { return new Vector3().copy(this); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  divideScalar(s) { return this.multiplyScalar(1 / s); }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  lerp(v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalize() { return this.divideScalar(this.length() || 1); }
  distanceToSquared(v) { const x = this.x - v.x, y = this.y - v.y, z = this.z - v.z; return x * x + y * y + z * z; }
  distanceTo(v) { return Math.sqrt(this.distanceToSquared(v)); }
  project(camera) {
    const p = camera?.projetar?.(this);
    this.x = p ? p.x : 0; this.y = p ? p.y : 0; this.z = p ? p.z : 2;   // z > 1: fora da tela
    return this;
  }
}

export const MathUtils = {
  clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
  lerp: (a, b, t) => a + (b - a) * t,
  degToRad: d => d * Math.PI / 180,
  radToDeg: r => r * 180 / Math.PI,
};

// Objeto que aceita qualquer acesso e chamada sem fazer nada.
function inerte(nome) {
  const alvo = function () {};
  const eu = new Proxy(alvo, {
    get(_, p) {
      if (p === 'then') return undefined;
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      return eu;
    },
    set: () => true,
    apply: () => eu,
    construct: () => { avisarUmaVez(`THREE.${nome} não existe nas janelas (o mundo é do motor)`); return eu; },
  });
  return eu;
}

export const BufferGeometry = inerte('BufferGeometry');
export const Float32BufferAttribute = inerte('Float32BufferAttribute');
export const Group = inerte('Group');
export const Object3D = inerte('Object3D');
export const Mesh = inerte('Mesh');
export const Line = inerte('Line');
export const LineLoop = inerte('LineLoop');
export const LineSegments = inerte('LineSegments');
export const Points = inerte('Points');
export const PointsMaterial = inerte('PointsMaterial');
export const LineBasicMaterial = inerte('LineBasicMaterial');
export const MeshBasicMaterial = inerte('MeshBasicMaterial');
export const SphereGeometry = inerte('SphereGeometry');
export const RingGeometry = inerte('RingGeometry');
export const QuadraticBezierCurve3 = inerte('QuadraticBezierCurve3');
export const Raycaster = inerte('Raycaster');
export const Color = inerte('Color');
export const Quaternion = inerte('Quaternion');
export const Matrix3 = inerte('Matrix3');
export const Matrix4 = inerte('Matrix4');
export const Box3 = inerte('Box3');
