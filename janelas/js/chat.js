// ClientSkin runtime — ChatWnd, retail geometry + the port's chat behavior.
//
// Layout (tier 1,: ChatWnd 348x187,
// ChatWndHeadTex 348x18 at (0,0), ChatTabCtrl 320x23 at (23,-23),
// ChatEditBox 303x16 at (39,-6), LanguageTexture 15x15 at (24,-5),
// ChatFilterBtn/MessengerBtn/PartyMatchingBtn 15x15 at x=5.
// NEGATIVE y = far-edge anchoring (§1): the control's BOTTOM edge sits at
// windowHeight + y — ChatEditBox (-6, h16) => bottom 181, ChatTabCtrl
// (-23, h23) => bottom 164, ChatWndBottomTex (h18) -46 => divider at
// 123-141, ChatWndBottomTex1 (h46) 0 => bottom chrome 141-187. That decode
// puts every control inside the window and matches retail exactly; the
// doc's low-confidence flag on BottomTex1's y=0 resolves to "flush with
// the bottom edge" under this anchoring (confirmed against the render).
//
// The body texture was MISSING until 2026-08: _buildAll painted the head
// strip and both bottom bands but never ChatWndBodyTex, so the chat log had
// no background at all and the lines sat straight on the 3D scene. Its rect
// is fully mined: x=0 y=18, autosize [1,1] insets [0,-82] => 348x105, i.e.
// exactly the band between the head strip and the divider.
//
// REQUESTED DEVIATION (2026-10-28): the strip shows SIX tabs — the five
// retail ones plus 'system' — and each tab keeps its own scrollback. The
// retail filter rows already SAY that (bSystem is 1 in every tab), so this
// is a visibility split, not a new filter semantic: 'all' is the union of
// the other five, and every line the tab shows is a line the log already
// holds. Two consequences worth naming:
//   * The first five tabs no longer grow their per-tab history past the
//     shared RENDER cap of 60 rows — that is what makes the filter cheap
//     and the memory bounded. History is a summary of the same log.
//   * MergeTab still folds the channel tabs back into NORMAL on
//     onDefaultPosition; it now selects 'all' instead (same idea, one
//     line), because 'system' has no retail counterpart to merge into.
// TAB_CHANNEL and the send side are unchanged: plain text still goes to the
// SELECTED tab's channel, and 'system' has no channel of its own.
//
// COLORS: evidence chain (docs task): ChatWnd.uc:401-407 parses ColorR/G/B
// FROM THE MESSAGE — chat line colors are assigned by the native layer,
// and the per-say-type table lives only in original client (tier 5, not mined
// yet). Until it is, channel colors below are AUTHORED; sysmsg colors ARE
// sourced per message from systemmsg-e.dat (assets/gamedata/systemmsg.json).

import { comandoDeBarra } from './ponte/comandos.js';
import { Layout } from './ui/layout.js';
import { Skin } from './ui/skin.js';
import { Font } from './ui/font.js';
import { WndMgr } from './ui/wndmgr.js';
import { ChatFilterWnd } from './ui/chatfilterwnd.js';
import { SystemMsgWnd } from './ui/systemmsgwnd.js';
import { applyWndStandard } from './ui/wnd-standard.js';
import { isMobileMode, mobileChatBottom, mobileChatMaxH, mobileChatInitialH, MOBILE_CHAT_MIN_H } from './ui/mobile-layout.js';
import { attachScrollIndicator, attachTopResize } from './ui/scroll-indicator.js';
import { createVoiceInput, voiceInputSupported } from './ui/voice-input.js';
import { ChatFeed } from './ui/chat-feed.js';

const WND = 'ChatWnd';
// Modo do teclado (botão abaixo do filtro, só desktop):
//   'wasd' — padrão: W/A/S/D movem, Enter abre o campo para digitar;
//   'chat' — teclas de texto vão direto para o campo, WASD não move.
const KEY_MODE_STORE = 'brpc.chatKeyMode';

// Channel colors: the original table, inline
// constants at the say-type switch in original client). This
// replaces the AUTHORED set. Note the corrected say-type ids: 15 =
// PARTYROOM_COMMANDER, 16 = PARTYROOM_ALL, 17 = HERO_VOICE (gateway/README
// agrees; an older comment had 15=HERO). HERO_VOICE has no dedicated case
// in this build — it renders in the default grey #DCDCDC.
const CHANNELS = {
  0: { name: 'all', color: '#DCDCDC' },
  1: { name: 'shout', color: '#FF7200' },
  2: { name: 'tell', color: '#FF00FF' },
  3: { name: 'party', color: '#00FF00' },
  4: { name: 'clan', color: '#7D77FF' },
  6: { name: 'petition', color: '#80FFFF' },
  7: { name: 'petitiongm', color: '#80FFFF' },
  8: { name: 'trade', color: '#EAA5F5' },
  9: { name: 'alliance', color: '#77FF99' },
  10: { name: 'announce', color: '#80FFFF' },
  15: { name: 'commander', color: '#FF9695' },
  16: { name: 'partyroom', color: '#FFF8B2' },
  17: { name: 'hero', color: '#DCDCDC' },
  18: { name: 'critical', color: '#7B7DF2' },
};
// Say type 0 IS the default arm of that switch, so the fallback for an
// unknown channel is CHANNELS[0]'s own colour rather than a second copy of it.
const DEFAULT_CHAT_COLOR = CHANNELS[0].color;

// System-line colours. AUTHORED — see the COLORS note above: the native layer
// assigns line colour and that table is still unmined. What is NOT guessed is
// where each colour comes from at runtime: a sysmsg line carries its own
// colour from systemmsg-e.dat (sysMsgColor) and takes it when it has one, so
// these three are the fallback for the lines that carry no per-message colour
// at all — addSystem's own notes and any sysmsg whose id is unknown.
// Sourced later means the same line goes back to grey rather than being
// tinted a colour the dat never gave it.
const SYS = {
  info: '#FFD75A',      // yellow — notes and status
  gain: '#7FF4FF',      // cyan   — rewards (exp, sp, loot)
  error: '#FF5A5A',     // red    — refusals and failures
};
// name -> say type, inverted from the table above so a command handler never
// types a say-type id (original client say-type switch, ids per
// gateway/README).
const SAY = Object.fromEntries(
  Object.entries(CHANNELS).map(([id, c]) => [c.name, Number(id)]));

// ChatWnd.uc CheckFilter maps each say type to one filter flag:
//   bNormal->0  bShout->1  bWhisper->2  bParty->3  bClan->4  bTrade->8
//   bAlly->9  bHero->17  bUnion->15,16
// and announces (10, 18) plus pet chat return true unconditionally, in every
// tab. bSystem gates the sysmsg lines and is 1 in ALL FIVE tabs — the port
// used to hide system lines everywhere but "All".
const ALWAYS = [10, 18];              // CHAT_ANNOUNCE, CHAT_CRITICAL_ANNOUNCE
const FLAG_CHANNEL = {
  bNormal: [0], bShout: [1], bWhisper: [2], bParty: [3], bClan: [4],
  // say-type ids, transcribed from ChatWnd.uc CheckFilter (uc:640-696)
  bTrade: [SAY.trade], bAlly: [SAY.alliance], bHero: [SAY.hero],
  bUnion: [SAY.commander, SAY.partyroom],
};

// Transcribed verbatim from ChatWnd.uc SetDefaultFilterValue (uc:698-777),
// in the CHAT_WINDOW_* constant order. `system` is bSystem.
//
// The label is the retail tab name plus the SAY-TYPE PREFIX a player types to
// reach that channel (gateway/README.md §"Chat channels"; `+` trade, `#`
// party, `@` clan, `$` alliance — All is plain chat and System has no say
// type). Retail names the tabs with the plain name alone; the prefix is a
// usability addition, and it is dropped again when it does not fit the tab's
// own share of the strip (see _tabLabel), so the art is never clipped by it.
const TABS = [
  ['all', 'All', {
    system: 1, bNormal: 1, bShout: 1, bClan: 1, bParty: 1, bTrade: 0,
    bWhisper: 1, bAlly: 0, bHero: 0, bUnion: 1,
  }, ''],
  ['trade', 'Trade', {
    system: 1, bNormal: 0, bShout: 1, bClan: 0, bParty: 0, bTrade: 1,
    bWhisper: 1, bAlly: 0, bHero: 0, bUnion: 0,
  }, '+'],
  ['party', 'Party', {
    system: 1, bNormal: 0, bShout: 1, bClan: 0, bParty: 1, bTrade: 0,
    bWhisper: 1, bAlly: 0, bHero: 0, bUnion: 0,
  }, '#'],
  ['clan', 'Clan', {
    system: 1, bNormal: 0, bShout: 1, bClan: 1, bParty: 0, bTrade: 0,
    bWhisper: 1, bAlly: 0, bHero: 0, bUnion: 0,
  }, '@'],
  ['alliance', 'Alliance', {
    system: 1, bNormal: 0, bShout: 1, bClan: 0, bParty: 0, bTrade: 0,
    bWhisper: 1, bAlly: 1, bHero: 0, bUnion: 0,
  }, '$'],
];

const SYSTEM_TABS = ['all'];

// The say type un-prefixed text goes to when a given tab is selected. Retail
// routes a plain line to the active tab's channel (the "All"/NORMAL tab is
// say type 0); the Trade/Party/Clan/Alliance tabs send to their own channel.
// Keyed by the TABS[].0 tab key, resolved through SAY so no say-type id is
// typed here.
const TAB_CHANNEL = {
  all: 0, trade: SAY.trade, party: SAY.party,
  clan: SAY.clan, alliance: SAY.alliance,
};

/** The channel ids a tab shows, expanded from its filter row. */
function visibleChannels(filter) {
  const out = new Set(ALWAYS);
  for (const [flag, chans] of Object.entries(FLAG_CHANNEL)) {
    if (filter[flag]) for (const c of chans) out.add(c);
  }
  return out;
}

export class ChatBox {
  constructor(rootEl, logEl, inputEl, { onSend } = {}) {
    this.onSend = onSend || (() => {});
    // Full line records (see _record). `all` is append-ordered; `perTab` holds
    // the same records by the tab they belong to, which is requirement 1's
    // "separate message history per tab". `all` is NOT a second copy to keep
    // in step — historyFor('all') is just this list.
    this.allLines = [];
    this.perTab = new Map();
    // AUTHORED scrollback depth. ChatWnd.uc keeps its history in the native
    // NCHtmlObject and never states a line cap, and no xdat record carries
    // one, so this is the port's own ring size — a memory bound, not a
    // retail number. It is PER TAB: one tab's noise must not evict another's
    // tail.
    this.maxLines = 60;
    this.filter = 'all';

    // Sent-text recall (Up/Down in the input). ChatWnd.uc has no such field
    // in the xdat either — the .uc delegates the edit box to the native
    // NCChatEditBox and reads only text out of it — so this is AUTHORED.
    this.history = [];
    this._histPos = -1;          // -1 = not recalling, else index into history
    this._histDraft = '';        // what the input held before Up was pressed

    // Auto-scroll latch: a deliberate scroll up pins the log where the reader
    // left it; anything that puts the view back at the bottom resumes
    // following. Without this every new line yanks the reader to the bottom.
    this._scrollStuck = false;

    const def = Layout.window(WND);
    // Fallback = the mined ChatWnd rect itself (Interface.xdat, tier 1,
    // 348x187), cross-checked against
    // WindowsInfo.ini, whose only 348x187 section is section [6].
    this.w = def && def.width ? def.width : 348;
    this.h = def && def.height ? def.height : 187;

    const root = rootEl || document.createElement('div');
    root.id = 'chat';
    root.classList.add('silent-dark');
    // Padrão cliente (opacidade em repouso / ativa ao clicar). O visual de
    // desktop vem do bloco "Chat DESKTOP" em style.css; o mobile mantém as
    // próprias regras (seletores por id vencem as do padrão).
    applyWndStandard(root);
    root.classList.add('brpc-wnd--bare');
    root.innerHTML = '';
    // DEVIATION: the log is browser text, not a Font.canvas blit like every
    // other string in this port, because a chat line has to wrap, scroll and
    // be selectable and the bitmap path does none of those. What is NOT
    // invented is its SIZE: the em box is the client's own SmallFont-e.gly
    // cell height, and line-height 1 because that cell already carries the
    // font's leading. 13 is that cell height, read from the .gly by
    // tools/ui/build_font.py; it is only reached if the sheet has not loaded.
    const lh = Font.lineHeight('small') || 13;
    root.style.cssText = `position:fixed;width:${Skin.px(this.w)}px;`
      + `height:${Skin.px(this.h)}px;z-index:11;pointer-events:none;`
      + `font:${Skin.px(lh)}px/1 -apple-system, "Segoe UI", sans-serif;`;
    this.root = root;
    this._logEl = logEl;
    this._inputEl = inputEl;
    if (!rootEl) document.body.appendChild(root);

    // Janela superior de mensagens de sistema da Silent Dark
    this.systemWnd = new SystemMsgWnd(document.body);
    // Ao abrir, e sempre que o chat se mover/redimensionar, encaixa acima dele.
    this.systemWnd.onShow = () => this._syncSystemWnd();
    new MutationObserver(() => this._syncSystemWnd())
      .observe(root, { attributes: true, attributeFilter: ['style'] });

    // Janela oficial ChatFilterWnd da Silent Dark
    this.filterWnd = new ChatFilterWnd(document.body, {
      onSave: (filters) => {
        if (filters.showSystemMsgWnd) this.systemWnd.show();
        else this.systemWnd.hide();
        this._render();
        this._scrollToBottom(true);
      }
    });
    if (this.filterWnd.filters.showSystemMsgWnd) {
      this.systemWnd.show();
    }

    this._buildAll();
    this._initMobileTouch();
    if (!rootEl) document.body.appendChild(root);
    WndMgr.register('ChatWnd', this, { handle: this.headEl || root });
    this.onDefaultPosition();
    root.__chatBox = this;
    this.mobileInitialized = false;
  }

  _buildAll() {
    const root = this.root;
    const WND = 'ChatWnd';
    const headTex = Layout.tex0(WND, 'ChatWndHeadTex');
    const headSize = Layout.size(WND, 'ChatWndHeadTex');
    if (headTex && headSize) {
      const el = document.createElement('div');
      el.id = 'chat-head';
      el.title = 'Drag to resize chat window';
      el.style.cssText = `position:absolute;left:0;top:0;width:${Skin.px(headSize.w)}px;`
        + `height:${Skin.px(headSize.h)}px;pointer-events:auto;cursor:ns-resize;z-index:20;`;
      Skin.apply(el, headTex, { content: headSize, stretch: true });

      // Desktop: arrastar a faixa superior muda só a altura (largura fixa).
      // No mobile o chat usa o próprio gesto de toque (setMobileHeight).
      attachTopResize(el, {
        enabled: () => !isMobileMode(),
        getHeight: () => this.h,
        setHeight: (h) => this.setSize(this.w, h),
      });

      root.appendChild(el);
      this.headEl = el;
    }
    // BODY: the log's background. hasSize==0 with autosize [1,1] and insets
    // [0,-82] => width = 348+0, height = 187-82 = 105, at the mined (0,18).
    // The art (Chatting_Back3) is a 348x15 semi-transparent tile, so it
    // REPEATS down the band rather than stretching.
    const bodyTex = Layout.tex0(WND, 'ChatWndBodyTex');
    const bodyPos = Layout.pos(WND, 'ChatWndBodyTex');
    const bodyAuto = Layout.autosize(WND, 'ChatWndBodyTex');
    if (bodyTex && bodyPos && bodyAuto) {
      const bw = this.w + bodyAuto.insets[0];
      const bh = this.h + bodyAuto.insets[1];
      const el = document.createElement('div');
      el.id = 'chat-body';
      el.classList.add('chat-art');
      el.style.cssText = `position:absolute;left:${Skin.px(bodyPos.x)}px;`
        + `top:${Skin.px(bodyPos.y)}px;width:${Skin.px(bw)}px;`
        + `height:${Skin.px(bh)}px;pointer-events:none;`;
      Skin.apply(el, bodyTex, { content: Skin.content(bodyTex) });
      root.appendChild(el);
      this.bodyEl = el;
      this.bodyRect = { x: bodyPos.x, y: bodyPos.y, w: bw, h: bh };
    }

    // Keep bottom chrome references so mobile vertical resize can re-anchor
    // them without rebuilding the chat DOM.
    this.bottomTex1El = null;
    this.bottomTex1Size = null;
    this.bottomTexEl = null;
    this.bottomTexSize = null;

    // bottom chrome: BottomTex1 covers the bottom strip (flush, y=0 under
    // far-edge anchoring); BottomTex is the divider above it
    const bt1Tex = Layout.tex0(WND, 'ChatWndBottomTex1');
    const bt1Size = Layout.size(WND, 'ChatWndBottomTex1');
    if (bt1Tex && bt1Size) {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:0;`
        + `top:${Skin.px(this.h - bt1Size.h)}px;width:${Skin.px(bt1Size.w)}px;`
        + `height:${Skin.px(bt1Size.h)}px;pointer-events:none;`;
      el.className = 'chat-input-well';
      Skin.apply(el, bt1Tex, { content: bt1Size, stretch: true });
      root.appendChild(el);
      this.bottomTex1El = el;
      this.bottomTex1Size = bt1Size;
    }
    const btTex = Layout.tex0(WND, 'ChatWndBottomTex');
    const btSize = Layout.size(WND, 'ChatWndBottomTex');
    if (btTex && btSize) {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:0;`
        + `top:${Skin.px(this.h + (-46) - btSize.h)}px;width:${Skin.px(btSize.w)}px;`
        + `height:${Skin.px(btSize.h)}px;pointer-events:none;`;
      el.className = 'chat-art';
      Skin.apply(el, btTex, { content: btSize, stretch: true });
      root.appendChild(el);
      this.bottomTexEl = el;
      this.bottomTexSize = btSize;
    }

    this._buildChrome();
    // Peças ancoradas na base (filtro, botão de modo, faixa do campo, arte):
    // guardam a distância até a base para o setSize reposicioná-las.
    const own = new Set([this.headEl, this.bodyEl, this.log, this.tabs, this.input, this.scrollTrack]);
    for (const el of this.root.children) {
      if (own.has(el) || !el.style.top.endsWith('px')) continue;
      el._fromBottomPx = Skin.px(this.h) - parseFloat(el.style.top);
    }
  }

  _buildChrome() {
    const root = this.root;
    const WND = 'ChatWnd';
    const logEl = this._logEl, inputEl = this._inputEl;
    // The log lives ON the body texture, inset by that sprite's own frame.
    // MEASURED from Chatting_Back3: columns 0-1 and 346-347 are the frame
    // (opaque black + highlight), the interior starts at 2. The body rect
    // itself is mined (autosize above), so nothing here is eyeballed.
    const BODY_FRAME = 2;
    const b = this.bodyRect || { x: 0, y: 18, w: this.w, h: this.h - 46 - 18 - 18 };
    this.log = document.createElement('div');
    this.log.id = 'chat-log';
    this.log.style.cssText = `position:absolute;`
      + `left:${Skin.px(b.x + BODY_FRAME)}px;top:${Skin.px(b.y + BODY_FRAME)}px;`
      + `width:${Skin.px(b.w - BODY_FRAME * 2)}px;`
      + `height:${Skin.px(b.h - BODY_FRAME * 2)}px;overflow-y:auto;`
      + 'pointer-events:auto;';
    root.appendChild(this.log);
    if (logEl && logEl !== this.log) logEl.remove();
    // Auto-scroll latch (requirement 4). The log's own scroll event is the
    // ONLY place that learns the reader scrolled up — _render must not
    // unconditionally jump to the bottom, and nothing else observes this.
    this.log.addEventListener('scroll', () => {
      const el = this.log;
      // 4px of slack: fractional layout heights leave a sub-pixel remainder
      // that would otherwise read as "scrolled up" and freeze the follow.
      this._scrollStuck = el.scrollHeight - el.scrollTop - el.clientHeight > 4;
    });
    // Desktop: indicador de rolagem dourado sempre visível à esquerda do log.
    const indicator = attachScrollIndicator(root, this.log);
    this.scrollTrack = indicator.track;
    this.scrollThumb = indicator.thumb;
    this._syncScrollThumb = indicator.sync;

    // --- tab strip at its mined rect (23,-23 => bottom edge 164) ----------
    // ChatTabCtrl is 320 wide and its sprites (Chatting_Tab2 unselected,
    // Chatting_Tab1 selected) are 64 — five tabs, exactly filling the strip,
    // which is CHAT_WINDOW_COUNT. The requested sixth tab has no retail
    // width, so the strip is divided evenly instead of letting the row
    // overflow its mined 320px: the ART is still the same two sprites, just
    // scaled to the share. At five tabs the division lands back on 64 and
    // nothing changes.
    const tabPos = Layout.pos(WND, 'ChatTabCtrl');
    const tabSize = Layout.size(WND, 'ChatTabCtrl');
    const tabTex = Layout.tex(WND, 'ChatTabCtrl').filter(r => Skin.sprite(r));
    const tabArt = tabTex[0] ? Skin.content(tabTex[0]) : null;
    const stripW = tabSize ? tabSize.w : (tabArt ? tabArt.w * TABS.length : 0);
    const tabW = tabArt
      ? (tabArt.w * TABS.length <= stripW ? tabArt.w : stripW / TABS.length)
      : 0;
    const tabH = tabArt ? tabArt.h : 0;
    // Skin.apply sizes backgrounds in PERCENTAGES of the element, so the art
    // scales to whatever share the tab gets without a separate stretch rule.
    this.tabs = document.createElement('div');
    this.tabs.id = 'chat-tabs';
    this.tabs.style.cssText = 'position:absolute;display:flex;pointer-events:auto;z-index:50;user-select:none;';
    if (tabPos && tabSize) {
      this.tabs.style.left = `${Skin.px(tabPos.x)}px`;
      this.tabs.style.top = `${Skin.px(this.h + tabPos.y - tabSize.h)}px`;
      this.tabs.style.width = `${Skin.px(tabSize.w)}px`;
      this.tabs.style.height = `${Skin.px(tabSize.h)}px`;
    }
    // TabBackgroundTexture: the plate behind the strip, same rect
    const tabBackTex = Layout.tex0(WND, 'TabBackgroundTexture');
    const tabBackPos = Layout.pos(WND, 'TabBackgroundTexture');
    const tabBackSize = Layout.size(WND, 'TabBackgroundTexture');
    if (tabBackTex && Skin.sprite(tabBackTex) && tabBackPos && tabBackSize) {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:${Skin.px(tabBackPos.x)}px;`
        + `top:${Skin.px(this.h + tabBackPos.y - tabBackSize.h)}px;`
        + `width:${Skin.px(tabBackSize.w)}px;height:${Skin.px(tabBackSize.h)}px;`
        + 'pointer-events:none;z-index:1;';
      el.className = 'chat-art';
      Skin.apply(el, tabBackTex, { stretch: true });
      root.appendChild(el);
    }
    root.appendChild(this.tabs);
    this._tabW = tabW;
    for (const [key] of TABS) {
      const t = document.createElement('div');
      t.dataset.tab = key;
      t.className = 'chat-tab' + (key === 'all' ? ' active' : '');
      t.style.cssText = 'position:relative;display:flex;align-items:center;'
        + 'justify-content:center;cursor:pointer;pointer-events:auto;z-index:5;user-select:none;'
        + (tabArt ? `width:${Skin.px(tabW)}px;height:${Skin.px(tabH)}px;`
                  : 'flex:1;');
      const onSelect = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.filter === key) return;
        this.filter = key;
        this._paintTabs();
        this._render();
        this._scrollToBottom(true);
        this._applyTabPrefix(key);
      };
      t.addEventListener('pointerdown', onSelect);
      t.addEventListener('click', onSelect);
      this.tabs.appendChild(t);
      Font.set(t, this._tabLabel(key), { color: Layout.native('buttonLabel') });
      for (const child of t.children) child.style.pointerEvents = 'none';
    }
    this._paintTabs();

    // --- side buttons at x=5, far-edge anchored ----------------------------
    for (const [ctrl, note] of [
      ['ChatFilterBtn', 'Chat options / filter'],
      ['MessengerBtn', 'Messenger: not bridged'],
      ['PartyMatchingBtn', 'Party matching: not bridged'],
    ]) {
      const pos = Layout.pos(WND, ctrl);
      const size = Layout.size(WND, ctrl);
      const tex = Layout.tex(WND, ctrl).filter(r => Skin.sprite(r));
      if (!pos || !size) continue;
      const el = document.createElement('div');
      const isFilter = ctrl === 'ChatFilterBtn';
      el.className = 'chat-side-btn' + (isFilter ? '' : ' disabled');
      el.title = note;
      el.style.cssText = `position:absolute;left:${Skin.px(pos.x)}px;`
        + `top:${Skin.px(this.h + pos.y - size.h)}px;width:${Skin.px(size.w)}px;`
        + `height:${Skin.px(size.h)}px;pointer-events:${isFilter ? 'auto' : 'none'};cursor:${isFilter ? 'pointer' : 'default'};`
        + (isFilter ? 'z-index:35;padding:2px;' : 'z-index:15;');
      if (tex[0]) Skin.apply(el, tex[0]);
      if (isFilter) {
        const openFilter = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const rect = this.root.getBoundingClientRect();
          this.filterWnd.toggle(this.filter, {
            left: Math.max(10, Math.round(rect.left)),
            bottom: Math.max(80, Math.round(window.innerHeight - rect.top + 10))
          });
        };
        el.addEventListener('pointerdown', openFilter);
        el.addEventListener('click', openFilter);
      }
      root.appendChild(el);
      if (isFilter) this._buildKeyModeBtn();
    }

    // --- language texture + edit box at their mined rects ------------------
    const langPos = Layout.pos(WND, 'LanguageTexture');
    const langSize = Layout.size(WND, 'LanguageTexture');
    const langTex = Layout.tex0(WND, 'LanguageTexture');
    if (langPos && langTex) {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:${Skin.px(langPos.x)}px;`
        + `top:${Skin.px(this.h + langPos.y - langSize.h)}px;`
        + `width:${Skin.px(langSize.w)}px;height:${Skin.px(langSize.h)}px;`
        + 'pointer-events:none;';
      el.className = 'chat-art';
      Skin.apply(el, langTex);
      root.appendChild(el);
    }
    const editPos = Layout.pos(WND, 'ChatEditBox');
    const editSize = Layout.size(WND, 'ChatEditBox');
    this.input = document.createElement('input');
    this.input.id = 'chat-input';
    this.input.type = 'text';
    // server Say2.java:81 drops the packet outright when the text is empty or
    // longer than 100 characters, so anything past 100 was silently lost.
    this.input.maxLength = 100;
    this.input.placeholder = 'say… (Enter to send, Esc to close)';
    // ChatEditBox carries NO texture in the xdat: its well is painted by
    // ChatWndBottomTex1, which the window already draws. So the box is
    // transparent — the hand-rolled dark panel + border used to sit on top
    // of that art and hide it.
    this.input.style.cssText = `position:absolute;`
      + `left:${Skin.px(editPos ? editPos.x : 39)}px;`
      + `top:${Skin.px(editPos ? this.h + editPos.y - editSize.h : this.h - 22)}px;`
      + `width:${Skin.px(editSize ? editSize.w : 303)}px;`
      + `height:${Skin.px(editSize ? editSize.h : 16)}px;`
      + 'display:none;pointer-events:auto;box-sizing:border-box;'
      // The text colour is the one NCTextBox falls back to when its own xdat
      // record carries none — field 0x348's initialiser, mined out of
      // original client at. ChatEditBox is exactly such a record.
      + `background:transparent;color:${Layout.native('textBoxDefault')};border:0;`
      + 'font:inherit;outline:none;padding:0;';
    if (inputEl && inputEl !== this.input) inputEl.remove();
    root.appendChild(this.input);

    this.input.addEventListener('focus', () => this.root.classList.add('is-focused'));
    this.input.addEventListener('blur', () => this.root.classList.remove('is-focused'));
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const text = this.input.value.trim();
        if (text) this._submit(text);
        this.input.value = '';
        this._resetHistory();
        if (this.keyMode !== 'chat') this.close();
      } else if (e.key === 'Escape') {
        this.input.value = '';
        this._resetHistory();
        this.close();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // Requirement 5: recall sent text. Up walks backwards through
        // history, Down walks forwards, and the draft typed before the first
        // Up is kept so Down can return to it instead of to the oldest send.
        if (this._recall(e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
      }
    });
    // Leaving the input loses the recall cursor — the draft is not a sent
    // line, so it must not be left parked at some earlier entry.
    this.input.addEventListener('blur', () => this._resetHistory());
    this._buildVoiceBtn();
  }

  /** Mobile: microfone "segurar para falar" (voice-input.js). Só aparece onde o
   *  navegador reconhece voz em contexto seguro (HTTPS/localhost). O texto
   *  aparece no campo enquanto fala e, ao soltar, vai para o canal da aba ativa. */
  _buildVoiceBtn() {
    if (!isMobileMode() || !voiceInputSupported()) return;
    const LIMIT = this.input.maxLength > 0 ? this.input.maxLength : 100;
    const btn = document.createElement('div');
    btn.className = 'chat-voice-btn';
    btn.title = 'Segure para falar';
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11z"/></svg>';
    const voice = createVoiceInput({
      onInterim: (text) => {
        this.input.style.display = 'block';
        this.input.value = text.slice(0, LIMIT);
      },
      onFinal: (text) => {
        const line = text.slice(0, LIMIT).trim();
        this.input.value = '';
        if (this.keyMode !== 'chat') this.input.style.display = 'none';
        if (line) { this._submit(line); this._scrollToBottom(true); }
      },
      onState: (state, detail) => {
        btn.classList.toggle('is-listening', state === 'listening');
        // "no-speech"/"aborted" são normais (soltou sem falar); o resto avisa
        if (state === 'error' && detail !== 'no-speech' && detail !== 'aborted') {
          this.addSystem(detail === 'not-allowed'
            ? 'Microfone bloqueado: permita o acesso ao microfone para usar a voz.'
            : `Voz indisponível (${detail}).`);
        }
      },
    });
    if (!voice) return;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.setPointerCapture?.(e.pointerId);
      voice.start();
    });
    btn.addEventListener('pointerup', (e) => { e.stopPropagation(); voice.stop(); });
    btn.addEventListener('pointercancel', () => voice.cancel());
    btn.addEventListener('contextmenu', (e) => e.preventDefault());   // segurar não abre menu
    this.root.appendChild(btn);
    this.voiceBtn = btn;
  }

  // -- placement --------------------------------------------------------------

  /** WndMgr reset: retail docks the chat at the bottom-left, tabs merged
   *  (ChatWnd.uc OnDefaultPosition MergeTab of all tabs into NORMAL). */
  onDefaultPosition() {
    const el = this.root;
    el.style.right = 'auto';
    el.style.top = 'auto';
    el.style.left = '8px';      // AUTHORED gutter, see above
    el.style.bottom = '8px';    // AUTHORED gutter, see above
    this.filter = 'all';
    this._paintTabs();
    this._render();
    this._scrollToBottom(true);
    this._syncSystemWnd();
  }

  /** Sincroniza a janela de sistema superior para casar com o chat */
  _syncSystemWnd() {
    if (!this.systemWnd) return;
    const rect = this.root.getBoundingClientRect();
    this.systemWnd.syncWithChat(rect);
  }

  place(o = {}) {
    const el = this.root;
    if (o.left != null) el.style.left = `${o.left}px`;
    if (o.top != null) el.style.top = `${o.top}px`;
    if (o.right != null) el.style.right = `${o.right}px`;
    if (o.bottom != null) el.style.bottom = `${o.bottom}px`;
    this._syncSystemWnd();
    return this;
  }

  /** Resize suave da janela do chat arrastando a barra superior */
  setSize(w, h) {
    const MIN_W = 280, MAX_W = 700;
    const MIN_H = 140, MAX_H = 520;
    this.w = Math.round(Math.max(MIN_W, Math.min(MAX_W, w)));
    this.h = Math.round(Math.max(MIN_H, Math.min(MAX_H, h)));

    this.root.style.width = `${Skin.px(this.w)}px`;
    this.root.style.height = `${Skin.px(this.h)}px`;

    // Header (barra superior)
    if (this.headEl) {
      this.headEl.style.width = `${Skin.px(this.w)}px`;
    }

    // Body e log
    const bodyPos = Layout.pos('ChatWnd', 'ChatWndBodyTex');
    const bodyAuto = Layout.autosize('ChatWnd', 'ChatWndBodyTex');
    if (this.bodyEl && bodyPos && bodyAuto) {
      const bw = this.w + bodyAuto.insets[0];
      const bh = this.h + bodyAuto.insets[1];
      this.bodyEl.style.width = `${Skin.px(bw)}px`;
      this.bodyEl.style.height = `${Skin.px(bh)}px`;
      this.bodyRect = { x: bodyPos.x, y: bodyPos.y, w: bw, h: bh };
      if (this.log) {
        this.log.style.width = `${Skin.px(bw - 4)}px`;
        this.log.style.height = `${Skin.px(bh - 4)}px`;
      }
    }

    // Abas (posição relativa à base da janela)
    const tabPos = Layout.pos('ChatWnd', 'ChatTabCtrl');
    const tabSize = Layout.size('ChatWnd', 'ChatTabCtrl');
    if (this.tabs && tabPos && tabSize) {
      this.tabs.style.top = `${Skin.px(this.h + tabPos.y - tabSize.h)}px`;
    }

    // Botões laterais
    for (const btn of this.root.querySelectorAll('.chat-side-btn')) {
      const ctrl = btn.title;
      // reposiciona usando o Layout original
    }

    // Input do chat
    const editPos = Layout.pos('ChatWnd', 'ChatEditBox');
    const editSize = Layout.size('ChatWnd', 'ChatEditBox');
    if (this.input && editPos && editSize) {
      this.input.style.top = `${Skin.px(this.h + editPos.y - editSize.h)}px`;
    }
    for (const el of this.root.children) {
      if (el._fromBottomPx != null) el.style.top = `${Skin.px(this.h) - el._fromBottomPx}px`;
    }
    this._syncScrollThumb?.();

    // Bottom textures
    for (const el of this.root.children) {
      if (el.classList?.contains('chat-side-btn') || el === this.tabs || el === this.log
          || el === this.input || el === this.headEl || el === this.bodyEl) continue;
    }
    this._syncSystemWnd();
    this._scrollToBottom(true);
  }

  /** Interações touch mobile: duplo toque para ocultar/exibir e arrastar verticalmente */
  _initMobileTouch() {
    const root = this.root;
    const metrics0 = window.mobileLayout?.metrics;
    const DEFAULT_MOBILE_H = metrics0 ? mobileChatInitialH(metrics0) : MOBILE_CHAT_MIN_H;
    this.userResizedMobile = false;   // vira true no primeiro arraste de altura
    this.mobileH = DEFAULT_MOBILE_H;
    this.defaultMobileH = DEFAULT_MOBILE_H;
    this.mobileInitialized = false;

    // Resumo de 3 linhas abaixo dos buffs (chat-feed.js). O chat começa
    // fechado e abre pelo botão Chat da barra de cima (mobile-controls.js).
    if (isMobileMode()) this.feed = new ChatFeed(document.body);

    // Sem cor em repouso; tocar no chat dá cor e ela fica até tocar fora dele
    // (outra janela ou a cena) — dono, 2026-12-13. CSS: #chat.chat-focused.
    if (isMobileMode()) {
      root.addEventListener('pointerdown', () => root.classList.add('chat-focused'));
      document.addEventListener('pointerdown', (e) => {
        if (!root.contains(e.target)) root.classList.remove('chat-focused');
      }, true);
    }

    // 2. Drag vertical e duplo toque na própria janela de chat
    let startY = 0;
    let startH = DEFAULT_MOBILE_H;
    let touchStartTime = 0;
    let hasMoved = false;
    let lastChatTap = 0;

    const isInteractive = (target) => target?.closest?.('#chat-input, #chat-tabs, .chat-side-btn, #chat-log, .chat-voice-btn');

    root.addEventListener('touchstart', (e) => {
      if (!document.body.classList.contains('mobile-mode') && window.innerWidth > 900) return;
      if (isInteractive(e.target)) return;
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      startY = touch.clientY;
      startH = this.mobileH || DEFAULT_MOBILE_H;
      touchStartTime = performance.now();
      hasMoved = false;
    }, { passive: true });

    root.addEventListener('touchmove', (e) => {
      if (isInteractive(e.target)) return;
      if (!document.body.classList.contains('mobile-mode') && window.innerWidth > 900) return;
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dy = startY - touch.clientY; // arrastar para cima aumenta a altura
      if (Math.abs(dy) > 5) {
        hasMoved = true;
        this.userResizedMobile = true;
        const metrics = window.mobileLayout?.metrics;
        const ch = metrics?.ch || Math.round(window.innerHeight / 3);
        const margin = metrics?.m || 8;
        const maxH = Math.max(60, window.innerHeight - margin);
        const minH = Math.max(60, Math.round(ch / 4));
        const newH = Math.max(minH, Math.min(maxH, startH + dy));
        this.setMobileHeight(newH);
      }
    }, { passive: true });

    root.addEventListener('touchend', (e) => {
      if (isInteractive(e.target)) return;
      if (!document.body.classList.contains('mobile-mode') && window.innerWidth > 900) return;
      const now = performance.now();
      // Se foi toque curto e sem arrasto, checa se é duplo toque
      if (!hasMoved && (now - touchStartTime < 300)) {
        if (now - lastChatTap < 350) {
          // Duplo toque no chat: oculta
          this.hideMobileChat();
          e.preventDefault();
          lastChatTap = 0;
          return;
        }
        lastChatTap = now;
      }
    });

    // Suporte também a dblclick para testes e cliques rápidos de mouse.
    // Interactive controls keep their normal click/double-click behavior.
    root.addEventListener('dblclick', (e) => {
      if (isInteractive(e.target)) return;
      if (document.body.classList.contains('mobile-mode') || window.innerWidth <= 900) {
        this.hideMobileChat();
        e.preventDefault();
      }
    });
  }

  /** Define altura estritamente vertical no mobile (sem nunca alterar largura) */
  setMobileHeight(h) {
    const metrics = window.mobileLayout?.metrics;
    const maxH = metrics ? mobileChatMaxH(metrics) : window.innerHeight - 16;
    const minH = MOBILE_CHAT_MIN_H;
    this.mobileH = Math.max(minH, Math.min(maxH, Math.round(h)));
    document.documentElement.style.setProperty('--mobile-chat-h', `${this.mobileH}px`);
    this.root.style.setProperty('--mobile-chat-h', `${this.mobileH}px`);
    // Keep the outer frame and its bottom edge synchronized during the gesture.
    // Without this, only the log shrinks while the footer remains on the old frame.
    this.root.style.height = `${Skin.px(this.mobileH)}px`;

    // The mobile footer is invariant: changing height moves only the top edge.
    // Keep the root's bottom edge in the BC slot while the log grows upward.
    const mobileLayout = window.mobileLayout;
    if (metrics) {
      const chatScale = Math.max(0.75, Math.min(1, (window.innerWidth * 0.52) / 348));
      this.root.style.top = `${Math.round(mobileChatBottom(metrics) - this.mobileH * chatScale)}px`;
      this.root.style.bottom = 'auto';
      this.root.style.maxHeight = `${maxH}px`;
    }

    // Recalcula todos os controles ancorados ao fundo após o resize vertical.
    const tabPos = Layout.pos('ChatWnd', 'ChatTabCtrl');
    const tabSize = Layout.size('ChatWnd', 'ChatTabCtrl');
    if (this.tabs && tabPos && tabSize) this.tabs.style.top = `${Skin.px(this.mobileH + tabPos.y - tabSize.h)}px`;
    const editPos = Layout.pos('ChatWnd', 'ChatEditBox');
    const editSize = Layout.size('ChatWnd', 'ChatEditBox');
    if (this.input && editPos && editSize) this.input.style.top = `${Skin.px(this.mobileH + editPos.y - editSize.h)}px`;

    // Re-anchor the bottom art at the new mobile height.
    if (this.bottomTex1El && this.bottomTex1Size) {
      this.bottomTex1El.style.top = `${Skin.px(this.mobileH - this.bottomTex1Size.h)}px`;
    }
    if (this.bottomTexEl && this.bottomTexSize) {
      this.bottomTexEl.style.top = `${Skin.px(this.mobileH - 46 - this.bottomTexSize.h)}px`;
    }

    // Ajusta o body/log interno proporcionalmente
    if (this.bodyEl) {
      const innerH = Math.max(30, this.mobileH - 42);
      this.bodyEl.style.height = `${innerH}px`;
      if (this.log) {
        this.log.style.height = `${innerH - 2}px`;
      }
    }
    this._syncScrollThumb?.();
    this._scrollToBottom(true);
  }

  /** Oculta o chat no mobile (reabre pelo botão Chat da barra de cima). */
  hideMobileChat() {
    this.root.classList.add('mobile-hidden');
    this.root.classList.remove('chat-focused');
    document.body.classList.remove('chat-panel-open');
    this.input?.blur();
    this.feed?.place();
  }

  /** Reexibe o chat no mobile e reseta a altura para a original (110px) */
  showMobileChat() {
    this.root.classList.remove('mobile-hidden');
    document.body.classList.add('chat-panel-open');
    // Reseta para a altura original padrão
    this.setMobileHeight(this.defaultMobileH || 110);
  }

  /** Auto-prefix do chat oficial da Silent Dark (ChatWnd.uc HandleTabClick) */
  _applyTabPrefix(key) {
    if (!this.input) return;
    const prefixes = { trade: '+', party: '#', clan: '@', alliance: '$' };
    const prefixChars = ['+', '#', '@', '$', '!'];
    let text = (this.input.value || '').trimStart();
    // Se o texto já tinha algum prefixo de canal, remove
    if (prefixChars.includes(text[0])) {
      text = text.slice(1).trimStart();
    }
    const newPrefix = prefixes[key] || '';
    if (newPrefix) {
      this.input.value = newPrefix + text;
    } else {
      this.input.value = text;
    }
  }

  // -- behavior ----------------------------------------------------------------

  /** The label a tab is drawn with: retail name, plus its say-type prefix
   *  when the prefix's art fits the tab's own share of the mined strip. The
   *  padding is the gap Font.canvas leaves either side of the glyphs, so this
   *  is a real fit test against the bitmap rather than a guess. */
  _tabLabel(key) {
    const [k, name, , prefix] = TABS.find(t => t[0] === key) || TABS[0];
    if (k !== key) return name;
    const withPrefix = prefix ? `${name} ${prefix}` : name;
    const room = this._tabW != null ? this._tabW - 6 : Infinity;
    return Font.measure(withPrefix) <= room ? withPrefix : name;
  }

  /** Paint the strip: Chatting_Tab1 on the selected tab, Chatting_Tab2 on
   *  the rest (the xdat lists them in that [unselected, selected] order). */
  _paintTabs() {
    if (!this.tabs) return;
    // Abas em texto (nome original + prefixo colorido) no desktop e no mobile.
    for (const t of this.tabs.children) {
      t.classList.toggle('active', t.dataset.tab === this.filter);
      this._paintDesktopTab(t);
    }
  }

  /** Mini botão (abaixo do filtro) que alterna o teclado entre WASD e chat. */
  _buildKeyModeBtn() {
    // Posição/tamanho vêm do CSS desktop (coluna de ícones 13x13 alinhada à
    // barra de rolagem, na linha do campo de digitação).
    const btn = document.createElement('div');
    btn.className = 'chat-keymode-btn';
    btn.style.cssText = 'position:absolute;pointer-events:auto;cursor:pointer;z-index:35;';
    const toggle = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.setKeyMode(this.keyMode === 'chat' ? 'wasd' : 'chat');
    };
    btn.addEventListener('pointerdown', toggle);
    this.root.appendChild(btn);
    this.keyModeBtn = btn;
    let saved = null;
    try { saved = localStorage.getItem(KEY_MODE_STORE); } catch {}
    this.setKeyMode(saved === 'chat' ? 'chat' : 'wasd');
  }

  /** 'wasd' | 'chat' — no mobile vale sempre 'wasd' (sem teclado físico). */
  get keyMode() { return isMobileMode() ? 'wasd' : (this._keyMode || 'wasd'); }

  setKeyMode(mode) {
    this._keyMode = mode;
    try { localStorage.setItem(KEY_MODE_STORE, mode); } catch {}
    const chatMode = this.keyMode === 'chat';   // no mobile é sempre 'wasd'
    if (this.keyModeBtn) {
      this.keyModeBtn.textContent = chatMode ? 'T' : 'W';
      this.keyModeBtn.classList.toggle('is-chat', chatMode);
      this.keyModeBtn.title = chatMode
        ? 'Teclado: modo CHAT (digite direto; WASD não move). Clique para modo WASD.'
        : 'Teclado: modo WASD (Enter para digitar). Clique para modo CHAT.';
    }
    // modo chat deixa o campo sempre visível; modo WASD só ao apertar Enter
    if (this.input && !this.isTyping) this.input.style.display = chatMode ? 'block' : 'none';
  }

  /** Desktop: aba em texto (sem arte retail) — prefixo do canal colorido +
   *  nome original da aba (All/Trade/Party/Clan/Alliance). */
  _paintDesktopTab(t) {
    const [, name, , prefix] = TABS.find(x => x[0] === t.dataset.tab) || TABS[0];
    t.style.backgroundImage = 'none';
    const parts = [];
    if (prefix) {
      const p = document.createElement('span');
      p.className = 'chat-tab-prefix';
      p.dataset.prefix = prefix;
      p.textContent = prefix;
      parts.push(p);
    }
    const label = document.createElement('span');
    label.className = 'chat-tab-name';
    label.textContent = name;
    parts.push(label);
    t.replaceChildren(...parts);
    for (const child of t.children) child.style.pointerEvents = 'none';
  }

  /** Paint the active tab's own scrollback (requirement 2: clicking a tab
   *  shows only what belongs to it).
   *
   *  The log is REBUILT from the current tab's history rather than by showing
   *  and hiding a shared list: each tab keeps its scrollback, which is
   *  requirement 1's "separate message history per tab", and it is what makes
   *  a tab's line count bounded without a shared ring truncating one tab's
   *  tail with another tab's noise. Records are filed by _owningTabs at
   *  append time, so the list shown here is already CheckFilter's answer and
   *  no display toggling is needed on top. */
  _render() {
    if (!this.log) return;
    // replaceChildren keeps the SAME element per record, so a selection or a
    // scroll position inside the log is not thrown away on every new line.
    this.log.replaceChildren(...this.historyFor(this.filter).map(r => r.el));
    if (!this._scrollStuck) this._scrollToBottom();
    this._syncScrollThumb();
  }

  /** The records a tab keeps. `all` is the union of every other tab, which is
   *  what makes it "everything" (requirement 2) without a second copy of the
   *  lines to keep in step. */
  historyFor(tabKey) {
    if (tabKey === 'all') return this.allLines;
    return this.perTab.get(tabKey) || [];
  }

  /** Requirement 4. `force` is for a tab switch, where the reader's scroll
   *  position in the PREVIOUS tab says nothing about the tab being opened. */
  _scrollToBottom(force = false) {
    if (!this.log) return;
    if (this._scrollStuck && !force) return;
    this.log.scrollTop = this.log.scrollHeight;
    this._syncScrollThumb();
  }

  // -- sent-text recall (requirement 5) ---------------------------------------
  //
  // Up walks backwards through the texts this client actually SENT, Down walks
  // forwards, and Down past the newest entry restores what was typed before
  // the first Up. Nothing here is sent or echoed back: the entries come from
  // _submit, and the recall just copies one into the input.

  /** Move the recall cursor by `step` (-1 up, +1 down). Returns false when
   *  there is nothing to recall, so the caller can leave the arrow alone
   *  (Up at the oldest entry, Down at the newest). */
  _recall(step) {
    const n = this.history.length;
    if (!n) return false;
    let pos = this._histPos < 0 ? n : this._histPos;
    // The first Up parks just past the newest entry, and the input's text at
    // that moment IS the draft to come back to.
    if (this._histPos < 0 && step < 0) this._histDraft = this.input.value;
    pos += step;
    if (pos < 0) { pos = 0; }
    if (pos > n) return false;
    this._histPos = pos;
    this.input.value = pos === n ? this._histDraft : this.history[pos];
    return true;
  }

  _resetHistory() {
    this._histPos = -1;
    this._histDraft = '';
  }

  // parse input prefixes into a say op payload
  _submit(text) {
    this.history.push(text);
    this._resetHistory();

    // 1. GM commands (//admin, //autofarm, //spawn, etc.) -> SendBypassBuildCmd (0x5b)
    const gm = text.match(/^\/\/(\S.*)$/);
    if (gm) return this.onSend({ gmCommand: gm[1].trim() });

    // 2. Whisper / Tell canônico com " ou ~ (ex: "Victor Olá ou ~Victor Olá)
    const whisperQuick = text.match(/^["~](\S+)\s+([\s\S]+)$/);
    if (whisperQuick) return this.onSend({ channel: SAY.tell, target: whisperQuick[1], text: whisperQuick[2] });

    // 3. Whisper com comando /w, /whisper ou /tell
    const m = text.match(/^\/(w|whisper|tell)\s+(\S+)\s+([\s\S]+)$/i);
    if (m) return this.onSend({ channel: SAY.tell, target: m[2], text: m[3] });

    // 4. Command Channel (## ou ^)
    const cc = text.match(/^(?:##|\^)([\s\S]+)$/);
    if (cc) return this.onSend({ channel: SAY.commander, text: cc[1].trim() });

    // 5. Shout (!)
    const s = text.match(/^!([\s\S]+)$/);
    if (s) return this.onSend({ channel: SAY.shout, text: s[1].trim() });

    // 6. Party (#)
    const p = text.match(/^#([\s\S]+)$/);
    if (p) return this.onSend({ channel: SAY.party, text: p[1].trim() });

    // 7. Clan (@)
    const c = text.match(/^@([\s\S]+)$/);
    if (c) return this.onSend({ channel: SAY.clan, text: c[1].trim() });

    // 8. Alliance ($)
    const a = text.match(/^\$([\s\S]+)$/);
    if (a) return this.onSend({ channel: SAY.alliance, text: a[1].trim() });

    // 9. Trade (+)
    const t = text.match(/^\+([\s\S]+)$/) || text.match(/^\/(trade)\s+([\s\S]+)$/i);
    if (t) return this.onSend({ channel: SAY.trade, text: (t[2] || t[1]).trim() });

    // 10. Hero Voice (%)
    const h = text.match(/^%([\s\S]+)$/);
    if (h) return this.onSend({ channel: SAY.hero, text: h[1].trim() });

    // 11. Voiced commands (.menu, .cfg, .online, etc.) -> enviadas via canal 0
    if (text.startsWith('.')) return this.onSend({ channel: 0, text });

    // 12. Slash commands textuais /shout
    const shoutCmd = text.match(/^\/shout\s+([\s\S]+)$/i);
    if (shoutCmd) return this.onSend({ channel: SAY.shout, text: shoutCmd[1].trim() });

    if (/^\/trade$/i.test(text)) return this.onSend({ channel: 0, text: '/trade' });

    // CLIENT / UI COMMANDS
    if (/^\/(opt|options|option|calc|calculate|macro|macros|bbs|board|pet)$/i.test(text)) {
      return this.onSend({ channel: 0, text });
    }

    // DEV BACKDOOR
    if (/^\/(die|revive|partyask|clanask|tradeask|storeoffline|skilldepth|equipsword|equipdagger|interrupt)$/i.test(text)) {
      return this.onSend({ channel: 0, text });
    }

    const barra = comandoDeBarra(text);
    if (barra) return this.onSend({ channel: 0, text: barra });

    // an unrecognized /command must NEVER go out as public chat
    const cmd = text.match(/^\/(\S+)/);
    if (cmd) {
      this.addSystem(`Comando desconhecido: /${cmd[1]}`);
      return;
    }

    // Un-prefixed text follows the SELECTED tab's channel
    this.onSend({ channel: TAB_CHANNEL[this.filter] ?? 0, text });
  }

  get isTyping() { return document.activeElement === this.input; }

  open() {
    this.input.style.display = 'block';
    this.input.focus();
  }

  close() {
    // no modo chat o campo continua visível (só perde o foco)
    if (this.keyMode !== 'chat') this.input.style.display = 'none';
    this.input.blur();
  }

  /** Flat append-ordered line list, in the shape every verify suite already
   *  reads ({kind, text, channel name, channelId, from, ...}). It is a VIEW
   *  of allLines — the render records below — so there is one list to keep
   *  consistent, not two. */
  get lines() { return this.allLines; }

  /** The tabs a line belongs to — the routing half of CheckFilter.
   *
   *  Chat lines go to every tab whose filter row expands to their channel
   *  (that expansion is ChatWnd.uc CheckFilter, transcribed above).
   *
   *  SYSTEM lines go to SYSTEM_TABS only (requirement 3: "routed cleanly into
   *  System tab and All tab"). Retail's SetDefaultFilterValue sets bSystem=1
   *  in every tab, so this IS a deviation from the transcription — the rows
   *  above stay the untouched retail data they are, and the system routing
   *  lives here where it is named and reasoned about. */
  /** Roteamento de canais oficial da Silent Dark via CheckFilter/ChatFilterWnd */
  _owningTabs(channelId, system) {
    const channelKeyMap = {
      0: 'normal', 1: 'shout', 2: 'tell', 3: 'party',
      4: 'pledge', 8: 'market', 9: 'ally', 17: 'hero'
    };
    const cKey = channelKeyMap[channelId] || 'normal';
    const result = [];
    for (const [tabKey] of TABS) {
      if (system) {
        if (!this.filterWnd || this.filterWnd.isChannelVisible(tabKey, 'system')) {
          result.push(tabKey);
        }
      } else {
        if (!this.filterWnd || this.filterWnd.isChannelVisible(tabKey, cKey)) {
          result.push(tabKey);
        }
      }
    }
    return result;
  }

  /** One line: build its element, file it under `all` and under each tab that
   *  shows it (requirement 1's separate history), trim each to `maxLines`,
   *  then repaint the active tab.
   *
   *  The record's own fields (`channel` = the CHANNEL NAME the verify suites
   *  read) are spread first and the structural fields set after, so a record
   *  can never shadow the numeric id the filter works from. */
  _append(html, cls = '', { channel = '', system = false, color = null, rec = {} } = {}) {
    const el = document.createElement('div');
    el.className = ('line ' + cls).trim();
    el.dataset.channel = channel;
    el.dataset.system = system ? '1' : '0';
    if (color) el.style.color = color;
    el.innerHTML = html;
    const row = {
      ...rec,
      el,
      channelId: Number(channel) || 0,
      system: !!system,
    };
    this.allLines.push(row);
    while (this.allLines.length > this.maxLines) this.allLines.shift();
    for (const key of this._owningTabs(row.channelId, row.system)) {
      const list = this.perTab.get(key) || [];
      list.push(row);
      while (list.length > this.maxLines) list.shift();
      this.perTab.set(key, list);
    }
    // _render itself auto-scrolls (requirement 4: a new line must not drag
    // the reader down while they are reading something older, but a reader
    // already at the bottom follows it).
    this._render();
    this.feed?.push(row);
  }

  static esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  addChat(from, channel, text, target) {
    const c = CHANNELS[channel]
      || { name: String(channel ?? 'all'), color: DEFAULT_CHAT_COLOR };

    // Formatação canônica estrita da cliente original do Lineage II Interlude (tipografia suave, sem bold):
    let formatted = '';
    if (channel === 2) { // Whisper / Tell
      const isSelfEcho = String(from).startsWith('->');
      const targetName = isSelfEcho ? (target || String(from).slice(2)) : from;
      if (isSelfEcho) {
        formatted = `<span style="color:#FF00FF;">-&gt; [${ChatBox.esc(targetName)}]:</span> <span style="color:#FF00FF;">${ChatBox.esc(text)}</span>`;
      } else {
        formatted = `<span style="color:#FF00FF;">[${ChatBox.esc(from)}]:</span> <span style="color:#FF00FF;">${ChatBox.esc(text)}</span>`;
      }
    } else if (channel === 1) { // Shout
      formatted = `<span style="color:#FF7200;">![${ChatBox.esc(from)}]:</span> <span style="color:#FF7200;">${ChatBox.esc(text)}</span>`;
    } else if (channel === 3) { // Party
      formatted = `<span style="color:#00FF00;">#[${ChatBox.esc(from)}]:</span> <span style="color:#00FF00;">${ChatBox.esc(text)}</span>`;
    } else if (channel === 4) { // Clan
      formatted = `<span style="color:#7D77FF;">@[${ChatBox.esc(from)}]:</span> <span style="color:#7D77FF;">${ChatBox.esc(text)}</span>`;
    } else if (channel === 8) { // Trade
      formatted = `<span style="color:#EAA5F5;">+[${ChatBox.esc(from)}]:</span> <span style="color:#EAA5F5;">${ChatBox.esc(text)}</span>`;
    } else if (channel === 9) { // Alliance
      formatted = `<span style="color:#77FF99;">$[${ChatBox.esc(from)}]:</span> <span style="color:#77FF99;">${ChatBox.esc(text)}</span>`;
    } else if (channel === 15 || channel === 16) { // Command Channel
      formatted = `<span style="color:#FF9695;">##[${ChatBox.esc(from)}]:</span> <span style="color:#FF9695;">${ChatBox.esc(text)}</span>`;
    } else if (channel === 17) { // Hero Voice
      formatted = `<span style="color:#38bdf8;">%[${ChatBox.esc(from)}]:</span> <span style="color:#38bdf8;">${ChatBox.esc(text)}</span>`;
    } else { // All / Normal
      formatted = `<span class="from" style="color:#DCDCDC;">${ChatBox.esc(from)}:</span> <span style="color:#DCDCDC;">${ChatBox.esc(text)}</span>`;
    }

    this._append(formatted, '', {
      channel,
      color: c.color,
      rec: {
        kind: 'chat',
        from: String(from),
        channel: c.name,
        channelId: channel,
        text: String(text),
      },
    });
  }

  /** A friend's private message; clicking it answers (app/friends.js). */
  addFriend(from, text) {
    this._append(`<span class="ar-friends-line" data-name="${ChatBox.esc(from)}">[Amigo] ${ChatBox.esc(from)}: ${ChatBox.esc(text)}</span>`, '', {
      channel: 2, color: '#7FD8FF', rec: { kind: 'chat', from, channel: 'tell', channelId: 2, text },
    });
  }

  /** A macro line: parsed like typed text, kept out of the up-arrow history. */
  runLine(text) {
    const length = this.history.length;
    this._submit(text);
    this.history.length = length;
  }

  /** A system line. Envia para a janela superior de sistema se ativa */
  addSystem(text, tone = 'info') {
    const col = SYS[tone] || SYS.info;
    if (this.systemWnd && this.systemWnd.visible) {
      this.systemWnd.addMessage(text, col);
    }
    this._append(ChatBox.esc(text), 'system', {
      system: true, color: col,
      rec: { kind: 'system', text: String(text), tone },
    });
  }

  // sysmsg: text already rendered; color from systemmsg-e.dat when known,
  // falling back to the yellow system colour when the dat gives none.
  addSysMsg(text, id, params = [], color = null) {
    const col = color || SYS.info;
    if (this.systemWnd && this.systemWnd.visible) {
      this.systemWnd.addMessage(text, col);
    }
    this._append(ChatBox.esc(text), 'sysmsg', {
      system: true, color: col,
      rec: { kind: 'sysmsg', id, params, text: String(text) },
    });
  }
}
