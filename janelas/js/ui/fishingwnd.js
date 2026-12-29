// Fishing panel: what the server says about my line, and the two combat skills.

import { makeGlassWindow, makeGlassButton } from './kit-silent.js';
import { fishingView } from './fishing-state.js';

const WIDTH = 280;
const HEIGHT = 210;

const el = (tag, className, parent, text = '') => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  parent.appendChild(node);
  return node;
};

export class FishingWnd {
  constructor(parent, { mobile = false, onPull, onReel, onStop, onRank }) {
    const win = makeGlassWindow({ title: 'Pesca', width: WIDTH, height: HEIGHT, id: 'l2-fishingwnd' });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-fishing');
    this.root.classList.toggle('ar-fishing-mobile', mobile);

    const body = el('div', 'ar-fishing-body', win.body);
    const head = el('div', 'ar-fishing-head', body);
    this.title = el('span', 'ar-fishing-title', head);
    this.lure = el('span', 'ar-fishing-lure', head, 'Isca luminosa');
    this.time = el('span', 'ar-fishing-time', head);
    const bar = el('div', 'ar-fishing-bar', body);
    this.fill = el('div', 'ar-fishing-fill', bar);
    this.bar = bar;
    this.hint = el('div', 'ar-fishing-hint', body);
    this.result = el('div', 'ar-fishing-result', body);

    const row = (className, buttons) => {
      const div = el('div', `ar-fishing-row ${className}`, body);
      return buttons.map(([label, onClick]) => {
        const button = makeGlassButton(label, { onClick, height: null, primary: className === 'ar-fishing-actions' });
        div.appendChild(button);
        return button;
      });
    };
    [this.pull, this.reel] = row('ar-fishing-actions', [
      [mobile ? 'Puxar' : 'Puxar (Z)', onPull], [mobile ? 'Recolher' : 'Recolher (X)', onReel]]);
    [, this.rank] = row('ar-fishing-extra', [['Parar de pescar', onStop], ['Classificação', onRank]]);

    parent.appendChild(this.root);
    this.place(mobile);
  }

  place(mobile) {
    this.win.place({ left: Math.max(4, Math.round((innerWidth - WIDTH) / 2)), top: mobile ? 8 : 90 });
  }

  render(state) {
    const view = fishingView(state);
    const fight = view.phase === 'fight';
    this.title.textContent = view.title;
    this.lure.hidden = !state.nightLure;
    this.time.textContent = fight ? `${state.time} s` : '';
    this.bar.style.visibility = fight ? 'visible' : 'hidden';
    this.bar.classList.toggle('ar-fishing-deceptive', fight && state.deceptive);
    this.fill.style.width = `${fight ? view.bar : 0}%`;
    this.hint.textContent = fight ? view.hint : '';
    this.result.textContent = state.result?.text ?? '';
    this.result.classList.toggle('ar-fishing-bad', state.result?.ok === false);
    this.pull.setEnabled(fight);
    this.reel.setEnabled(fight);
    this.rank.hidden = !state.championship;
  }

  show() { this.win.show(); }
  hide() { this.win.hide(); }
}
