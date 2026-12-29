// party-extra.js — party positions, radar marks, party matching and command channel
// Part of the client's glue (see main.js). Owns app.partyExtra: other parts read it,
// and change it only through what this file offers (tools/gate/check-owners.mjs).

import { WndMgr } from '../ui/wndmgr.js';
import { PartyMatchWnd } from '../ui/partymatchwnd.js';
import { CommandChannelHUD } from '../ui/commandchannelhud.js';
import { CommandChannelWnd } from '../ui/commandchannelwnd.js';
import { confirmDialog } from '../ui/confirm-dialog.js';
import { setPartyPositions, radarControl, clearOverlay } from '../ui/map-overlay.js';

export function createPartyExtra(app) {
  let channelWnd = null;

  const send = (op, data) => { if (app.session.online) app.world.net.send(op, data); };

  // Called by boot after the skin is ready
  function mountWindows() {
    app.windowsMain.windows.mount('PartyMatchWnd', PartyMatchWnd, w => { app.ui.partyMatchWnd = w; }, () => {
      app.ui.partyMatchWnd = new PartyMatchWnd(document.body, { send, getSelfId: () => app.session.selfId });
      WndMgr.register('PartyMatchWnd', app.ui.partyMatchWnd, { handle: app.ui.partyMatchWnd.win.bar });
    });

    app.windowsMain.windows.mount('CommandChannelWnd', CommandChannelWnd, w => { channelWnd = w; }, () => {
      channelWnd = new CommandChannelWnd(document.body, {
        send,
        getSelf: () => ({ id: app.session.selfId, name: app.session.selfName }),
        onChat: () => {
          app.ui.chat.open();
          app.ui.chat.input.value = '##';
        },
      });
      WndMgr.register('CommandChannelWnd', channelWnd, { handle: channelWnd.win.bar });
    });

    app.windowsMain.windows.mount('CommandChannelHUD', CommandChannelHUD, w => { app.ui.commandChannelHUD = w; }, () => {
      app.ui.commandChannelHUD = new CommandChannelHUD(document.body, { onOpen: () => channelWnd?.show() });
    });
  }

  function setChannel(info) {
    app.ui.commandChannelHUD?.setChannel(info);
    channelWnd?.setChannel(info);
  }

  function openChannel() {
    setChannel(null);
    app.ui.commandChannelHUD?.show();
    send('ccRefresh');
  }

  function closeChannel() {
    app.ui.commandChannelHUD?.hide();
    channelWnd?.reset();
  }

  function reset() {
    clearOverlay();
    app.ui.partyMatchWnd?.reset();
    closeChannel();
  }

  async function ask(title, text, op) {
    const accept = await confirmDialog({ title, text, confirmLabel: 'Aceitar', cancelLabel: 'Recusar' });
    send(op, { accept });
  }

  return {
    mountWindows,
    // app.world.net exists from here on: register the server messages
    start() {
      const on = (op, fn) => app.world.net.on(op, fn);
      for (const op of ['close', 'enterWorld']) on(op, reset);

      on('partyPositions', msg => setPartyPositions(msg.list.filter(m => m.id !== app.session.selfId)));
      on('party', (msg) => { if (!msg.members?.length) setPartyPositions([]); });
      on('radarControl', radarControl);

      on('partyRooms', msg => app.ui.partyMatchWnd?.setRooms(msg.rooms));
      on('partyRoom', msg => app.ui.partyMatchWnd?.setRoom(msg));
      on('partyRoomMembers', msg => app.ui.partyMatchWnd?.setMembers(msg.mode, msg.members));
      on('partyRoomMember', msg => app.ui.partyMatchWnd?.applyMember(msg.mode, msg.member));
      on('partyRoomClosed', () => app.ui.partyMatchWnd?.closeRoom());
      on('partyWaiting', msg => app.ui.partyMatchWnd?.setWaiting(msg.players));
      on('partyRoomAsk', msg => ask('Sala de Grupo', `${msg.from} chamou você para a sala de grupo.`, 'partyRoomAnswer'));

      on('ccOpen', openChannel);
      on('ccClose', closeChannel);
      on('ccAsk', msg => ask('Canal de Comando', `${msg.from} chamou o seu grupo para o canal de comando.`, 'ccAnswer'));
      on('ccInfo', setChannel);
      on('ccPartyUpdate', (msg) => {
        channelWnd?.applyParty(msg);
        if (channelWnd?.channel) app.ui.commandChannelHUD?.setChannel(channelWnd.channel);
      });
      on('ccPartyMembers', msg => channelWnd?.setPartyMembers(msg.members));
    },
  };
}
