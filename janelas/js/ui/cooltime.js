// Native reuse ("cool time") overlay of shortcut slots — NCCoolTimeIcon.

import { loadKtx2Canvas } from './ktx2-rgba.js';

export const ROTATION_FRAMES = 360;
export const END_FRAMES = 9;
export const END_DURATION_MS = 500;
export const END_SOUND = 'itemsound.cooltime_end';
export const OVERLAY_SIZE = 33;      // OnPaint: (1,1)-(0x21,0x21)
const END_TINT = 'rgb(0,128,128)';   // 0xFF008080
const ATLAS_META = '/ui/native/l2_skilltime/cooltime.json';

/** Rotation frame index for a reuse with `total` ms of which `left` remain. */
export function rotationFrame(total, left) {
  if (!(total > 0)) return ROTATION_FRAMES - 1;
  const elapsed = Math.min(total, Math.max(0, total - left));
  return Math.min(ROTATION_FRAMES - 1, Math.floor(elapsed / (total / ROTATION_FRAMES)));
}

/** End-animation frame index (0..8) `ms` after it started, or -1 when over. */
export function endFrame(ms) {
  if (ms > END_DURATION_MS) return -1;
  return Math.min(END_FRAMES - 1, Math.floor(Math.max(0, ms) / (END_DURATION_MS / END_FRAMES)));
}

/** Per-skill state machine. update(now, reuse) -> what to draw:
 *  { kind: 'rotation'|'end', frame, sound } or null. `reuse` is
 *  SkillBar.reuseLeft(): {left, frac} while cooling, null otherwise. */
export function createCoolTimeState() {
  let lastNow = 0, lastLeft = 0, rotating = false, endStart = null;
  return {
    update(now, reuse) {
      if (reuse && reuse.left > 0) {
        rotating = true;
        endStart = null;
        lastNow = now;
        lastLeft = reuse.left;
        const total = reuse.left / reuse.frac;
        return { kind: 'rotation', frame: rotationFrame(total, reuse.left), sound: false };
      }
      let sound = false;
      if (rotating) {
        rotating = false;
        const expiredAt = lastNow + lastLeft;
        if (now <= expiredAt + END_DURATION_MS) { endStart = now; sound = true; }
      }
      if (endStart == null) return null;
      const frame = endFrame(now - endStart);
      if (frame < 0) { endStart = null; return null; }
      return { kind: 'end', frame, sound };
    },
  };
}

/** Atlas + per-slot canvas drawing. */
export class CoolTimeArt {
  constructor({ fetchImpl = fetch.bind(globalThis) } = {}) {
    this.meta = null;
    this.atlas = null;
    this.ready = fetchImpl(ATLAS_META).then(r => {
      if (!r.ok) throw new Error(`${ATLAS_META}: ${r.status}`);
      return r.json();
    }).then(async meta => {
      this.atlas = await loadKtx2Canvas(meta.image, { fetchImpl });
      this.meta = meta;
      return true;
    }).catch(error => {
      console.warn('[cooltime] l2_skilltime atlas unavailable:', error.message);
      return false;
    });
  }

  /** Draw `state` ({kind, frame}) into a 33x33 canvas. */
  draw(canvas, state) {
    const { meta, atlas } = this;
    if (!meta || !atlas) return;
    const ctx = canvas.getContext('2d');
    const n = state.kind === 'end' ? meta.rotation + state.frame : state.frame;
    const sx = (n % meta.columns) * meta.frame, sy = Math.floor(n / meta.columns) * meta.frame;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(atlas, sx, sy, meta.frame, meta.frame, 0, 0, canvas.width, canvas.height);
    if (state.kind !== 'end') return;
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = END_TINT;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(atlas, sx, sy, meta.frame, meta.frame, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
  }
}
