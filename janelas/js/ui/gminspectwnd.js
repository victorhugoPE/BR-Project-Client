// GmInspectWnd — inspeção de jogador, só leitura, para GM. O servidor recusa quem
// não é GM ficando calado; a janela só mostra o que ele mandar.

import { makeClientWindow, ewSection } from './kit-cliente.js';
import { attachItemTooltip, tooltipWindow } from './tooltip.js';
import { itemMeta, itemInfo, skillMeta, skillInfo } from '../gamedata.js';
import { questMeta, questStages } from '../questdata.js';
import { loadClassNames } from './cs-common.js';
import { TABS, tabForReply, acceptReply, sortItems, sortSkills, sheetRows, num } from './gminspect-format.js';

const WIDTH = 440;
const NO_REPLY_MS = 4000;
const RACES = ['Humano', 'Elfo', 'Elfo Negro', 'Orc', 'Anão'];

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// Nomes de tintura vêm da tabela original quando ela existe na máquina.
let hennaNames;
function loadHennaNames() {
  hennaNames ||= fetch('/gamedata/henna.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => new Map((d?.records || []).map((r) => [r.symbolId, r])))
    .catch(() => new Map());
  return hennaNames;
}

export class GmInspectWnd {
  /** send(name, tab) pede a aba ao servidor; getTarget() é o nome do jogador em alvo. */
  constructor(parent, { send, getTarget }) {
    this.send = send;
    this.getTarget = getTarget;
    this.tab = 'sheet';
    this.name = '';
    this.seq = 0;
    this.timer = 0;
    this.abandoned = false;
    const win = makeClientWindow({ title: 'Inspeção de jogador', width: WIDTH, id: 'ar-gm-tools-wnd', onClose: () => this._leave() });
    this.win = win;
    this.root = win.root;
    this.bar = win.bar;
    this.root.classList.add('ar-gm-tools');

    const search = el('form', 'ar-gm-tools-search');
    this.input = el('input', 'ar-gm-tools-input');
    this.input.type = 'text';
    this.input.maxLength = 35;
    this.input.placeholder = 'Nome do jogador';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    // as teclas digitadas aqui não são atalhos do jogo
    this.input.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    const go = this._button('Ver', null, 'ar-gm-tools-btn');
    go.type = 'submit';
    const target = this._button('Alvo', () => this._useTarget(), 'ar-gm-tools-btn');
    search.append(this.input, go, target);
    search.addEventListener('submit', (e) => { e.preventDefault(); this.input.blur(); this.look(this.input.value); });

    const tabs = el('div', 'ar-gm-tools-tabs');
    this.tabs = TABS.map((t) => {
      const b = this._button(t.label, () => this.open(t.id), 'ar-gm-tools-tab');
      tabs.appendChild(b);
      return { id: t.id, b };
    });
    this.view = el('div', 'ar-gm-tools-view');
    win.body.append(search, tabs, this.view);
    parent.appendChild(win.root);
    this._mark();
    this._say('Digite um nome ou use o alvo.');
    this.onDefaultPosition();
  }

  onDefaultPosition() {
    this.win.place({ left: Math.max(8, Math.round((window.innerWidth - WIDTH) / 2)), top: Math.max(8, Math.round(window.innerHeight * 0.08)) });
  }

  get visible() { return this.win.visible; }
  show() { this.win.show(); return this; }
  hide() { this._leave(); this.win.hide(); return this; }
  toggle(force) { return (force ?? !this.visible) ? this.show() : this.hide(); }

  /** Sai do mundo ou troca de personagem: nada do jogador anterior fica. */
  reset() {
    this.hide();
    this.name = this.input.value = '';
    this.tab = 'sheet';
    this.abandoned = false;
    this.seq++;
    this._mark();
    this._say('Digite um nome ou use o alvo.');
  }

  look(name) {
    const clean = String(name || '').trim();
    if (!clean) return this._say('Digite um nome ou use o alvo.');
    this.name = this.input.value = clean;
    this.open(this.tab);
  }

  open(tab) {
    this.tab = tab;
    this.seq++;
    this._mark();
    clearTimeout(this.timer);
    this.timer = 0;
    this.abandoned = false;
    if (!this.name) return this._say('Digite um nome ou use o alvo.');
    this._say('Carregando...');
    this.send(this.name, TABS.find((t) => t.id === tab).request);
    this.timer = setTimeout(() => {
      this.timer = 0;
      this._say(tab === 'clan' ? 'Sem resposta: sem clã, fora do jogo ou sem permissão.'
        : 'Sem resposta: jogador fora do jogo ou sem permissão.');
    }, NO_REPLY_MS);
  }

  async onData(msg) {
    if (!acceptReply(this, msg)) return;
    this.tab = tabForReply(msg.op);
    if (!this.visible || msg.op !== 'gmWarehouse') this.name = this.input.value = msg.player ?? msg.name;
    this._mark();
    clearTimeout(this.timer);
    this.timer = 0;
    const seq = ++this.seq;
    this.win.show();
    const nodes = await this[`_${this.tab}`](msg);
    if (seq !== this.seq) return;
    this._replace(nodes);
  }

  _leave() {
    this.abandoned = this.timer !== 0;
    clearTimeout(this.timer);
    this.timer = 0;
    tooltipWindow().hide();
  }

  _useTarget() {
    const name = this.getTarget();
    if (name) this.look(name);
    else this._say('Selecione um jogador como alvo.');
  }

  _mark() {
    for (const { id, b } of this.tabs) b.classList.toggle('is-on', id === this.tab);
  }

  _replace(nodes) {
    tooltipWindow().hide();
    this.view.replaceChildren(...nodes);
    this.view.scrollTop = 0;
  }

  _say(text) { this._replace([el('p', 'ar-gm-tools-empty', text)]); }

  _button(label, onClick, cls) {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  _head(text) {
    const box = el('div');
    ewSection(box, text);
    return box;
  }

  _pairs(rows) {
    const grid = el('div', 'ar-gm-tools-pairs');
    for (const [label, value] of rows) {
      const row = el('div', 'ew-row');
      row.append(el('span', 'ew-lbl', label), el('span', 'ew-val', value));
      grid.appendChild(row);
    }
    return grid;
  }

  _row({ icon, name, side = '', tag = '', dim = false }) {
    const row = el('div', `ar-gm-tools-row${dim ? ' ar-gm-tools-dim' : ''}`);
    // sem `icon` a linha não tem ícone (missões, membros); null é ícone que falta
    if (icon !== undefined) {
      const img = el('span', 'ar-gm-tools-icon');
      if (icon) img.style.backgroundImage = `url("${icon}")`;
      row.appendChild(img);
    }
    row.appendChild(el('span', 'ar-gm-tools-name', name));
    if (tag) row.appendChild(el('span', 'ar-gm-tools-tag', tag));
    row.appendChild(el('span', 'ar-gm-tools-side', side));
    return row;
  }

  _itemRow(meta, item) {
    const info = itemInfo(meta, item.itemId);
    const row = this._row({
      icon: info.icon,
      name: `${item.enchant ? `+${item.enchant} ` : ''}${info.name}`,
      tag: [item.equipped && 'equipado', item.augment && 'aumentado'].filter(Boolean).join(' · '),
      side: item.count > 1 ? `×${num(item.count)}` : '',
    });
    attachItemTooltip(row, () => ({ itemId: item.itemId, name: info.name, count: item.count, enchant: item.enchant, type2: item.type2 }));
    return row;
  }

  _list(rows, empty) {
    return rows.length ? rows : [el('p', 'ar-gm-tools-empty', empty)];
  }

  // -- abas ---------------------------------------------------------------------

  async _sheet(c) {
    const [classes, meta] = await Promise.all([loadClassNames(), itemMeta()]);
    const flags = [c.isGM && 'GM', c.noble && 'Nobre', c.hero && 'Herói'].filter(Boolean);
    const who = el('div', 'ar-gm-tools-who');
    who.append(el('b', null, c.title ? `${c.name} «${c.title}»` : c.name),
      el('span', null, [classes[c.classId] || `Classe ${c.classId}`, `Nv. ${c.level}`, RACES[c.race], c.sex ? 'Feminino' : 'Masculino', ...flags]
        .filter(Boolean).join(' · ')));
    const worn = el('div', 'ar-gm-tools-worn');
    const seen = new Set();
    for (const { objectId, itemId } of c.equipped) {
      // arma de duas mãos vem repetida
      if (seen.has(objectId)) continue;
      seen.add(objectId);
      const info = itemInfo(meta, itemId);
      const icon = el('span', 'ar-gm-tools-icon');
      icon.title = info.name;
      if (info.icon) icon.style.backgroundImage = `url("${info.icon}")`;
      attachItemTooltip(icon, () => ({ itemId, name: info.name, count: 1, enchant: 0 }));
      worn.appendChild(icon);
    }
    return [who, worn, this._pairs(sheetRows(c))];
  }

  async _skills({ skills }) {
    const meta = await skillMeta();
    return this._list(sortSkills(skills).map((s) => {
      const info = skillInfo(meta, s.id, s.level);
      return this._row({ icon: info.icon, name: info.name, tag: s.passive ? 'passiva' : '', side: `Nv. ${s.level}`, dim: s.disabled });
    }), 'Nenhuma habilidade.');
  }

  async _quests({ quests }) {
    const meta = await questMeta().catch(() => null);
    return this._list(quests.map((q) => {
      const stage = questStages(q.flags).at(-1)?.level;
      return this._row({ name: meta?.title(q.id) || `Missão ${q.id}`, side: stage ? `etapa ${stage}` : 'sem etapa' });
    }), 'Nenhuma missão.');
  }

  async _items({ items, limit }) {
    const meta = await itemMeta();
    return [this._head(`Inventário ${items.length} / ${limit}`),
      ...this._list(sortItems(items).map((i) => this._itemRow(meta, i)), 'Inventário vazio.')];
  }

  async _warehouse({ items, adena, name }) {
    const meta = await itemMeta();
    return [this._head(`Armazém de ${name} · ${items.length} itens`), this._pairs([['Adena', num(adena)]]),
      ...this._list(sortItems(items).map((i) => this._itemRow(meta, i)), 'Armazém vazio.')];
  }

  async _clan(c) {
    const classes = await loadClassNames();
    const members = [...c.members].sort((a, b) => !!b.online - !!a.online || a.name.localeCompare(b.name, 'pt-BR'));
    return [
      this._pairs([['Clã', c.name], ['Líder', c.leader], ['Nível', num(c.level)], ['Reputação', num(c.reputation)],
        ['Aliança', c.allyName || 'nenhuma'], ['Castelo', c.castleId ? `#${c.castleId}` : 'nenhum'],
        ['Clan hall', c.clanHallId ? `#${c.clanHallId}` : 'nenhum'],
        ['Situação', c.dissolving ? 'dissolvendo' : c.atWar ? 'em guerra' : 'em paz']]),
      this._head(`Membros ${members.length}`),
      ...this._list(members.map((m) => this._row({
        name: m.name, tag: classes[m.classId] || `Classe ${m.classId}`,
        side: `Nv. ${m.level}${m.online ? ' · online' : ''}`, dim: !m.online,
      })), 'Sem membros.'),
    ];
  }

  async _henna({ stats, symbols, maxSlots }) {
    const [names, meta] = await Promise.all([loadHennaNames(), itemMeta()]);
    const signed = (v) => (v > 0 ? `+${v}` : String(v));
    return [
      this._pairs(Object.entries(stats).map(([k, v]) => [k, signed(v)])),
      this._head(`Tinturas ${symbols.length} / ${maxSlots}`),
      ...this._list(symbols.map((s) => {
        const known = names.get(s.symbolId);
        const item = known?.dyeId ? itemInfo(meta, known.dyeId) : null;
        return this._row({ icon: item?.icon ?? null, name: known?.name || `Tintura ${s.symbolId}`,
          side: s.usable ? '' : 'sem efeito na classe', dim: !s.usable });
      }), 'Nenhuma tintura.'),
    ];
  }
}
