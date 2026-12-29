// SilentTargetStatusWnd — the target window of the Silent Dark interface.
//
// Every rect comes from TargetStatusWnd in Silent Dark R2's interface.xdat (190x46)
// and the art from its L2UI_CH3.u (served from /gamedata/ui-silent/target/). What is
// shown for each target follows HandleTargetUpdate in its interface.u: a coloured name
// plus "cur / max" over one HP bar for attackable NPCs, ourselves and our pet; a CP
// strip above it for other players; only the name for peaceful NPCs. The package
// zeroes the size of its MP bar (barMP), so MP never shows.
// Not ported: DamageCalcBtn / Fast Actions, whose windows do not exist here.
//
// Same surface as TargetStatusWnd (targetstatuswnd.js): `?target=cliente` brings that back.

import { WndMgr } from './wndmgr.js';
import { isMobileMode } from './mobile-layout.js';
import { TargetStatusWnd, conColor } from './targetstatuswnd.js';

const WND = 'TargetStatusWnd';
const WIDTH = 190, HEIGHT = 46;
const DEFAULT_NAME_COLOR = '#DCDCDC';

const div = (className, parent) => {
  const el = document.createElement('div');
  el.className = className;
  parent.appendChild(el);
  return el;
};

export class SilentTargetStatusWnd {
  constructor(parent = document.body, { onClose = null } = {}) {
    this.w = WIDTH;
    this.h = HEIGHT;
    this.onClose = onClose;
    this.target = null;

    const root = document.createElement('div');
    root.id = 'l2-targetstatuswnd';
    root.className = 'sd-target brpc-wnd brpc-wnd--bare';   // brpc-wnd: touches never reach the camera
    root.style.cssText = `position:fixed;width:${WIDTH}px;height:${HEIGHT}px;z-index:14;display:none;`;
    this.root = root;

    div('sd-target-glow', root);
    this.nameEl = div('sd-target-name', root);
    this.cpBar = div('sd-target-cp', root);
    this.hpBar = div('sd-target-hp', root);
    this.hpFill = div('sd-target-hp-fill', this.hpBar);
    this.hpText = div('sd-target-value', root);

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'sd-target-close';
    this.closeBtn.title = 'Cancel Target';
    this.closeBtn.addEventListener('pointerdown', (e) => e.preventDefault());   // never starts a window drag
    this.closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
      this.onClose?.();
    });
    root.appendChild(this.closeBtn);
    parent.appendChild(root);

    WndMgr.register(WND, this);
    if (isMobileMode() || !root.style.left) this.onDefaultPosition();
  }

  /** The spot the owner chose for the target window (2026-12-10), not the package's top centre. */
  onDefaultPosition() { TargetStatusWnd.prototype.onDefaultPosition.call(this); }

  place(o = {}) { return TargetStatusWnd.prototype.place.call(this, o); }

  setTarget(id, name, { kind = 'npc', color = null, level = null, noMp = false, own = false } = {}) {
    this.target = { id, name, kind, color, level, noMp, hp: null, maxHp: null, mp: null, maxMp: null };
    this.nameEl.textContent = name || `#${id}`;
    this.nameEl.style.color = conColor(color) || DEFAULT_NAME_COLOR;
    // noMp marks an attackable NPC and own is us or our pet; any other NPC is peaceful: no bar.
    const hasBar = kind !== 'npc' || noMp || own;
    this.hpBar.hidden = this.hpText.hidden = !hasBar;
    this.cpBar.hidden = kind !== 'player' || own;
    this.hpFill.style.width = '0%';
    this.hpText.textContent = '';
    this.show();
  }

  setColor(diff) {
    if (!this.target) return;
    this.target.color = diff;
    this.nameEl.style.color = conColor(diff) || DEFAULT_NAME_COLOR;
  }

  updateStatus(hp, maxHp, mp, maxMp) {
    if (!this.target) return;
    Object.assign(this.target, { hp, maxHp, mp, maxMp });
    if (!(maxHp > 0)) return;
    const current = Math.max(0, hp || 0);
    this.hpFill.style.width = `${Math.min(100, (current / maxHp) * 100)}%`;
    this.hpText.textContent = `${current} / ${maxHp}`;
  }

  show() { this.root.style.display = 'block'; }

  hide() {
    this.target = null;
    this.root.style.display = 'none';
  }
}
