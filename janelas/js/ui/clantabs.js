// Abas extras da janela de Clã (guerras, aliança, cargos, unidades,
// habilidades, brasão) e a ficha do membro. A mesma montagem serve à ClanWnd e
// à página Clã do celular; o estado é de app/clan-extra.js (`ex`), os dados do
// clã são da ClanWnd (`wnd`).

import { skillMeta, skillInfo } from '../gamedata.js';
import { CRESTS, crestFromFile, crestUrl as previewUrl, toBase64 } from './crestdds.js';

// PrivilegeType.java (bit, texto), em três grupos
const PRIVILEGES = [
  ['Clã', [[2, 'Convidar membros'], [4, 'Dar títulos'], [8, 'Ver o armazém do clã'], [16, 'Gerenciar cargos'],
    [32, 'Guerra de clãs'], [64, 'Expulsar membros'], [128, 'Editar brasão'], [256, 'Nomear padrinhos'],
    [512, 'Evoluir o clã']]],
  ['Sede do clã', [[1024, 'Entrar e sair'], [2048, 'Usar funções'], [4096, 'Leilões'], [8192, 'Expulsar visitantes'],
    [16384, 'Configurar funções']]],
  ['Castelo', [[32768, 'Entrar e sair'], [65536, 'Administrar o feudo'], [131072, 'Gerenciar cercos'],
    [262144, 'Usar funções'], [524288, 'Expulsar visitantes'], [1048576, 'Definir impostos'],
    [2097152, 'Contratar mercenários'], [4194304, 'Configurar funções']]],
];
const PRIV = { invite: 2, titles: 4, ranks: 16, war: 32, dismiss: 64, crest: 128, apprentice: 256 };

const UNIT_NAMES = {
  '-1': 'Academia', 0: 'Clã principal', 100: 'Guarda Real 1', 200: 'Guarda Real 2',
  1001: 'Cavaleiros 1', 1002: 'Cavaleiros 2', 2001: 'Cavaleiros 3', 2002: 'Cavaleiros 4',
};

const CLAN_TABS = [['members', 'Membros'], ['wars', 'Guerras'], ['ally', 'Aliança'],
  ['ranks', 'Cargos'], ['units', 'Unidades'], ['skills', 'Habilidades'], ['crest', 'Brasão']];

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = `ar-clan-extra-${cls}`;
  if (text != null) e.textContent = text;
  return e;
}

function button(parent, label, onClick, { enabled = true, danger = false } = {}) {
  const b = el('button', 'btn', label);
  b.type = 'button';
  if (danger) b.classList.add('ar-clan-extra-btn-danger');
  b.disabled = !enabled;
  b.addEventListener('click', onClick);
  parent.appendChild(b);
  return b;
}

function row(parent, cls = 'row') {
  const r = el('div', cls);
  parent.appendChild(r);
  return r;
}

const note = (parent, text) => parent.appendChild(el('div', 'note', text));
const heading = (parent, text) => parent.appendChild(el('div', 'head', text));

/** Text field whose content survives re-renders (ex.state.drafts). */
function input(parent, ex, key, placeholder, initial = '') {
  const i = el('input', 'input');
  i.type = 'text';
  i.maxLength = 16;
  i.placeholder = placeholder;
  i.dataset.key = key;
  i.value = ex.state.drafts[key] ?? initial;
  i.addEventListener('input', () => { ex.state.drafts[key] = i.value; });
  parent.appendChild(i);
  return i;
}

function select(parent, options, current, onChange) {
  const s = el('select', 'input');
  for (const [value, label] of options) {
    const o = document.createElement('option');
    o.value = String(value);
    o.textContent = label;
    s.appendChild(o);
  }
  s.value = String(current);
  s.addEventListener('change', () => onChange(s.value));
  parent.appendChild(s);
  return s;
}

export const isLeader = wnd => !!wnd.clan && wnd.clan.leaderName === wnd.getSelfName();
export const can = (ex, wnd, bit) => isLeader(wnd) || !!(ex.state.self.privileges & bit);
const isAllyLeader = wnd => isLeader(wnd) && !!wnd.clan.allyId && wnd.clan.allyId === wnd.clan.id;

/** Every member of the clan, main body and units, with its pledge type. */
export function allMembers(ex, wnd) {
  const list = wnd.members.map(m => ({ ...m, unit: 0 }));
  for (const [unit, data] of ex.state.units) for (const m of data.members) list.push({ ...m, unit });
  return list;
}

export function renderTabs(host, ex, wnd) {
  host.replaceChildren();
  for (const [id, label] of CLAN_TABS) {
    const b = button(host, label, () => ex.selectTab(id, wnd.clan));
    b.className = `ar-clan-extra-tab${ex.tab === id ? ' ar-clan-extra-tab-on' : ''}`;
  }
}

/** "Meu título": everyone changes their own. */
export function renderOwnTitle(host, ex, wnd) {
  host.replaceChildren();
  const { self, drafts } = ex.state;
  const r = row(host);
  const field = input(r, ex, 'myTitle', 'Meu título (sem acento)', self.title);
  button(r, 'Usar título', () => {
    ex.send('clanTitle', { name: wnd.getSelfName(), title: field.value.trim() });
    delete drafts.myTitle;
  });
}

function renderWars(host, ex, wnd) {
  const allowed = can(ex, wnd, PRIV.war);
  const declare = (clan) => ex.send('warDeclare', { clan });
  const refresh = () => ex.askWars();
  if (allowed) {
    const r = row(host);
    const field = input(r, ex, 'warName', 'Nome do clã');
    button(r, 'Declarar guerra', async () => {
      const clan = field.value.trim();
      if (!clan || !await ex.confirm(`Declarar guerra ao clã ${clan}?`)) return;
      delete ex.state.drafts.warName;
      declare(clan);
      refresh();
    });
  } else note(host, 'Seu cargo não permite declarar ou encerrar guerras.');

  const [ours, theirs] = ex.state.wars;
  heading(host, 'Guerras que declaramos');
  if (!ours?.length) note(host, ours ? 'Nenhuma.' : 'Carregando…');
  for (const clan of ours || []) {
    const item = row(host, 'item');
    item.appendChild(el('b', null, clan));
    const act = (label, op, question, enabled = true) => button(item, label, async () => {
      if (!await ex.confirm(question)) return;
      ex.send(op, { clan });
      refresh();
    }, { enabled, danger: true });
    act('Encerrar', 'warStop', `Encerrar a guerra contra ${clan}?`, allowed);
    act('Render o clã', 'warSurrender', `Render o clã a ${clan}? Você sofre a penalidade de morte.`, allowed);
    act('Render-me', 'warSurrenderSelf', `Render-se sozinho a ${clan}? Você sofre a penalidade de morte.`);
  }

  heading(host, 'Clãs que declararam contra nós');
  if (!theirs?.length) note(host, theirs ? 'Nenhum.' : 'Carregando…');
  for (const clan of theirs || []) {
    const item = row(host, 'item');
    item.appendChild(el('b', null, clan));
    button(item, 'Declarar de volta', () => { declare(clan); refresh(); },
      { enabled: allowed && !ours?.includes(clan) });
  }
  const nav = row(host);
  if (ex.state.warPage > 0) button(nav, 'Anteriores', () => ex.askWars(ex.state.warPage - 1));
  if (theirs?.length >= 13) button(nav, 'Mais', () => ex.askWars(ex.state.warPage + 1));
  button(nav, 'Atualizar', refresh);
}

function renderAlly(host, ex, wnd) {
  const { clan } = wnd;
  if (!clan.allyId) {
    note(host, 'O clã não tem aliança. O líder cria uma falando com o Mestre de Vila, ou aceita o convite de outro líder.');
    return;
  }
  const data = ex.state.alliance;
  heading(host, data?.name || clan.allyName || 'Aliança');
  if (data) {
    note(host, `Líder: ${data.leader} (${data.leaderClan}). Online: ${data.online} de ${data.total}.`);
    for (const c of data.clans) {
      const item = row(host, 'item');
      item.appendChild(el('b', null, c.name));
      item.appendChild(el('span', 'dim', `Nível ${c.level} · ${c.leader} · ${c.online}/${c.total}`));
      if (isAllyLeader(wnd) && c.name !== clan.name) {
        button(item, 'Expulsar', async () => {
          if (!await ex.confirm(`Expulsar o clã ${c.name} da aliança?`, 'Aliança')) return;
          ex.send('allyKick', { clan: c.name });
          ex.send('allyInfo');
        }, { danger: true });
      }
    }
  } else note(host, 'Carregando…');
  const r = row(host);
  button(r, 'Atualizar', () => ex.send('allyInfo'));
  if (isAllyLeader(wnd)) {
    const target = wnd.getTarget();
    const ok = target?.kind === 'player' && target.name !== wnd.getSelfName();
    button(r, ok ? `Convidar ${target.name}` : 'Convidar alvo',
      () => ex.send('allyInvite', { name: target.name }), { enabled: ok });
    button(r, 'Dissolver aliança', async () => {
      if (await ex.confirm('Dissolver a aliança?', 'Aliança')) ex.send('allyDissolve');
    }, { danger: true });
    note(host, 'Para convidar, mire o líder do outro clã.');
  } else if (isLeader(wnd)) {
    button(r, 'Sair da aliança', async () => {
      if (await ex.confirm('Sair da aliança?', 'Aliança')) ex.send('allyLeave');
    }, { danger: true });
  }
}

function privilegeList(host, privs, onToggle) {
  for (const [group, bits] of PRIVILEGES) {
    heading(host, group);
    const grid = row(host, 'privs');
    for (const [bit, label] of bits) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !!(privs & bit);
      box.disabled = !onToggle;
      box.addEventListener('change', () => onToggle(bit, box.checked));
      const l = el('label', 'check');
      l.append(box, el('span', null, label));
      grid.appendChild(l);
    }
  }
}

function renderRanks(host, ex, wnd) {
  const { ranks, rank, rankPrivs, drafts } = ex.state;
  if (!ranks.length) { note(host, 'Carregando…'); return; }
  for (const { grade, count } of ranks) {
    const item = row(host, 'item');
    item.appendChild(el('b', null, `Grau ${grade}`));
    item.appendChild(el('span', 'dim', `${count} membro${count === 1 ? '' : 's'}`));
    button(item, rank === grade ? 'Fechar' : 'Poderes', () => ex.openRank(grade));
    if (rank !== grade) continue;
    if (rankPrivs[grade] == null) { note(host, 'Carregando…'); continue; }
    const current = drafts.privs ?? rankPrivs[grade];
    const editable = isLeader(wnd);
    privilegeList(host, current, editable && ((bit, on) => {
      drafts.privs = on ? (drafts.privs ?? current) | bit : (drafts.privs ?? current) & ~bit;
    }));
    if (!editable) { note(host, 'Só o líder altera os poderes.'); continue; }
    button(host, 'Salvar poderes', () => {
      ex.send('clanRankSet', { rank: grade, privs: drafts.privs ?? rankPrivs[grade] });
      delete drafts.privs;
      ex.send('clanRankView', { rank: grade });
    });
  }
}

function renderUnits(host, ex, wnd) {
  const { units } = ex.state;
  if (!units.size) note(host, 'O clã não tem academia nem unidades. Elas são criadas no Mestre de Vila.');
  const target = wnd.getTarget();
  const targetOk = target?.kind === 'player' && target.name !== wnd.getSelfName() && can(ex, wnd, PRIV.invite);
  for (const [unit, data] of [...units].sort((a, b) => a[0] - b[0])) {
    heading(host, `${UNIT_NAMES[unit] || 'Unidade'}: ${data.name}`);
    if (unit !== -1) note(host, `Capitão: ${data.leader || 'sem capitão'}`);
    for (const m of data.members) {
      const item = row(host, 'item');
      item.appendChild(el('b', null, m.name));
      item.appendChild(el('span', 'dim', `Nível ${m.level} · ${wnd._className(m.classId)}${m.online ? ' · online' : ''}`));
      button(item, 'Ficha', () => ex.openSheet(m.name, unit));
    }
    if (!data.members.length) note(host, 'Sem membros.');
    button(host, targetOk ? `Convidar ${target.name}` : 'Convidar alvo',
      () => ex.send('clanInvite', { name: target.name, pledgeType: unit }), { enabled: targetOk });
  }
  button(host, 'Atualizar', () => ex.send('clanRefresh'));
}

let skillNames = null;

function renderSkills(host, ex) {
  const { skills } = ex.state;
  if (!skills.length) { note(host, 'O clã ainda não tem habilidades.'); return; }
  if (!skillNames) skillMeta().then((meta) => { skillNames = meta; if (meta) ex.changed(); });
  for (const s of skills) {
    const info = skillInfo(skillNames, s.id, s.level);
    const item = row(host, 'skill');
    const icon = el('img', 'icon');
    icon.alt = '';
    if (info?.icon) icon.src = info.icon;
    const text = el('div', 'skill-text');
    text.append(el('b', null, `${info?.name || `Habilidade ${s.id}`} · nível ${s.level}`),
      el('span', 'dim', info?.desc || ''));
    item.append(icon, text);
  }
}

const CREST_ROWS = [
  { kind: 'clan', label: 'Brasão do clã', set: 'clanCrestSet', own: s => s.crestId },
  { kind: 'large', label: 'Brasão grande', set: 'largeCrestSet', own: s => s.largeCrestId },
  { kind: 'ally', label: 'Brasão da aliança', set: 'allyCrestSet', own: s => s.allyCrestId },
];

function renderCrests(host, ex, wnd) {
  const { drafts, self } = ex.state;
  for (const { kind, label, set, own } of CREST_ROWS) {
    if (kind === 'ally' && !wnd.clan.allyId) continue;
    const allowed = kind === 'ally' ? isAllyLeader(wnd) : can(ex, wnd, PRIV.crest) && wnd.clan.level >= 3;
    const [w, h] = CRESTS[kind].view;
    heading(host, `${label} (${w}×${h})`);
    const r = row(host);
    const current = ex.crestUrl(kind, own(self));
    if (current) {
      const img = el('img', 'crest');
      img.src = current;
      img.alt = label;
      r.appendChild(img);
    } else r.appendChild(el('span', 'dim', 'Sem brasão'));
    if (!allowed) {
      note(host, kind === 'ally' ? 'Só o líder da aliança altera.' : 'Exige clã nível 3 e permissão de editar brasão.');
      continue;
    }
    const file = el('input', 'file');
    file.type = 'file';
    file.accept = 'image/*';
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      try {
        const bytes = await crestFromFile(file.files[0], kind);
        drafts[set] = { data: toBase64(bytes), url: previewUrl(bytes, kind) };
      } catch {
        drafts[set] = { error: true };
      }
      ex.changed();
    });
    host.appendChild(file);
    const draft = drafts[set];
    const actions = row(host);
    if (draft?.url) {
      const img = el('img', 'crest');
      img.src = draft.url;
      img.alt = 'Prévia';
      actions.appendChild(img);
      button(actions, 'Enviar', () => { ex.send(set, { data: draft.data }); delete drafts[set]; ex.changed(); });
    }
    if (draft?.error) note(host, 'Não foi possível ler essa imagem.');
    button(actions, 'Remover', async () => {
      if (await ex.confirm(`Remover o ${label.toLowerCase()}?`)) ex.send(set, { data: '' });
    }, { enabled: !!own(self), danger: true });
  }
}

function renderSheet(host, ex, wnd) {
  const { sheet, memberInfo, memberPower } = ex.state;
  button(host, 'Voltar', () => ex.closeSheet());
  const info = memberInfo?.name === sheet.name ? memberInfo : null;
  heading(host, sheet.name);
  if (!info) { note(host, 'Carregando…'); return; }
  note(host, `Unidade: ${info.unitName} (${UNIT_NAMES[info.unit] || info.unit})`);
  note(host, `Título: ${info.title || 'sem título'}`);
  note(host, `Grau: ${info.grade}`);
  note(host, `${info.unit === -1 ? 'Padrinho' : 'Aprendiz ou padrinho'}: ${info.sponsor || 'nenhum'}`);
  const again = () => ex.openSheet(sheet.name, info.unit);

  if (can(ex, wnd, PRIV.titles)) {
    const r = row(host);
    const field = input(r, ex, `title:${sheet.name}`, 'Novo título (sem acento)', info.title);
    button(r, 'Dar título', () => {
      ex.send('clanTitle', { name: sheet.name, title: field.value.trim() });
      delete ex.state.drafts[`title:${sheet.name}`];
      again();
    });
  }
  if (can(ex, wnd, PRIV.ranks) && info.unit !== -1) {
    const r = row(host);
    r.appendChild(el('span', 'dim', 'Mudar grau'));
    select(r, [1, 2, 3, 4, 5, 6, 7, 8, 9].map(g => [g, `Grau ${g}`]), info.grade, (grade) => {
      ex.send('clanMemberGrade', { name: sheet.name, grade: Number(grade) });
      again();
    });
  }

  const others = allMembers(ex, wnd).filter(m => m.name !== sheet.name && m.name !== wnd.clan.leaderName);
  if (can(ex, wnd, PRIV.apprentice)) {
    if (info.sponsor) {
      button(host, 'Desfazer apadrinhamento', () => {
        ex.send('clanApprentice', { set: 0, member: sheet.name, target: info.sponsor });
        again();
      }, { danger: true });
    } else {
      // um lado é sempre da academia
      const partners = others.filter(m => (info.unit === -1 ? m.unit !== -1 : m.unit === -1));
      if (partners.length) {
        const r = row(host);
        const s = select(r, partners.map(m => [m.name, m.name]), partners[0].name, () => {});
        button(r, info.unit === -1 ? 'Dar padrinho' : 'Dar aprendiz', () => {
          ex.send('clanApprentice', { set: 1, member: sheet.name, target: s.value });
          again();
        });
      }
    }
  }
  // o servidor só troca dois membros de lugar, nunca move um sozinho
  const swaps = others.filter(m => m.unit !== info.unit);
  if (can(ex, wnd, PRIV.ranks) && sheet.name !== wnd.clan.leaderName && swaps.length) {
    const r = row(host);
    const s = select(r, swaps.map(m => [m.name, `${m.name} (${UNIT_NAMES[m.unit]})`]), swaps[0].name, () => {});
    button(r, 'Trocar de unidade', () => {
      const other = swaps.find(m => m.name === s.value);
      ex.send('clanSwapUnit', { member: sheet.name, unit: other.unit, other: other.name });
      ex.closeSheet();
    });
  }
  if (memberPower?.name === sheet.name) {
    heading(host, 'Poderes do grau');
    const has = PRIVILEGES.flatMap(([, bits]) => bits).filter(([bit]) => memberPower.privs & bit);
    note(host, has.length ? has.map(([, label]) => label).join(', ') : 'Nenhum.');
  }
}

const PANES = { wars: renderWars, ally: renderAlly, ranks: renderRanks, units: renderUnits, skills: renderSkills, crest: renderCrests };

/** Content of the open tab (or of the member sheet). Nothing for the member list. */
export function renderPane(host, ex, wnd) {
  // a server update must not steal the field being typed in
  const active = document.activeElement;
  const focused = active && host.contains?.(active) ? active.dataset.key : null;
  host.replaceChildren();
  if (!wnd.clan) return;
  if (ex.state.sheet) renderSheet(host, ex, wnd);
  else PANES[ex.tab]?.(host, ex, wnd);
  if (focused) host.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}
