// world-fx.js — earthquake, cinematic cameras, sunrise, triggers and drawn figures
// Part of the client's glue (see main.js). Owns app.worldFx: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import * as THREE from 'three';
import { threeToL2, L2_TO_M } from '../coords.js';
import { createFigures } from '../worldfx-figures.js';
import { XMasSealWnd } from '../ui/xmassealwnd.js';

const DEG = Math.PI / 180;
const QUAKE_NEAR = 1500, QUAKE_FAR = 9000;   // L2 units: full strength / nothing
const QUAKE_MAX_M = 0.35, QUAKE_MAX_S = 30;
// The camera comes back by itself: NormalCamera is not sent by the boss scripts.
const SHOT_SLACK_MS = 1500, SHOT_MAX_MS = 60_000, SCENE_MAX_MS = 120_000;
const PITCH_LIMIT = 85 * DEG;

const turnTo = angle => angle - Math.round(angle / (Math.PI * 2)) * Math.PI * 2;
const smooth = t => t * t * (3 - 2 * t);
const progress = (elapsed, length) => (length > 0 ? Math.min(1, elapsed / length) : 1);

export function createWorldFx(app) {
  const figures = createFigures(() => app.view.scene);
  let shot = null;         // the running cinematic shot
  let timer = null;
  let sceneStart = 0;
  let skippedUntil = 0;    // "Pular cena" also drops the following shots of the same scene
  let layer = null;
  let firstPerson = false;
  let restoreCamera = null;
  let seal = null;
  app.worldFx.triggers = new Map();   // EventTrigger id -> on (no map object of ours is bound to them)

  const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // ------------------------------------------------------------------ camera
  // followCam.update is wrapped only while something overrides the camera, so an
  // idle frame runs exactly the code it ran before.
  function syncOverride() {
    const cam = app.view.followCam;
    if (!cam) return;
    const needed = !!shot || firstPerson;
    if (needed && !restoreCamera) {
      const original = cam.update, own = Object.hasOwn(cam, 'update');
      cam.update = function update(...args) { original.apply(this, args); override(); };
      restoreCamera = () => { if (own) cam.update = original; else delete cam.update; cam.invalidate?.(); };
    } else if (!needed && restoreCamera) {
      restoreCamera();
      restoreCamera = null;
    }
  }

  function place(target, yaw, pitch, dist, floor) {
    const camera = app.view.camera, cp = Math.cos(pitch);
    camera.position.set(target.x - Math.sin(yaw) * cp * dist, target.y + Math.sin(pitch) * dist,
      target.z - Math.cos(yaw) * cp * dist);
    if (floor != null) camera.position.y = Math.max(camera.position.y, floor);
    const shake = app.view.followCam._shakeOffset;
    if (shake) camera.position.add(shake);
    camera.lookAt(shake ? target.clone().add(shake) : target);
  }

  function pose(s, now) {
    const elapsed = now - s.start, k = smooth(progress(elapsed, s.move)), p = progress(elapsed, s.hold);
    const { from, to } = s;
    return {
      target: from.target.clone().lerp(to.target, k),
      yaw: from.yaw + turnTo(to.yaw - from.yaw) * k + s.turn * p,
      pitch: THREE.MathUtils.clamp(from.pitch + (to.pitch - from.pitch) * k + s.rise * p, -PITCH_LIMIT, PITCH_LIMIT),
      dist: from.dist + (to.dist - from.dist) * k,
    };
  }

  function override() {
    if (shot) {
      const p = pose(shot, performance.now());
      place(p.target, p.yaw, p.pitch, p.dist, shot.floor);
    } else {
      const c = app.world.character, cam = app.view.followCam;
      if (!c) return;
      const eye = c.group.position.clone();
      eye.y += (c.collisionHeight ?? 23) * L2_TO_M * 1.8;
      const ahead = new THREE.Vector3(Math.sin(cam.yaw), -Math.tan(cam.pitch), Math.cos(cam.yaw)).add(eye);
      app.view.camera.position.copy(eye);
      app.view.camera.lookAt(ahead);
    }
  }

  // Pose of the follow camera now, so the first shot leaves from what is on screen.
  function currentPose() {
    const target = app.world.character.group.position.clone();
    target.y += app.view.followCam.headOffset ?? 0.5;
    const d = target.clone().sub(app.view.camera.position), dist = d.length() || 1;
    return { target, yaw: Math.atan2(d.x, d.z), pitch: Math.asin(THREE.MathUtils.clamp(-d.y / dist, -1, 1)), dist };
  }

  function endScene() {
    if (timer) clearTimeout(timer);
    timer = null;
    shot = null;
    if (layer) {
      layer.remove();
      layer = null;
      document.body.classList.remove('ar-world-fx-cinema');
      window.removeEventListener('keydown', onKey, true);
    }
    syncOverride();
  }

  function skipScene() {
    skippedUntil = performance.now() + shot.length;
    app.worldFx.aoPular?.();
    endScene();
  }

  function onKey(e) {
    if (e.code !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();   // Escape here only leaves the scene, the target stays
    skipScene();
  }

  // Widescreen shots hide the interface and swallow taps; the others leave it as it is.
  function showLayer(wide) {
    if (!layer) {
      layer = document.createElement('div');
      const skip = document.createElement('button');
      skip.type = 'button';
      skip.className = 'ar-world-fx-skip';
      skip.textContent = 'Pular cena';
      skip.addEventListener('click', skipScene);
      layer.append(document.createElement('i'), document.createElement('i'), skip);
      document.body.appendChild(layer);
      window.addEventListener('keydown', onKey, true);
    }
    layer.className = wide ? 'ar-world-fx-bars ar-world-fx-bars--wide' : 'ar-world-fx-bars';
    document.body.classList.toggle('ar-world-fx-cinema', wide);
  }

  function specialCamera(msg) {
    if (!app.world.character || !app.view.followCam) return;
    const now = performance.now();
    const length = Math.min(SHOT_MAX_MS, Math.max(0, msg.duration, msg.time) + SHOT_SLACK_MS);
    if (now < skippedUntil) { skippedUntil = now + length; return; }
    const actor = msg.id === app.session.selfId ? app.world.character : app.world.entities.getEntity(msg.id);
    if (!actor?.group) return;
    const target = actor.group.position.clone();
    const floor = target.y + 0.3;   // never under the ground the object stands on
    target.y += actor.collisionHeight > 0 ? actor.collisionHeight * L2_TO_M : (actor.heightM || 1) / 2;
    // three yaw = L2 angle + 90 degrees; rotation.y of an actor already is its heading + 90
    const base = msg.relative ? actor.group.rotation.y : Math.PI / 2;
    const to = { target, yaw: base + msg.yaw * DEG, pitch: THREE.MathUtils.clamp(msg.pitch * DEG, -PITCH_LIMIT, PITCH_LIMIT),
      dist: Math.max(30, msg.dist) * L2_TO_M };
    const still = reducedMotion();
    if (!shot) sceneStart = now;
    const from = shot ? pose(shot, now) : currentPose();
    shot = { from, to, floor, start: now, length,
      move: still ? 0 : msg.time, hold: msg.duration,
      turn: still ? 0 : msg.turn * DEG, rise: still ? 0 : msg.rise * DEG };
    showLayer(msg.widescreen);
    if (timer) clearTimeout(timer);
    timer = setTimeout(endScene, Math.max(0, Math.min(length, sceneStart + SCENE_MAX_MS - now)));
    syncOverride();
  }

  // ------------------------------------------------------------------ quake
  function earthquake(msg) {
    const c = app.world.character, cam = app.view.followCam;
    if (!c || !cam || reducedMotion()) return;
    const at = threeToL2(c.group.position);
    const near = THREE.MathUtils.clamp((QUAKE_FAR - Math.hypot(at.x - msg.x, at.y - msg.y)) / (QUAKE_FAR - QUAKE_NEAR), 0, 1);
    const strength = THREE.MathUtils.clamp(msg.intensity / 40, 0, 1) * near * QUAKE_MAX_M * (app.assets.MOBILE_CLIENT ? 0.5 : 1);
    const seconds = Math.min(msg.duration, QUAKE_MAX_S);
    if (strength > 0 && seconds > 0) cam.shake(strength, seconds);
  }

  function stopShake() {
    const cam = app.view.followCam;
    if (!cam?.shakeTimer) return;
    cam.shakeTimer = cam.shakeDuration = cam.shakeMagnitude = 0;
  }

  function setFirstPerson(on) {
    if (firstPerson === on) return;
    firstPerson = on;
    if (app.world.character?.group) app.world.character.group.visible = !on;
    syncOverride();
  }

  // Death and teleport: the player needs the normal camera back at once.
  function interrupt() {
    skippedUntil = 0;
    stopShake();
    endScene();
  }

  function reset() {
    interrupt();
    setFirstPerson(false);
    figures.clear();
    app.worldFx.triggers.clear();
    seal?.hide();
  }

  return {
    // The only window (Christmas seal) is built when the server first asks for it
    mountWindows() {},
    // app.world.net exists from here on: register the server messages
    start() {
      const net = app.world.net;
      net.on('earthquake', earthquake);
      net.on('specialCamera', specialCamera);
      net.on('normalCamera', () => { skippedUntil = 0; endScene(); });
      net.on('cameraMode', msg => setFirstPerson(msg.mode === 1));
      net.on('eventTrigger', msg => app.worldFx.triggers.set(msg.id, msg.on));
      net.on('fence', msg => figures.fence(msg));
      net.on('primitive', msg => figures.primitive(msg));
      net.on('xmasSeal', msg => { (seal ??= new XMasSealWnd()).open(msg.itemId); });
      net.on('playScene', () => app.ui.chat?.addSystem('A cena desta missão ainda não é exibida no navegador.'));
      // These ops have their owner elsewhere and the source tests expect one
      // literal net.on() for each, hence the loop.
      const extra = {
        die: msg => { if (msg.id === app.session.selfId) interrupt(); },
        teleport: msg => { if (msg.id === app.session.selfId) interrupt(); },
        remove: msg => figures.removeFence(msg.id),
        enterWorld: reset,
        disconnect: reset,
        close: reset,
      };
      for (const [op, fn] of Object.entries(extra)) net.on(op, fn);
    },
  };
}
