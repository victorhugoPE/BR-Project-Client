// login-screen.js — first scene and the login form
// Part of the client's glue (see main.js). Owns app.loginScreen: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { installSavedAccounts } from '../ui/saved-accounts.js';
import { installWorldInspection, measureWorldPlacement } from '../world-inspection.js';
import { gatewayUrl, deviceId } from '../net.js';
import { installServerStep } from '../ui/server-select.js';
import { installCreateAccount } from '../ui/create-account.js';
import { installLoginKeyboard } from '../ui/login-keyboard.js';
import { chooseInitialScene } from '../scene-selection.js';

export function createLoginScreen(app) {
  // Scene and character lists, then the first scene when there is no login screen
  async function loadFirstScene() {
    const [scenes, mf] = await Promise.all([
      fetch('/scenes').then(r => r.json()),
      fetch('/characters/manifest.json').then(r => r.json()).catch(() => ({ models: [] })),
    ]);
    app.world.manifest = mf.models || [];
    app.world.availableScenes = scenes;
    app.world.entities.manifest = app.world.manifest;

    app.shell.scenePicker.innerHTML = scenes.length
      ? scenes.map(s => `<option value="${s}">${s}</option>`).join('')
      : '<option value="">(no scenes)</option>';
    app.shell.charPicker.innerHTML = app.world.manifest
      .map(m => `<option value="${m.id}">${m.className} (${m.gender})</option>`).join('');

    const defaultChar = app.world.manifest.find(m => m.id === 'human_fighter_m') || app.world.manifest[0];
    if (defaultChar) app.shell.charPicker.value = defaultChar.id;

    app.shell.scenePicker.addEventListener('change', () => app.sceneLoad.loadScene(app.shell.scenePicker.value));
    app.shell.charPicker.addEventListener('change', () => app.characterLoad.loadCharacter(app.shell.charPicker.value));

    // Se a tela de login oficial estiver ativa e o jogo estiver offline,
    // NÃO carrega o mundo antigo nem o personagem para evitar sobreposição visual.
    if (!document.getElementById('login-screen')) {
      const initialScene = chooseInitialScene(scenes);
      if (scenes.length) await app.sceneLoad.loadScene(initialScene);
      if (defaultChar && !app.session.online) {
        try {
          await app.characterLoad.loadCharacter(defaultChar.id);
        } catch (charErr) {
          console.warn('[boot] preview de personagem offline indisponível:', charErr?.message || charErr);
        }
      }
      app.shell.curtain.hide(app.shell.bootCurtain);
    }
    if (app.shell.inspectionRequest) {
      app.characterLoad.visitInspection(app.shell.inspectionRequest);
      installWorldInspection({ visit: app.characterLoad.navigateInspection, readState: app.characterLoad.inspectionState,
        measure:()=>measureWorldPlacement({character: app.world.character,terrain: app.world.terrain}),
        compare: legacyStretch => app.characterLoad.navigateInspection({ ...app.shell.inspectionRequest, legacyStretch }),
      });
    }
    if (!scenes.length) {
      app.session.setLoading('no scene packages in assets/world/ yet');
      app.session.setStatus('no scenes');
    }
    // Browser readiness gate: no network callbacks before their windows and
    // source buffers exist. This is not an original-client login UI claim.
    app.shell.onlineToggle.disabled = false;
  }

  function installLoginScreen() {
    // --- Official Interlude C6 Login Screen Controller ---
    const loginScreen = document.getElementById('login-screen');
    const loginAcc = document.getElementById('login-account');
    const loginPass = document.getElementById('login-password');
    const loginBtn = document.getElementById('login-btn');
    const loginStatus = document.getElementById('login-status');
    const loginAudio = document.getElementById('login-audio');

    if (loginScreen && loginAcc && loginPass && loginBtn) {
      // Audio was attempted before boot; no second delayed retry is needed.
      // Browsers that block autoplay are handled by startLoginAudio().

      // Credentials are only kept when the player ticks "Lembrar conta e senha
      // neste dispositivo" (js/ui/saved-accounts.js, owner decision 2026-12-16);
      // otherwise both values are typed for each attempt. The fields are NOT cleared
      // here: the form is usable before boot ends, so clearing at this point
      // erased whatever the player had already typed (slow links, VPS).
      loginAcc.setAttribute('autocomplete', 'off');
      loginPass.setAttribute('autocomplete', 'new-password');
      localStorage.removeItem('brpc.account');
      localStorage.removeItem('brpc.password');

      installLoginKeyboard();
      const createAccount = installCreateAccount({
        loginWindow: document.getElementById('login-window'),
        gatewayUrl,
        onCreated: (login) => {
          loginAcc.value = login;
          loginPass.value = '';
          loginPass.focus();
          loginStatus.textContent = `Account "${login}" created. Enter your password to log in.`;
          loginStatus.className = 'login-status login-success';
        },
      });

      const savedAccounts = installSavedAccounts({
        panel: document.getElementById('saved-accounts'),
        list: document.querySelector('#saved-accounts .saved-acc-list'),
        closeBtn: document.querySelector('#saved-accounts .saved-acc-close'),
        toggleBtn: document.getElementById('saved-acc-toggle'),
        checkbox: document.getElementById('login-remember'),
        accInput: loginAcc,
        passInput: loginPass,
        startClosed: window.matchMedia?.('(max-width: 1000px)').matches,
      });

      const doLogin = () => {
        const acc = loginAcc.value.trim();
        const pass = loginPass.value.trim();
        if (!acc) {
          loginStatus.textContent = 'Please enter your Account ID.';
          loginStatus.className = 'login-status login-error';
          return;
        }
        if (!pass) {
          loginStatus.textContent = 'Please enter your password.';
          loginStatus.className = 'login-status login-error';
          return;
        }

        localStorage.removeItem('brpc.account');
        localStorage.removeItem('brpc.password');

        // Sincroniza com os inputs legados da dev-bar
        const devAcc = document.getElementById('account-input');
        const devPass = document.getElementById('password-input');
        if (devAcc) devAcc.value = acc;
        if (devPass) devPass.value = pass;

        savedAccounts.noteAttempt(acc, pass);   // saved only if the server accepts it (auth_ok)
        loginStatus.textContent = 'Connecting to server…';
        loginStatus.className = 'login-status';
        loginBtn.disabled = true;

        // Conecta ao Gateway se offline
        if (!app.session.online) {
          app.connection.setOnline(true);
          if (app.shell.onlineToggle) app.shell.onlineToggle.checked = true;
        } else {
          app.world.net.send('login', { account: acc, password: pass, deviceId: deviceId() });
        }
      };

      const LOGIN_FAIL_TEXT = {
        wrong_password: 'Senha incorreta.',
        account_blocked: 'Esta conta está bloqueada.',
        account_in_use: 'Esta conta já está conectada. Tente de novo em instantes.',
        too_many_attempts: 'Muitas tentativas com senha errada. Aguarde alguns minutos e tente de novo.',
        server_full: 'O servidor está cheio. Tente mais tarde.',
        server_maintenance: 'O servidor está em manutenção.',
        server_error: 'Erro no servidor. Tente mais tarde.',
      };

      // F5 com a chave da aba: reconecta direto, sem pedir conta e senha
      const resume = app.connection.readResume();
      const resumeFallback = (text) => {
        app.connection.resumeAttempt = null;
        document.documentElement.classList.remove('brpc-resuming');
        app.shell.startLoginAudio();
        loginBtn.disabled = false;
        loginStatus.textContent = text;
        loginStatus.className = 'login-status login-error';
      };
      app.world.net.on('resume_failed', () => resumeFallback('Sessão expirada. Entre com sua conta.'));
      app.world.net.on('login_fail', (msg) => {
        // The gateway ends this connection after a failed login: drop it here
        // too, so the next attempt opens a fresh one instead of reusing it.
        app.connection.setOnline(false);
        if (app.shell.onlineToggle) app.shell.onlineToggle.checked = false;
        if (app.connection.resumeAttempt) { resumeFallback('Não foi possível entrar. Tente novamente.'); return; }
        // Gateway reason (gateway/src/bridge.js LOGIN_FAIL_REASONS / _rejectLogin).
        if (msg?.reason === 'account_not_found') {
          const login = loginAcc.value.trim().toLowerCase();
          resumeFallback('');
          loginPass.value = '';
          createAccount.openFor(login, `A conta "${login}" não existe. Crie uma nova conta.`);
          return;
        }
        resumeFallback(LOGIN_FAIL_TEXT[msg?.reason] || 'Não foi possível entrar. Tente novamente.');
        if (msg?.reason === 'wrong_password') { loginPass.value = ''; loginPass.focus(); }
      });
      app.world.net.on('close', () => { if (app.connection.resumeAttempt) resumeFallback('Não foi possível reconectar. Entre com sua conta.'); });
      if (resume) {
        app.connection.resumeAttempt = resume;
        loginStatus.textContent = 'Reconectando ao seu personagem…';
        const caption = resume.select && document.querySelector('#login-resume span');
        if (caption) caption.textContent = 'Voltando à seleção de personagem…';
        loginStatus.className = 'login-status';
        loginBtn.disabled = true;
        app.connection.setOnline(true);
        if (app.shell.onlineToggle) app.shell.onlineToggle.checked = true;
      }

      loginBtn.addEventListener('click', doLogin);
      loginPass.addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
      loginAcc.addEventListener('keydown', (e) => {
        // Enter or Tab in Conta -> Senha (the saved-accounts icon is skipped)
        if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
          e.preventDefault();
          loginPass.focus();
        }
      });

      // Sai da tela de login (música em fade) quando o jogador entra no mundo.
      app.connection.dismissLoginScreen = () => {
        if (loginAudio && !loginAudio.paused) {
          const fadeInterval = setInterval(() => {
            if (loginAudio.volume > 0.05) {
              loginAudio.volume = Math.max(0, loginAudio.volume - 0.05);
            } else {
              clearInterval(fadeInterval);
              loginAudio.pause();
            }
          }, 50);
        }
        loginScreen.style.transition = 'opacity 0.4s ease';
        loginScreen.style.opacity = '0';
        setTimeout(() => {
          loginScreen.remove();
          app.world.mobileControls?.activateGameplayControls?.();
        }, 400);
      };

      // Segunda etapa da caixa: servidores. "Voltar" desconecta e devolve o login.
      const loginWindow = document.getElementById('login-window');
      const backToLogin = (text = '', kind = '') => {
        app.connection.loginServerStep.stop();
        app.connection.pendingAuthChars = null;
        loginWindow.dataset.mode = 'login';
        loginBtn.disabled = false;
        loginPass.value = '';
        loginStatus.textContent = text;
        loginStatus.className = kind ? `login-status login-${kind}` : 'login-status';
      };
      app.connection.loginServerStep = installServerStep({
        loginWindow,
        net: app.world.net,
        onConfirm: () => {
          const chars = app.connection.pendingAuthChars || [];
          app.connection.pendingAuthChars = null;
          app.connection.dismissLoginScreen();
          app.entry.continueAfterAuth(chars);
        },
        onBack: () => {
          app.connection.setOnline(false);
          if (app.shell.onlineToggle) app.shell.onlineToggle.checked = false;
          backToLogin();
          loginPass.focus();
        },
      });
      app.world.net.on('auth_ok', () => {
        savedAccounts.onAuthOk();
        loginStatus.textContent = '';
        loginStatus.className = 'login-status';
      });
      app.world.net.on('close', () => {
        if (app.connection.loginServerStep.isOpen()) backToLogin('Conexão interrompida. Tente conectar novamente.', 'error');
      });

      app.world.net.on('error', () => {
        app.connection.resumeAttempt = null;
        document.documentElement.classList.remove('brpc-resuming');
        loginBtn.disabled = false;
        loginStatus.textContent = 'Cannot reach game server. Check gateway connection.';
        loginStatus.className = 'login-status login-error';
      });
    }
  }

  Object.assign(app.loginScreen, {
    loadFirstScene, installLoginScreen,
  });

  return {};
}
