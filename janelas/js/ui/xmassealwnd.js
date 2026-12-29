// xmassealwnd.js — ShowXMasSeal (0xF2): the seal the player opened from the inventory.
// The original draws a seal picture the client does not export; this shows the item itself.

import { makeClientWindow } from './kit-cliente.js';
import { WndMgr } from './wndmgr.js';
import { itemMeta, itemInfo } from '../gamedata.js';
import { attachItemTooltip } from './tooltip.js';

const WIDTH = 220;

export class XMasSealWnd {
  constructor(parent = document.body) {
    this.win = makeClientWindow({ title: 'Selo de Natal', width: WIDTH, id: 'ar-world-fx-seal' });
    this.win.root.classList.add('ar-world-fx-seal');
    this.icon = document.createElement('img');
    this.icon.className = 'ar-world-fx-seal-icon';
    this.icon.alt = '';
    this.name = document.createElement('p');
    this.name.className = 'ar-world-fx-seal-name';
    this.win.body.append(this.icon, this.name);
    this.itemId = null;
    attachItemTooltip(this.icon, () => (this.itemId == null ? null : { itemId: this.itemId, name: this.name.textContent, count: 1 }));
    parent.appendChild(this.win.root);
    WndMgr.register('XMasSealWnd', this.win, { handle: this.win.bar });
  }

  async open(itemId) {
    this.itemId = itemId;
    this.icon.style.display = 'none';
    this.name.textContent = '';
    this.win.place({ left: Math.max(8, Math.round((window.innerWidth - WIDTH) / 2)), top: Math.max(8, Math.round(window.innerHeight * 0.2)) });
    this.win.show();
    const info = itemInfo(await itemMeta(), itemId);
    if (this.itemId !== itemId) return;
    this.name.textContent = info.name;
    if (info.icon) { this.icon.src = info.icon; this.icon.style.display = ''; }
  }

  hide() { this.win.hide(); }
}
