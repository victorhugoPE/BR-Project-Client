// diagnostics.js — reports from the player's device to the server log
// Part of the client's glue (see main.js). Owns app.diagnostics: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { RELEASE } from '../core/release-id.js';
import { EntityManager } from '../entities.js';
import { Nameplates } from '../nameplates.js';
import { createClientLog, createStallWatch, createRageTapWatch, describePoint, beaconPost, CURTAIN_STUCK_MS } from '../client-log.js';
import { createLinkMeter } from '../perf/link-meter.js';

export function createDiagnostics(app) {
  let clientLog;
  let rageTaps;
  let stallWatch;
  let curtainSince = null;
  let linkLog;
  let linkMeter;

  function watchFrame(t) {
    stallWatch.frame(t, document.visibilityState !== 'hidden');
    if (!app.shell.curtain.isActive()) { curtainSince = null; return; }
    if (curtainSince == null) curtainSince = t;
    else if (t - curtainSince > CURTAIN_STUCK_MS) clientLog.report('curtain', { msg: 'loading curtain stuck', ms: t - curtainSince });
  }

  Object.assign(app.diagnostics, {
    watchFrame,
  });

  return {
    start() {
      // Problem reports from the player's device (client-log.js -> asset server log).
      // A phone froze under autofarm on 2026-12-18 and no log said why.
      clientLog = app.diagnostics.clientLog = createClientLog({
        post: beaconPost,
        release: RELEASE,
        context: () => ({
          mobile: app.assets.MOBILE_CLIENT, online: app.session.online, tile: app.world.currentTile, loading: app.world.sceneLoading,
          curtain: app.shell.curtain.isActive(), farm: !!app.ui.autofarmToggle?.on,
          entities: app.world.entities.entities?.size ?? null, target: app.combat.combat.targetId != null,
          plates: Nameplates.shown, fog: app.ui.optionWnd?.settings?.atmoFogMode ?? null,
          hidden: document.visibilityState === 'hidden',
          body: document.body.className.slice(0, 120),
          fullscreen: document.fullscreenElement ? (document.fullscreenElement.id || document.fullscreenElement.tagName) : null,
        }),
      });
      // "Esteira" (dono, 2026-12-19): NPC que se desloca sem animar as pernas vai
      // para o log do broker com o motivo (entities.js _slideReason).
      EntityManager.slideReporter = (info) => clientLog.report('slide', { msg: Object.entries(info).map(([k, v]) => `${k}=${v}`).join(' ') });
      // "Nothing responds" (owner, phone, 2026-12-18): a burst of taps reports what
      // sits on top where the player keeps tapping. Capture phase on window, so it
      // sees the tap even when an overlay swallows it.
      rageTaps = createRageTapWatch();
      window.addEventListener('pointerdown', (e) => {
        if (!rageTaps.tap(performance.now())) return;
        clientLog.report('taps', { msg: describePoint(document, e.clientX, e.clientY) });
      }, { capture: true, passive: true });
      window.addEventListener('error', (e) => clientLog.error('error', e.error || e.message));
      // One bad message or one bad creature is reported by name; the others go on.
      app.world.net.onHandlerError = (op, e) => clientLog.report('net', { msg: `${op}: ${e?.message ?? e}`, stack: e?.stack ?? null });
      EntityManager.onUpdateError = (e, error) => clientLog.report('system', { msg: `entity ${e.kind} npc=${e.npcId ?? '-'}: ${error?.message ?? error}`, stack: error?.stack ?? null });
      stallWatch = createStallWatch({ onStall: (ms) => clientLog.report('stall', { msg: 'frame gap', ms }) });

      // Radar line (FPS, ping, draw calls) and one link report per online minute. It
      // has its own client-log budget so the minutes never crowd out error reports;
      // the asset server only accepts known kinds, so it travels as 'stall'.
      linkLog = createClientLog({ post: beaconPost, release: RELEASE,
        context: () => ({ mobile: app.assets.MOBILE_CLIENT, tile: app.world.currentTile, entities: app.world.entities.entities?.size ?? null }) });
      linkMeter = app.diagnostics.linkMeter = app.world._fpsEl && app.world._msEl && app.world._dcEl ? createLinkMeter({
        net: app.world.net, els: { fps: app.world._fpsEl, ms: app.world._msEl, dc: app.world._dcEl },
        online: () => app.session.online, visible: () => document.visibilityState !== 'hidden',
        externalPing: () => !!app.world.perfProbe,
        drawCalls: () => (app.view.postPipeline?.config.postProcessEnabled ? app.view.postPipeline.sceneCalls : app.view.renderer.info?.render?.calls) ?? 0,
        counters: () => ({ ...app.navigation.linkCounters, ...app.world.entities.linkStats() }),
        report: r => linkLog.report('stall', r),
      }) : null;
      if (linkMeter) document.addEventListener('visibilitychange', () => linkMeter.skip());
    },
  };
}
