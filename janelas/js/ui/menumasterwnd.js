// menumasterwnd.js — Janela Mestra Unificada de Menus (extension 315x490)
// Unifica Status, Skills, Actions, Clan e Quest com 5 abas gráficas de 32x32 no topo,
// mantendo o padrão Silent Dark Glass e preservando a abertura isolada via teclado.

import { makeGlassWindow, GLASS } from './kit-silent.js';
import { WndMgr } from './wndmgr.js';

const W = 315;
const H = 490;

export const MENU_TABS = [
  {
    id: 'status',
    title: 'Status',
    hotkey: 'Alt+C',
    icon: '/ui/icons/tab_status.png',
    glyph: '🔍',
  },
  {
    id: 'skills',
    title: 'Skills & Magic',
    hotkey: 'Alt+K',
    icon: '/ui/icons/tab_skills.png',
    glyph: '⚔️',
  },
  {
    id: 'actions',
    title: 'Actions',
    hotkey: 'Alt+U',
    icon: '/ui/icons/tab_actions.png',
    glyph: '✊',
  },
  {
    id: 'clan',
    title: 'Clan',
    hotkey: 'Alt+N',
    icon: '/ui/icons/tab_clan.png',
    glyph: '🚩',
  },
  {
    id: 'quest',
    title: 'Quest',
    hotkey: 'Alt+J',
    icon: '/ui/icons/tab_quest.png',
    glyph: '📜',
  },
];

export class MenuMasterWnd {
  constructor(parent = document.body, { getSubWindow } = {}) {
    this.parent = parent;
    this.getSubWindow = getSubWindow || (() => null);
    this.activeTab = 'status';
    this.w = W;
    this.h = H;

    const win = makeGlassWindow({
      title: 'Status',
      width: W,
      height: H,
      id: 'l2-menumasterwnd',
      closable: true,
      onClose: () => this.hide(),
    });
    this.win = win;
    this.root = win.root;

    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;padding:0;overflow:hidden;box-sizing:border-box;';

    // --- Faixa Fixa de Topo com os 5 Ícones Gráficos 32x32px do extension ------
    const tabStrip = document.createElement('div');
    tabStrip.className = 'menu-tab-strip';
    tabStrip.style.cssText = 'height:46px;background:rgba(14,12,10,0.95);display:flex;align-items:center;' +
      'justify-content:space-around;padding:0 8px;border-bottom:1px solid rgba(201,165,90,0.25);position:relative;';
    this.tabStrip = tabStrip;

    this.tabButtons = {};
    for (const t of MENU_TABS) {
      const btn = document.createElement('div');
      btn.className = 'menu-tab-btn';
      btn.dataset.tabId = t.id;
      btn.title = `${t.title} (${t.hotkey})`;
      btn.style.cssText = 'width:42px;height:38px;display:flex;align-items:center;justify-content:center;' +
        'border-radius:3px;cursor:pointer;position:relative;border:1px solid transparent;transition:all 0.15s;';

      const box = document.createElement('div');
      box.style.cssText = 'width:32px;height:32px;background:rgba(12,11,9,0.8);border:1px solid rgba(212,179,106,0.3);' +
        'border-radius:2px;display:flex;align-items:center;justify-content:center;font-size:16px;user-select:none;';
      box.innerHTML = `<span>${t.glyph}</span>`;
      btn.appendChild(box);

      // Linha indicadora inferior dourada
      const line = document.createElement('div');
      line.className = 'tab-line';
      line.style.cssText = 'position:absolute;bottom:-1px;left:4px;right:4px;height:2px;background:#d4b36a;display:none;';
      btn.appendChild(line);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectTab(t.id);
      });

      tabStrip.appendChild(btn);
      this.tabButtons[t.id] = { btn, box, line, meta: t };
    }
    body.appendChild(tabStrip);

    // --- Container de Conteúdo da Sub-Janela ---------------------------------
    const content = document.createElement('div');
    content.id = 'menumaster-content';
    content.style.cssText = 'flex-grow:1;position:relative;overflow:hidden;padding:0;background:rgba(12,11,9,0.85);';
    body.appendChild(content);
    this.content = content;

    parent.appendChild(win.root);
    WndMgr.register('MenuMasterWnd', this, { handle: win.bar });
    this.place({ left: 80, top: 70 });
  }

  selectTab(tabId) {
    this.activeTab = tabId;
    const meta = MENU_TABS.find(t => t.id === tabId);
    if (meta && this.win.bar) {
      const titleEl = this.win.titleEl || this.win.bar.querySelector('span');
      if (titleEl) titleEl.textContent = meta.title;
    }

    // Atualiza destaque visual das abas
    for (const [id, item] of Object.entries(this.tabButtons)) {
      const active = id === tabId;
      item.box.style.borderColor = active ? '#d4b36a' : 'rgba(212,179,106,0.2)';
      item.box.style.boxShadow = active ? '0 0 8px rgba(212,179,106,0.4), inset 0 0 4px rgba(212,179,106,0.3)' : 'none';
      item.line.style.display = active ? 'block' : 'none';
    }

    this._renderContent(tabId);
  }

  _renderContent(tabId) {
    this.content.replaceChildren();
    const sub = this.getSubWindow(tabId);
    if (!sub || !sub.root) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:20px;text-align:center;color:#a29c8e;font-size:12px;';
      empty.textContent = `Window ${tabId} is loading...`;
      this.content.appendChild(empty);
      return;
    }

    // Se a sub-janela tiver corpo/conteúdo interno, incorpora na janela mestra
    const subBody = sub.win?.body || sub.root;
    if (subBody) {
      // Clona visualmente ou move a árvore do corpo para a área interna
      const embed = document.createElement('div');
      embed.style.cssText = 'width:100%;height:100%;overflow-y:auto;overflow-x:hidden;position:relative;';

      // Transfere os nós filhos da sub-janela
      while (subBody.firstChild) {
        embed.appendChild(subBody.firstChild);
      }
      this.content.appendChild(embed);
      this._currentEmbed = { sub, subBody, embed };
    }
  }

  show(tabId) {
    if (tabId) this.selectTab(tabId);
    this.win.show();
  }

  hide() {
    // Se houver janela embutida, devolve os nós ao corpo original para não quebrar a abertura isolada
    if (this._currentEmbed) {
      const { subBody, embed } = this._currentEmbed;
      while (embed.firstChild) {
        subBody.appendChild(embed.firstChild);
      }
      this._currentEmbed = null;
    }
    this.win.hide();
  }

  toggle(tabId) {
    if (this.win.visible && (!tabId || this.activeTab === tabId)) {
      this.hide();
    } else {
      this.show(tabId);
    }
  }

  place(pos) {
    this.win.place(pos);
  }
}
