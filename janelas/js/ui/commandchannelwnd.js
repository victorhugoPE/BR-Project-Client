// CommandChannelWnd — grupos do canal (ExMultiPartyCommandChannelInfo), membros
// de um grupo (ExMPCCShowPartyMemberInfo) e sair/expulsar conforme o cargo.
import { makeClientWindow } from './kit-cliente.js';
import { confirmDialog } from './confirm-dialog.js';
import { loadClassNames, className, el, button } from './party-names.js';

const W = 300;
const PARTY_REMOVED = 0;   // ExMPCCPartyInfoUpdate mode

export class CommandChannelWnd {
  constructor(parent = document.body, {
    send = () => {}, getSelf = () => ({ id: null, name: '' }), onChat = () => {}, confirm = confirmDialog,
  } = {}) {
    this.send = send;
    this.getSelf = getSelf;
    this.onChat = onChat;
    this.confirm = confirm;
    this._clear();
    const win = makeClientWindow({ title: 'Canal de Comando', width: W, id: 'l2-commandchannelwnd' });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-party-extra');
    this.body = win.body;
    parent.appendChild(this.root);
    win.place({ left: Math.max(8, Math.round((window.innerWidth - W) / 2)), top: 56 });
  }

  _clear() {
    this.channel = null;       // ccInfo
    this.selected = null;      // leaderId of the party opened
    this.members = [];
  }

  get visible() { return this.win.visible; }
  show() {
    this.win.show();
    loadClassNames(() => this._render());
    this.send('ccRefresh');
    this._render();
  }
  hide() { this.win.hide(); }
  toggle() { if (this.visible) this.hide(); else this.show(); }
  reset() { this.win.hide(); this._clear(); }

  setChannel(info) {
    this.channel = info;
    if (!info?.parties.some(p => p.leaderId === this.selected)) { this.selected = null; this.members = []; }
    this._render();
  }

  applyParty({ leader, leaderId, members, mode }) {
    if (!this.channel) return;
    const rest = this.channel.parties.filter(p => p.leaderId !== leaderId);
    const parties = mode === PARTY_REMOVED ? rest : [...rest, { leader, leaderId, members }];
    this.setChannel({ ...this.channel, parties, members: parties.reduce((n, p) => n + p.members, 0) });
  }

  setPartyMembers(members) {
    this.members = members;
    this._render();
  }

  _open(leaderId) {
    this.selected = leaderId;
    this.members = [];
    this.send('ccShowParty', { leaderId });
    this._render();
  }

  async _ask(title, text, op, data) {
    if (await this.confirm({ title, text, confirmLabel: 'Sim', cancelLabel: 'Não' })) this.send(op, data);
  }

  _render() {
    if (!this.visible) return;
    this.body.replaceChildren();
    const info = this.channel;
    const self = this.getSelf();
    const list = el('div', 'ar-party-extra-list');
    if (!info) {
      list.appendChild(el('div', 'ar-party-extra-empty', 'Buscando o canal...'));
      this.body.appendChild(list);
      return;
    }
    this.body.appendChild(el('div', 'ar-party-extra-head',
      `Líder: ${info.leader} · ${info.parties.length} grupos · ${info.members} jogadores`));
    for (const p of info.parties) {
      const row = el('button', `ar-party-extra-row${p.leaderId === this.selected ? ' is-on' : ''}`);
      row.type = 'button';
      row.addEventListener('click', () => this._open(p.leaderId));
      const line = el('span', 'ar-party-extra-line');
      line.append(el('b', 'ar-party-extra-name', `Grupo de ${p.leader}`), el('span', 'ar-party-extra-tag', String(p.members)));
      row.appendChild(line);
      list.appendChild(row);
      if (p.leaderId !== this.selected) continue;
      for (const m of this.members) {
        list.appendChild(el('div', 'ar-party-extra-member', `${m.name} · ${className(m.classId)}`));
      }
    }
    this.body.appendChild(list);

    const bar = el('div', 'ar-party-extra-bar');
    const leadsChannel = info.leader === self.name;
    const picked = info.parties.find(p => p.leaderId === this.selected);
    bar.appendChild(button('Atualizar', () => this.send('ccRefresh')));
    if (leadsChannel) {
      bar.append(
        button('Falar', () => this.onChat()),
        button('Expulsar grupo', () => this._ask('Canal de Comando', `Expulsar o grupo de ${picked.leader}?`, 'ccOust', { name: picked.leader }),
          { disabled: !picked || picked.leader === self.name }),
        button('Desfazer canal', () => this._ask('Canal de Comando', 'Desfazer o canal para todos?', 'ccDisband')),
      );
    } else if (info.parties.some(p => p.leaderId === self.id)) {
      bar.appendChild(button('Sair do canal', () => this._ask('Canal de Comando', 'Tirar o seu grupo do canal?', 'ccLeave')));
    }
    this.body.appendChild(bar);
  }
}
