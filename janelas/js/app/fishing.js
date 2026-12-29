// fishing.js — my fishing panel and the lines of everyone fishing nearby
// Part of the client's glue (see main.js). Owns app.fishing: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import * as THREE from 'three';
import { l2ToThree } from '../coords.js';
import { WndMgr } from '../ui/wndmgr.js';
import { FishingWnd } from '../ui/fishingwnd.js';
import { reduceFishing, rodTip } from '../ui/fishing-state.js';

const SKILL_FISHING = 1312, SKILL_PUMPING = 1313, SKILL_REELING = 1314;
const LINE_POINTS = 12;

export function createFishing(app) {
  const lines = new Map();   // fisher id -> { group, line, fight }
  let state = null;          // my own fishing (fishing-state.js)
  let wnd = null;
  let shared = null;

  const net = () => app.world.net;
  const useSkill = skillId => { if (app.session.online) net().send('useSkill', { skillId }); };
  const fisher = id => (id === app.session.selfId ? app.world.character : app.world.entities.getEntity(id));
  // the rod and its clips are cosmetic: a model without the clip just stays as it is
  const gesture = (id, clip) => fisher(id)?.oneShot?.(clip);

  function bobberAssets() {
    return shared ??= {
      top: new THREE.SphereGeometry(0.04, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2),
      bottom: new THREE.SphereGeometry(0.04, 8, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      ripple: new THREE.RingGeometry(0.07, 0.085, 20).rotateX(-Math.PI / 2),
      red: new THREE.MeshBasicMaterial({ color: 0xd0372b }),
      glow: new THREE.MeshBasicMaterial({ color: 0x8dffb0 }),
      white: new THREE.MeshBasicMaterial({ color: 0xf2efe6 }),
      water: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false }),
      thread: new THREE.LineBasicMaterial({ color: 0xf2efe6, transparent: true, opacity: 0.7 }),
    };
  }

  function removeLine(id) {
    const entry = lines.get(id);
    if (!entry) return;
    lines.delete(id);
    app.view.scene.remove(entry.group, entry.line);
    entry.line.geometry.dispose();
  }

  // `at`: the fisher's L2 position, for a CharInfo whose model is still loading
  function addLine(id, point, nightLure, at = null) {
    removeLine(id);
    const pawn = fisher(id);
    const bobberPos = l2ToThree(point.x, point.y, point.z);
    const feet = pawn?.group?.position ?? (at && l2ToThree(at.x, at.y, at.z - (at.collisionHeight || 23)));
    if (!feet) return;
    const a = bobberAssets();
    const group = new THREE.Group();
    group.position.copy(bobberPos);
    const top = new THREE.Mesh(a.top, nightLure ? a.glow : a.red);
    const ripple = new THREE.Mesh(a.ripple, a.water);
    group.add(top, new THREE.Mesh(a.bottom, a.white), ripple);

    const tip = new THREE.Vector3().copy(rodTip(feet, bobberPos));
    const sag = new THREE.QuadraticBezierCurve3(tip, tip.clone().lerp(bobberPos, 0.6).setY(bobberPos.y + 0.08), bobberPos);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(sag.getPoints(LINE_POINTS)), a.thread);

    const entry = { group, line, fight: false };
    // runs only while the bobber is on screen
    top.onBeforeRender = () => {
      const t = performance.now() / 1000;
      group.position.y = bobberPos.y + Math.sin(t * (entry.fight ? 11 : 2)) * (entry.fight ? 0.03 : 0.008);
      ripple.scale.setScalar(1 + ((t * (entry.fight ? 2 : 0.5)) % 1));
      group.updateMatrixWorld(true);
    };
    if (pawn?.group) pawn.group.rotation.y = Math.atan2(bobberPos.x - feet.x, bobberPos.z - feet.z);
    lines.set(id, entry);
    app.view.scene.add(group, line);
  }

  function onKey(e) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code !== 'KeyZ' && e.code !== 'KeyX') return;
    if (app.ui.chat.isTyping || app.ui.chat.keyMode === 'chat' || e.target?.matches?.('input, textarea')) return;
    useSkill(e.code === 'KeyZ' ? SKILL_PUMPING : SKILL_REELING);
  }

  function update(msg) {
    const before = state?.phase;
    state = reduceFishing(state, msg);
    if (!state) {
      window.removeEventListener('keydown', onKey);
      wnd?.hide();
      return;
    }
    if (state.phase === 'fight' && before !== 'fight') window.addEventListener('keydown', onKey);
    wnd?.render(state);
    if (msg.op !== 'fishingHp') wnd?.show();   // closed by the player stays closed until the next stage
  }

  function stop(id) {
    removeLine(id);
    if (id === app.session.selfId && state) update({ op: 'fishingEnd' });
  }

  function clearAll() {
    for (const id of [...lines.keys()]) removeLine(id);
    if (state) update({ op: 'fishingEnd' });
  }

  // Called by boot after the skin is ready
  function mountWindows() {
    wnd = new FishingWnd(document.body, {
      mobile: app.assets.MOBILE_CLIENT,
      onPull: () => useSkill(SKILL_PUMPING),
      onReel: () => useSkill(SKILL_REELING),
      onStop: () => useSkill(SKILL_FISHING),   // casting again reels the line in
      onRank: () => { if (app.session.online) net().send('fishingRank'); },
    });
    WndMgr.register('FishingWnd', wnd, { handle: wnd.win.bar });
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      net().on('fishingStart', msg => {
        addLine(msg.id, msg, msg.nightLure);
        gesture(msg.id, 'attack');
        if (msg.id === app.session.selfId) update(msg);
      });
      net().on('fishingCombat', msg => {
        const entry = lines.get(msg.id);
        if (entry) entry.fight = true;
        if (msg.id === app.session.selfId) update(msg);
      });
      net().on('fishingHp', msg => {
        if (msg.anim) gesture(msg.id, msg.anim === 1 ? 'attack' : 'castShort');
        if (msg.id === app.session.selfId) update(msg);
      });
      net().on('fishingEnd', msg => {
        stop(msg.id);
        gesture(msg.id, msg.win ? 'social_victory' : 'social_sad');
      });
      net().on('addPlayer', msg => {
        if (!msg.fishing) removeLine(msg.id);
        else if (!lines.has(msg.id)) addLine(msg.id, msg.fishing, false, msg);
      });
      for (const op of ['move', 'teleport', 'die', 'remove']) net().on(op, msg => stop(msg.id));
      for (const op of ['enterWorld', 'disconnect', 'close']) net().on(op, clearAll);
    },
  };
}
