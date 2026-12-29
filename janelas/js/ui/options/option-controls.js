// Row builders for OptionWnd (look in style.css, section "OptionWnd").
//
// Every row: [changed dot] [label + description] [control on the right].
// ctx = {
//   settings, isChanged(row), isDisabled(row), descOf(row),
//   set(key, value),          persist + apply + notify, no re-render
//   action(row, value),       one-shot buttons (presets)
//   pick(row, value),         'choice' rows (re-render after)
// }

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const decimals = step => (String(step).split('.')[1] || '').length;

function snap(row, v) {
  const n = Math.min(row.max, Math.max(row.min, v));
  const stepped = row.min + Math.round((n - row.min) / row.step) * row.step;
  return Number(stepped.toFixed(decimals(row.step)));
}

// Reads what the player typed in a slider's value box, in the units the
// box shows ("75%", "1.20x", "65°", "19:30").
function parseTyped(row, text) {
  const t = String(text).trim();
  const hm = t.match(/^(\d{1,2}):(\d{2})$/);
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
  const n = parseFloat(t.replace(',', '.').replace(/[^0-9.+-]/g, ''));
  if (!Number.isFinite(n)) return null;
  const shown = row.format ? row.format(row.max) : String(row.max);
  return shown.trim().endsWith('%') ? n / 100 : n;
}

function fmt(row, v) {
  return row.format ? row.format(v) : String(v);
}

function makeSlider(row, key, ctx, disabled) {
  const wrap = el('div', 'ow-slider');
  const range = el('input', 'ow-range');
  range.type = 'range';
  range.min = String(row.min ?? 0);
  range.max = String(row.max ?? 1);
  range.step = String(row.step ?? 0.05);
  range.value = String(ctx.settings[key]);
  range.disabled = disabled;
  const box = el('input', 'ow-value');
  box.type = 'text';
  box.disabled = disabled;
  box.spellcheck = false;

  const paint = (v) => {
    const span = (row.max ?? 1) - (row.min ?? 0);
    range.style.setProperty('--fill', `${((v - (row.min ?? 0)) / span) * 100}%`);
    box.value = fmt(row, v);
  };
  paint(Number(ctx.settings[key]));

  range.addEventListener('input', () => {
    const v = Number(range.value);
    paint(v);
    ctx.set(key, v);
  });
  const commitTyped = () => {
    const typed = parseTyped(row, box.value);
    if (typed == null) { paint(Number(ctx.settings[key])); return; }
    const v = snap(row, typed);
    range.value = String(v);
    paint(v);
    ctx.set(key, v);
  };
  box.addEventListener('change', commitTyped);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') box.blur();
    if (e.key === 'Escape') { paint(Number(ctx.settings[key])); box.blur(); }
  });
  wrap.append(range, box);
  return wrap;
}

function makeCheck(key, ctx, disabled, onToggle) {
  const b = el('button', 'ow-check');
  b.type = 'button';
  b.disabled = disabled;
  b.setAttribute('role', 'checkbox');
  const sync = () => {
    const on = !!ctx.settings[key];
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', String(on));
  };
  sync();
  b.addEventListener('click', () => {
    ctx.set(key, !ctx.settings[key]);
    sync();
    onToggle?.();
  });
  return b;
}

function makeSegments(row, ctx, disabled, onPick) {
  const seg = el('div', 'ow-seg');
  for (const opt of row.options) {
    const b = el('button', 'ow-seg-btn', opt.label);
    b.type = 'button';
    b.disabled = disabled;
    if (row.type === 'choice' && ctx.settings[row.key] === opt.value) b.classList.add('is-on');
    b.addEventListener('click', () => onPick(opt.value));
    seg.appendChild(b);
  }
  return seg;
}

// Speaker glyph drawn in CSS-free inline SVG so it inherits currentColor.
function speakerSvg(muted) {
  const wave = muted
    ? '<path d="M15 9l5 6M20 9l-5 6" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/>'
    : '<path d="M15.5 8.5a5 5 0 010 7M18 6a8.5 8.5 0 010 12" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/>';
  return `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 9h3l5-4v14l-5-4H4z" fill="currentColor"/>${wave}</svg>`;
}

function makeVolume(row, ctx, disabled, refresh) {
  const wrap = el('div', 'ow-volume');
  const mute = el('button', 'ow-mute');
  mute.type = 'button';
  mute.disabled = disabled;
  const slider = makeSlider({ ...row, min: 0, max: 1, step: 0.05, format: v => `${Math.round(v * 100)}%` }, row.key, ctx, disabled);
  const sync = () => {
    const muted = !!ctx.settings[row.muteKey];
    mute.innerHTML = speakerSvg(muted);
    mute.classList.toggle('is-on', muted);
    mute.title = muted ? `Unmute ${row.label}` : `Mute ${row.label}`;
    slider.classList.toggle('is-muted', muted);
  };
  sync();
  mute.addEventListener('click', () => {
    ctx.set(row.muteKey, !ctx.settings[row.muteKey]);
    sync();
    refresh();
  });
  wrap.append(mute, slider);
  return wrap;
}

/** Builds one settings row. `refresh` re-renders the page (dependencies, dots). */
export function buildRow(row, ctx, refresh) {
  const disabled = ctx.isDisabled(row);
  const r = el('div', 'ow-row');
  if (disabled) r.classList.add('is-disabled');
  const dot = el('span', 'ow-dot');
  if (ctx.isChanged(row)) dot.classList.add('is-on');
  const text = el('div', 'ow-text');
  text.appendChild(el('div', 'ow-label', row.label));
  const desc = ctx.descOf(row);
  if (desc) text.appendChild(el('div', 'ow-desc', desc));
  const ctrl = el('div', 'ow-ctrl');

  // a value change can flip a dependency or the changed dot: redraw the page,
  // but let a slider drag finish first (re-rendering mid-drag drops the thumb)
  const settle = () => refresh();
  switch (row.type) {
    case 'toggle': ctrl.appendChild(makeCheck(row.key, ctx, disabled, settle)); break;
    case 'slider': {
      const s = makeSlider(row, row.key, ctx, disabled);
      s.querySelector('.ow-range').addEventListener('change', settle);
      s.querySelector('.ow-value').addEventListener('change', settle);
      ctrl.appendChild(s);
      break;
    }
    case 'volume': {
      const v = makeVolume(row, ctx, disabled, settle);
      v.querySelector('.ow-range').addEventListener('change', settle);
      v.querySelector('.ow-value').addEventListener('change', settle);
      ctrl.appendChild(v);
      break;
    }
    case 'choice': ctrl.appendChild(makeSegments(row, ctx, disabled, v => ctx.pick(row, v))); break;
    case 'actions': ctrl.appendChild(makeSegments(row, ctx, disabled, v => ctx.action(row, v))); break;
    case 'status': {
      const val = el('span', 'ow-status');
      const update = () => { val.textContent = row.value(); };
      update();
      r._refresh = update;
      ctrl.appendChild(val);
      break;
    }
    default: break;
  }
  r.append(dot, text, ctrl);
  return r;
}
