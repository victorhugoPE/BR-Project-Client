// stadium.js — observer, olympiad, heroes, seven signs, race, bosses and cursed weapons
// Part of the client's glue (see main.js). Owns app.stadium: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import * as THREE from 'three';
import { l2ToThree } from '../coords.js';
import { itemMeta, itemInfo, skillMeta, skillInfo } from '../gamedata.js';
import { WndMgr } from '../ui/wndmgr.js';
import { setMarker } from '../ui/map-marker.js';
import { loadClassNames } from '../ui/cs-common.js';
import { RaidBossInfoWnd } from '../ui/raidbossinfownd.js';
import { SevenSignsWnd } from '../ui/sevensignswnd.js';
import { HeroTowerWnd } from '../ui/herotowerwnd.js';
import { ObserverBarHUD, OlympiadPanel, RaceCardPanel } from '../ui/stadiumhud.js';

export const PAN_LIMIT_M = 40;       // the streamed ground around the watched spot
const PAN_SPEED_M = 18;
export const LEAVE_TIMEOUT_MS = 5000;
// /ui/classnames.json stops at 88; the olympiad and the heroes are third classes (ClassId.java order)
const THIRD_CLASSES = ['Duelist', 'Dreadnought', 'Phoenix Knight', 'Hell Knight', 'Sagittarius', 'Adventurer', 'Archmage', 'Soultaker',
  'Arcana Lord', 'Cardinal', 'Hierophant', "Eva's Templar", 'Sword Muse', 'Wind Rider', 'Moonlight Sentinel', 'Mystic Muse',
  'Elemental Master', "Eva's Saint", 'Shillien Templar', 'Spectral Dancer', 'Ghost Hunter', 'Ghost Sentinel', 'Storm Screamer',
  'Spectral Master', 'Shillien Saint', 'Titan', 'Grand Khavatari', 'Dominator', 'Doom Cryer', 'Fortune Seeker', 'Maestro'];
const RACE_STEP_MS = 1000;           // the server's race lasts about 20 to 30 s
const RACE_LINGER_MS = 20000;
const RACE_BETTING = -1, RACE_START = 15322;
// what a watcher may not do; the camera, chat, windows and leaving keep working
export const BLOCKED = new Set(['moveTo', 'validatePosition', 'boardVehicle', 'leaveVehicle', 'moveInVehicle', 'stopInVehicle',
  'target', 'action', 'attack', 'cancelTarget', 'useSkill', 'useItem', 'autoShot', 'talk', 'changeWait', 'petAction',
  'petPickup', 'tradeRequest', 'partyInvite', 'duelStart']);

/** Lane order at the finish, the way DerbyTrackManager picks: longest total, later lane on a tie. */
export function raceOrder(runners) {
  const totals = runners.map(r => r.speeds.reduce((a, b) => a + b, 0));
  return totals.map((_, i) => i).sort((a, b) => totals[b] - totals[a] || b - a);
}

export function createStadium(app) {
  let bar, oly, race;
  let kind = null;                   // 'tower' | 'olympiad' while watching
  let olyMode = 0;                   // ExOlympiadMode: 0 none, 1/2 fighting, 3 watching
  let leaveTimer = 0, raceTimer = 0, raceRun = 0;
  let classNames = {}, skills = null, heroes = null, cursedIds = [], cursedAt = [];
  const offset = new THREE.Vector3(), focus = new THREE.Vector3(), dest = new THREE.Vector3();
  const fighters = new Map();        // side -> ExOlympiadUserInfo
  const buffs = new Map();           // objectId -> effects
  Object.assign(app.stadium, { observing: false, cameraFocus });

  const nameOfClass = id => THIRD_CLASSES[id - 88] || classNames[id] || `Classe ${id}`;
  const online = () => app.session.online;
  const send = (op, fields) => { if (online()) app.world.net.send(op, fields); };
  const body = () => app.world.character?.group;

  function filter(op, fields) {
    if (op === 'moveTo' && body()) {   // a tap on the ground moves the camera instead
      offset.copy(l2ToThree(fields.x, fields.y, fields.z, dest)).sub(body().position).setY(0).clampLength(0, PAN_LIMIT_M);
    }
    // another arena: the old fighters go now, the server sends the new ones
    if (op === 'bypass' && String(fields.command).startsWith('arenachange')) clearFighters();
    return !BLOCKED.has(op);
  }

  function enter(next) {
    clearTimeout(leaveTimer);
    offset.set(0, 0, 0);
    kind = next;
    app.stadium.observing = true;
    app.world.net.filter = filter;
    if (body()) body().visible = false;
    bar.show(kind);
  }

  function restore() {
    clearTimeout(leaveTimer);
    if (!app.stadium.observing) return;
    kind = null;
    app.stadium.observing = false;
    app.world.net.filter = null;
    if (body()) body().visible = true;
    bar.hide();
  }

  function leave() {
    send(kind === 'olympiad' ? 'olyObserverEnd' : 'observerReturn');
    app.stadium.aoParar?.();
    clearTimeout(leaveTimer);
    // a server that no longer counts us as watching answers nothing
    leaveTimer = setTimeout(restore, LEAVE_TIMEOUT_MS);
  }

  /** Camera target while watching (frame.js), or null to follow the character. */
  function cameraFocus(dt) {
    if (!app.stadium.observing || !body()) return null;
    if (app.world.character.dead) { restore(); return null; }
    body().visible = false;            // a reloaded model comes back visible
    const dir = app.input.wasdDir();
    if (dir) offset.addScaledVector(dir, PAN_SPEED_M * dt).setY(0).clampLength(0, PAN_LIMIT_M);
    focus.copy(body().position).add(offset);
    const ground = app.world.terrain?.heightAtWorld(focus.x, focus.z, focus.y);
    if (ground != null && ground > focus.y) focus.y = ground;
    return focus;
  }

  function renderFighters() {
    const list = olyMode ? [...fighters.values()].filter(f => f.id !== app.session.selfId).sort((a, b) => a.side - b.side) : [];
    oly.render(list.map(f => ({
      ...f,
      className: nameOfClass(f.classId),
      buffs: (buffs.get(f.id) || []).map(e => skillInfo(skills, e.skillId, e.level)),
    })));
  }

  function clearFighters() {
    fighters.clear();
    buffs.clear();
    renderFighters();
  }

  function stopRace() {
    raceRun++;
    clearTimeout(raceTimer);
    race.hide();
  }

  async function onRace(msg) {
    const running = msg.code1 === 0 && msg.code2 === RACE_START;
    if (!running && msg.code1 !== RACE_BETTING) return;   // mid-race repeat: the card is already moving
    clearTimeout(raceTimer);
    const token = ++raceRun;
    const names = await app.connection.npcNames();
    if (token !== raceRun) return;
    const nameOf = r => { const row = names?.[r.npcId]; return (Array.isArray(row) ? row[0] : row) || `Corredor ${r.npcId}`; };
    const list = msg.runners.map(nameOf);
    race.show(running ? 'Corrida em andamento' : 'Próxima corrida', list);
    if (!running) return;
    const totals = msg.runners.map(r => r.speeds.reduce((a, b) => a + b, 0));
    const longest = Math.max(...totals), steps = msg.runners[0]?.speeds.length ?? 0;
    let step = 0;
    const tick = () => {
      step++;
      race.progress(msg.runners.map(r => r.speeds.slice(0, step).reduce((a, b) => a + b, 0) / longest));
      if (step < steps) { raceTimer = setTimeout(tick, RACE_STEP_MS); return; }
      const [first, second] = raceOrder(msg.runners);
      race.finish(`1º: ${first + 1}. ${list[first]} · 2º: ${second + 1}. ${list[second]}`);
      raceTimer = setTimeout(stopRace, RACE_LINGER_MS);
    };
    raceTimer = setTimeout(tick, RACE_STEP_MS);
  }

  function renderHeroes() {
    app.ui.heroTowerWnd?.render(heroes?.map(h => ({ ...h, className: nameOfClass(h.classId) })) ?? null,
      app.session.selfName);
  }

  async function renderCursed() {
    const meta = await itemMeta();
    app.ui.raidBossInfoWnd?.renderCursed(cursedIds.map(id => ({ ...itemInfo(meta, id), at: cursedAt.find(w => w.id === id) ?? null })));
  }

  function reset() {
    restore();
    olyMode = 0;
    heroes = null;
    clearFighters();
    stopRace();
    renderHeroes();
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    const mount = (name, Cls, key, options) => app.windowsMain.windows.mount(name, Cls, w => { app.ui[key] = w; }, () => {
      const wnd = app.ui[key] = new Cls(document.body, options);
      wnd.win.place({ left: Math.max(8, (window.innerWidth - wnd.win.width) / 2), top: 8 });
      WndMgr.register(name, wnd, { handle: wnd.win.bar });
    });
    mount('RaidBossInfoWnd', RaidBossInfoWnd, 'raidBossInfoWnd', {
      onRequest: tab => {
        if (tab === 'boss') { send('bossRecord'); return; }
        send('cursedList');
        send('cursedLoc');
      },
      onMark: w => {
        setMarker({ x: w.at.x, y: w.at.y, name: w.name });
        app.ui.raidBossInfoWnd.hide();
        app.ui.minimapWnd?.show();
      },
    });
    mount('SevenSignsWnd', SevenSignsWnd, 'sevenSignsWnd', {
      onRequest: page => { send('ssqStatus', { page }); if (page === 4) app.ui.sevenSignsWnd.noPrediction(); },
    });
    mount('HeroTowerWnd', HeroTowerWnd, 'heroTowerWnd', { onWords: text => send('heroWords', { text }) });
    bar = new ObserverBarHUD(document.body, { onLeave: leave, onArenas: () => send('olyMatchList') });
    oly = new OlympiadPanel(document.body);
    race = new RaceCardPanel(document.body, { onClose: stopRace });
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      const net = app.world.net;
      loadClassNames().then(names => { classNames = names; });
      net.on('observerStart', () => enter('tower'));
      net.on('observerEnd', restore);
      net.on('olyMode', ({ mode }) => {
        olyMode = mode;
        if (mode === 3) enter('olympiad');
        else restore();
        if (!mode) clearFighters(); else renderFighters();
        skillMeta().then(meta => { skills = meta; renderFighters(); });
      });
      net.on('olyUser', msg => { fighters.set(msg.side, msg); renderFighters(); });
      net.on('olyBuffs', msg => { buffs.set(msg.id, msg.effects); renderFighters(); });
      net.on('olyEnd', clearFighters);
      net.on('enterWorld', reset);
      net.on('disconnect', reset);
      net.on('close', reset);
      net.on('heroList', msg => {
        heroes = msg.heroes;
        renderHeroes();
        app.ui.heroTowerWnd?.show();
      });
      net.on('ssqStatus', msg => {
        const wnd = app.ui.sevenSignsWnd;
        if (!wnd) return;
        wnd.render(msg);
        if (msg.page === 1) wnd.present();
      });
      net.on('monRace', onRace);
      net.on('bossRecord', async msg => {
        const names = await app.connection.npcNames();
        app.ui.raidBossInfoWnd?.renderBosses({ ...msg, bosses: msg.bosses.map(b => {
          const row = names?.[b.npcId];
          return { name: (Array.isArray(row) ? row[0] : row) || `Chefe ${b.npcId}`, points: b.points };
        }) });
      });
      net.on('cursedList', msg => { cursedIds = msg.ids; cursedAt = []; renderCursed(); });
      net.on('cursedLoc', msg => { cursedAt = msg.weapons; renderCursed(); });
    },
  };
}
