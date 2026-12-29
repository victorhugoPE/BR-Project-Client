// HeroTowerWnd — heroes of the olympiad, exactly as the server lists them
// (ExHeroList). The list comes from the Olympiad Manager; a hero may also
// write the words the server keeps for him.

import { makeClientWindow } from './kit-cliente.js';

const WIDTH = 300;
const HEIGHT = 420;
const MAX_WORDS = 300;

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

export class HeroTowerWnd {
  constructor(parent = document.body, { onWords = () => {} } = {}) {
    const win = makeClientWindow({ title: 'Heróis', width: WIDTH, height: HEIGHT, id: 'l2-herotowerwnd' });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-stadium', 'ar-stadium-wnd');
    this.list = el('div', 'ar-stadium-list');
    this.words = el('form', 'ar-stadium-words');
    const input = el('input');
    input.maxLength = MAX_WORDS;
    input.placeholder = 'Suas palavras de herói';
    const save = el('button', 'ar-stadium-btn', 'Gravar');
    this.words.append(input, save);
    this.words.addEventListener('submit', e => { e.preventDefault(); onWords(input.value.trim()); });
    this.words.style.display = 'none';
    win.body.append(this.list, this.words);
    parent.appendChild(this.root);
    this.render(null);
  }

  /** heroes: [{ name, className, clan, ally, count }] or null while none arrived. */
  render(heroes, selfName = '') {
    const empty = !heroes ? 'Fale com o Gerente da Olimpíada para ver os heróis.' : heroes.length ? '' : 'Nenhum herói neste ciclo.';
    if (empty) this.list.replaceChildren(el('p', 'ar-stadium-empty', empty));
    else {
      this.list.replaceChildren(...heroes.map(h => {
        const card = el('div', 'ar-stadium-card');
        const top = el('div', 'ar-stadium-line');
        top.append(el('b', null, h.name), el('span', null, `${h.count}x herói`));
        const group = [h.clan && `Clã ${h.clan}`, h.ally && `Aliança ${h.ally}`].filter(Boolean).join(' · ') || 'Sem clã';
        card.append(top, el('div', 'ar-stadium-gold', h.className), el('div', 'ar-stadium-dim', group));
        return card;
      }));
    }
    this.words.style.display = heroes?.some(h => h.name === selfName) ? 'flex' : 'none';
  }

  show() { this.win.show(); }
  hide() { this.win.hide(); }
  toggle(force) { this.win.toggle(force); }
}
