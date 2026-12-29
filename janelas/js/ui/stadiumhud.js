// stadiumhud.js — screen pieces of the stadium area: observer bar, olympiad
// fighters and the monster race card. Built from what the server sent, nothing else.

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const button = (cls, text, onClick) => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
// taps on these pieces must not reach the camera or the ground under them
const shield = node => node.addEventListener('pointerdown', e => e.stopPropagation());

export class ObserverBarHUD {
  constructor(parent, { onLeave, onArenas }) {
    this.root = el('div', 'ar-stadium ar-stadium-obs');
    this.root.id = 'l2-observerbar';
    this.arenas = button('ar-stadium-btn', 'Trocar de arena', onArenas);
    this.leave = button('ar-stadium-btn ar-stadium-btn--main', 'Voltar', onLeave);
    const text = el('div', 'ar-stadium-obs-text');
    text.append(el('b', null, 'Modo observador'), el('span', null, 'Toque no chão para mover a câmera'));
    this.root.append(text, this.arenas, this.leave);
    shield(this.root);
    parent.appendChild(this.root);
    this.hide();
  }

  show(kind) {
    this.arenas.style.display = kind === 'olympiad' ? '' : 'none';
    this.root.style.display = 'flex';
  }

  hide() { this.root.style.display = 'none'; }
}

const gauge = (kind, value, max) => {
  const bar = el('div', `ar-stadium-gauge ar-stadium-gauge--${kind}`);
  const fill = el('i');
  fill.style.width = `${max > 0 ? Math.max(0, Math.min(100, value / max * 100)) : 0}%`;
  bar.append(fill, el('span', null, `${kind.toUpperCase()} ${value} / ${max}`));
  return bar;
};

export class OlympiadPanel {
  constructor(parent) {
    this.root = el('div', 'ar-stadium ar-stadium-oly');
    this.root.id = 'l2-olympiadpanel';
    this.root.style.display = 'none';
    shield(this.root);
    parent.appendChild(this.root);
  }

  /** fighters: [{ name, className, hp, maxHp, cp, maxCp, buffs: [{ name, icon }] }] */
  render(fighters) {
    this.root.replaceChildren(...fighters.map(f => {
      const card = el('div', 'ar-stadium-fighter');
      const head = el('div', 'ar-stadium-fighter-head');
      head.append(el('b', null, f.name), el('span', null, f.className));
      const buffs = el('div', 'ar-stadium-buffs');
      for (const b of f.buffs) {
        const icon = b.icon ? el('img') : el('em', null, '?');
        if (b.icon) icon.src = b.icon;
        icon.title = b.name;
        buffs.appendChild(icon);
      }
      card.append(head, gauge('cp', f.cp, f.maxCp), gauge('hp', f.hp, f.maxHp), buffs);
      return card;
    }));
    this.root.style.display = fighters.length ? 'flex' : 'none';
  }
}

export class RaceCardPanel {
  constructor(parent, { onClose }) {
    this.root = el('div', 'ar-stadium ar-stadium-race');
    this.root.id = 'l2-racecard';
    this.root.style.display = 'none';
    const head = el('div', 'ar-stadium-race-head');
    this.title = el('b');
    const close = button('ar-stadium-x', '✕', onClose);
    close.setAttribute('aria-label', 'Fechar');
    head.append(this.title, close);
    this.lanes = el('div', 'ar-stadium-lanes');
    this.result = el('div', 'ar-stadium-result');
    this.root.append(head, this.lanes, this.result);
    this.fills = [];
    shield(this.root);
    parent.appendChild(this.root);
  }

  show(title, names) {
    this.title.textContent = title;
    this.result.textContent = '';
    this.fills = [];
    this.lanes.replaceChildren(...names.map((name, i) => {
      const lane = el('div', 'ar-stadium-lane');
      const track = el('div', 'ar-stadium-track');
      const fill = el('i');
      track.appendChild(fill);
      this.fills.push(fill);
      lane.append(el('span', null, `${i + 1}. ${name}`), track);
      return lane;
    }));
    this.root.style.display = 'flex';
  }

  /** done: 0..1 of the track, per lane. */
  progress(done) { done.forEach((v, i) => { this.fills[i].style.width = `${(v * 100).toFixed(1)}%`; }); }

  finish(text) { this.result.textContent = text; }

  hide() { this.root.style.display = 'none'; }
}
