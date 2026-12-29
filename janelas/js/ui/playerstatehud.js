// playerstatehud.js — DOM of app/player-state.js: the strip of states, the ground aim
// banner and the dice result. Text from the server only through textContent.

function el(cls, parent, text) {
  const node = document.createElement('div');
  node.className = cls;
  if (text != null) node.textContent = text;
  parent?.appendChild(node);
  return node;
}

export class PlayerStateHud {
  constructor(parent = document.body) {
    this.root = el('ar-player-state ar-player-state-strip', parent);
    this.icons = el('ar-player-state-icons', this.root);
    this.hint = el('ar-player-state-hint', this.root);
    this.aimBox = el('ar-player-state ar-player-state-aim', parent);
    this.aimText = el('ar-player-state-aim-text', this.aimBox);
    this.aimCancel = document.createElement('button');
    this.aimCancel.type = 'button';
    this.aimCancel.textContent = 'Cancelar';
    this.aimBox.appendChild(this.aimCancel);
    this.dice = el('ar-player-state ar-player-state-dice', parent);
    this.open = null;   // key of the state whose text is shown (touch has no hover)
    this.root.hidden = this.aimBox.hidden = this.dice.hidden = true;
    this.cells = new Map();
  }

  /** cells: [{key, title, icon, badge}] — nodes are kept, only changes are written. */
  render(cells) {
    const keep = new Set(cells.map(c => c.key));
    for (const [key, node] of this.cells) {
      if (keep.has(key)) continue;
      node.remove();
      this.cells.delete(key);
    }
    for (const c of cells) {
      let node = this.cells.get(c.key);
      if (!node) {
        node = document.createElement('button');
        node.type = 'button';
        node.className = 'ar-player-state-cell';
        node.dataset.key = c.key;
        node.img = document.createElement('img');
        node.img.alt = '';
        node.img.onerror = () => { node.img.hidden = true; };
        node.badge = el('ar-player-state-badge');
        node.append(node.img, node.badge);
        node.addEventListener('click', () => {
          this.open = this.open === c.key ? null : c.key;
          this._showHint();
        });
        this.icons.appendChild(node);
        this.cells.set(c.key, node);
      }
      if (c.icon && node.img.getAttribute('src') !== c.icon) node.img.src = c.icon;
      node.img.hidden = !c.icon;
      node.title = c.title;
      node.setAttribute('aria-label', c.title);
      node.badge.textContent = c.badge ?? '';
    }
    this.root.hidden = !cells.length;
    this._showHint();
  }

  _showHint() {
    const node = this.cells.get(this.open);
    this.hint.textContent = node ? node.title : '';
    this.hint.hidden = !node;
  }

  aim(text) {
    this.aimText.textContent = text || '';
    this.aimBox.hidden = !text;
  }

  roll(name, number) {
    this.dice.replaceChildren();
    el('ar-player-state-die', this.dice, String(number));
    el('ar-player-state-roller', this.dice, name);
    this.dice.hidden = !name;
  }
}
