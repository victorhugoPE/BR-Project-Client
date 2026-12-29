// Mapa do mundo — gestos no canvas: arrastar com inércia, roda, pinça, toque, duplo toque e mouse por cima.
// Fala com a janela por callbacks; não conhece vista nem desenho.

const TAP_SLOP_MOUSE = 5, TAP_SLOP_TOUCH = 10;
const TAP_MAX_MS = 500, DOUBLE_MS = 260, DOUBLE_PX = 30;
const VEL_WINDOW_MS = 90, MIN_FLING_MS = 30;
const WHEEL_STEP = 0.0028, TRACKPAD_PINCH_STEP = 0.01;   // um clique da roda (100) = 1,32x

export function attachInput(canvas, h) {
  const pts = new Map();          // pointerId -> {x, y, type}
  let drag = null;                // {startX, startY, t0, moved, samples}
  let pinch = null;               // {dist, midX, midY}
  let lastTap = null;             // {x, y, t, timer}

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const pinchState = () => {
    const [a, b] = [...pts.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2 };
  };

  function down(e) {
    if (e.button > 0 && e.pointerType === 'mouse') return;
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    pts.set(e.pointerId, { ...p, type: e.pointerType });
    h.stopMotion();
    if (pts.size === 1) {
      drag = { startX: p.x, startY: p.y, t0: performance.now(), moved: false, samples: [{ x: p.x, y: p.y, t: performance.now() }], type: e.pointerType };
    } else if (pts.size === 2) {
      if (drag) drag.moved = true;
      pinch = pinchState();
    }
  }

  function move(e) {
    const prev = pts.get(e.pointerId), p = local(e);
    if (!prev) { if (e.pointerType === 'mouse') h.hover(p.x, p.y); return; }
    pts.set(e.pointerId, { ...p, type: prev.type });
    if (pinch && pts.size >= 2) {
      const now = pinchState();
      h.pinch(now.dist / pinch.dist, now.midX, now.midY, now.midX - pinch.midX, now.midY - pinch.midY);
      pinch = now;
      return;
    }
    if (!drag) return;
    const slop = drag.type === 'mouse' ? TAP_SLOP_MOUSE : TAP_SLOP_TOUCH;
    if (!drag.moved && Math.hypot(p.x - drag.startX, p.y - drag.startY) < slop) return;
    if (!drag.moved) { drag.moved = true; h.dragStart(); }
    h.pan(p.x - prev.x, p.y - prev.y);
    const t = performance.now();
    drag.samples.push({ x: p.x, y: p.y, t });
    while (drag.samples.length > 2 && t - drag.samples[0].t > VEL_WINDOW_MS) drag.samples.shift();
  }

  function up(e) {
    if (!pts.has(e.pointerId)) return;
    const p = local(e);
    pts.delete(e.pointerId);
    if (pinch) {
      if (pts.size >= 2) { pinch = pinchState(); return; }   // saiu o 3º dedo: refaz a referência
      pinch = null;
      const [rest] = pts.values();
      // o dedo que ficou continua arrastando, sem herdar a velocidade da pinça
      drag = rest ? { startX: rest.x, startY: rest.y, t0: performance.now(), moved: true, samples: [{ x: rest.x, y: rest.y, t: performance.now() }], type: rest.type } : null;
      return;
    }
    const d = drag;
    drag = null;
    if (!d) return;
    const t = performance.now();
    if (!d.moved) {
      if (t - d.t0 < TAP_MAX_MS && e.type === 'pointerup') tap(p.x, p.y);
      return;
    }
    const first = d.samples[0], dt = t - first.t;
    if (dt > MIN_FLING_MS && t - d.samples[d.samples.length - 1].t < 80) h.fling((p.x - first.x) / dt, (p.y - first.y) / dt);
  }

  function tap(x, y) {
    if (lastTap && performance.now() - lastTap.t < DOUBLE_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < DOUBLE_PX) {
      clearTimeout(lastTap.timer);
      lastTap = null;
      h.doubleTap(x, y);
      return;
    }
    const rec = { x, y, t: performance.now(), timer: 0 };
    rec.timer = setTimeout(() => { if (lastTap === rec) lastTap = null; h.tap(x, y); }, DOUBLE_MS);
    lastTap = rec;
  }

  function wheel(e) {
    e.preventDefault();
    const p = local(e);
    let dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    dy = Math.max(-240, Math.min(240, dy));
    h.wheel(Math.exp(-dy * (e.ctrlKey ? TRACKPAD_PINCH_STEP : WHEEL_STEP)), p.x, p.y);
  }

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => h.hover(null));
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  return () => { clearTimeout(lastTap?.timer); lastTap = null; pts.clear(); drag = pinch = null; };
}
