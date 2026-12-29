// PetitionWnd — pedir ajuda à equipe (RequestPetition), cancelar, ver os GMs e
// avaliar o atendimento quando o servidor pede (PetitionVote).

import { makeClientWindow } from './kit-cliente.js';
import { confirmDialog } from './confirm-dialog.js';
import { keepOpaqueWhileUsed } from './wnd-standard.js';

const WIDTH = 340;
const MAX_TEXT = 255;       // RequestPetition refuses longer text
// PetitionType 1..9 / PetitionRate 0..4
export const PETITION_TYPES = ['Personagem preso', 'Recuperação', 'Erro no jogo', 'Missão', 'Denunciar jogador',
  'Sugestão', 'Dica de jogo', 'Funcionamento', 'Outro assunto'];
export const PETITION_RATES = ['Muito bom', 'Bom', 'Regular', 'Ruim', 'Muito ruim'];

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

export class PetitionWnd {
  constructor(parent = document.body, { onSend = () => {} } = {}) {
    this.onSend = onSend;
    const win = makeClientWindow({ title: 'Petição', width: WIDTH, id: 'l2-petitionwnd' });
    this.win = win;
    this.root = win.root;
    this.bar = win.bar;
    win.root.classList.add('ar-community-petition');
    keepOpaqueWhileUsed(win.root);

    this.form = el('div', 'ar-community-form');
    this.type = this._select(PETITION_TYPES, 1);
    this.type.value = String(PETITION_TYPES.length);
    this.text = this._area('Conte o que aconteceu');
    this.form.append(this.type, this.text,
      this._button('Enviar', () => this.submit(), 'is-main'),
      this._button('Cancelar petição', () => this.cancel()),
      this._button('GMs online', () => this.onSend('gmList', {})));

    this.vote = el('div', 'ar-community-form');
    this.rate = this._select(PETITION_RATES, 0);
    this.feedback = this._area('Comentário (opcional)');
    this.vote.append(el('p', null, 'Como foi o atendimento?'), this.rate, this.feedback,
      this._button('Enviar avaliação', () => this.sendVote(), 'is-main'));

    win.body.append(this.form, this.vote);
    this.reset();
    parent.appendChild(this.root);
    this.onDefaultPosition();
  }

  _select(labels, first) {
    const select = el('select');
    labels.forEach((label, i) => {
      const option = el('option', null, label);
      option.value = String(i + first);
      select.appendChild(option);
    });
    return select;
  }

  _area(placeholder) {
    const area = el('textarea');
    area.placeholder = placeholder;
    area.maxLength = MAX_TEXT;
    area.rows = 5;
    return area;
  }

  _button(label, run, cls = '') {
    const button = el('button', `ar-community-btn ${cls}`.trim(), label);
    button.type = 'button';
    button.addEventListener('click', run);
    return button;
  }

  submit() {
    const content = this.text.value.trim();
    if (!content) return;
    this.onSend('petitionSend', { type: Number(this.type.value), content: content.slice(0, MAX_TEXT) });
    this.text.value = '';
  }

  async cancel() {
    if (await confirmDialog({ title: 'Petição', text: 'Cancelar sua petição pendente?', confirmLabel: 'Cancelar petição', cancelLabel: 'Voltar' })) {
      this.onSend('petitionCancel', {});
    }
  }

  sendVote() {
    this.onSend('petitionFeedback', { rate: Number(this.rate.value), feedback: this.feedback.value.trim().slice(0, MAX_TEXT) });
    this.reset();
    this.hide();
  }

  showVote() {
    this.form.hidden = true;
    this.vote.hidden = false;
    this.show();
  }

  reset() {
    this.form.hidden = false;
    this.vote.hidden = true;
    this.text.value = '';
    this.feedback.value = '';
  }

  onDefaultPosition() {
    this.win.place({ left: Math.max(8, Math.round((window.innerWidth - WIDTH) / 2)), top: Math.max(8, Math.round(window.innerHeight * 0.1)) });
  }

  show() { this.win.show(); }
  hide() { this.win.hide(); }
  toggle(force) { this.win.toggle(force); }
}
