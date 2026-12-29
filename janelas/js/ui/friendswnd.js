// FriendsWnd — friends, private conversation with a friend and the block list.
// Only draws: the data and the requests belong to app/friends.js.

import { makeGlassWindow, makeGlassButton, makeGlassTabStrip } from './kit-silent.js';

const ASK_MS = 15_000;   // the server's request window

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

const button = (label, onClick, primary = false) => makeGlassButton(label, { onClick, primary, height: 26 });

function form(placeholder, maxLength, label, onSubmit) {
  const row = el('form', 'ar-friends-form');
  const input = el('input', 'ar-friends-input');
  input.placeholder = placeholder;
  input.maxLength = maxLength;
  input.enterKeyHint = 'send';
  const submit = () => {
    const value = input.value.trim();
    if (!value) return;
    input.value = '';
    onSubmit(value);
  };
  row.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  input.addEventListener('keydown', (e) => e.stopPropagation());
  const go = button(label, submit, true);
  go.addEventListener('pointerdown', (e) => e.preventDefault());   // the field keeps the focus
  row.append(input, go);
  return { row, input };
}

export class FriendsWnd {
  /** actions: invite(name), inviteTarget(), remove(name), say(name, text),
   *  block(name), unblock(name), blockAll(on), requestBlocked() */
  constructor(parent, actions) {
    this.actions = actions;
    this.state = { friends: [], blocked: null, blockAll: false, messages: () => [] };
    this.view = 'friends';
    this.peer = null;
    this.win = makeGlassWindow({ title: 'Amigos', width: 256, height: 380, id: 'ar-friends-wnd' });
    this.root = this.win.root;
    this.root.classList.add('ar-friends');
    this.win.body.classList.add('ar-friends-body');
    this.page = el('div', 'ar-friends-page');
    this.tabs = makeGlassTabStrip(['Amigos', 'Bloqueados'], (i) => {
      this.view = i ? 'blocked' : 'friends';
      if (i && this.state.blocked == null) this.actions.requestBlocked();
      if (this.tabs) this.render();   // the strip calls this while it is built
    });
    this.win.body.append(this.tabs.root, this.page);
    parent.appendChild(this.root);
    this.win.place({ left: 300, top: 120 });
    this.render();
  }

  get visible() { return this.win.visible; }
  show() { this.win.show(); return this; }
  hide() { this.win.hide(); return this; }
  toggle(force) { this.win.toggle(force); return this; }

  openChat(name) {
    this.peer = name;
    this.view = 'chat';
    this.show();
    this.render();
    this.page.querySelector('input')?.focus();
  }

  update(state) {
    Object.assign(this.state, state);
    this.render();
  }

  render() {
    const drawn = `${this.view}:${this.peer}`;
    // the open conversation keeps its field: replacing it would close the phone keyboard
    if (this.view === 'chat' && this._drawn === drawn) return this._fillChat();
    // keep what is being typed while the list changes under it
    const old = this.page.querySelector('input');
    const typed = old && this._drawn === drawn ? old.value : '';
    const focused = this._drawn === drawn && !!old && document.activeElement === old;
    this.page.replaceChildren();
    this._drawn = drawn;
    this.tabs.root.hidden = this.view === 'chat';
    if (this.view === 'chat') this._chat();
    else if (this.view === 'blocked') this._blocked();
    else this._friends();
    const input = this.page.querySelector('input');
    if (input && typed) input.value = typed;
    if (input && focused) input.focus();
  }

  _friends() {
    const { friends } = this.state;
    const invite = form('Nome do jogador', 16, 'Convidar', (name) => this.actions.invite(name));
    const ofTarget = button('Convidar o alvo', () => this.actions.inviteTarget());
    const list = el('div', 'ar-friends-list');
    for (const friend of friends) {
      const row = el('div', `ar-friends-row${friend.online ? ' ar-friends-on' : ''}`);
      row.dataset.name = friend.name;
      const name = el('span', 'ar-friends-name', friend.name);
      name.title = friend.online ? 'No jogo' : 'Fora do jogo';
      const talk = button('Conversar', () => this.openChat(friend.name));
      talk.setEnabled(friend.online);
      const remove = button('Remover', () => this.actions.remove(friend.name));
      row.append(el('span', 'ar-friends-dot'), name, talk, remove);
      list.appendChild(row);
    }
    if (!friends.length) list.appendChild(el('div', 'ar-friends-empty', 'Nenhum amigo ainda.'));
    const online = friends.filter(f => f.online).length;
    this.page.append(invite.row, ofTarget, el('div', 'ar-friends-count', `${online} de ${friends.length} no jogo`), list);
  }

  _chat() {
    const head = el('div', 'ar-friends-head');
    const name = el('span', 'ar-friends-name');
    head.append(button('‹ Voltar', () => { this.view = 'friends'; this.render(); }), name);
    const log = el('div', 'ar-friends-list ar-friends-log');
    const send = form('Mensagem', 300, 'Enviar', (text) => this.actions.say(this.peer, text));
    this.page.append(head, log, send.row);
    this.chat = { name, log, input: send.input };
    this._fillChat();
  }

  _fillChat() {
    const { name, log, input } = this.chat;
    const friend = this.state.friends.find(f => f.name === this.peer);
    name.textContent = `${this.peer}${friend?.online ? '' : ' (fora do jogo)'}`;
    input.disabled = !friend?.online;
    log.replaceChildren(...this.state.messages(this.peer).map((m) => {
      const line = el('div', `ar-friends-msg${m.mine ? ' ar-friends-mine' : ''}`);
      line.append(el('b', null, `${m.mine ? 'Você' : this.peer}: `), document.createTextNode(m.text));
      return line;
    }));
    log.scrollTop = log.scrollHeight;
  }

  _blocked() {
    const { blocked, blockAll } = this.state;
    const add = form('Nome do jogador', 16, 'Bloquear', (name) => this.actions.block(name));
    const all = el('label', 'ar-friends-check');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = blockAll;
    box.addEventListener('change', () => this.actions.blockAll(box.checked));
    all.append(box, document.createTextNode('Bloquear todos'));
    const list = el('div', 'ar-friends-list');
    for (const name of blocked || []) {
      const row = el('div', 'ar-friends-row');
      row.append(el('span', 'ar-friends-name', name), button('Desbloquear', () => this.actions.unblock(name)));
      list.appendChild(row);
    }
    if (!blocked?.length) list.appendChild(el('div', 'ar-friends-empty', blocked ? 'Ninguém bloqueado.' : 'Carregando…'));
    this.page.append(add.row, all, list, button('Atualizar lista', () => this.actions.requestBlocked()));
  }

  /** Friend invitation: its own box, so it never takes the Enter key from the chat. */
  ask(name, answer) {
    this.closeAsk();
    const box = el('div', 'ar-friends ar-friends-ask');
    box.id = 'ar-friends-ask';
    const done = (accept) => { this.closeAsk(); if (accept != null) answer(accept); };
    const row = el('div', 'ar-friends-askbtns');
    row.append(button('Aceitar', () => done(true), true), button('Recusar', () => done(false)));
    box.append(el('div', 'ar-friends-asktext', `${name} quer ser seu amigo.`), row);
    document.body.appendChild(box);
    this._ask = { box, timer: setTimeout(() => done(null), ASK_MS) };
  }

  closeAsk() {
    if (!this._ask) return;
    clearTimeout(this._ask.timer);
    this._ask.box.remove();
    this._ask = null;
  }
}
