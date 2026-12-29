// player-state.js — penalties, charges, short buff, sit, drop, unequip and other states of players and objects
// Part of the client's glue (see main.js). Owns app.playerState: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import * as THREE from 'three';
import { l2ToThree, threeToL2 } from '../coords.js';
import { skillMeta, skillInfo, itemMeta, itemInfo } from '../gamedata.js';
import { confirmDialog } from '../ui/confirm-dialog.js';
import { sharedDialogBox } from '../ui/dialogbox.js';
import { CoolTimeArt, createCoolTimeState, OVERLAY_SIZE } from '../ui/cooltime.js';
import { PlayerStateHud } from '../ui/playerstatehud.js';

const THRONE_REACH = 150;      // L2 units, Npc.INTERACTION_DISTANCE
const ENTITY_WAIT_MS = 500;    // a model still loading when its title or chair arrives
const ENTITY_TRIES = 30;
const DICE_MS = 3500;
const REUSE_TICK_MS = 100;
const DRAG_TYPE = 'application/x-brpc';
const ITEM_SLOTS = '.shortcut-slot[data-stype="item"], .mc-slot[data-stype="item"]';
const QUEST_TYPE2 = 3;

/** The strip's cells for what the server says now. `now` in ms (performance.now). */
export function stateCells(state, now) {
  const { etc, shortBuff, regen, pcCafe } = state;
  const cells = [];
  const add = (key, skillId, title, badge) => cells.push({ key, skillId, title, badge });
  const left = until => Math.ceil((until - now) / 1000);
  if (etc) {
    if (etc.weight > 0) add('weight', 4270, `Penalidade de peso nível ${etc.weight}`, etc.weight);
    if (etc.grade) add('grade', 4267, 'Penalidade de grau: equipamento acima do seu nível');
    if (etc.charges > 0) add('charges', 4271, `Cargas de força: ${etc.charges}`, etc.charges);
    if (etc.deathPenalty > 0) add('death', 5076, `Penalidade de morte nível ${etc.deathPenalty}`, etc.deathPenalty);
    if (etc.courage) add('courage', 5041, 'Amuleto da coragem ativo');
    if (etc.danger) add('danger', 4268, 'Zona de perigo');
    if (etc.blocked) add('blocked', 4269, 'Mensagens bloqueadas');
  }
  if (shortBuff && shortBuff.until > now) {
    add('short', shortBuff.skillId, `Poção de cura: ${left(shortBuff.until)} s`, left(shortBuff.until));
  }
  if (regen && regen.until > now) {
    add('regen', 2031, `Cura contínua: +${Math.round(regen.hp)} HP a cada ${regen.interval} s (${left(regen.until)} s)`, left(regen.until));
  }
  if (pcCafe && pcCafe.points > 0) {
    add('pccafe', null, `PC Café: ${pcCafe.points} pontos`, pcCafe.points > 999 ? `${Math.floor(pcCafe.points / 1000)}k` : pcCafe.points);
  }
  return cells;
}

/** Reuse shared by a group of items: { frac, left } while cooling, else null. */
export function groupReuse(entry, now) {
  if (!entry) return null;
  const left = entry.until - now;
  return left > 0 ? { left, frac: Math.min(1, left / entry.total) } : null;
}

export function createPlayerState(app) {
  const state = { etc: null, shortBuff: null, regen: null, pcCafe: null };
  const itemGroup = new Map();   // itemId -> group, learned from the server as items are used
  const groups = new Map();      // group -> { until, total } ms
  const coolStates = new Map();  // group -> cooltime.js state machine
  const titles = new Map();      // entity id -> title still waiting for its model
  const chairs = new Map();      // entity id -> where the body was before the chair
  const chairWait = new Map();   // entity id -> chair position still to apply
  const thrones = new Map();     // staticId -> { objId, x, y, z }
  const timers = new Set();
  let hud = null, stripTimer = null, reuseTimer = null, diceTimer = null;
  let coolArt = null, aiming = null, meta = null, session = 0;

  const later = (fn, ms) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  };

  function character(id) {
    if (id === app.session.selfId) return app.world.character || null;
    return app.world.entities.getEntity(id) || null;
  }

  // -- strip --------------------------------------------------------------

  function refresh() {
    if (!hud) return;
    const now = performance.now();
    const cells = stateCells(state, now);
    hud.render(cells.map(c => ({ ...c, icon: c.skillId && meta ? skillInfo(meta, c.skillId).icon : null })));
    clearTimeout(stripTimer);
    // only the countdowns need another look
    stripTimer = cells.some(c => c.key === 'short' || c.key === 'regen') ? setTimeout(refresh, 1000) : null;
    if (!meta && cells.length) {
      skillMeta().then(m => { if (m) { meta = m; refresh(); } });
    }
  }

  // -- titles and chairs --------------------------------------------------

  function whenEntity(id, map, apply, tries = ENTITY_TRIES) {
    if (!map.has(id)) return;
    if (apply(id, map.get(id))) { map.delete(id); return; }
    if (tries > 0) later(() => whenEntity(id, map, apply, tries - 1), ENTITY_WAIT_MS);
    else map.delete(id);
  }

  function applyTitle(id, title) {
    const body = character(id);
    if (!body) return false;
    if (body.kind !== 'npc') return true;   // players: ui/clanplates.js
    body.title = title || null;
    const plate = body.label?.userData?.nameplate;
    if (plate) plate.title = body._levelTitle(body.title) || '';
    return true;
  }

  function setTitle(id, title) {
    titles.set(id, title);
    whenEntity(id, titles, applyTitle);
  }

  function seat(id, at) {
    const body = character(id);
    if (!body?.group) return false;
    if (!chairs.has(id)) chairs.set(id, body.group.position.clone());
    l2ToThree(at.x, at.y, at.z, body.group.position);
    return true;
  }

  // The server never moves the player to the chair: standing puts the body back.
  function onChangeWait({ id, waitType }) {
    if (waitType !== 1) return;
    chairWait.delete(id);
    const was = chairs.get(id);
    if (!was) return;
    chairs.delete(id);
    character(id)?.group?.position.copy(was);
  }

  /** Before the sit action: the server takes the throne from the current target. */
  function beforeSit() {
    if (app.session.selfSitting || !app.world.character?.group) return;
    const me = threeToL2(app.world.character.group.position);
    for (const t of thrones.values()) {
      if (Math.hypot(t.x - me.x, t.y - me.y, t.z - me.z) <= THRONE_REACH) {
        app.world.net.send('target', { id: t.objId });
        return;
      }
    }
  }

  // -- dice ---------------------------------------------------------------

  function onDice(msg) {
    const name = msg.id === app.session.selfId ? app.session.selfName : app.world.entities.getEntity(msg.id)?.name;
    if (!hud || !name) return;
    hud.roll(name, msg.number);
    clearTimeout(diceTimer);
    diceTimer = setTimeout(() => hud.roll('', ''), DICE_MS);
  }

  // -- item reuse ---------------------------------------------------------

  function onItemReuse(msg) {
    const now = performance.now();
    itemGroup.set(msg.itemId, msg.group);
    if (!(msg.total > 0)) return;
    groups.set(msg.group, { until: now + msg.remaining * 1000, total: msg.total * 1000 });
    if (!reuseTimer) reuseTimer = setInterval(paintReuse, REUSE_TICK_MS);
  }

  function paintReuse() {
    const now = performance.now(), frames = new Map();
    for (const [group, entry] of groups) {
      let machine = coolStates.get(group);
      if (!machine) coolStates.set(group, machine = createCoolTimeState());
      const reuse = groupReuse(entry, now);
      const draw = machine.update(now, reuse);
      if (draw) frames.set(group, draw);
      else if (!reuse) { groups.delete(group); coolStates.delete(group); }
    }
    coolArt ||= new CoolTimeArt();
    for (const slot of document.querySelectorAll(ITEM_SLOTS)) {
      const itemId = app.ui.inventory?.items.get(+slot.dataset.sid)?.itemId;
      const draw = frames.get(itemGroup.get(itemId));
      let canvas = slot.querySelector('.ar-player-state-cool');
      if (!draw) { canvas?.remove(); continue; }
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.className = 'ar-player-state ar-player-state-cool';
        canvas.width = canvas.height = OVERLAY_SIZE;
        slot.appendChild(canvas);
      }
      coolArt.draw(canvas, draw);
    }
    if (!groups.size) { clearInterval(reuseTimer); reuseTimer = null; }
  }

  // -- drop on the ground -------------------------------------------------

  function sendDrop(objectId, count) {
    if (!app.session.online || !app.world.character?.group) return;
    app.world.net.send('dropItem', { objectId, count, ...threeToL2(app.world.character.group.position) });
  }

  async function drop(objectId) {
    const item = app.ui.inventory?.items.get(objectId);
    if (!item || item.type2 === QUEST_TYPE2 || !app.session.online) return;
    const at = session;
    const name = itemInfo(await itemMeta(), item.itemId).name;
    const still = () => at === session && app.ui.inventory.items.get(objectId)?.itemId === item.itemId;
    if (!still()) return;
    if (item.count > 1) {
      const result = await sharedDialogBox(document.body).request({
        type: 'number', message: `Largar quantos? ${name}`, parameter: item.count, context: objectId,
      });
      const count = Number(result.value);
      if (result.accepted && still() && Number.isInteger(count) && count > 0 && count <= item.count) sendDrop(objectId, count);
      return;
    }
    const enchant = item.enchant ? ` +${item.enchant}` : '';
    const ok = await confirmDialog({ title: 'Largar item', text: `Largar ${name}${enchant} no chão?`, confirmLabel: 'Largar' });
    if (ok && still()) sendDrop(objectId, 1);
  }

  function onCanvasDrag(e) {
    if (e.dataTransfer?.types.includes(DRAG_TYPE)) e.preventDefault();
  }

  function onCanvasDrop(e) {
    let data = null;
    try { data = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)); } catch { return; }
    if (data?.type !== 'item' || !['inventory', 'equip'].includes(data.from)) return;
    e.preventDefault();
    drop(data.id);
  }

  // -- ground-target skills -----------------------------------------------

  function groundPoint(e) {
    const canvas = app.shell.canvas;
    // the picture is mirrored in X, as in app/input.js
    const ndc = new THREE.Vector2(-((e.clientX / canvas.clientWidth) * 2 - 1), -(e.clientY / canvas.clientHeight) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, app.view.camera);
    const meshes = [app.world.terrain?.mesh, ...(app.world.terrain?.pickBlockers() || []),
      ...(app.world.neighbors?.pickBlockers() || [])].filter(Boolean);
    return ray.intersectObjects(meshes, true).find(h => h.face)?.point || null;
  }

  function onAimDown(e) {
    if (e.button === 0) aiming.down = { x: e.clientX, y: e.clientY };
  }

  // Capture phase: the tap aims instead of walking; a drag still turns the camera.
  function onAimUp(e) {
    const down = aiming.down;
    aiming.down = null;
    if (e.button !== 0 || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;
    app.playerState.mirarNoChao(aiming.skillId, e);
  }

  // Capture phase: this Esc only leaves the aim, not also a window or the target.
  function onAimKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancelAim();
  }

  // dead or teleported: the chair is behind, and so is the spot being aimed from
  function onLeftPlace({ id }) {
    chairs.delete(id);
    chairWait.delete(id);
    if (id === app.session.selfId) cancelAim();
  }

  function cancelAim() {
    if (!aiming) return;
    app.shell.canvas.removeEventListener('pointerdown', onAimDown, true);
    app.shell.canvas.removeEventListener('pointerup', onAimUp, true);
    window.removeEventListener('keydown', onAimKey, true);
    aiming = null;
    hud?.aim('');
  }

  /** A skill the player places on the ground: the next tap picks the point. */
  function aimGround(skillId) {
    const same = aiming?.skillId === skillId;
    cancelAim();
    if (same) return;
    aiming = { skillId, down: null };
    app.shell.canvas.addEventListener('pointerdown', onAimDown, true);
    app.shell.canvas.addEventListener('pointerup', onAimUp, true);
    window.addEventListener('keydown', onAimKey, true);
    hud?.aim('Toque no chão para usar a habilidade');
  }

  // -----------------------------------------------------------------------

  function reset() {
    session++;
    cancelAim();
    for (const t of timers) clearTimeout(t);
    timers.clear();
    clearTimeout(diceTimer);
    clearInterval(reuseTimer);
    reuseTimer = null;
    document.querySelectorAll('.ar-player-state-cool').forEach(c => c.remove());
    Object.assign(state, { etc: null, shortBuff: null, regen: null, pcCafe: null });
    for (const map of [itemGroup, groups, coolStates, titles, chairs, chairWait, thrones]) map.clear();
    hud?.roll('', '');
    refresh();
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    hud = new PlayerStateHud(document.body);
    hud.aimCancel.addEventListener('click', cancelAim);
    app.shell.canvas.addEventListener('dragover', onCanvasDrag);
    app.shell.canvas.addEventListener('drop', onCanvasDrop);
    refresh();
  }

  // what other parts call: combat.js (sit, ground skills) and the inventory (drop)
  Object.assign(app.playerState, { drop, aimGround, beforeSit, cancelAim, mirando: () => aiming?.skillId ?? null });

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      const net = app.world.net;
      const set = (key, value) => { state[key] = value; refresh(); };
      net.on('etcStatus', msg => set('etc', msg));
      net.on('shortBuff', msg => set('shortBuff', msg.skillId && msg.seconds > 0
        ? { ...msg, until: performance.now() + msg.seconds * 1000 } : null));
      net.on('regenMax', msg => set('regen', { ...msg, until: performance.now() + msg.seconds * 1000 }));
      net.on('pcCafe', msg => set('pcCafe', msg));
      net.on('itemReuse', onItemReuse);
      net.on('titleUpdate', msg => setTitle(msg.id, msg.title));
      net.on('staticObject', msg => {
        if (msg.x != null) thrones.set(msg.staticId, msg);
      });
      net.on('chairSit', msg => {
        if (msg.x == null) return;
        chairWait.set(msg.id, msg);
        whenEntity(msg.id, chairWait, seat);
      });
      net.on('changeWait', onChangeWait);
      net.on('die', onLeftPlace);
      net.on('teleport', onLeftPlace);
      // An NPC already on screen that stopped: nothing to rebuild.
      net.on('serverObject', msg => {
        const npc = app.world.entities.getEntity(msg.id);
        if (npc?.kind === 'npc') npc.isAttackable = !!msg.isAttackable;
      });
      net.on('dice', onDice);
      net.on('enterWorld', reset);
      net.on('disconnect', reset);
      net.on('close', reset);
    },
  };
}
