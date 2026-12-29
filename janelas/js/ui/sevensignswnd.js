// SevenSignsWnd — the four pages of the Seven Signs record (SSQStatus). Each tab
// asks the server for its page; nothing here is made up by the client.

import { makeClientWindow, ewSection, ewRow, ewTabs, fmtInt } from './kit-cliente.js';

const WIDTH = 320;
const HEIGHT = 420;
const TABS = ['Situação', 'Festival', 'Selos', 'Previsão'];
const PERIODS = [
  ['Preparação', 'hoje às 18h'], ['Competição', 'segunda às 18h'],
  ['Resultados', 'hoje às 18h'], ['Validação dos selos', 'segunda às 18h'],
];
const CABALS = ['Nenhum', 'Crepúsculo', 'Aurora'];
const SEALS = ['Nenhum', 'Avareza', 'Gnose', 'Discórdia'];
const FESTIVALS = ['Até nível 31', 'Até nível 42', 'Até nível 53', 'Até nível 64', 'Sem limite'];
// SystemMessage ids SSQStatus.java uses to explain the prediction
const REASONS = {
  1289: 'Já era dono e teve 10% ou mais dos votos',
  1290: 'Sem dono, com 35% ou mais dos votos',
  1291: 'Era dono, mas ficou com menos de 10% dos votos',
  1292: 'Sem dono e com menos de 35% dos votos',
  1294: 'Empate: ninguém leva o selo',
};

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const card = (title, right, ...lines) => {
  const box = el('div', 'ar-stadium-card');
  const top = el('div', 'ar-stadium-line');
  top.append(el('b', null, title), el('span', 'ar-stadium-gold', right));
  box.append(top, ...lines.map(t => el('div', 'ar-stadium-dim', t)));
  return box;
};

export class SevenSignsWnd {
  constructor(parent = document.body, { onRequest = () => {} } = {}) {
    this.onRequest = onRequest;
    this.period = null;
    const win = makeClientWindow({ title: 'Sete Selos', width: WIDTH, height: HEIGHT, id: 'l2-sevensignswnd' });
    this.win = win;
    this.root = win.root;
    this.root.classList.add('ar-stadium', 'ar-stadium-wnd');
    this.page = 1;
    this.tabs = ewTabs(win.body, TABS, i => { this.page = i + 1; if (this.tabs) this._ask(); });
    this.pages = this.tabs.panels;
    for (const p of this.pages) p.appendChild(el('p', 'ar-stadium-empty', 'Sem dados do servidor.'));
    parent.appendChild(this.root);
  }

  _ask() { this.onRequest(this.page); }

  show() { this.win.show(); this._ask(); }
  hide() { this.win.hide(); }
  toggle(force) { if (force ?? !this.win.visible) this.show(); else this.hide(); }

  /** The server pushed page 1 by itself (Record of Seven Signs). */
  present() {
    if (this.win.visible) return;
    this.win.show();
    this.tabs.select(0);
  }

  render(msg) {
    const panel = this.pages[msg.page - 1];
    this.period = msg.period;
    panel.replaceChildren();
    this[`_page${msg.page}`](panel, msg);
  }

  _page1(panel, m) {
    const [name, until] = PERIODS[m.period] ?? ['-', '-'];
    ewSection(panel, 'Período');
    ewRow(panel, `Ciclo ${m.cycle}`).textContent = name;
    ewRow(panel, 'Termina').textContent = until;
    ewSection(panel, 'Sua participação');
    ewRow(panel, 'Lado').textContent = CABALS[m.cabal] ?? '-';
    ewRow(panel, 'Selo escolhido').textContent = SEALS[m.seal] ?? '-';
    ewRow(panel, 'Pontos de pedras').textContent = fmtInt(m.stones);
    ewRow(panel, 'Ancient Adena a receber').textContent = fmtInt(m.adena);
    for (const [title, side] of [['Aurora', m.dawn], ['Crepúsculo', m.dusk]]) {
      ewSection(panel, `${title}: ${side.percent}%`);
      ewRow(panel, 'Pedras').textContent = fmtInt(side.stone);
      ewRow(panel, 'Festival').textContent = fmtInt(side.festival);
      ewRow(panel, 'Total').textContent = fmtInt(side.total);
    }
  }

  _page2(panel, m) {
    const side = (name, s) => `${name}: ${fmtInt(s.score)}${s.members.length ? ` (${s.members.join(', ')})` : ''}`;
    panel.append(...m.festivals.map(f => card(FESTIVALS[f.id - 1] ?? `Festival ${f.id}`, `vale ${f.maxScore}`,
      side('Aurora', f.dawn), side('Crepúsculo', f.dusk))));
  }

  _page3(panel, m) {
    panel.appendChild(el('p', 'ar-stadium-dim', `Para manter um selo: ${m.keepPercent}% dos votos. Para conquistar: ${m.claimPercent}%.`));
    panel.append(...m.seals.map(s => card(`Selo da ${SEALS[s.seal] ?? s.seal}`, CABALS[s.owner] ?? '-',
      `Votos: Aurora ${s.dawn}% · Crepúsculo ${s.dusk}%`)));
  }

  _page4(panel, m) {
    ewRow(panel, 'Vencendo agora').textContent = m.winner ? CABALS[m.winner] : 'Empate';
    panel.append(...m.seals.map((s, i) => card(`Selo da ${SEALS[i + 1]}`, CABALS[s.predicted] ?? '-',
      `Dono atual: ${CABALS[s.owner] ?? '-'}`, REASONS[s.msgId] ?? '')));
  }

  /** The server refuses the prediction while results are being applied or sealed. */
  noPrediction() {
    if (this.period == null || this.period < 2) return;
    this.pages[3].replaceChildren(el('p', 'ar-stadium-empty', 'A previsão só existe antes dos resultados.'));
  }
}
