// friends.js — friends, friend messages, block list and macros kept by the server
// Part of the client's glue (see main.js). Owns app.friends: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { WndMgr } from '../ui/wndmgr.js';
import { MacroWnd, MACRO_ICONS } from '../ui/macrownd.js';
import { FriendsWnd } from '../ui/friendswnd.js';
import { confirmDialog } from '../ui/confirm-dialog.js';
import { skillMeta, skillInfo, actionMeta, actionInfo } from '../gamedata.js';
import { MAX_MACROS, MacroList, MacroRunner, macroError, fromLocal, pendingLocal, markSent } from '../macros.js';

const BLOCK = 0, UNBLOCK = 1, BLOCKLIST = 2, ALL_ON = 3, ALL_OFF = 4;
// SystemMessageId of the block list, which has no packet of its own
const SM_LIST_HEADER = 613, SM_ADDED = 617, SM_REMOVED = 618, SM_LIST_END = 490, SM_TEXT = 1987;
const SM_BLOCKING_ALL = 961, SM_NOT_BLOCKING_ALL = 962;
const FRIEND_REMOVED = 3;
// a friend who reloads the page leaves and comes right back: say nothing
const OFFLINE_NOTICE_MS = 8000;
const MAX_MESSAGES = 100;

export function createFriends(app) {
  const friends = new Map();         // name -> { id, name, online }
  const messages = new Map();        // name -> [{ mine, text }]
  const leaving = new Map();         // name -> timer
  const macroList = new MacroList();
  let blocked = null;                // null until the server sends the list
  let listing = null;                // names being collected
  let blockAll = false;
  let skills = [];                   // castable: [{ id, name }]
  let skillsRevision = 0;

  const online = () => app.session.online;
  const send = (op, fields) => (online() ? app.world.net.send(op, fields) : false);
  const say = text => app.ui.chat?.addSystem(text);
  const sortedFriends = () => [...friends.values()]
    .sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name, 'pt-BR'));

  function refresh() {
    app.friends.wnd?.update({ friends: sortedFriends(), blocked, blockAll, messages: name => messages.get(name) || [] });
  }

  function remember(name, mine, text) {
    const list = messages.get(name) || [];
    list.push({ mine, text });
    if (list.length > MAX_MESSAGES) list.shift();
    messages.set(name, list);
    refresh();
  }

  function stayedOnline(name) {
    clearTimeout(leaving.get(name));
    leaving.delete(name);
  }

  function setFriend({ id, name, online: on }) {
    friends.set(name, { id, name, online: on });
    refresh();
  }

  function onStatus(msg) {
    const known = friends.get(msg.name);
    stayedOnline(msg.name);
    // logging in already comes with the server's own message
    if (!msg.online && known?.online) {
      leaving.set(msg.name, setTimeout(() => { leaving.delete(msg.name); say(`${msg.name} saiu do jogo.`); }, OFFLINE_NOTICE_MS));
    }
    setFriend(msg);
  }

  function onFriendSay(msg) {
    if (msg.failed) {
      remember(msg.from, false, '(mensagem não entregue)');
      return;
    }
    remember(msg.from, false, msg.text);
    app.ui.chat?.addFriend(msg.from, msg.text);
  }

  function onSysMsg({ id, params = [] }) {
    if (id === SM_LIST_HEADER) listing = [];
    else if (id === SM_TEXT && listing) {
      const entry = /^\d+\. (.+)$/.exec(params[0]);
      if (entry) listing.push(entry[1]);
      return;
    } else if (id === SM_LIST_END && listing) { blocked = listing; listing = null; }
    else if (id === SM_ADDED && blocked) blocked = [...blocked.filter(n => n !== params[0]), String(params[0])];
    else if (id === SM_REMOVED && blocked) blocked = blocked.filter(n => n !== params[0]);
    else if (id === SM_BLOCKING_ALL) blockAll = true;
    else if (id === SM_NOT_BLOCKING_ALL) blockAll = false;
    else return;
    refresh();
  }

  async function onSkillList({ skills: rows = [] }) {
    const revision = ++skillsRevision;
    const meta = await skillMeta();
    if (revision !== skillsRevision) return;
    skills = rows.filter(s => !s.passive && !s.disabled)
      .map(s => ({ id: s.id, name: skillInfo(meta, s.id, s.level).name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // -- macros ------------------------------------------------------------------

  function offerLocal() {
    app.ui.macroWnd?.setLocalCount(pendingLocal(localStorage, macroList.macros).length);
  }

  function sendLocal() {
    const local = pendingLocal(localStorage, macroList.macros);
    const room = MAX_MACROS - macroList.macros.length;
    const sent = [], refused = [];
    for (const entry of local) {
      const macro = fromLocal(entry, skills);
      const error = sent.length >= room ? 'Sem espaço no servidor.' : macroError(macro, macroList.macros);
      if (error) refused.push(`"${macro.name}": ${error}`);
      else if (send('macroSave', macro)) sent.push(entry.name);
    }
    markSent(localStorage, sent);
    for (const line of refused) say(`Macro não enviada — ${line}`);
  }

  function findByName(name) {
    const wanted = name.toLowerCase();
    if (wanted === '%self') return app.session.selfId;
    const member = /^%party(\d)$/.exec(wanted);
    if (member) return app.ui.partyWnd?.members?.filter(m => m.id !== app.session.selfId)[member[1] - 1]?.id;
    for (const [id, entity] of app.world.entities?.entities || []) if (entity.name?.toLowerCase() === wanted) return id;
    return null;
  }

  const STEPS = {
    skill: ({ id }) => app.combat.skillBar.castSkill(id),
    skillName: ({ name }) => {
      const skill = skills.find(s => s.name.toLowerCase() === name.toLowerCase());
      if (skill) app.combat.skillBar.castSkill(skill.id);
      else say(`Macro: habilidade "${name}" não encontrada.`);
    },
    action: ({ id }) => app.windowEvents.useAction(id),
    shortcut: ({ page, slot }) => app.ui.shortcutWnd?.trigger(page - 1, slot - 1),
    target: ({ name }) => {
      const id = findByName(name);
      if (id != null) send('target', { id });
    },
    text: ({ text }) => app.ui.chat.runLine(text),
  };
  app.friends.macros = () => macroList.macros;
  const runner = new MacroRunner(step => { if (online()) STEPS[step.kind](step); });

  function useMacro(id) {
    const macro = macroList.get(id);
    if (macro) runner.run(macro);
  }

  /** What a shortcut slot shows. */
  function macroInfo(id) {
    const macro = macroList.get(id);
    return macro && { name: macro.name, acronym: macro.acronym, icon: MACRO_ICONS[macro.icon] || MACRO_ICONS[0] };
  }

  async function droppedLine({ type, id }) {
    if (type === 'skill') {
      const skill = skills.find(s => s.id === id);
      return skill && `/useskill ${skill.name}`;
    }
    if (type !== 'action') return null;
    return /\((\/[^,)]*)[^)]*\)\s*$/.exec(actionInfo(await actionMeta(), id).desc || '')?.[1];
  }

  // -- windows -----------------------------------------------------------------

  const friendActions = {
    invite: name => send('friendInvite', { name }),
    inviteTarget: () => {
      const target = app.combat.combat.target;
      const entity = target && app.world.entities.getEntity(target.id);
      if (entity?.kind === 'player' && target.id !== app.session.selfId) send('friendInvite', { name: entity.name });
      else say('Selecione um jogador primeiro.');
    },
    remove: async name => {
      if (await confirmDialog({ title: 'Remover amigo', text: `Remover ${name} da lista de amigos?`, confirmLabel: 'Remover' }))
        send('friendDelete', { name });
    },
    say: (name, text) => { if (send('friendSay', { name, text })) remember(name, true, text); },
    block: name => send('block', { type: BLOCK, name }),
    unblock: name => send('block', { type: UNBLOCK, name }),
    blockAll: on => send('block', { type: on ? ALL_ON : ALL_OFF }),
    requestBlocked: () => send('block', { type: BLOCKLIST }),
  };

  function toggle() {
    const wnd = app.friends.wnd;
    if (!wnd) return;
    wnd.toggle();
    if (wnd.visible) refresh();
  }

  function reset() {
    runner.cancel();
    for (const timer of leaving.values()) clearTimeout(timer);
    leaving.clear();
    friends.clear();
    messages.clear();
    macroList.reset();
    blocked = listing = null;
    blockAll = false;
    app.friends.wnd?.closeAsk();
    app.ui.macroWnd?.closeEdit();
    app.ui.macroWnd?.setMacros([]);
    app.ui.macroWnd?.setLocalCount(0);
    refresh();
  }

  Object.assign(app.friends, { toggle, useMacro, macroInfo, wnd: null });

  // Called by boot after the skin is ready
  function mountWindows() {
    app.windowsMain.windows.mount('MacroWnd', MacroWnd, w => { app.ui.macroWnd = w; }, () => {
      const wnd = app.ui.macroWnd = new MacroWnd(document.body, {
        onRun: macro => useMacro(macro.id),
        onSave: macro => send('macroSave', macro),
        onDelete: async macro => {
          if (await confirmDialog({ title: 'Apagar macro', text: `Apagar a macro "${macro.name}"?`, confirmLabel: 'Apagar' }))
            send('macroDelete', { id: macro.id });
        },
        onShortcut: id => {
          if (!app.ui.naBarra?.({ type: 'macro', id })) say('Não há espaço na barra de atalhos.');
        },
        onSendLocal: sendLocal,
        skills: () => skills,
        onDropLine: droppedLine,
      });
      wnd.setMacros(macroList.macros);
      WndMgr.register('MacroListWnd', wnd, { handle: wnd.win.bar });
    });
    app.windowsMain.windows.mount('FriendsWnd', FriendsWnd, w => { app.friends.wnd = w; }, () => {
      app.friends.wnd = new FriendsWnd(document.body, friendActions);
      WndMgr.register('FriendsWnd', app.friends.wnd, { handle: app.friends.wnd.win.bar });
      refresh();
    });
    // a click on a friend's line in the chat answers it
    document.addEventListener('click', e => {
      const name = e.target.closest?.('.ar-friends-line')?.dataset.name;
      if (name) app.friends.wnd?.openChat(name);
    });
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      const handlers = {
        // a new world entry (or a lost connection) starts clean; the server sends everything again
        enterWorld: reset,
        close: reset,
        friendList: msg => {
          friends.clear();
          for (const f of msg.friends) friends.set(f.name, f);
          refresh();
        },
        friendUpdate: msg => {
          if (msg.action !== FRIEND_REMOVED) return setFriend(msg);
          stayedOnline(msg.name);
          friends.delete(msg.name);
          messages.delete(msg.name);
          if (app.friends.wnd?.peer === msg.name) app.friends.wnd.view = 'friends';
          refresh();
        },
        friendStatus: onStatus,
        friendSay: onFriendSay,
        friendAsk: msg => app.friends.wnd?.ask(msg.name, accept => send('friendAnswer', { accept })),
        sysMsg: onSysMsg,
        skillList: onSkillList,
        macroList: msg => {
          if (!macroList.apply(msg)) return;
          app.ui.macroWnd?.setMacros(macroList.macros);
          app.ui.shortcutWnd?.refreshItems();
          app.world.mobileControls?.syncSkillWheel();
          offerLocal();
        },
        die: msg => { if (msg.id === app.session.selfId) runner.cancel(); },
      };
      for (const [op, handler] of Object.entries(handlers)) app.world.net.on(op, handler);
    },
  };
}
