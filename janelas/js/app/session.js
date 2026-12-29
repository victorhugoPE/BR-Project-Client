// session.js — who is playing: login state, identity, server position
// Part of the client's glue (see main.js). Owns app.session: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { loadingStage } from '../loading-progress.js';

export function createSession(app) {
  app.session.online = false;
  app.session.onlineGeneration = 0;   // invalidates asynchronous work across connection changes
  app.session.worldEntryGeneration = 0;
  app.session.selfPlacementGeneration = null; // rendered self pose belongs to this entry
  app.session.npcWorldEntry = null;
  app.session.characterLoadGeneration = 0;
  app.session.characterLoading = false;
  app.session.characterCurtainToken = null;
  app.session.selfId = null;          // server object id of our own character
  app.session.selfName = '';
  app.session.selfTitle = '';
  app.session._cachedNpcNames = null; // synchronous in-memory cache for zero-delay monster nameplates
  app.session.npcNamesPromise = null; // lazy /gamedata/npcname.json fetch
  app.session.selfServerPosition = null; // actual packet origin, never a destination/predicted pose
  app.session.fineNavFollower = null;
  app.session.fineNavSync = null; // one bounded origin-refresh order before a narrow route
  app.session.sendingFineNav = false;
  // A deliberate new action supersedes our optional narrow-route follower.
  // Ordinary targeting can itself initiate an NPC approach or item pickup.
  const NAV_INTERRUPTING_OPS = new Set(['moveTo', 'target', 'talk', 'attack', 'useSkill', 'action', 'bypass']);
  let sendBeforeNavigation;
  // M13 own-store state: sitting tracked from changeWait (the sit/stand
  // toggle is server-side); storeOpen from storeState (open sits the seller,
  // close leaves them SITTING — the server re-list quirk, gateway README M13)
  app.session.selfSitting = false;
  app.session.selfWaitInitialized = false;
  app.session.selfStoreOpen = false;

  function setStatus(msg) { app.shell.statusEl.textContent = msg; }

  // One loading screen (owner 2026-12-18): a friendly line and a bar, not the
  // technical stage (loading-progress.js). The stage still goes to the log.
  function setLoading(msg) {
    const { text, pct } = loadingStage(msg);
    app.shell.loadingText.textContent = text;
    app.shell.loadingText.dataset.stage = String(msg);
    app.shell.loadingBar.advance(pct);
    app.shell.paintLoadingBar();
  }

  Object.assign(app.session, {
    setStatus, setLoading,
  });

  return {
    start() {
      sendBeforeNavigation = app.world.net.send.bind(app.world.net);
      app.world.net.send = (op, fields = {}) => {
        // Without the follower only the server stops the pawn (StopMove, MoveToPawn,
        // own cast): a target or a refused skill does not end the walk.
        if (!app.session.sendingFineNav && NAV_INTERRUPTING_OPS.has(op)
          && (app.session.fineNavFollower?.active || app.session.fineNavSync)) app.navigation.cancelFineNavigation('new-action');
        return sendBeforeNavigation(op, fields);
      };
    },
  };
}
