// MacroWnd — Janela de Lista e Editor de Macros (Silent Dark Glass Edition)
//
// MacroListWnd.uc / MacroEditWnd.uc do Interlude: 24 macros, 12 linhas, 7 ícones.
// As macros são as do servidor; quem envia e executa é app/friends.js.
// O celular hospeda `root` na página Macros da janela Personagem (charpanelwnd.js).

import { makeGlassWindow, GLASS, applyGlassScrollbar, makeGlassButton } from './kit-silent.js';
import { MAX_MACROS, MAX_LINES, MAX_NAME, MAX_DESC, MAX_ACRONYM, ICON_COUNT, encodeLine, macroError } from '../macros.js';

const W = 256;
const H_LIST = 401;
const H_EDIT = 456;

// Ícones originais do Interlude: "L2UI.MacroWnd.Macro_Icon" + 1..7 (ui/skin/).
export const MACRO_ICONS = Array.from({ length: ICON_COUNT }, (_, i) => `/ui/skin/L2UI__Macro_Icon${i + 1}.png`);

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const button = (label, onClick, primary = false) => makeGlassButton(label, { onClick, primary, height: 24 });
const field = (placeholder, maxLength) => {
  const input = el('input', 'ar-friends-input');
  input.placeholder = placeholder;
  input.maxLength = maxLength;
  input.addEventListener('keydown', (e) => e.stopPropagation());
  return input;
};

export class MacroWnd {
  /** onRun(macro), onSave(macro), onDelete(macro), onShortcut(id), onSendLocal(), skills() */
  constructor(parent = document.body, { onRun, onSave, onDelete, onShortcut, onSendLocal, skills, onDropLine } = {}) {
    this.onRun = onRun || (() => {});
    this.onSave = onSave || (() => {});
    this.onDelete = onDelete || (() => {});
    this.onShortcut = onShortcut || (() => {});
    this.onSendLocal = onSendLocal || (() => {});
    this.skills = skills || (() => []);
    this.onDropLine = onDropLine || (() => null);
    this.macros = [];
    this.localCount = 0;
    this.selected = null;   // macro id
    this.editing = 0;       // 0 = new
    this.iconIdx = 0;

    const listWin = makeGlassWindow({ title: 'Macros', width: W, height: H_LIST, id: 'l2-macrolistwnd', onClose: () => this.hide() });
    this.listWin = this.win = listWin;
    this.root = listWin.root;
    this.root.classList.add('ar-friends');
    listWin.body.classList.add('ar-friends-body');
    this.countEl = el('div', 'ar-friends-count');
    this.localRow = el('div', 'ar-friends-local');
    this.grid = el('div', 'ar-friends-list ar-friends-grid');
    applyGlassScrollbar(this.grid);
    this.infoEl = el('div', 'ar-friends-info');
    const row = el('div', 'ar-friends-btns');
    this.addBtn = button('Nova', () => this.openEdit(null), true);
    this.runBtn = button('Usar', () => this._withSelected(m => this.onRun(m)), true);
    this.editBtn = button('Editar', () => this._withSelected(m => this.openEdit(m)));
    this.barBtn = button('Na barra', () => this._withSelected(m => this.onShortcut(m.id)));
    this.delBtn = button('Apagar', () => this._withSelected(m => this.onDelete(m)));
    row.append(this.addBtn, this.runBtn, this.editBtn, this.barBtn, this.delBtn);
    listWin.body.append(this.countEl, this.localRow, this.grid, this.infoEl, row);
    parent.appendChild(listWin.root);

    this._buildEditor(parent);
    listWin.place({ left: 450, top: 120 });
    this.editWin.place({ left: 720, top: 80 });
    this._render();
  }

  _buildEditor(parent) {
    const editWin = makeGlassWindow({ title: 'Nova macro', width: W, height: H_EDIT, id: 'l2-macroeditwnd', onClose: () => this.closeEdit() });
    this.editWin = editWin;
    editWin.root.classList.add('ar-friends');
    editWin.body.classList.add('ar-friends-body');

    const meta = el('div', 'ar-friends-meta');
    const iconBtn = el('button', 'ar-friends-icon');
    iconBtn.type = 'button';
    iconBtn.title = 'Trocar o ícone';
    iconBtn.addEventListener('click', () => this._setIcon((this.iconIdx + 1) % ICON_COUNT));
    this.iconImg = el('img');
    this.iconImg.alt = '';
    iconBtn.appendChild(this.iconImg);
    this.nameInput = field('Nome', MAX_NAME);
    this.acronymInput = field('Sigla', MAX_ACRONYM);
    meta.append(iconBtn, this.nameInput, this.acronymInput);
    this.descInput = field('Descrição', MAX_DESC);

    const lines = el('div', 'ar-friends-list ar-friends-lines');
    applyGlassScrollbar(lines);
    this.lineInputs = Array.from({ length: MAX_LINES }, (_, i) => {
      const input = field(`${i + 1}. comando`, 100);
      // drag from the skill or action window, as in the client
      input.addEventListener('dragover', (e) => e.preventDefault());
      input.addEventListener('drop', (e) => this._drop(e, input));
      lines.appendChild(input);
      return input;
    });

    this.skillSelect = el('select', 'ar-friends-input');
    this.skillSelect.addEventListener('change', () => {
      const free = this.lineInputs.find(i => !i.value.trim());
      if (free && this.skillSelect.value) free.value = `/useskill ${this.skillSelect.value}`;
      this.skillSelect.value = '';
    });

    this.errorEl = el('div', 'ar-friends-error');
    const row = el('div', 'ar-friends-btns');
    row.append(button('Salvar', () => this._save(), true), button('Cancelar', () => this.closeEdit()));
    editWin.body.append(meta, this.descInput, lines, this.skillSelect, this.errorEl, row);
    parent.appendChild(editWin.root);
  }

  async _drop(e, input) {
    e.preventDefault();
    try {
      const data = JSON.parse(e.dataTransfer.getData('application/x-brpc'));
      const line = await this.onDropLine(data);
      if (line) input.value = line;
    } catch { /* not ours */ }
  }

  _setIcon(i) {
    this.iconIdx = i;
    this.iconImg.src = MACRO_ICONS[i];
  }

  openEdit(macro) {
    if (!macro && this.macros.length >= MAX_MACROS) return;
    this.editing = macro?.id || 0;
    this.nameInput.value = macro?.name || '';
    this.acronymInput.value = macro?.acronym || '';
    this.descInput.value = macro?.desc || '';
    this._setIcon(macro && macro.icon < ICON_COUNT ? macro.icon : 0);
    this.lineInputs.forEach((input, i) => { input.value = macro?.commands[i]?.cmd || ''; });
    this._original = macro;
    this.errorEl.textContent = '';
    const first = el('option', null, 'Adicionar habilidade…');
    first.value = '';
    this.skillSelect.replaceChildren(first, ...this.skills().map(s => {
      const option = el('option', null, s.name);
      option.value = s.name;
      return option;
    }));
    this.editWin.setTitle(macro ? 'Editar macro' : 'Nova macro');
    // the editor is not centred by the window manager: keep it on a phone screen
    if (document.body.classList.contains('mobile-mode')) this.editWin.place({ left: Math.round((innerWidth - W) / 2), top: 6 });
    this.editWin.show();
  }

  closeEdit() { this.editWin.hide(); }

  _save() {
    const skills = this.skills();
    const commands = this.lineInputs.map((input, i) => {
      const old = this._original?.commands[i];
      // an untouched line keeps the type it came with (real client, other data)
      if (old && old.cmd === input.value) return old;
      return input.value.trim() ? encodeLine(input.value, skills) : null;
    }).filter(Boolean);
    const macro = {
      id: this.editing, name: this.nameInput.value.trim(), desc: this.descInput.value.trim(),
      acronym: this.acronymInput.value.trim(), icon: this.iconIdx, commands,
    };
    const error = macroError(macro, this.macros.filter(m => m.id !== this.editing));
    this.errorEl.textContent = error || '';
    if (error) return;
    this.onSave(macro);
    this.closeEdit();
  }

  /** The server's list (complete). */
  setMacros(macros) {
    this.macros = macros;
    if (!macros.some(m => m.id === this.selected)) this.selected = null;
    this._render();
  }

  /** Macros still only in this browser. */
  setLocalCount(count) {
    this.localCount = count;
    this._render();
  }

  _withSelected(run) {
    const macro = this.macros.find(m => m.id === this.selected);
    if (macro) run(macro);
  }

  _render() {
    this.countEl.textContent = `${this.macros.length} de ${MAX_MACROS}`;
    this.localRow.replaceChildren();
    this.localRow.hidden = !this.localCount;
    if (this.localCount) {
      this.localRow.append(el('span', null, `${this.localCount} macro(s) só neste navegador`),
        button('Enviar ao servidor', () => this.onSendLocal(), true));
    }
    this.grid.replaceChildren(...this.macros.map(m => {
      const cell = el('div', `ar-friends-cell${m.id === this.selected ? ' ar-friends-selected' : ''}`);
      cell.dataset.id = m.id;
      cell.title = `${m.name}${m.desc ? ' — ' + m.desc : ''}`;
      const img = el('img');
      img.src = MACRO_ICONS[m.icon] || MACRO_ICONS[0];
      img.alt = '';
      img.draggable = false;
      cell.append(img, el('span', 'ar-friends-acronym', m.acronym || ''), el('span', 'ar-friends-cellname', m.name));
      cell.draggable = true;
      cell.addEventListener('dragstart', (e) => e.dataTransfer.setData('application/x-brpc', JSON.stringify({ type: 'macro', id: m.id })));
      cell.addEventListener('click', () => { this.selected = m.id; this._render(); });
      cell.addEventListener('dblclick', () => this.onRun(m));
      return cell;
    }));
    if (!this.macros.length) this.grid.appendChild(el('div', 'ar-friends-empty', 'Nenhuma macro.'));
    const selected = this.macros.find(m => m.id === this.selected);
    this.infoEl.textContent = selected ? `${selected.name}${selected.desc ? ' — ' + selected.desc : ''}` : '';
    this.addBtn.setEnabled(this.macros.length < MAX_MACROS);
    for (const b of [this.runBtn, this.editBtn, this.barBtn, this.delBtn]) b.setEnabled(!!selected);
  }

  place(o) {
    if (o) this.listWin.place(o);
    return this;
  }

  show() {
    this.listWin.show();
    return this;
  }

  hide() {
    this.listWin.hide();
    this.editWin.hide();
    return this;
  }

  get visible() {
    return this.listWin.visible;
  }

  toggle(force) {
    if (force === false || this.visible) this.hide();
    else this.show();
    return this;
  }
}
