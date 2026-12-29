// shell.js — page elements, loading curtain and login music
// Part of the client's glue (see main.js). Owns app.shell: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { getInspectionRequest } from '../world-inspection.js';
import { createLoadingCurtain } from '../loading-curtain.js';
import { createLoadingBar } from '../loading-progress.js';

export function createShell(app) {
  let canvas;
  let statusEl;
  let loadingEl;
  let loadingText;
  let loadingBarEl;
  let loadingBar;
  let scenePicker;
  let charPicker;
  let onlineToggle;
  app.shell.inspectionCameraPose = null;
  let loadingCurtain;
  const CURTAIN_KEEP = new Set(['loading', 'view']);
  const curtainEvents = [];
  const STREAM_LOG_MAX = 100;
  let curtainObserver = null;
  const curtain = {
    show(reason) {
      // a fresh curtain session starts the bar from zero
      if (!loadingCurtain.isActive()) { loadingBar.reset(); paintLoadingBar(); }
      loadingCurtain.init({ element: loadingEl, textElement: loadingText, uiRoots: gameUiRoots() });
      const token = loadingCurtain.show(reason);
      noteCurtain('show', reason);
      syncCurtainObserver();
      return token;
    },
    hide(token) {
      if (!token) return false;
      const revealed = loadingCurtain.hide(token);
      if (revealed) { noteCurtain('hide', String(token.description || '')); loadingBar.finish(); paintLoadingBar(); }
      syncCurtainObserver();
      return revealed;
    },
    showError(message, onRetry) {
      noteCurtain('error', String(message));
      loadingCurtain.showError(message, onRetry);
      syncCurtainObserver();
    },
    forceReset(reason = 'reset') {
      loadingCurtain.forceReset();
      noteCurtain('reset', reason);
      syncCurtainObserver();
    },
    isActive: () => loadingCurtain.isActive(),
    waitForFrame: options => loadingCurtain.waitForFrame(options),
  };
  // Login screen: no scene behind the form, no curtain.
  // Any other boot raises it until the first scene and model are in.
  app.shell.bootCurtain = null;
  let earlyLoginAudio;
  let loginAudioGestureInstalled = false;

  // Botão de mudo da música de login. O estado fica em localStorage e vale também
  // na seleção de personagem (mesma música, o <audio> só some ao entrar no mundo).
  const LOGIN_MUTE_KEY = 'brpc.loginMuted';
  let loginMuteBtn;

  function paintLoadingBar() { if (loadingBarEl) loadingBarEl.style.width = `${loadingBar.pct}%`; }

  function gameUiRoots() {
    return [...document.body.children].filter(el => !CURTAIN_KEEP.has(el.id)
      && el.tagName !== 'SCRIPT' && el.tagName !== 'AUDIO');
  }

  function noteCurtain(event, reason) {
    curtainEvents.push({ t: Math.round(performance.now()), event, reason });
    if (curtainEvents.length > STREAM_LOG_MAX) curtainEvents.shift();
  }

  function syncCurtainObserver() {
    if (loadingCurtain.isActive() && !curtainObserver && typeof MutationObserver === 'function') {
      curtainObserver = new MutationObserver(() => {
        if (loadingCurtain.isActive()) loadingCurtain.init({ element: loadingEl, textElement: loadingText, uiRoots: gameUiRoots() });
      });
      curtainObserver.observe(document.body, { childList: true });
    } else if (!loadingCurtain.isActive() && curtainObserver) {
      curtainObserver.disconnect();
      curtainObserver = null;
    }
  }

  async function startLoginAudio() {
    if (!earlyLoginAudio || !earlyLoginAudio.paused) return;
    if (document.documentElement.classList.contains('brpc-resuming')) return;   // F5: sem música de login
    earlyLoginAudio.volume = 0.5;
    try {
      await earlyLoginAudio.play();
      window.removeEventListener('pointerdown', startLoginAudio);
      window.removeEventListener('keydown', startLoginAudio);
      loginAudioGestureInstalled = false;
    } catch {
      if (loginAudioGestureInstalled) return;
      loginAudioGestureInstalled = true;
      window.addEventListener('pointerdown', startLoginAudio);
      window.addEventListener('keydown', startLoginAudio);
    }
  }

  Object.assign(app.shell, {
    paintLoadingBar, curtainEvents, STREAM_LOG_MAX, curtain, startLoginAudio,
  });

  return {
    start() {
      canvas = app.shell.canvas = document.getElementById('view');
      statusEl = app.shell.statusEl = document.getElementById('status');
      loadingEl = document.getElementById('loading');
      loadingText = app.shell.loadingText = document.getElementById('loading-text');
      loadingBarEl = document.getElementById('loading-bar');
      loadingBar = app.shell.loadingBar = createLoadingBar();
      scenePicker = app.shell.scenePicker = document.getElementById('scene-picker');
      charPicker = app.shell.charPicker = document.getElementById('char-picker');
      onlineToggle = app.shell.onlineToggle = document.getElementById('online-toggle');
      app.shell.inspectionRequest = getInspectionRequest(location.search);

      // --- dark loading curtain (plan 4.10) --------------------------------------
      // The single owner of #loading. Every show() returns a token; only the gate
      // that took a token can release it. While up: every game UI root (all body
      // children but #loading and the canvas, including windows created while it
      // is up) is visibility:hidden and input is swallowed.
      loadingCurtain = createLoadingCurtain();
      if (document.getElementById('login-screen')) curtain.forceReset('login-screen');
      else app.shell.bootCurtain = curtain.show('boot');

      // Start login audio as soon as the login DOM exists; it must not wait for
      // renderer, metadata, or Lobby boot. Autoplay rejection is handled by the
      // first user interaction, as required by browser policy.
      earlyLoginAudio = document.getElementById('login-audio');
      startLoginAudio();
      loginMuteBtn = document.getElementById('login-mute');
      if (loginMuteBtn && earlyLoginAudio) {
        const renderMute = () => {
          const muted = earlyLoginAudio.muted;
          loginMuteBtn.classList.toggle('is-muted', muted);
          loginMuteBtn.setAttribute('aria-pressed', String(muted));
          const label = muted ? 'Ativar música' : 'Silenciar música';
          loginMuteBtn.setAttribute('aria-label', label);
          loginMuteBtn.title = label;
        };
        renderMute();
        loginMuteBtn.addEventListener('click', () => {
          earlyLoginAudio.muted = !earlyLoginAudio.muted;
          try { localStorage.setItem(LOGIN_MUTE_KEY, earlyLoginAudio.muted ? '1' : '0'); } catch { /* storage bloqueado */ }
          renderMute();
          startLoginAudio();   // se o autoplay foi barrado, este toque já conta como interação
        });
      }
    },
  };
}
