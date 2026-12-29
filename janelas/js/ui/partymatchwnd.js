// PartyMatchWnd — salas de grupo (PartyMatchWnd.uc / PartyMatchRoomWnd.uc).
// Tudo que aparece vem do servidor: a lista (PartyMatchList), a minha sala
// (PartyMatchDetail + ExPartyRoomMember) e a sala de espera. Abrir a janela põe
// o personagem na sala de espera; fechar sem estar numa sala tira.
import { makeClientWindow } from './kit-cliente.js';
import { confirmDialog } from './confirm-dialog.js';
import { LOCATIONS, locationName, LOOT_RULES, loadClassNames, className, el, button } from './party-names.js';

const W = 340;
const MODE_JOINED = 0;    // ExPartyRoomMember: 2 is a refresh
const MODE_REFRESH = 2;
const MEMBER_REMOVED = 2; // ExManagePartyRoomMember: 0 add, 1 change
const STATUS_LEADER = 1;
const STATUS_PARTY = 2;

export class PartyMatchWnd {
  constructor(parent = document.body, { send = () => {}, getSelfId = () => null, confirm = confirmDialog } = {}) {
    this.send = send;
    this.getSelfId = getSelfId;
    this.confirm = confirm;
    this.location = -1;
    this.allLevels = false;
    this.waitLevels = [1, 80];
    this._clear();

    const win = makeClientWindow({ title: 'Salas de Grupo', width: W, id: 'l2-partymatchwnd', onClose: () => this._closed() });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-party-extra');
    this.body = win.body;
    parent.appendChild(this.root);
    win.place({ left: Math.max(8, Math.round((window.innerWidth - W) / 2)), top: 40 });
  }

  _clear() {
    this.view = 'list';       // list | room | form | waiting
    this.rooms = [];
    this.room = null;         // PartyMatchDetail
    this.members = [];
    this.waiting = [];
    this.selected = null;     // room id in the list
    this.memberId = null;     // member picked in my room
  }

  get visible() { return this.win.visible; }
  get inRoom() { return !!this.room; }
  get isLeader() { return this.members.some(m => m.id === this.getSelfId() && m.status === STATUS_LEADER); }

  show() {
    if (this.visible) return;
    this.win.show();
    loadClassNames(() => this._render());
    this.view = this.inRoom ? 'room' : 'list';
    this.refresh();
    this._render();
  }

  hide() {
    if (!this.visible) return;
    this.win.hide();
    this._closed();
  }

  // ✕ and Esc hide the frame first and only then call here
  _closed() {
    if (!this.inRoom) this.send('partyWaitingExit');
  }

  toggle() { if (this.visible) this.hide(); else this.show(); }

  /** Relog or character change: nothing of the old session stays. */
  reset() {
    this.win.hide();
    this._clear();
  }

  refresh() {
    this.send('partyRoomList', { location: this.location, allLevels: this.allLevels });
  }

  // ---- server ----

  setRooms(rooms) {
    // the server also sends this to someone just removed from a room
    if (!this.visible) { this.send('partyWaitingExit'); return; }
    this.rooms = rooms;
    if (!rooms.some(r => r.id === this.selected)) this.selected = null;
    this._render();
  }

  setRoom(room) {
    this.room = room;
    if (this.view === 'list') this.view = 'room';
    this._render();
  }

  setMembers(mode, members) {
    this.members = members;
    if (mode !== MODE_REFRESH) {
      this.view = 'room';
      if (!this.visible) this.win.show();   // joined or created: retail opens the room
      loadClassNames(() => this._render());
      // this list leaves out whoever just joined: ask for the complete one (mode 2)
      this.refresh();
    }
    this._render();
  }

  applyMember(mode, member) {
    const i = this.members.findIndex(m => m.id === member.id);
    if (mode === MEMBER_REMOVED) { if (i >= 0) this.members.splice(i, 1); }
    else if (i >= 0) this.members[i] = member;
    else this.members.push(member);
    this._render();
  }

  closeRoom() {
    this.room = null;
    this.members = [];
    this.memberId = null;
    this.view = 'list';
    if (!this.visible) return;
    this.refresh();
    this._render();
  }

  setWaiting(players) {
    this.waiting = players;
    this._render();
  }

  // ---- views ----

  _go(view) { this.view = view; this._render(); }

  _render() {
    if (!this.visible) return;
    const views = { list: () => this._list(), room: () => this._room(), form: () => this._form(), waiting: () => this._waiting() };
    this.body.replaceChildren();
    views[this.view]();
  }

  _scroll(items, empty) {
    const box = el('div', 'ar-party-extra-list');
    if (items.length) box.append(...items);
    else box.appendChild(el('div', 'ar-party-extra-empty', empty));
    this.body.appendChild(box);
    return box;
  }

  _bar(...children) {
    const bar = el('div', 'ar-party-extra-bar');
    bar.append(...children);
    this.body.appendChild(bar);
    return bar;
  }

  _row(title, right, sub, { on = false, onClick = null } = {}) {
    const row = el(onClick ? 'button' : 'div', `ar-party-extra-row${on ? ' is-on' : ''}`);
    if (onClick) { row.type = 'button'; row.addEventListener('click', onClick); }
    const top = el('span', 'ar-party-extra-line');
    top.append(el('b', 'ar-party-extra-name', title), el('span', 'ar-party-extra-tag', right));
    row.append(top, el('span', 'ar-party-extra-sub', sub));
    return row;
  }

  _list() {
    const region = el('select', 'ar-party-extra-input');
    region.setAttribute('aria-label', 'Região');
    for (const [value, label] of [[-1, 'Todas as regiões'], [-2, 'Perto de mim'], ...Object.entries(LOCATIONS)]) {
      const o = el('option', null, label);
      o.value = value;
      region.appendChild(o);
    }
    region.value = String(this.location);
    region.addEventListener('change', () => { this.location = Number(region.value); this.refresh(); });
    const levels = button(this.allLevels ? 'Todos os níveis' : 'Meu nível', () => {
      this.allLevels = !this.allLevels;
      this.refresh();
      this._render();
    });
    this._bar(region, levels, button('Atualizar', () => this.refresh()));

    this._scroll(this.rooms.map(r => this._row(r.title, `${r.members}/${r.maxMembers}`,
      `${r.leader} · Nv. ${r.minLvl}-${r.maxLvl} · ${locationName(r.location)}`,
      { on: r.id === this.selected, onClick: () => { this.selected = r.id; this._render(); } })), 'Nenhuma sala agora.');

    const join = id => this.send('partyRoomJoin', { roomId: id, location: this.location, allLevels: this.allLevels });
    this._bar(
      button('Entrar', () => join(this.selected), { disabled: this.selected == null }),
      button('Entrada rápida', () => join(-1)),
      button('Criar sala', () => this._go('form')),
    );
  }

  _room() {
    const room = this.room;
    if (!room) { this._go('list'); return; }
    const head = el('div', 'ar-party-extra-head');
    head.append(
      el('b', 'ar-party-extra-name', room.title),
      el('span', 'ar-party-extra-sub', `Sala ${room.id} · ${locationName(room.location)} · Nv. ${room.minLvl}-${room.maxLvl}`),
      el('span', 'ar-party-extra-sub', `${this.members.length}/${room.maxMembers} · Saque: ${LOOT_RULES[room.loot] || '-'}`),
    );
    this.body.appendChild(head);

    const leader = this.isLeader;
    this._scroll(this.members.map(m => this._row(m.name,
      m.status === STATUS_LEADER ? 'Líder' : m.status === STATUS_PARTY ? 'No grupo' : '',
      `Nv. ${m.level} ${className(m.classId)} · ${locationName(m.location)}`,
      { on: m.id === this.memberId, onClick: leader ? () => { this.memberId = m.id; this._render(); } : null })), 'Sala vazia.');

    if (leader) {
      const picked = this.members.find(m => m.id === this.memberId && m.id !== this.getSelfId());
      this._bar(
        button('Convidar', () => { this._go('waiting'); this._askWaiting(); }),
        button('Editar', () => this._go('form')),
        button('Expulsar', () => this._ask('Expulsar da sala', `Expulsar ${picked.name}?`, 'partyRoomKick', { id: picked.id }), { disabled: !picked }),
        button('Fechar sala', () => this._ask('Fechar sala', 'Fechar a sala para todos?', 'partyRoomClose', { roomId: room.id })),
      );
    } else {
      this._bar(button('Sair da sala', () => this.send('partyRoomLeave', { roomId: room.id })));
    }
  }

  async _ask(title, text, op, data) {
    if (await this.confirm({ title, text, confirmLabel: 'Sim', cancelLabel: 'Não' })) this.send(op, data);
  }

  _field(label, input) {
    const row = el('label', 'ar-party-extra-field');
    row.append(el('span', 'ar-party-extra-sub', label), input);
    this.body.appendChild(row);
    return input;
  }

  _number(value, min, max) {
    const input = el('input', 'ar-party-extra-input');
    Object.assign(input, { type: 'number', min, max, value, inputMode: 'numeric' });
    return input;
  }

  _form() {
    const room = this.room;
    const title = el('input', 'ar-party-extra-input');
    Object.assign(title, { type: 'text', maxLength: 64, value: room?.title || '', placeholder: 'Nome da sala' });
    this._field('Título', title);
    const max = this._field('Máximo de pessoas', this._number(room?.maxMembers ?? 9, 2, 12));
    const min = this._field('Nível mínimo', this._number(room?.minLvl ?? 1, 1, 80));
    const top = this._field('Nível máximo', this._number(room?.maxLvl ?? 80, 1, 80));
    const loot = el('select', 'ar-party-extra-input');
    LOOT_RULES.forEach((label, i) => { const o = el('option', null, label); o.value = i; loot.appendChild(o); });
    loot.value = String(room?.loot ?? 0);
    this._field('Saque', loot);

    const save = () => {
      const clamp = (input, lo, hi) => Math.max(lo, Math.min(hi, Math.trunc(Number(input.value)) || lo));
      const minLvl = clamp(min, 1, 80);
      const text = title.value.trim();
      if (!text) { title.focus(); return; }
      this.send('partyRoomSave', {
        roomId: room?.id ?? 0, title: text, maxMembers: clamp(max, 2, 12), minLvl,
        maxLvl: clamp(top, minLvl, 80), loot: Number(loot.value),
      });
      if (room) this._go('room');
    };
    title.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    this._bar(button(room ? 'Salvar' : 'Criar', save), button('Voltar', () => this._go(this.inRoom ? 'room' : 'list')));
  }

  _askWaiting() {
    const [minLvl, maxLvl] = this.waitLevels;
    this.send('partyWaitingList', { minLvl, maxLvl });
  }

  _waiting() {
    const [lo, hi] = this.waitLevels;
    const min = this._number(lo, 1, 80);
    const max = this._number(hi, 1, 80);
    min.setAttribute('aria-label', 'Nível mínimo');
    max.setAttribute('aria-label', 'Nível máximo');
    this._bar(el('span', 'ar-party-extra-sub', 'Nível'), min, max, button('Buscar', () => {
      const a = Math.max(1, Math.min(80, Math.trunc(Number(min.value)) || 1));
      this.waitLevels = [a, Math.max(a, Math.min(80, Math.trunc(Number(max.value)) || 80))];
      this._askWaiting();
      this._render();
    }));
    this._scroll(this.waiting.map((p) => {
      const row = this._row(p.name, '', `Nv. ${p.level} ${className(p.classId)}`);
      row.appendChild(button('Convidar', () => this.send('partyRoomInvite', { name: p.name })));
      return row;
    }), 'Ninguém em espera.');
    this._bar(button('Voltar', () => this._go('room')));
  }
}
