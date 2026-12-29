// ActionWnd — Janela de Ações (Silent Dark Edition).
//
// RE-SKIN (29/out): migrada do padrão retail (L2Window + Skin + rects do xdat)
// para o "Silent Dark glass" (kit-silent.js). A estrutura canônica da
// ActionWnd.uc (Silent Basic Interlude) é preservada:
//   - TRÊS seções, na ordem da .uc: Basic, Party, Social
//   - OnClickItem -> DoAction(ClassID): um clique, uma ação
//   - categorias de actionname.json: 1=basic, 2=party, 3=social
//     (0/4/5 = special/pet/servitor pertencem às UIs de pet, não a esta janela)
//
// Wire (inalterado): bridge op 'action'; o gateway roteia ids 2..13 para
// RequestSocialAction e o resto para RequestActionUse.
//
// Assinaturas públicas preservadas (main.js/WndMgr/suites):
//   construtor(parent,{onUse}), .onAssign, .root, .win(.bar), .defaultPlace,
//   setActions/counts/place/show/hide/toggle/visible/onDefaultPosition.

import { makeGlassWindow, GLASS } from './kit-silent.js';
import { actionMeta } from '../gamedata.js';
import { UNAVAILABLE_ACTION_IDS } from '../actions.js';

const W = 256;
const H = 335;
const CELL = 36;

// categoria -> rótulo EN. Ordem = ordem da .uc (Basic, Party, Social).
const SECTIONS = [
  { cat: 1, label: 'Basic' },
  { cat: 2, label: 'Party' },
  { cat: 3, label: 'Social' },
];

export class ActionWnd {
  constructor(parent = document.body, { onUse } = {}) {
    this.onUse = onUse || (() => {});
    this.sections = {};   // cat -> { grid, count }

    const win = makeGlassWindow({
      title: 'Actions', width: W, height: H, id: 'l2-actionwnd', closable: true,
    });
    this.win = win;
    this.root = win.root;

    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;overflow-y:auto;'
      + 'overflow-x:hidden;padding:8px;gap:4px;';

    for (const sec of SECTIONS) {
      const head = document.createElement('div');
      head.style.cssText = `font-size:9px;font-weight:700;color:${GLASS.accent};`
        + 'letter-spacing:0.08em;text-transform:uppercase;margin-top:4px;'
        + `padding-bottom:3px;border-bottom:1px solid ${GLASS.borderSoft};`;
      head.textContent = sec.label;
      body.appendChild(head);

      const grid = document.createElement('div');
      grid.className = 'l2-action-grid';
      // 6 ícones por linha (pedido do usuário / largura canônica da ActionWnd)
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(6,36px);'
        + 'gap:3px;justify-content:space-evenly;';
      body.appendChild(grid);

      this.sections[sec.cat] = { grid, count: 0 };
    }

    parent.appendChild(win.root);
    this.defaultPlace = { right: 276, top: 60 };
  }

  /** Sentar/Levantar (acao 0) marcado enquanto o personagem esta sentado. */
  setSitting(on) {
    this._sitting = !!on;
    for (const el of this.win.root.querySelectorAll('.l2-action-cell[data-action-id="0"]'))
      el.classList.toggle('l2-toggle-active', this._sitting);
    return this;
  }

  /** Preenche as três seções a partir de actionname.json. */
  async setActions() {
    const meta = await actionMeta();
    for (const sec of SECTIONS) {
      const S = this.sections[sec.cat];
      S.grid.replaceChildren();
      S.count = 0;
      for (const a of meta.list) {
        if (a.category !== sec.cat || UNAVAILABLE_ACTION_IDS.has(a.id)) continue;
        S.grid.appendChild(this._cell(a));
        S.count++;
      }
      // extension: exibe poços de slots vazios visíveis completando a fileira
      const rem = S.count % 6;
      if (rem > 0) {
        const needed = 6 - rem;
        for (let k = 0; k < needed; k++) {
          const emptyCell = document.createElement('div');
          emptyCell.className = 'l2-action-cell empty';
          emptyCell.style.cssText = `position:relative;width:${CELL}px;height:${CELL}px;`
            + 'border-radius:3px;overflow:hidden;background:rgba(14,12,10,0.45);'
            + 'border:1px solid rgba(201,165,90,0.12);pointer-events:none;';
          S.grid.appendChild(emptyCell);
        }
      }
    }
    return this;
  }

  _cell(a) {
    const cell = document.createElement('div');
    cell.className = 'l2-action-cell';
    cell.dataset.actionId = a.id;
    if (a.id === 0 && this._sitting) cell.classList.add('l2-toggle-active');
    cell.style.cssText = `position:relative;width:${CELL}px;height:${CELL}px;`
      + 'border-radius:3px;overflow:hidden;cursor:pointer;'
      + 'background:rgba(12,11,9,0.7);'
      + `border:1px solid ${GLASS.borderSoft};`
      + 'display:flex;align-items:center;justify-content:center;';

    // rótulo de texto como fallback até o ícone carregar (ou se 404)
    const label = document.createElement('div');
    label.className = 'l2-action-label';
    label.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;'
      + `justify-content:center;font-size:7px;color:${GLASS.text};text-align:center;`
      + 'line-height:8px;padding:1px;overflow:hidden;overflow-wrap:break-word;'
      + 'text-shadow:0 1px 1px #000;pointer-events:none;';
    label.textContent = a.name;
    cell.appendChild(label);

    if (a.icon) {
      const img = document.createElement('img');
      img.src = `/gamedata/icons/${String(a.icon).replace(/^icon\./, '')}.png`;
      img.style.cssText = 'position:absolute;left:1px;top:1px;width:32px;height:32px;display:none;';
      img.draggable = false;
      img.addEventListener('load', () => {
        img.style.display = 'block';
        label.style.display = 'none';
      });
      img.addEventListener('error', () => img.remove());
      cell.appendChild(img);
    }

    cell.title = `${a.name} — ${String(a.desc || '').replace(/\\n/g, ' ')}`;
    cell.draggable = true;
    cell.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-brpc',
        JSON.stringify({ type: 'action', id: a.id }));
    });
    cell.addEventListener('click', (e) => this.onUse(a.id, e));
    if (this.onAssign) {
      cell.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.onAssign({ type: 'action', id: a.id });
      });
    }
    return cell;
  }

  /** {basic, party, social} — contagem viva. */
  counts() {
    return {
      basic: this.sections[1] ? this.sections[1].count : 0,
      party: this.sections[2] ? this.sections[2].count : 0,
      social: this.sections[3] ? this.sections[3].count : 0,
    };
  }

  place(o = {}) { this.win.place(o); return this; }
  show() { this.win.show(); return this; }
  hide() { this.win.hide(); return this; }
  get visible() { return this.win.visible; }
  toggle(force) { this.win.toggle(force); return this; }

  onDefaultPosition() {
    this.place(this.defaultPlace);
  }
}
