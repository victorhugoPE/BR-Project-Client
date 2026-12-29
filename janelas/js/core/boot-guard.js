// boot-guard.js — classic script, first in index.html, outside every module:
// it is what still works when the game's own code does not even start (a syntax
// or import error in any module used to leave a dead login screen and no trace
// on the server, 2026-12-23).
//
// main.js calls __brpcBoot.alive() once its modules are evaluated; from there on
// its own error handling takes over.
(function () {
  'use strict';
  var SLOW_MS = 45000;          // no failure seen, just slow: only offer a reload
  var SETTLE_MS = 1500;         // a failure may come just before main.js is alive
  var RETRY_PARAM = 'brpcretry';
  var alive = false, sent = 0, box = null, timer = 0;

  function report(msg, stack) {
    if (sent >= 5) return;
    sent++;
    try {
      var link = document.querySelector('link[rel="stylesheet"]');
      var release = (/\/r\/([0-9a-f]{16})\//.exec(link ? link.href : '') || [])[1] || null;
      var body = JSON.stringify({ kind: 'boot', msg: String(msg).slice(0, 400), stack: stack ? String(stack).slice(0, 1500) : null, ms: Math.round(performance.now()), release: release, ctx: null });
      if (!(navigator.sendBeacon && navigator.sendBeacon('/client-log', body))) {
        fetch('/client-log', { method: 'POST', body: body, keepalive: true }).catch(function () {});
      }
    } catch (e) { /* the guard must never fail */ }
  }

  // Inline styles on purpose: the stylesheets may be what failed.
  function show(title, detail) {
    if (alive || !document.body) return;
    if (!box) {
      box = document.createElement('div');
      box.id = 'boot-guard';
      box.setAttribute('role', 'alert');
      // !important: the login screen hides every other child of body (index.html)
      box.style.cssText = 'display:block!important;position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483647;max-width:min(88vw,420px);padding:22px 26px;text-align:center;color:#e8dfc8;background:#0d0f14;border:1px solid #8a6d3b;border-radius:8px;font:15px/1.5 system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.7)';
      box.appendChild(document.createElement('div')).style.cssText = 'font-size:18px;font-weight:600;margin-bottom:6px';
      box.appendChild(document.createElement('div')).style.cssText = 'opacity:.85;margin-bottom:16px';
      var b = box.appendChild(document.createElement('button'));
      b.type = 'button';
      b.textContent = 'Recarregar';
      b.style.cssText = 'padding:9px 22px;font:inherit;color:#14110a;background:#c9a959;border:0;border-radius:5px;cursor:pointer';
      b.onclick = function () { location.reload(); };
      document.body.appendChild(box);
    }
    box.children[0].textContent = title;
    box.children[1].textContent = detail;
  }

  function fatal(msg, stack) {
    if (alive) return;
    report(msg, stack);
    clearTimeout(timer);
    timer = setTimeout(function () {
      show('Não foi possível iniciar o jogo', 'Recarregue a página. Se continuar, tente de novo em alguns minutos.');
    }, SETTLE_MS);
  }

  window.addEventListener('error', function (e) {
    var el = e.target;
    if (el && el !== window && el.tagName) {
      // A stylesheet that did not arrive is asked for once more, dead or alive.
      if (el.tagName === 'LINK' && el.rel === 'stylesheet') {
        if (el.href.indexOf(RETRY_PARAM) < 0) el.href += (el.href.indexOf('?') < 0 ? '?' : '&') + RETRY_PARAM + '=1';
        else report('stylesheet failed: ' + el.getAttribute('href'));
      } else if (el.tagName === 'SCRIPT' && el.type === 'module') {
        fatal('module failed to load: ' + el.getAttribute('src'));
      }
      return;
    }
    if (alive) return;
    // Only our modules can stop the game: extensions, in-app browsers and the
    // decorative scripts of the login screen also raise errors on this page.
    var file = e.filename || '';
    var ours = file.indexOf(location.origin + '/') === 0 && /\/(c|js|vendor)\/.+\.js/.test(file) && !/login-atmosphere\.js/.test(file);
    if (!ours) { report('foreign: ' + e.message + ' @ ' + file); return; }
    fatal((e.message || 'error') + ' @ ' + (e.filename || '?') + ':' + (e.lineno || 0), e.error && e.error.stack);
  }, true);

  setTimeout(function () {
    if (alive || box) return;
    report('slow start: no sign of life after ' + SLOW_MS + ' ms');
    show('O jogo está demorando para abrir', 'A conexão pode estar lenta. Você pode esperar ou recarregar.');
  }, SLOW_MS);

  window.__brpcBoot = {
    // Folder this page's code is served from ('/r/<id>/' or '/'): bundled code
    // builds the address of its workers from here (tools/build/bundle.mjs).
    base: function () {
      var link = document.querySelector('link[rel="stylesheet"]');
      var pin = /^(.*\/r\/[^/]+\/)/.exec(link ? link.href : '');
      return pin ? pin[1] : location.origin + '/';
    },
    alive: function () {
      alive = true;
      clearTimeout(timer);
      if (box) { box.remove(); box = null; }
    },
    get isAlive() { return alive; },
  };
})();
