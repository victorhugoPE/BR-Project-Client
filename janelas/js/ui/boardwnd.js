// BoardWnd — Community Board (Alt+B). The page is the server's own HTML, drawn by
// the same parser the NPC dialogs use; this adds what only the board has:
// `Write` and `link` actions, item icons and a window that fits the screen.

import { NpcDialog } from './npcdialog.js';
import { Skin } from './skin.js';

const VIEWER = 'BoardWnd';
const WIDTH = 790;          // the server pages are written for 750
const HEIGHT = 520;
const BAR = 20;
const MARGIN = 6;
const TITLE = 'Comunidade';
const notice = text => `<html><body><br><br><center>${text}</center></body></html>`;

/** An action of the page -> what to send. `edits` is the page's VAR -> control. */
export function boardCommand(command, edits = new Map()) {
  const write = /^write\s+(.+)$/i.exec(command);
  if (write) {
    const [url, ...args] = write[1].trim().split(/\s+/);
    const value = name => (edits.has(name) ? String(edits.get(name).value ?? '') : name || '');
    return { op: 'boardWrite', url, args: [0, 1, 2, 3, 4].map(i => value(args[i])) };
  }
  const link = /^link\s+(\S+)$/i.exec(command);
  if (link) return { op: 'linkHtml', link: link[1] };
  return { op: 'bypass', command };
}

/** 'Icon.etc_adena_i00' -> the icon file, or null for any other texture. */
export function iconUrl(ref) {
  const name = /^icon\.([\w-]+)$/i.exec(String(ref || ''));
  return name ? `/gamedata/icons/${name[1]}.png` : null;
}

export class BoardWnd extends NpcDialog {
  constructor(parent = document.body, { onOpen = () => {}, onSend = () => {} } = {}) {
    super(parent, {
      windowName: VIEWER,
      rootId: 'l2-boardwnd',
      windowSpec: {
        width: WIDTH, height: HEIGHT, titleBarHeight: BAR, title: null, dock: null,
        frame: { x: 4, y: BAR + 4, width: WIDTH - 8, height: HEIGHT - BAR - 8 },
      },
      onBypass: command => onSend(boardCommand(command, this.edits)),
    });
    this.onOpen = onOpen;
    this.win.root.classList.add('ar-community-board');
    this.scroller.style.overflowX = 'auto';   // narrow screens: the page keeps its width
  }

  toggle(force) {
    if (!(force ?? !this.open)) return this.close();
    this.showPage(notice('Carregando...'));
    return this.onOpen();
  }

  show() { return this.toggle(true); }
  hide() { this.close(); }

  showPage(html) {
    const wasOpen = this.open;
    this.showHtml(html);
    this.win.setTitle(TITLE);
    this._fit();
    if (!wasOpen) this.onDefaultPosition();
  }

  offline() { this.showPage(notice('Entre no jogo para abrir a comunidade.')); }

  /** Values of the write forms (ShowBoard 1002): title at 10, text at 12. */
  fill(values) {
    const byName = { title: values[10], content: values[12] };
    for (const [name, el] of this.edits || []) {
      const value = byName[name.toLowerCase()];
      if (value != null) el.value = value.trim();
    }
  }

  _size() {
    return {
      w: Math.min(Skin.px(WIDTH), window.innerWidth - MARGIN * 2),
      h: Math.min(Skin.px(HEIGHT), window.innerHeight - MARGIN * 2),
    };
  }

  _fit() {
    const { w, h } = this._size();
    this.root.style.width = `${w}px`;
    this.win.body.style.height = `${h - Skin.px(BAR)}px`;
    this.view.style.width = `${w - Skin.px(8)}px`;
    this.view.style.height = `${h - Skin.px(BAR + 8)}px`;
    this._syncThumb();
  }

  onDefaultPosition() {
    const { w, h } = this._size();
    this.place({
      left: Math.max(0, Math.round((window.innerWidth - w) / 2)),
      top: Math.max(0, Math.round((window.innerHeight - h) / 2)),
    });
  }

  _bypass(attrs) {
    const action = String(attrs?.ACTION || '');
    return /^(write|link)\s/i.test(action) ? action : super._bypass(attrs);
  }

  _element(name, attrs, ctx) {
    const url = name === 'IMG' ? iconUrl(attrs.SRC) : name === 'BUTTON' ? iconUrl(attrs.FORE) : null;
    if (!url) return super._element(name, attrs, ctx);
    const el = name === 'BUTTON' ? super._element(name, attrs, ctx) : document.createElement('div');
    if (name === 'IMG') {
      el.className = 'npc-html-img';
      el.style.cssText = 'display:inline-block;vertical-align:top;'
        + `width:${Skin.px(parseInt(attrs.WIDTH, 10) || 32)}px;height:${Skin.px(parseInt(attrs.HEIGHT, 10) || 32)}px;`;
    }
    el.style.backgroundImage = `url("${url}")`;
    el.style.backgroundSize = '100% 100%';
    return el;
  }
}
