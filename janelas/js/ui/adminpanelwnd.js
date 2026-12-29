// AdminPanelWnd — painel do administrador (//admin), só para GM.
//
// O servidor (servidor, l2.gameserver.adminpanel) manda uma página por pedido pelo
// canal 'market' com t:'adm'; os números saem da memória dele, nunca de uma
// consulta feita pelo clique. As ações são os comandos // que já existiam.
// Janela própria: largura e estilo valem só aqui.

import { makeClientWindow } from './kit-cliente.js';
import { keepOpaqueWhileUsed } from './wnd-standard.js';
import { itemMeta, itemInfo } from '../gamedata.js';
import { fmtShort, fmtAgo, fmtIn, fmtDate, placeName, percent, bands, alerts } from './adminpanel-format.js';

const WIDTH = 460;
const CONFIRM_MS = 3000;
const TABS = [['home', 'Painel'], ['players', 'Jogadores'], ['economy', 'Economia'], ['world', 'Mundo'], ['server', 'Servidor']];
const BOSS_STATE = { alive: 'vivo', dead: 'morto', waiting: 'aguardando' };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export class AdminPanelWnd {
  /** send(command): envia um comando // sem as barras; className(id): nome da classe. */
  constructor(parent, { send, className = (id) => `Classe ${id}` }) {
    this.send = send;
    this.className = className;
    this.page = 'home';
    this.bandMode = 'all';
    const win = makeClientWindow({ title: 'Administração', width: WIDTH, id: 'brpc-adminpanel' });
    this.win = win;
    this.root = win.root;
    this.bar = win.bar;
    this._select = keepOpaqueWhileUsed(win.root);
    this.tabs = el('div', 'admp-tabs');
    for (const [id, label] of TABS) {
      const b = this._button(label, () => this.open(id), 'admp-tab');
      b.dataset.page = id;
      this.tabs.appendChild(b);
    }
    this.view = el('div', 'admp-view');
    this.foot = el('div', 'admp-foot');
    win.body.append(this.tabs, this.view, this.foot);
    parent.appendChild(win.root);
    this.onDefaultPosition();
  }

  open(page) {
    this.page = page;
    this._markTab();
    this.send(`panel ${page}`);
  }

  find(name) {
    const clean = String(name || '').trim();
    if (clean) this.send(`panel find ${clean}`);
  }

  async onData(data) {
    // A reply to a tab the GM already left must not replace the current one.
    if (this.win.visible && data.page !== 'sheet' && data.page !== this.page) return;
    this.meta = this.meta || await itemMeta();
    this.page = data.page === 'sheet' ? 'players' : data.page;
    this.data = data;
    this._markTab();
    this._render();
    if (!this.win.visible) this.win.show();
    this._select();
  }

  // -- partes -------------------------------------------------------------------

  _markTab() {
    for (const b of this.tabs.children) b.classList.toggle('is-on', b.dataset.page === this.page);
  }

  _button(label, onClick, cls = 'admp-btn') {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', onClick);
    return b;
  }

  _section(title, ...children) {
    const s = el('section', 'admp-sec');
    if (title) s.appendChild(el('h3', 'admp-h', title));
    s.append(...children);
    return s;
  }

  _kpis(items) {
    const g = el('div', 'admp-kpis');
    for (const [value, label] of items) {
      const k = el('div', 'admp-kpi');
      k.append(el('b', null, value), el('span', null, label));
      g.appendChild(k);
    }
    return g;
  }

  /** Linhas nome/valor; com `onPick` o nome abre algo. */
  _rows(items, empty) {
    if (!items.length) return el('p', 'admp-empty', empty);
    const list = el('div', 'admp-rows');
    for (const { name, value, tone, onPick } of items) {
      const r = el('div', 'admp-row');
      r.append(onPick ? this._button(name, onPick, 'admp-link') : el('span', null, name),
        el('span', `admp-v ${tone || ''}`, value));
      list.appendChild(r);
    }
    return list;
  }

  _tools(items) {
    const g = el('div', 'admp-tools');
    for (const [label, command] of items) g.appendChild(this._button(label, () => this.send(command)));
    return g;
  }

  _player(name) { return { name, onPick: () => this.find(name) }; }

  _item(id, enchant = 0) { return `${enchant ? `+${enchant} ` : ''}${itemInfo(this.meta, id).name}`; }

  // -- páginas --------------------------------------------------------------------

  _render() {
    const d = this.data;
    const page = { home: '_home', players: '_players', economy: '_economy', world: '_world', server: '_server', sheet: '_sheet' }[d.page];
    this.view.replaceChildren(...this[page](d));
    this.win.body.scrollTop = 0;
    this.foot.replaceChildren();
    if (d.page === 'sheet') return;
    const note = d.ready ? `Resumo do banco de ${fmtAgo(d.now - d.at)}`
      : d.failed ? 'Não consegui ler o banco. Tento de novo em 1 minuto.' : 'Preparando o resumo...';
    this.foot.append(el('span', null, note), this._button('Atualizar', () => this.open(this.page), 'admp-link'));
  }

  _home(d) {
    const out = [this._kpis([[fmtShort(d.online), 'online'], [fmtShort(d.peak), 'pico'], [fmtShort(d.newToday), 'contas novas (24 h)']])];
    if (d.trend?.length > 1) {
      const max = Math.max(1, ...d.trend);
      const chart = el('div', 'admp-trend');
      chart.setAttribute('role', 'img');
      chart.setAttribute('aria-label', `Online por hora: ${d.trend.join(', ')}`);
      for (const n of d.trend) {
        const bar = el('i');
        bar.style.height = `${Math.max(4, (n / max) * 100)}%`;
        bar.title = `${n} online`;
        chart.appendChild(bar);
      }
      out.push(this._section('Online nas últimas horas', chart));
    }
    const rows = this._rows(alerts(d).map(({ text, open }) => ({ name: text, value: '',
      onPick: () => (open.startsWith('page:') ? this.open(open.slice(5)) : this.send(open)) })), 'Nada precisa de atenção.');
    out.push(this._section('Atenção', rows));
    out.push(this._section('Próximos eventos', this._rows((d.events || []).map((e) => ({
      name: e.kind === 'siege' ? `Cerco de ${e.name}` : `${e.name} nasce`, value: fmtIn(e.at - d.now) })), 'Nenhum evento marcado.')));
    out.push(this._section('Meu GM', this._tools([['Invisível', 'invis'], ['Invulnerável', 'invul'], ['Silêncio', 'silence']])));
    out.push(this._section('Alvo selecionado', this._tools([['Curar', 'heal'], ['Reviver', 'res'], ['Matar', 'kill']])));
    out.push(this._section('', this._tools([['Loja GM', 'gmshop'], ['Teleporte', 'show_moves'], ['Menu completo', 'show_html admin.htm']])));
    return out;
  }

  _search(value = '') {
    const form = el('form', 'admp-search');
    const input = el('input');
    input.placeholder = 'Nome do jogador';
    input.maxLength = 16;
    input.value = value;
    input.setAttribute('aria-label', 'Nome do jogador');
    input.addEventListener('keydown', (e) => e.stopPropagation());
    const go = el('button', 'admp-btn', 'Buscar');
    go.type = 'submit';
    form.append(input, go);
    form.addEventListener('submit', (e) => { e.preventDefault(); this.find(input.value); });
    return form;
  }

  _players(d) {
    const online = this.bandMode === 'online';
    const toggle = el('div', 'admp-toggle');
    for (const [id, label] of [['all', 'Todos'], ['online', 'Online']]) {
      const b = this._button(label, () => { this.bandMode = id; this._render(); }, 'admp-link');
      b.classList.toggle('is-on', this.bandMode === id);
      toggle.appendChild(b);
    }
    const chart = el('div', 'admp-bands');
    for (const b of bands((online ? d.bandsOnline : d.bandsAll) || [])) {
      const track = el('span', 'admp-track');
      const fill = el('i');
      fill.style.width = `${b.width}%`;
      track.appendChild(fill);
      chart.append(el('span', 'admp-lbl', b.label), track, el('span', 'admp-v', fmtShort(b.n)));
    }
    const levels = this._section('Jogadores por nível', chart);
    levels.firstChild.appendChild(toggle);
    return [this._search(),
      this._kpis([[fmtShort(d.online), 'online'], [fmtShort(d.active24h), 'contas ativas (24 h)'], [fmtShort(d.accounts), 'contas no total']]),
      levels,
      this._section('Voltaram a jogar', this._kpis([[percent(d.back1), 'depois de 1 dia'], [percent(d.back7), 'depois de 7 dias'], [fmtShort(d.gone), 'sumiram (7 a 30 dias)']])),
      this._section('Onde estão agora', this._rows((d.places || []).map((p) => ({ name: placeName(p.name), value: fmtShort(p.n) })), 'Ninguém online.')),
      this._section('', this._tools([['Petições', 'view_petitions'], ['Clãs', 'show_html pledgemanage.htm'], ['Punições', 'char_manage']]))];
  }

  _economy(d) {
    if (!d.ready) return [el('p', 'admp-empty', 'Os números aparecem aqui em alguns segundos.')];
    const day = d.adenaDay == null ? '-' : `${d.adenaDay > 0 ? '+' : ''}${fmtShort(d.adenaDay)}`;
    return [this._kpis([[fmtShort(d.adena), 'adena no servidor'], [day, 'em 24 h'], [percent(d.top10), 'com os 10 mais ricos']]),
      this._section('Mais ricos', this._rows((d.rich || []).map((r) => ({ ...this._player(r.name), value: fmtShort(r.n) })), 'Ninguém tem adena.')),
      this._section(`Itens +16 ou mais (${fmtShort(d.rare)})`, this._rows((d.rareTop || []).map((r) => ({
        ...this._player(r.name), value: this._item(r.item, r.enchant) })), 'Nenhum item +16 ou mais.')),
      this._section(`Mercado em 7 dias (${fmtShort(d.sales)} vendas)`, this._rows((d.sold || []).map((s) => ({
        name: this._item(s.item), value: `${fmtShort(s.n)} un.` })), 'Nenhuma venda.')),
      this._section('', this._tools([['Loja GM', 'gmshop'], ['Criar item', 'itemcreate'], ['Encantar', 'enchant']]))];
  }

  _world(d) {
    return [this._section('Bosses', this._rows((d.bosses || []).map((b) => ({ name: b.name,
      value: b.at > d.now ? fmtIn(b.at - d.now) : BOSS_STATE[b.state], tone: b.state === 'alive' ? 'is-ok' : '' })), 'Sem dados de bosses ainda.')),
    this._section('Castelos', this._rows((d.castles || []).map((c) => ({ name: c.name, value: c.owner ? `${c.owner}, taxa ${c.tax}%` : 'sem dono' })), 'Nenhum castelo.')),
    this._section('Clãs mais fortes', this._rows((d.clans || []).map((c) => ({ name: c.name, value: `nível ${c.level}, ${c.members} membros` })), 'Nenhum clã.')),
    this._section('', this._tools([['Teleporte', 'show_moves'], ['Spawn', 'show_spawns'], ['Olimpíada', 'show_html olympiad.htm'],
      ['Residências', 'residence_list'], ['Manor', 'manor'], ['Eventos', 'show_html events/events.htm']]))];
  }

  _server(d) {
    return [this._kpis([[fmtAgo(d.now - d.startedAt, ''), 'ligado'], [percent(d.memory), 'memória em uso'], [fmtShort(d.online), 'online']]),
      this._section('Segurança', this._rows([{ name: 'IPs bloqueados', value: fmtShort(d.bans) }, { name: 'Alertas em 24 h', value: fmtShort(d.security) }], '')),
      this._section('Últimas ações de GM', this._rows((d.log || []).map((l) => ({ name: `${l.gm}: ${l.cmd}`, value: fmtAgo(d.now - l.at) })), 'Nenhuma ação desde que o servidor ligou.')),
      this._section('', this._tools([['Anúncios', 'list_announcements'], ['Recarregar', 'show_html reload.htm'], ['Reiniciar', 'server_shutdown']]))];
  }

  // -- ficha ------------------------------------------------------------------------

  _sheet(d) {
    const back = this._button('Voltar', () => this.open('players'), 'admp-link');
    if (!d.found) {
      return [this._search(), this._section('', this._rows((d.names || []).map((n) => ({ ...this._player(n), value: '' })), 'Nenhum jogador com esse nome.')), back];
    }
    const head = el('div', 'admp-head');
    head.append(el('b', null, d.name), el('span', `admp-v ${d.online ? 'is-ok' : ''}`, d.online ? 'online' : `visto em ${fmtDate(d.lastAccess)}`));
    const sub = [`${this.className(d.classId)} ${d.level}`, d.clan && `clã ${d.clan}`, d.place && placeName(d.place)].filter(Boolean).join(', ');
    const facts = [{ name: 'Adena', value: fmtShort(d.adena) }];
    if (d.bestEnchant > 0) facts.push({ name: 'Maior encantamento', value: this._item(d.bestItem, d.bestEnchant) });
    facts.push({ name: 'Tempo de jogo', value: `${fmtShort(d.hours)} h` }, { name: 'Criado em', value: fmtDate(d.createdAt) },
      { name: 'PvP / PK', value: `${d.pvp} / ${d.pk}` });
    if (d.karma > 0) facts.push({ name: 'Karma', value: fmtShort(d.karma), tone: 'is-bad' });
    facts.push({ name: 'Punições', value: fmtShort(d.bans), tone: d.bans ? 'is-bad' : '' });
    const out = [head, el('p', 'admp-sub', sub), this._actions(d), this._section('', this._rows(facts, ''))];
    if (d.others?.length) {
      out.push(this._section('Outros personagens da conta', this._rows(d.others.map((n) => ({ ...this._player(n), value: '' })), '')));
    }
    out.push(back);
    return out;
  }

  _actions(d) {
    const box = el('div');
    const g = el('div', 'admp-tools');
    if (d.online) {
      g.append(this._button('Ir até', () => this.send(`teleportto ${d.name}`)), this._button('Trazer', () => this.send(`recall ${d.name}`)),
        this._button('Curar', () => this.send(`heal ${d.name}`)));
      g.append(this._confirm('Expulsar', () => this.send(`kick ${d.name}`)));
    }
    const slot = el('div');
    g.append(this._button('Calar chat', () => slot.replaceChildren(this._punish('minutos', 60, (n, why) => `chatban ${d.name} ${n} ${why}`))),
      this._button('Banir', () => slot.replaceChildren(this._punish('dias', 7, (n, why) => `ban ${d.name} ${n} ${why}`)), 'admp-btn is-bad'));
    box.append(g, slot);
    return box;
  }

  /** Dois cliques: o primeiro só arma. */
  _confirm(label, run) {
    let timer = 0;
    const b = this._button(label, () => {
      if (timer) { clearTimeout(timer); timer = 0; b.textContent = label; run(); return; }
      b.textContent = 'Confirmar?';
      timer = setTimeout(() => { timer = 0; b.textContent = label; }, CONFIRM_MS);
    }, 'admp-btn is-bad');
    return b;
  }

  _punish(unit, initial, command) {
    const form = el('form', 'admp-search');
    const time = el('input', 'is-short');
    time.type = 'number'; time.min = '1'; time.max = '9999'; time.required = true; time.value = String(initial);
    time.setAttribute('aria-label', `Tempo em ${unit}`);
    const why = el('input');
    why.placeholder = 'Motivo'; why.required = true; why.maxLength = 60;
    why.setAttribute('aria-label', 'Motivo');
    for (const i of [time, why]) i.addEventListener('keydown', (e) => e.stopPropagation());
    const ok = el('button', 'admp-btn is-bad', 'Confirmar');
    ok.type = 'submit';
    form.append(time, el('span', null, unit), why, ok);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.send(command(parseInt(time.value, 10), why.value.trim()));
      form.remove();
    });
    return form;
  }

  // -- WndMgr ---------------------------------------------------------------------

  onDefaultPosition() {
    this.win.place({ left: Math.max(8, Math.round((window.innerWidth - WIDTH) / 2)), top: Math.max(8, Math.round(window.innerHeight * 0.12)) });
  }

  place(o) { this.win.place(o); return this; }
  hide() { this.win.hide(); return this; }
  show() { this.open(this.page); return this; }
  get visible() { return this.win.visible; }
  toggle(force) { return (force ?? !this.visible) ? this.show() : this.hide(); }
}
