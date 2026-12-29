// Pergunta do servidor (ConfirmDlg 0xED): uma por vez, sem travar o jogo e por cima
// da tela de morte. Sai só pelos botões ou quando o prazo do servidor acaba (vale "não").

const TITLES = { 332: 'Ressurreição', 1510: 'Ressurreição', 1140: 'Portão', 1141: 'Portão',
  1842: 'Convocação', 1983: 'Casamento' };
// Um toque duplo não pode aceitar a pergunta que vem atrás.
export const NEXT_GUARD_MS = 400;

export class ConfirmQueue {
  constructor({ onAnswer, onChange = () => {}, now = () => performance.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id) }) {
    Object.assign(this, { onAnswer, onChange, now, setTimer, clearTimer });
    this.items = [];
    this.guardUntil = 0;
  }

  get head() { return this.items[0] ?? null; }

  /** Segundos que restam à pergunta da vez; null sem prazo. */
  secondsLeft() {
    const q = this.head;
    return q?.deadline ? Math.max(0, Math.ceil((q.deadline - this.now()) / 1000)) : null;
  }

  /** A repetição da mesma pergunta (mesmo id e pedinte) toma o lugar da anterior. */
  push({ id, requesterId, text, time }) {
    const q = { id, requesterId, text, deadline: time > 0 ? this.now() + time : 0, timer: null };
    if (q.deadline) q.timer = this.setTimer(() => this._finish(q, 0), time);
    const i = this.items.findIndex(o => o.id === id && o.requesterId === requesterId);
    if (i >= 0) { this.clearTimer(this.items[i].timer); this.items[i] = q; }
    else this.items.push(q);
    this.onChange();
  }

  answer(yes) {
    if (!this.head || this.now() < this.guardUntil) return;
    this._finish(this.head, yes ? 1 : 0);
    if (this.head) this.guardUntil = this.now() + NEXT_GUARD_MS;
  }

  /** Tira sem responder: a pergunta perdeu o sentido (ou a sessão acabou). */
  drop(match = () => true) {
    this.items = this.items.filter(q => !match(q) || (this.clearTimer(q.timer), false));
    this.onChange();
  }

  _finish(q, answer) {
    const i = this.items.indexOf(q);
    if (i < 0) return;
    this.items.splice(i, 1);
    this.clearTimer(q.timer);
    this.onAnswer({ messageId: q.id, answer, requesterId: q.requesterId });
    this.onChange();
  }
}

export class ServerConfirmWnd {
  constructor(parent, { onAnswer }) {
    this.tick = null;
    this.queue = new ConfirmQueue({ onAnswer, onChange: () => this._render() });
    const el = (tag, className, text = '') => {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      return node;
    };
    const button = (className, text, yes) => {
      const b = el('button', className, text);
      b.type = 'button';
      b.addEventListener('click', () => this.queue.answer(yes));
      return b;
    };
    this.root = el('div', 'ar-confirms');
    this.root.setAttribute('role', 'dialog');
    this.root.style.display = 'none';
    const panel = el('div', 'brpc-confirm-panel');
    this.title = el('div', 'brpc-confirm-title');
    this.text = el('div', 'brpc-confirm-text');
    this.time = el('div', 'ar-confirms-time');
    const row = el('div', 'brpc-confirm-btns');
    row.append(button('brpc-confirm-btn', 'Não', false), button('brpc-confirm-btn brpc-confirm-ok', 'Sim', true));
    panel.append(this.title, this.text, this.time, row);
    // o toque na caixa não chega à câmera nem ao chão
    panel.addEventListener('pointerdown', e => e.stopPropagation());
    this.root.append(panel);
    parent.appendChild(this.root);
  }

  _render() {
    const q = this.queue.head;
    clearInterval(this.tick);
    this.tick = null;
    this.root.style.display = q ? '' : 'none';
    if (!q) return;
    const more = this.queue.items.length - 1;
    this.title.textContent = `◆ ${TITLES[q.id] || 'Confirmação'}${more ? ` (+${more})` : ''} ◆`;
    this.text.textContent = q.text;
    this._paintTime();
    if (q.deadline) this.tick = setInterval(() => this._paintTime(), 1000);
  }

  _paintTime() {
    const left = this.queue.secondsLeft();
    this.time.textContent = left == null ? '' : `Responda em ${left} s`;
  }
}
