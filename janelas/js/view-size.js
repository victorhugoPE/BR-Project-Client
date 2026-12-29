// view-size.js — the game canvas size on screen, in CSS pixels.
//
// Reading clientWidth right after a style was written makes the browser work out style
// and layout on the spot. The damage numbers did that once per number per frame. The
// size only changes on a resize or a rotation, so it is read then and kept.

const sizes = new WeakMap();   // canvas -> { w, h }

/** { w, h } of the canvas: always the same object, read it and let go. */
export function viewSize(canvas) {
  let size = sizes.get(canvas);
  if (size) return size;
  size = { w: canvas.clientWidth, h: canvas.clientHeight };
  if (typeof ResizeObserver !== 'function') return size;   // nothing would refresh it: not kept
  const read = () => { size.w = canvas.clientWidth; size.h = canvas.clientHeight; };
  window.addEventListener('resize', read);   // before the frame that follows, like display.js resize()
  new ResizeObserver(read).observe(canvas);
  sizes.set(canvas, size);
  return size;
}
