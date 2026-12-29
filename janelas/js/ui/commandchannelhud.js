// CommandChannelHUD — ficha no HUD enquanto o grupo está num canal de comando
// (ExOpenMPCC). Um toque abre a janela do canal (commandchannelwnd.js).

export class CommandChannelHUD {
  constructor(parent = document.body, { onOpen = () => {} } = {}) {
    const root = document.createElement('button');
    root.type = 'button';
    root.id = 'l2-commandchannel-hud';
    root.className = 'ar-party-extra-chip';
    root.style.display = 'none';
    root.addEventListener('pointerdown', e => e.stopPropagation());
    root.addEventListener('click', () => { root.blur(); onOpen(); });
    this.root = root;
    parent.appendChild(root);
  }

  /** channel = ccInfo or null (in a channel, summary not here yet). */
  setChannel(channel) {
    this.root.textContent = channel
      ? `Canal de Comando · ${channel.parties.length} grupos · ${channel.members}`
      : 'Canal de Comando';
  }

  show() { this.root.style.display = 'block'; }
  hide() { this.root.style.display = 'none'; }
}
