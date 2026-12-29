// clan-extra.js — alliance, wars, crests, titles, ranks and clan skills
// Part of the client's glue (see main.js). Owns app.clanExtra: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { confirmDialog } from '../ui/confirm-dialog.js';
import { crestUrl as decodeUrl, fromBase64 } from '../ui/crestdds.js';
import {
  setCrestLookup, setPlayerPlate, setSelfPlate, setPlayerTitle, setSelfTitle,
  forgetPlate, clearPlates, refreshPlates,
} from '../ui/clanplates.js';
import { makeClientWindow } from '../ui/kit-cliente.js';

const CREST_OPS = { clan: 'clanCrestRequest', ally: 'allyCrestRequest', large: 'largeCrestRequest' };

const emptyState = () => ({
  self: { id: 0, privileges: 0, noble: false, title: '', crestId: 0, allyCrestId: 0, largeCrestId: 0 },
  units: new Map(),        // pledgeType -> { name, leader, members }
  wars: [null, null],      // [declared by us, declared on us]; null = not asked yet
  warPage: 0,
  alliance: null,
  ranks: [],
  rank: null,              // grade open in the ranks tab
  rankPrivs: {},           // grade -> privileges
  sheet: null,             // { name, unit }
  memberInfo: null,
  memberPower: null,
  skills: [],
  drafts: {},              // typed but not sent yet, survives re-renders
});

export function createClanExtra(app) {
  let state = emptyState();
  let tab = 'members';
  let version = 0;
  const crests = new Map();   // "kind:id" -> data URL or null while asked
  let askWin = null;
  let askText = null;

  function changed() {
    version++;
    app.ui?.clanWnd?.refreshExtra?.();
  }

  function send(op, payload) {
    if (app.session.online) app.world.net.send(op, payload);
  }

  // asked once per crest id; the answer fills the cache
  function crestUrl(kind, id) {
    if (!id) return null;
    const key = `${kind}:${id}`;
    if (!crests.has(key) && app.session.online) {
      crests.set(key, null);
      app.world.net.send(CREST_OPS[kind], { id });
    }
    return crests.get(key) || null;
  }

  function gotCrest(kind, msg) {
    crests.set(`${kind}:${msg.id}`, msg.data ? decodeUrl(fromBase64(msg.data), kind) : null);
    refreshPlates();
    changed();
  }

  function askWars(page = state.warPage) {
    state.warPage = page;
    send('warList', { tab: 0, page: 0 });
    send('warList', { tab: 1, page });
  }

  function selectTab(id, clan) {
    tab = id;
    state.sheet = null;
    if (id === 'wars') askWars(0);
    if (id === 'ally' && clan?.allyId) send('allyInfo');
    if (id === 'ranks') send('clanRankList');
    changed();
  }

  function openSheet(name, unit = 0) {
    state.sheet = { name, unit };
    state.memberInfo = null;
    state.memberPower = null;
    send('clanMemberInfo', { name, unit });
    send('clanMemberPower', { name, unit });
    changed();
  }

  function openRank(rank) {
    state.rank = state.rank === rank ? null : rank;
    delete state.drafts.privs;
    if (state.rank) send('clanRankView', { rank });
    changed();
  }

  function reset() {
    state = emptyState();
    tab = 'members';
    crests.clear();
    clearPlates();
    askWin?.hide();
    changed();
  }

  function ensureAsk() {
    if (askWin) return;
    askWin = makeClientWindow({ title: 'Aliança', width: 280, id: 'l2-allyask', closable: false });
    askWin.root.classList.add('ar-clan-extra', 'ar-clan-extra-ask');
    askText = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'ar-clan-extra-row';
    for (const [label, accept] of [['Aceitar', 1], ['Recusar', 0]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ar-clan-extra-btn';
      b.textContent = label;
      b.addEventListener('click', () => { askWin.hide(); send('allyAnswer', { accept }); });
      row.appendChild(b);
    }
    askWin.body.append(askText, row);
    document.body.appendChild(askWin.root);
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    ensureAsk();
  }

  function start() {
    const on = (op, fn) => app.world.net.on(op, fn);
    setCrestLookup(crestUrl);

    on('enterWorld', reset);
    on('close', reset);
    on('clanInfo', (msg) => {
      if (msg.id) return changed();
      // left the clan (or it is being resent): forget everything that belonged to it
      const { self } = state;
      state = emptyState();
      state.self = self;
      changed();
    });
    on('charSheet', (msg) => {
      state.self = {
        id: msg.id, privileges: msg.clanPrivileges || 0, noble: !!msg.noble, title: msg.title || '',
        crestId: msg.crestId || 0, allyCrestId: msg.allyCrestId || 0, largeCrestId: msg.largeCrestId || 0,
      };
      setSelfPlate(state.self);
    });
    on('addPlayer', (msg) => setPlayerPlate(msg.id, msg));
    on('remove', (msg) => forgetPlate(msg.id));
    on('titleUpdate', (msg) => {
      if (msg.id === state.self.id) { state.self.title = msg.title; setSelfTitle(msg.title); }
      else setPlayerTitle(msg.id, msg.title);
      changed();
    });
    on('clanCrest', (msg) => gotCrest('clan', msg));
    on('allyCrest', (msg) => gotCrest('ally', msg));
    on('largeCrest', (msg) => gotCrest('large', msg));

    on('clanUnit', (msg) => {
      state.units.set(msg.id, { name: msg.name, leader: msg.leader, members: msg.members });
      changed();
    });
    on('clanUnitCreated', (msg) => {
      state.units.set(msg.id, { name: msg.name, leader: msg.leader, members: state.units.get(msg.id)?.members || [] });
      changed();
    });
    on('clanUnitMember', (msg) => {
      const unit = state.units.get(msg.unit);
      if (!unit) return;
      unit.members = [...unit.members.filter(m => m.name !== msg.member.name), msg.member];
      changed();
    });
    on('clanUnitMemberDelete', (msg) => {
      for (const unit of state.units.values()) unit.members = unit.members.filter(m => m.name !== msg.name);
      changed();
    });

    on('clanWars', (msg) => { state.wars[msg.tab] = msg.names; changed(); });
    on('allianceInfo', (msg) => { state.alliance = msg; changed(); });
    on('clanRanks', (msg) => { state.ranks = msg.ranks; changed(); });
    on('clanRankPrivs', (msg) => { state.rankPrivs[msg.rank] = msg.privs; changed(); });
    on('clanMemberPower', (msg) => { state.memberPower = msg; changed(); });
    on('clanMemberInfo', (msg) => { state.memberInfo = msg; changed(); });
    on('clanSkills', (msg) => { state.skills = msg.skills; changed(); });
    on('clanSkillAdd', (msg) => {
      state.skills = [...state.skills.filter(s => s.id !== msg.id), { id: msg.id, level: msg.level }];
      changed();
    });
    on('allyAsk', (msg) => {
      ensureAsk();
      askText.textContent = `${msg.from || '?'} convida seu clã para a aliança ${msg.allyName || ''}.`;
      askWin.place({ left: Math.max(8, window.innerWidth / 2 - 140), top: Math.min(160, window.innerHeight / 3) });
      askWin.show();
    });
  }

  // app.clanExtra is the object main.js made; descriptors keep the getters live
  const api = app.clanExtra || {};
  Object.defineProperties(api, Object.getOwnPropertyDescriptors({
    send, selectTab, openSheet, openRank, askWars, crestUrl, changed,
    closeSheet() { state.sheet = null; changed(); },
    confirm: (text, title = 'Clã') => confirmDialog({ title, text }),
    get state() { return state; },
    get tab() { return tab; },
    get version() { return version; },
  }));

  return {
    mountWindows,
    start,
    api,
  };
}
