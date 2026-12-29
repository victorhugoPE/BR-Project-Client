// duelwnd.js — Janela de Solicitação e HUD de Duelo 1v1 (Silent Dark Glass)
// Paridade canônica com ExDuelAskStart, ExDuelReady, ExDuelStart e ExDuelEnd do original Interlude.

import { makeGlassWindow, GLASS, makeGlassButton } from './kit-silent.js';

export class DuelAskWnd {
  constructor(parent = document.body, { onAccept, onReject } = {}) {
    this.onAccept = onAccept || (() => {});
    this.onReject = onReject || (() => {});
    this.timer = null;

    const win = makeGlassWindow({
      title: 'Duelo',
      width: 260,
      height: 120,
      id: 'l2-duelaskwnd',
      closable: true,
      onClose: () => this.reject(),
    });
    this.win = win;
    this.root = win.root;

    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px;gap:10px;text-align:center;';

    const label = document.createElement('div');
    label.style.cssText = `font-size:11px;color:${GLASS.text};font-weight:600;line-height:1.4;`;
    this.label = label;
    body.appendChild(label);

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:10px;margin-top:4px;';

    const acceptBtn = makeGlassButton('Aceitar', { onClick: () => this.accept() });
    acceptBtn.style.padding = '3px 16px';
    acceptBtn.style.color = '#46d66a';
    acceptBtn.style.borderColor = '#22c55e';

    const rejectBtn = makeGlassButton('Recusar', { onClick: () => this.reject() });
    rejectBtn.style.padding = '3px 16px';
    rejectBtn.style.color = '#f87171';

    btnRow.appendChild(acceptBtn);
    btnRow.appendChild(rejectBtn);
    body.appendChild(btnRow);

    if (parent) parent.appendChild(this.root);
    this.hide();
  }

  ask(requestorName, isParty = false) {
    this.party = !!isParty;
    const name = document.createElement('b');
    name.textContent = requestorName;   // nome de jogador: nunca como HTML
    this.label.replaceChildren(name, ` desafiou você para um duelo${isParty ? ' de grupo' : ''}. Aceita? (15 s)`);
    this.win.place({ left: window.innerWidth / 2 - 130, top: window.innerHeight / 2 - 100 });
    this.win.show();

    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.reject(), 15000);
  }

  accept() {
    this.dismiss();
    this.onAccept(this.party);
  }

  reject() {
    this.dismiss();
    this.onReject(this.party);
  }

  /** Fecha sem responder. */
  dismiss() {
    clearTimeout(this.timer);
    this.hide();
  }

  hide() {
    this.win.hide();
  }
}
