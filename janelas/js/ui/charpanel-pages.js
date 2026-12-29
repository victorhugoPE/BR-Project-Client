// Páginas Clã e Quest da janela Personagem do mobile (charpanelwnd.js).
//
// Cada página lê os dados da janela do jogo correspondente (ClanWnd,
// QuestWnd) e usa as ações dela (convidar, sair, expulsar, abandonar), então o
// protocolo e as regras continuam num lugar só; aqui fica apenas a
// apresentação em cartões, no padrão ouro. render() é barato e idempotente: a
// janela chama a cada segundo enquanto a página está aberta.

import { MENU_GLYPHS, medallionSVG } from './menu-icons.js';
import { questStages } from '../questdata.js';
import { itemInfo } from '../gamedata.js';
import { sharedDialogBox } from './dialogbox.js';
import { renderTabs, renderOwnTitle, renderPane } from './clantabs.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function card(parent, title) {
  const c = el('div', 'cp-card');
  if (title) c.appendChild(el('div', 'cp-card-h', title));
  parent.appendChild(c);
  return c;
}

function button(label, cls, onClick) {
  const b = el('button', `cp-btn${cls ? ' ' + cls : ''}`, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function emptyState(parent, glyph, title, hint) {
  const box = el('div', 'cp-empty');
  const ico = el('div', 'cp-empty-ico');
  ico.innerHTML = medallionSVG(MENU_GLYPHS[glyph]);
  box.append(ico, el('b', null, title), el('span', null, hint));
  parent.appendChild(box);
}

/** Confirmação no popup do próprio jogo (fica acima da janela). */
async function confirmAction(owner, message) {
  const result = await sharedDialogBox(document.body).request({ type: 'warning', message, owner });
  return !!result?.accepted;
}

// ---------------------------------------------------------------------------
// Clã
// ---------------------------------------------------------------------------
export class ClanPage {
  constructor(container, getClanWnd) {
    this.root = container;
    this.getClanWnd = getClanWnd;
    this.selected = null;
    this._sig = '';
  }

  render() {
    const w = this.getClanWnd();
    if (!w) return;
    const clan = w.clan;
    const members = w.members || [];
    const target = w.getTarget?.();
    const ex = w.getExtra?.();
    const sig = JSON.stringify([clan, members, this.selected, target?.name, w._classes ? 1 : 0, ex?.version]);
    if (sig === this._sig) return;
    this._sig = sig;
    this.root.replaceChildren();

    if (!clan) {
      emptyState(this.root, 'clan', 'Você não faz parte de um clã',
        'Peça um convite a um líder de clã, ou crie o seu falando com um Grand Master.');
      if (ex) {
        const titulo = el('div', 'ar-clan-extra');
        renderOwnTitle(titulo, ex, w);
        this.root.appendChild(titulo);
      }
      return;
    }

    const page = el('div', 'cp-clan');
    this.root.appendChild(page);
    if (ex) {
      page.classList.add('ar-clan-extra');
      const tabs = el('div', 'ar-clan-extra-tabs');
      renderTabs(tabs, ex, w);
      page.appendChild(tabs);
      if (ex.tab !== 'members' || ex.state.sheet) {
        const pane = el('div', 'ar-clan-extra-pane');
        page.appendChild(pane);
        renderPane(pane, ex, w);
        return;
      }
    }

    // --- cartão do clã ---
    const head = card(page, null);
    head.classList.add('cp-clan-head');
    const crest = el('div', 'cp-crest');
    crest.innerHTML = medallionSVG(MENU_GLYPHS.clan);
    const info = el('div', 'cp-clan-info');
    info.appendChild(el('b', 'cp-clan-name', clan.name || ''));
    const chips = el('div', 'cp-chips');
    const online = members.filter(m => m.online || m.id > 0).length;
    const chip = (label, value) => {
      const c = el('span', 'cp-chip');
      c.append(el('span', null, label), el('b', null, value));
      chips.appendChild(c);
    };
    chip('Nível', clan.level != null ? String(clan.level) : '-');
    chip('Líder', clan.leaderName || '-');
    chip('Reputação', clan.reputation != null ? Number(clan.reputation).toLocaleString('pt-BR') : '-');
    chip('Online', `${online}/${members.length}`);
    if (clan.allyName) chip('Aliança', clan.allyName);
    info.appendChild(chips);
    head.append(crest, info);

    // --- membros + ações ---
    const body = el('div', 'cp-clan-body');
    page.appendChild(body);
    const list = card(body, 'Membros');
    list.classList.add('cp-members');
    const table = el('div', 'cp-table');
    const hdr = el('div', 'cp-tr cp-th');
    for (const h of ['Nome', 'Classe', 'Nível', '']) hdr.appendChild(el('span', null, h));
    table.appendChild(hdr);
    const selfName = w.getSelfName?.();
    const sorted = [...members].sort((a, b) => (b.online || b.id > 0) - (a.online || a.id > 0)
      || (b.level || 0) - (a.level || 0));
    for (const m of sorted) {
      const on = m.online || m.id > 0;
      const tr = el('div', `cp-tr${m.name === this.selected ? ' is-sel' : ''}${m.name === selfName ? ' is-self' : ''}`);
      const name = el('span', 'cp-td-name');
      name.append(el('i', `cp-dot${on ? ' on' : ''}`), document.createTextNode(m.name || ''));
      tr.append(name, el('span', 'cp-dim', w._className?.(m.classId) || ''),
        el('span', null, m.level != null ? String(m.level) : ''),
        el('span', 'cp-role', m.name === clan.leaderName ? 'Líder' : ''));
      tr.addEventListener('click', () => { this.selected = this.selected === m.name ? null : m.name; this.render(); });
      table.appendChild(tr);
    }
    if (!sorted.length) table.appendChild(el('div', 'cp-dim cp-pad', 'Lista de membros ainda não recebida.'));
    list.appendChild(table);

    const acts = card(body, 'Ações');
    acts.classList.add('cp-actions');
    const invite = button(target?.name && w._inviteEnabled?.() ? `Convidar ${target.name}` : 'Convidar alvo', 'is-pri',
      () => { const t = w.getTarget?.(); if (w._inviteEnabled?.() && t?.name) w.onInvite(t.name); });
    invite.disabled = !w._inviteEnabled?.();
    const canOust = (w._isLeader?.() || !!((ex?.state.self.privileges || 0) & 64)) && this.selected && this.selected !== selfName && this.selected !== clan.leaderName;
    const oust = button(canOust ? `Expulsar ${this.selected}` : 'Expulsar membro', 'is-dan', async () => {
      const who = this.selected;
      if (!canOust || !who) return;
      if (await confirmAction(this, `Expulsar ${who} do clã?`)) w.onOust(who);
    });
    oust.disabled = !canOust;
    const leave = button('Sair do clã', 'is-dan', async () => {
      if (!w._leaveEnabled?.()) return;
      if (await confirmAction(this, `Sair do clã ${clan.name}?`)) w.onLeave();
    });
    leave.disabled = !w._leaveEnabled?.();
    const hint = el('span', 'cp-hint', w._isLeader?.()
      ? 'Toque num membro para expulsá-lo. O líder não pode sair do clã.'
      : 'Mire um jogador para convidá-lo ao clã.');
    acts.append(invite);
    if (ex) {
      const sheet = button('Ficha do membro', '', () => { if (this.selected) ex.openSheet(this.selected, 0); });
      sheet.disabled = !this.selected;
      const title = el('div');
      renderOwnTitle(title, ex, w);
      acts.append(sheet, title);
    }
    acts.append(oust, leave, hint);
  }
}

// ---------------------------------------------------------------------------
// Quest
// ---------------------------------------------------------------------------
const MAX_QUESTS = 25;   // QUESTTREEWND_MAX_COUNT (QuestTreeWnd.uc:3)

export class QuestPage {
  constructor(container, getQuestWnd) {
    this.root = container;
    this.getQuestWnd = getQuestWnd;
    this.selected = null;
    this._sig = '';
    this._loading = false;
  }

  /** Progresso dos itens da etapa atual: [{id, name, icon, have, need}]. */
  _itemGoals(w, data, items) {
    if (!data?.itemIds?.length || !w.itemMetadata) return [];
    const totals = new Map();
    for (const it of items) totals.set(it.itemId, (totals.get(it.itemId) || 0) + it.count);
    const out = [];
    data.itemIds.forEach((id, idx) => {
      const meta = w.itemMetadata[id];
      if (!meta?.icon) return;   // como o original: sem ícone, o item não aparece
      out.push({ id, name: meta.name || '', icon: itemInfo(w.itemMetadata, id).icon,
        have: totals.get(id) || 0, need: data.itemCounts[idx] });
    });
    return out;
  }

  render() {
    const w = this.getQuestWnd();
    if (!w) return;
    if (!w.meta && !this._loading) {
      this._loading = true;
      Promise.resolve(w._loadData?.()).finally(() => { this._loading = false; this._sig = ''; this.render(); });
    }
    const quests = w.quests || [];
    if (this.selected != null && !quests.some(q => q.id === this.selected)) this.selected = null;
    if (this.selected == null && quests.length) this.selected = quests[0].id;
    const items = w.getItems?.() || [];
    const sig = JSON.stringify([quests, this.selected, !!w.meta, !!w.itemMetadata, items.map(i => [i.itemId, i.count])]);
    if (sig === this._sig) return;
    this._sig = sig;
    this.root.replaceChildren();

    const page = el('div', 'cp-quest');
    this.root.appendChild(page);
    const top = el('div', 'cp-qtop');
    const tab = el('span', 'cp-qtab is-on');
    tab.append('Em andamento', el('b', null, `${quests.length}/${MAX_QUESTS}`));
    top.appendChild(tab);
    page.appendChild(top);

    if (!quests.length) {
      emptyState(page, 'quest', 'Nenhuma quest em andamento',
        'Fale com os NPCs da cidade para começar uma quest. Elas aparecem aqui com o objetivo e o progresso.');
      return;
    }

    const meta = w.meta;
    const title = (q) => meta?.title(q.id) || `Quest #${q.id}`;
    const body = el('div', 'cp-qbody');
    page.appendChild(body);

    // --- lista à esquerda ---
    const list = el('div', 'cp-qlist');
    body.appendChild(list);
    for (const q of quests) {
      const stages = questStages(q.progress);
      const cur = stages.at(-1);
      const data = cur && meta?.stage(q.id, cur.level);
      const goals = this._itemGoals(w, data, items).filter(g => g.need > 0);
      const row = el('button', `cp-q${q.id === this.selected ? ' is-sel' : ''}`);
      row.type = 'button';
      const ico = el('span', 'cp-q-ico');
      ico.innerHTML = medallionSVG(MENU_GLYPHS.quest);
      const txt = el('div', 'cp-q-txt');
      const sub = [`Etapa ${stages.length}`];
      if (goals[0]) sub.push(`${goals[0].name} ${Math.min(goals[0].have, goals[0].need)}/${goals[0].need}`);
      else if (data?.journal) sub.push(data.journal);
      txt.append(el('b', null, title(q)), el('span', null, sub.join(' · ')));
      if (goals[0]) {
        const bar = el('i', 'cp-q-bar');
        const fill = el('i');
        fill.style.width = `${Math.min(100, (goals[0].have / goals[0].need) * 100)}%`;
        bar.appendChild(fill);
        txt.appendChild(bar);
      }
      row.append(ico, txt);
      if (q.id === this.selected) row.appendChild(el('span', 'cp-q-mark', '◆'));
      row.addEventListener('click', () => { this.selected = q.id; this.render(); });
      list.appendChild(row);
    }

    // --- detalhe à direita ---
    const q = quests.find(x => x.id === this.selected);
    const stages = questStages(q.progress);
    const cur = stages.at(-1);
    const data = cur && meta?.stage(q.id, cur.level);
    const first = meta?.stage(q.id, 1);
    const done = !!cur?.completed;

    const det = el('div', 'cp-qdet');
    body.appendChild(det);
    const head = el('div', 'cp-qhead');
    const hico = el('span', 'cp-qhead-ico');
    hico.innerHTML = medallionSVG(MENU_GLYPHS.quest);
    const ht = el('div', 'cp-qhead-txt');
    ht.appendChild(el('div', 'cp-qtitle', title(q)));
    const tags = el('div', 'cp-qtags');
    if (first) {
      const range = first.minLevel > 0
        ? (first.maxLevel > 0 ? `Nível ${first.minLevel}–${first.maxLevel}` : `Nível ${first.minLevel}+`) : 'Qualquer nível';
      tags.appendChild(el('span', 'cp-qtag-hi', range));
      tags.appendChild(el('span', 'cp-qtag-sep', '◆'));
    }
    tags.appendChild(el('span', null, `Etapa ${stages.length}`));
    ht.appendChild(tags);
    head.append(hico, ht, el('span', `cp-qstate${done ? ' done' : ''}`, done ? 'Concluída' : 'Em andamento'));
    det.appendChild(head);

    const sec = (t) => det.appendChild(el('div', 'cp-card-h', t));
    sec('Agora');
    // journal = nome da etapa; description = o que fazer (NPC, lugar, alvo)
    det.appendChild(el('p', 'cp-qnow', data?.journal || (meta ? 'Fale com o NPC da quest para continuar.' : 'Carregando o diário…')));
    if (data?.description) det.appendChild(el('p', 'cp-qdesc', String(data.description).replace(/\\n/g, '\n')));
    for (const g of this._itemGoals(w, data, items)) {
      const r = el('div', 'cp-qgoal');
      const img = el('img');
      img.src = g.icon;
      img.alt = g.name;
      const mid = el('div', 'cp-qgoal-mid');
      mid.appendChild(el('span', null, g.name));
      if (g.need > 0) {
        const bar = el('i', 'cp-q-bar');
        const fill = el('i');
        fill.style.width = `${Math.min(100, (g.have / g.need) * 100)}%`;
        bar.appendChild(fill);
        mid.appendChild(bar);
      }
      r.append(img, mid, el('b', null, g.need > 0 ? `${Math.min(g.have, g.need)}/${g.need}` : String(g.have)));
      det.appendChild(r);
    }

    if (stages.length > 1) {
      sec('Etapas');
      const steps = el('div', 'cp-steps');
      stages.forEach((st, i) => {
        const d = meta?.stage(q.id, st.level);
        const isCur = i === stages.length - 1 && !st.completed;
        steps.appendChild(el('div', `cp-step${st.completed ? ' done' : ''}${isCur ? ' cur' : ''}`,
          `${st.completed ? '✔' : isCur ? '◆' : '◇'}  ${d?.journal || `Etapa ${st.level}`}`));
      });
      det.appendChild(steps);
    }

    const acts = el('div', 'cp-row-btns');
    acts.appendChild(button('Abandonar quest', 'is-dan', () => {
      // o QuestWnd confirma no popup original (Warning 182) e envia o pedido
      w.selected = q.id;
      w.abortSelected?.();
    }));
    det.appendChild(acts);
  }
}

// ---------------------------------------------------------------------------
// Cfgs do Player — as opções do ".menu" / ".cfg" do servidor (servidor
// voicecommands/impl/Cfg.java + html command/cfg.htm). A página pede a janela
// mandando ".menu" no chat, lê as linhas (rótulo, valor atual, botões e campos)
// e as desenha nativas; cada toque manda o MESMO código de bypass que o
// servidor pôs no HTML, e ele responde com a página atualizada (o estado
// mostrado é sempre o do servidor).
// ---------------------------------------------------------------------------
const CFG_INFO = {
  autoloot: { label: 'Coleta automática', desc: 'Pega os drops sozinho: tudo, só adena ou nada.', group: 'Jogo' },
  noe: { label: 'Bloquear experiência', desc: 'Você para de ganhar experiência ao caçar.', group: 'Jogo' },
  shotsAnim: { label: 'Animação de soulshots', desc: 'Mostra o brilho dos soulshots e spiritshots.', group: 'Jogo' },
  buffAnimRange: { label: 'Animação de buffs', desc: 'Distância em que você vê buffs de outros jogadores (0–100%). Desligar esconde.', group: 'Jogo' },
  notraders: { label: 'Ocultar lojas de jogadores', desc: 'Esconde as lojas privadas para aliviar a tela.', group: 'Jogo' },
  noShift: { label: 'Shift clássico', desc: 'Comportamento clássico do Shift + clique.', group: 'Jogo' },
  blockparty: { label: 'Bloquear convites de grupo', desc: 'Recusa sozinho os convites de party.', group: 'Social' },
  blocktrade: { label: 'Bloquear pedidos de troca', desc: 'Recusa sozinho os pedidos de trade.', group: 'Social' },
  translit: { label: 'Transliteração do chat', desc: 'Converte o que você digita entre letras latinas e cirílicas.', group: 'Social' },
  lang: { label: 'Idioma do servidor', desc: 'Idioma das mensagens e janelas enviadas pelo servidor.', group: 'Social' },
  noCarrier: { label: 'No Carrier', desc: 'Minutos que o personagem continua no jogo quando a conexão cai.', group: 'Conexão e segurança' },
  hwidlock: { label: 'Trava por aparelho (HWID)', desc: 'A conta só entra pelo aparelho atual.', group: 'Conexão e segurança' },
  iplock: { label: 'Trava por IP', desc: 'A conta só entra pelo IP atual.', group: 'Conexão e segurança' },
};
const CFG_GROUPS = ['Jogo', 'Social', 'Conexão e segurança'];
const CFG_VALUE_PT = { On: 'Ligado', Off: 'Desligado', All: 'Tudo', Adena: 'Só adena', En: 'Inglês', Ru: 'Russo',
  Pt: 'Português', Lt: 'Latino', Self: 'Só os seus', 'N/A': 'Indisponível', Unk: '?' };
const CFG_BUTTON_PT = { On: 'Ligar', Off: 'Desligar', All: 'Tudo', Ad: 'Só adena', Lt: 'Latino', En: 'Inglês',
  Ru: 'Russo', Set: 'Aplicar' };
// botão que corresponde ao valor atual (fica destacado)
const CFG_BUTTON_VALUE = { On: 'On', Off: 'Off', All: 'All', Ad: 'Adena', Lt: 'Lt', En: 'En', Ru: 'Ru' };
const CFG_TIMEOUT_MS = 4000;

// rótulos do cfg.htm (html-en) -> opção. O servidor (servidor) CODIFICA os
// bypasses que envia ("bypass -h 0a") e só aceita de volta esses códigos, então
// a opção é reconhecida pelo rótulo da linha, e o botão manda o código recebido.
const CFG_LABEL_KEY = {
  'translit': 'translit', 'block experience': 'noe', 'do not show traders': 'notraders',
  'buffs distance (0-100%)': 'buffAnimRange', 'shots animation': 'shotsAnim',
  'party invite block': 'blockparty', 'trade request block': 'blocktrade', 'classic shift': 'noShift',
  'no carrier': 'noCarrier', 'autoloot': 'autoloot', 'language': 'lang', 'hwid lock': 'hwidlock', 'ip lock': 'iplock',
};
const CFG_ACCOUNT_KEY = { password: 'password', repir: 'repair', repair: 'repair' };

/** "bypass -h 0a $ani" -> "0a $ani" (o que a janela de NPC enviaria) */
function bypassCommand(action) {
  return String(action || '').replace(/^\s*bypass\s+(-h\s+)?/i, '').trim();
}

/**
 * Lê a página de configurações do .menu (cfg.htm): {rows, account} ou null.
 * rows: [{key, label, value, buttons:[{label, command}], edit}]
 * account: {password, repair} -> comandos das abas Password / Repair
 */
export function parseCfgHtml(html) {
  if (!/bypass/i.test(html || '')) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const rows = [];
  const account = {};
  for (const b of doc.querySelectorAll('button[action]')) {
    const k = CFG_ACCOUNT_KEY[(b.getAttribute('value') || '').trim().toLowerCase()];
    if (k) account[k] = bypassCommand(b.getAttribute('action'));
  }
  let known = 0;
  for (const tr of doc.querySelectorAll('tr')) {
    if (tr.querySelector('tr')) continue;                       // só linhas folha
    const tds = tr.querySelectorAll(':scope > td');
    const btns = [...tr.querySelectorAll('button[action]')];
    if (tds.length < 3 || !btns.length) continue;
    const raw = (tds[0].textContent || '').trim();
    if (!raw.endsWith(':')) continue;                           // linha de opção: "Rótulo:"
    const label = raw.replace(/:$/, '');
    const key = CFG_LABEL_KEY[label.toLowerCase()] || label;
    if (CFG_LABEL_KEY[label.toLowerCase()]) known++;
    rows.push({
      key, label,
      value: (tds[1].textContent || '').trim(),
      edit: tr.querySelector('edit')?.getAttribute('var') || null,
      buttons: btns.map(x => ({ label: x.getAttribute('value') || '', command: bypassCommand(x.getAttribute('action')) })),
    });
  }
  return known >= 3 ? { rows, account } : null;
}

export class CfgPage {
  /** sendChat(text) manda ".menu"; sendBypass(command) manda o código de um botão;
   *  onAccount(command) abre as páginas de conta (Password / Repair). */
  constructor(container, { sendChat, sendBypass, isOnline, onAccount } = {}) {
    this.root = container;
    this.sendChat = sendChat || (() => false);
    this.sendBypass = sendBypass || (() => false);
    this.account = {};
    this.isOnline = isOnline || (() => false);
    this.onAccount = onAccount || (() => {});
    this.rows = null;
    this.waiting = false;
    this._timer = 0;
    this._sig = '';
  }

  /** Pede a página ao servidor (ao entrar na aba). */
  request() {
    if (!this.isOnline()) { this.waiting = false; this._sig = ''; this.render(); return; }
    this.waiting = true;
    // o mesmo que digitar .menu no chat (o servidor não aceita bypass direto)
    this.sendChat('.menu');
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { this.waiting = false; this._sig = ''; this.render(); }, CFG_TIMEOUT_MS);
    this._sig = '';
    this.render();
  }

  /** HTML que o servidor mandou; true se era a página de configurações. */
  accept(html) {
    const page = parseCfgHtml(html);
    if (!page) return false;
    clearTimeout(this._timer);
    this.rows = page.rows;
    this.account = page.account;
    this.waiting = false;
    this._sig = '';
    this.render();
    return true;
  }

  _send(command) {
    if (!this.isOnline()) return;
    this.waiting = true;
    this.sendBypass(command);
    this._sig = '';
    this.render();
  }

  render() {
    const sig = JSON.stringify([this.rows, this.waiting, this.isOnline()]);
    if (sig === this._sig) return;
    this._sig = sig;
    this.root.replaceChildren();
    const page = el('div', 'cp-cfg');
    this.root.appendChild(page);

    if (!this.isOnline()) {
      emptyState(page, 'menu', 'Configurações do servidor',
        'Disponível com o personagem conectado: são as mesmas opções do comando .menu.');
      return;
    }
    if (!this.rows) {
      emptyState(page, 'menu', this.waiting ? 'Carregando…' : 'Sem resposta do servidor',
        this.waiting ? 'Buscando as suas configurações no servidor.' : 'Toque em Cfgs do Player de novo para tentar outra vez.');
      return;
    }

    const groups = new Map(CFG_GROUPS.map(g => [g, []]));
    for (const r of this.rows) {
      const g = CFG_INFO[r.key]?.group || 'Outras';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(r);
    }
    const grid = el('div', 'cp-cfg-grid');
    page.appendChild(grid);
    for (const [title, rows] of groups) {
      if (!rows.length) continue;
      const c = card(grid, title);
      for (const r of rows) c.appendChild(this._row(r));
    }

    const acc = card(grid, 'Conta');
    acc.appendChild(el('span', 'cp-hint', 'Abrem as páginas do servidor numa janela à parte.'));
    const btns = el('div', 'cp-cfg-acc');
    const pw = button('Trocar senha', null, () => this.account.password && this.onAccount(this.account.password));
    const rp = button('Reparar personagem', null, () => this.account.repair && this.onAccount(this.account.repair));
    pw.disabled = !this.account.password;
    rp.disabled = !this.account.repair;
    btns.append(pw, rp);
    acc.appendChild(btns);
    if (this.waiting) page.classList.add('is-busy');
  }

  _row(r) {
    const info = CFG_INFO[r.key] || { label: r.label, desc: '' };
    const row = el('div', 'cp-cfg-row');
    const txt = el('div', 'cp-cfg-txt');
    const name = el('b', null, info.label);
    name.appendChild(el('span', 'cp-cfg-val', CFG_VALUE_PT[r.value] || r.value));
    txt.appendChild(name);
    if (info.desc) txt.appendChild(el('span', null, info.desc));
    const ctl = el('div', 'cp-cfg-ctl');
    let input = null;
    if (r.edit) {
      input = el('input', 'cp-cfg-num');
      input.type = 'number';
      input.inputMode = 'numeric';
      input.min = '0';
      input.max = r.key === 'buffAnimRange' ? '100' : '999';
      input.placeholder = /^\d+$/.test(r.value) ? r.value : '0';
      input.addEventListener('keydown', e => e.stopPropagation());   // não chega aos atalhos do jogo
      ctl.appendChild(input);
    }
    for (const b of r.buttons) {
      const on = CFG_BUTTON_VALUE[b.label] && CFG_BUTTON_VALUE[b.label] === r.value;
      const x = el('button', `cp-seg${on ? ' is-on' : ''}`, CFG_BUTTON_PT[b.label] || b.label);
      x.type = 'button';
      x.addEventListener('click', () => {
        let cmd = b.command;
        if (r.edit && cmd.includes('$' + r.edit)) {
          const n = parseInt(input?.value, 10);
          if (!Number.isFinite(n)) { input?.focus(); return; }
          cmd = cmd.replace('$' + r.edit, String(n));
        }
        this._send(cmd);
      });
      ctl.appendChild(x);
    }
    row.append(txt, ctl);
    return row;
  }
}
