// rain.js — "Chuva": an EXTRA, NOT part of retail Interlude.
//
// The original client has no global rain/wet/thunder (doc/specs/dia-noite/
// PLANO.md: only WeatherEffect emitters on 3 maps). The owner asked for it as
// an optional extra, labelled "(não original)" in the Atmosphere tab, off by
// default. 2026-12-12: the single grey-line rain looked crude, so it now has
// five modes (garoa → tempestade) with real drop behaviour:
//
//   * each drop is a thin camera-facing quad (not a 1-px line), oriented
//     along its own velocity (fall speed + wind), with soft ends and edges;
//   * per-drop speed and length vary (big fast drops, small slow ones);
//   * wind slants the streaks and drifts the drops; it gusts slowly;
//   * colour follows the fog/sky so rain at dusk is not a grey overlay;
//   * 'tempestade' adds lightning (double flashes at random intervals), read
//     by main.js through `flash` to light the sky and the scene for a moment.
//
// COST. One indexed draw. Positions are computed in the vertex shader from a
// static random attribute, the time and the camera (wrapped in a box around
// it). Intensity changes only the draw range, so switching modes allocates
// nothing; the mode's numbers ease over RAIN_EASE_S. Mobile caps the drops.

import * as THREE from 'three';

const DESKTOP_DROPS = 12000;
const MOBILE_DROPS = 3000;
const BOX = 34;          // m, horizontal extent around the camera
const HEIGHT = 20;       // m
const RAIN_EASE_S = 3;   // s, mode transitions
const FLASH_MIN_S = 6;
const FLASH_MAX_S = 18;
const EASED = ['speed', 'length', 'width', 'alpha', 'wind'];

// density: share of the drop budget; speed m/s; length/width m; alpha;
// wind m/s; overcast 0..1 (sky darkening, read by daynight/sky)
export const RAIN_MODES = Object.freeze({
  garoa:      { density: 0.30, speed: 4.5, length: 0.20, width: 0.006, alpha: 0.22, wind: 0.5, overcast: 0.45, lightning: false },
  leve:       { density: 0.40, speed: 7.5, length: 0.45, width: 0.007, alpha: 0.28, wind: 0.8, overcast: 0.62, lightning: false },
  moderada:   { density: 0.60, speed: 10.5, length: 0.75, width: 0.009, alpha: 0.34, wind: 1.3, overcast: 0.80, lightning: false },
  forte:      { density: 0.85, speed: 13.5, length: 1.00, width: 0.010, alpha: 0.40, wind: 2.2, overcast: 0.93, lightning: false },
  tempestade: { density: 1.00, speed: 15.5, length: 1.20, width: 0.011, alpha: 0.42, wind: 3.6, overcast: 1.00, lightning: true },
});
export const DEFAULT_RAIN_MODE = 'moderada';

function makeGeometry(drops) {
  const seed = new Float32Array(drops * 4 * 3);
  const corner = new Float32Array(drops * 4 * 2);
  const rnd = new Float32Array(drops * 4);
  const index = new Uint32Array(drops * 6);
  const C = [-1, 0, 1, 0, 1, 1, -1, 1];
  for (let i = 0; i < drops; i++) {
    const x = Math.random(); const y = Math.random(); const z = Math.random(); const r = Math.random();
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      seed[v * 3] = x; seed[v * 3 + 1] = y; seed[v * 3 + 2] = z;
      corner[v * 2] = C[k * 2]; corner[v * 2 + 1] = C[k * 2 + 1];
      rnd[v] = r;
    }
    const b = i * 4;
    index.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(seed, 3));
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return geo;
}

const f1 = (x) => x.toFixed(2);

export class Rain {
  constructor(scene, { mobile = false } = {}) {
    this.maxDrops = mobile ? MOBILE_DROPS : DESKTOP_DROPS;
    this.enabled = false;
    this.mode = DEFAULT_RAIN_MODE;
    this.flash = 0;             // 0..1, lightning brightness this frame
    this._cur = { ...RAIN_MODES[this.mode], density: 0 };
    this._nextFlash = 0;
    this._flashT = -1;
    this.uniforms = {
      uCam: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uSpeed: { value: 11 }, uLen: { value: 0.5 }, uWidth: { value: 0.012 },
      uAlpha: { value: 0.28 }, uWind: { value: new THREE.Vector2(1, 0) },
      uColor: { value: new THREE.Color(0.75, 0.78, 0.84) },
      uFlash: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,   // the quad's winding depends on the view side
      fog: false,
      vertexShader: `
        attribute vec2 aCorner;
        attribute float aRand;
        uniform vec3 uCam; uniform float uTime, uSpeed, uLen, uWidth; uniform vec2 uWind;
        varying float vFade; varying vec2 vC;
        void main() {
          float spd = uSpeed * (0.75 + 0.5 * aRand);
          float H = ${f1(HEIGHT)}; float B = ${f1(BOX)};
          float y = mod(position.y * H - uTime * spd, H);
          float age = (H - y) / spd;                       // seconds since it spawned
          vec2 xz = position.xz * B + uWind * age;
          vec3 w;
          w.x = uCam.x + mod(xz.x - uCam.x, B) - B * 0.5;
          w.z = uCam.z + mod(xz.y - uCam.z, B) - B * 0.5;
          w.y = uCam.y + y - H * 0.45;
          vec3 vel = normalize(vec3(uWind.x, -spd, uWind.y));
          float len = uLen * (0.6 + 0.8 * aRand);
          vec3 p = w - vel * len * aCorner.y;
          vec3 toCam = normalize(uCam - p);
          vec3 side = normalize(cross(vel, toCam));
          float dist = length(p - uCam);
          p += side * aCorner.x * uWidth * (1.0 + dist * 0.07);   // keep far drops >= ~1 px
          float r = length(w.xz - uCam.xz) / (B * 0.5);
          vFade = (1.0 - smoothstep(0.6, 1.0, r)) * smoothstep(0.8, 2.6, dist)
                * smoothstep(0.0, 2.0, y) * (1.0 - smoothstep(H - 2.0, H, y));
          vC = aCorner;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform float uAlpha, uFlash; uniform vec3 uColor;
        varying float vFade; varying vec2 vC;
        void main() {
          float along = smoothstep(0.0, 0.25, vC.y) * (1.0 - smoothstep(0.55, 1.0, vC.y));
          float edge = 1.0 - vC.x * vC.x;
          float a = uAlpha * vFade * along * edge;
          gl_FragColor = vec4(uColor + uFlash * 0.6, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(makeGeometry(this.maxDrops), material);
    this.mesh.name = 'rain';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 10;
    this.mesh.geometry.setDrawRange(0, 0);
    scene.add(this.mesh);
  }

  setEnabled(b) { this.enabled = !!b; if (b) this.mesh.visible = true; }

  setMode(mode) {
    if (RAIN_MODES[mode]) this.mode = mode;
  }

  // overcast the sky should show right now (0 when dry)
  get overcast() { return this.enabled ? RAIN_MODES[this.mode].overcast : 0; }

  _ease(dt) {
    const target = RAIN_MODES[this.mode];
    const k = Math.min(1, dt / RAIN_EASE_S * 3);
    const c = this._cur;
    for (const key of EASED) c[key] += (target[key] - c[key]) * k;
    const d = this.enabled ? target.density : 0;
    c.density += (d - c.density) * k;
    if (!this.enabled && c.density < 0.01) { c.density = 0; this.mesh.visible = false; }
  }

  _lightning(t, dt) {
    if (!this.enabled || !RAIN_MODES[this.mode].lightning) { this.flash = 0; this._flashT = -1; return; }
    if (this._nextFlash === 0) this._nextFlash = t + FLASH_MIN_S;
    if (this._flashT < 0 && t >= this._nextFlash) {
      this._flashT = 0;
      this._nextFlash = t + FLASH_MIN_S + Math.random() * (FLASH_MAX_S - FLASH_MIN_S);
    }
    if (this._flashT < 0) { this.flash = 0; return; }
    this._flashT += dt;
    const x = this._flashT;
    // two strokes and a flicker: 0–0.07 s, 0.16–0.30 s, decay
    this.flash = x < 0.07 ? 1 : x < 0.16 ? 0.15 : x < 0.30 ? 0.85 * (1 - (x - 0.16) / 0.14) : Math.max(0, 0.2 - (x - 0.30) * 0.6);
    if (x > 0.65) { this.flash = 0; this._flashT = -1; }
  }

  // fogColor: THREE.Color (linear) so the drops take the light of the hour
  update(camera, timeSeconds, { dt = 0.016, fogColor = null } = {}) {
    this._ease(dt);
    this._lightning(timeSeconds, dt);
    if (!this.mesh.visible) return;
    const c = this._cur;
    const u = this.uniforms;
    u.uCam.value.copy(camera.position);
    u.uTime.value = timeSeconds;
    u.uSpeed.value = c.speed; u.uLen.value = c.length; u.uWidth.value = c.width;
    u.uAlpha.value = c.alpha;
    // gusts: the wind turns and swells slowly
    const ang = 0.6 + 0.5 * Math.sin(timeSeconds * 0.05);
    const gust = c.wind * (0.8 + 0.35 * Math.sin(timeSeconds * 0.31) * Math.sin(timeSeconds * 0.13));
    u.uWind.value.set(Math.cos(ang) * gust, Math.sin(ang) * gust);
    if (fogColor) u.uColor.value.setRGB(0.50 + fogColor.r * 0.7, 0.52 + fogColor.g * 0.7, 0.56 + fogColor.b * 0.7);
    u.uFlash.value = this.flash;
    this.mesh.geometry.setDrawRange(0, Math.round(this.maxDrops * c.density) * 6);
  }
}
