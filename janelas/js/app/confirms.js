// confirms.js — confirmation box, duel answer and return to character selection
// Part of the client's glue (see main.js). Owns app.confirms: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { WndMgr } from '../ui/wndmgr.js';
import { DuelAskWnd } from '../ui/duelwnd.js';
import { ServerConfirmWnd } from '../ui/serverconfirmwnd.js';
import { confirmDialog, statusDialog } from '../ui/confirm-dialog.js';
import { createLogoutFlow } from '../ui/logout-flow.js';
import { zoneAt } from '../ui/zonetitle.js';
import { sysMsgMeta, skillMeta, itemMeta, renderSysMsg } from '../gamedata.js';

const RESURRECTION = [332, 1510];

export function createConfirms(app) {
  let wnd = null;
  let restartFlow = null;
  let restartDialog = null;
  let chain = Promise.resolve();   // as perguntas aparecem na ordem em que chegaram
  let generation = 0;              // descarta as de uma sessão que acabou

  // Called by boot after the skin is ready
  function mountWindows() {
    app.windowsMain.windows.mount('DuelAskWnd', DuelAskWnd, w => { app.ui.duelAskWnd = w; }, () => {
      // original Duelo 1v1 e Balões de Loja Pessoal 3D
      const answer = (accept, party) => { if (app.session.online) app.world.net.send('duelAnswer', { accept, party }); };
      app.ui.duelAskWnd = new DuelAskWnd(document.body, {
        onAccept: party => answer(true, party),
        onReject: party => answer(false, party),
      });
      WndMgr.register('DuelAskWnd', app.ui.duelAskWnd, { handle: app.ui.duelAskWnd.win.bar });
    });
    wnd = new ServerConfirmWnd(document.body, {
      onAnswer: reply => { if (app.session.online) app.world.net.send('dlgAnswer', reply); },
    });
  }

  // Mesmo montador de texto das SystemMessage do chat; o lugar (tipo 7) vira o nome da região.
  async function questionText(msg) {
    const [meta, skills, items, names] = await Promise.all(
      [sysMsgMeta(), skillMeta(), itemMeta(), app.connection.npcNames()]);
    const zones = msg.params.some(p => p.type === 7) ? await app.ui.zoneTitleWnd?.ready : null;
    const params = msg.params.map(p => (p.type !== 7 ? p : {
      type: 0, value: (zones && zoneAt(zones, p.value)?.name.split('\n')[0]) || 'um lugar distante',
    }));
    return renderSysMsg(meta, msg.id, [], skills, params, items, names);
  }

  function ask(msg) {
    const asked = generation;
    chain = chain.then(async () => {
      const text = await questionText(msg);
      if (asked === generation) wnd?.queue.push({ ...msg, text });
    }).catch(e => app.diagnostics.clientLog.error('confirmDlg', e));
  }

  function reset() {
    ++generation;
    wnd?.queue.drop();
    restartFlow?.cancel();
    app.ui.duelAskWnd?.dismiss();
  }

  // Volta à seleção sem sair da conta (RequestRestart). O servidor recusa em combate,
  // e o autofarm mantém o combate: o mesmo vaivém do "Sair do jogo".
  function requestRestart() {
    if (!app.session.online) { location.reload(); return; }
    confirmDialog({
      title: 'Trocar de personagem', text: 'Voltar à seleção de personagem?',
      confirmLabel: 'Voltar', cancelLabel: 'Cancelar',
    }).then(ok => { if (ok) restartFlow.start(); });
  }

  // Onde o servidor não deixa reiniciar (SystemMessage 779), insistir não adianta.
  function cancelRestart() { restartFlow?.cancel(); }

  Object.assign(app.confirms, {
    requestRestart, cancelRestart,
  });

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      restartFlow = createLogoutFlow({
        sendLogout: () => { if (app.session.online) app.world.net.send('restart'); },
        stopAutofarm: () => { if (app.ui.autofarmToggle?.on) app.ui.autofarmToggle.tap(); },
        setStatus: (text) => {
          if (text == null) { restartDialog?.close(); restartDialog = null; return; }
          restartDialog ||= statusDialog({ title: 'Trocar de personagem',
            onCancel: () => { restartDialog = null; restartFlow.cancel(); } });
          restartDialog.setText(text);
        },
        onGiveUp: () => app.ui.chat.addSystem('Não foi possível voltar à seleção de personagem.'),
      });
      app.world.net.on('confirmDlg', ask);
      app.world.net.on('restartResult', (msg) => {
        if (!msg.ok) return;   // o motivo chega como SystemMessage; o pedido se repete
        reset();
        app.connection.returnToSelect(msg.token);
      });
      app.world.net.on('revive', (msg) => {
        if (msg.id === app.session.selfId) wnd?.queue.drop(q => RESURRECTION.includes(q.id));
      });
      app.world.net.on('close', reset);
    },
  };
}
