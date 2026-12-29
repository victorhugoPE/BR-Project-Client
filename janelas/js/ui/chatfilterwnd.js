// ChatFilterWnd — Janela Canônica de Opções do Chat (Silent Dark Edition)
// Baseada na arquitetura oficial do Lineage 2 Interlude / Silent Dark

const STORAGE_KEY = 'l2_chat_filters_v1';

// Defaults oficiais do chatfilter.ini do Silent Dark
const DEFAULT_FILTERS = {
  all: {
    system: true, damage: true, useitems: true,
    normal: true, shout: true, tell: true, party: true, pledge: true, ally: true, market: true, hero: true
  },
  trade: {
    system: false, damage: false, useitems: false,
    normal: false, shout: true, tell: true, party: false, pledge: false, ally: false, market: true, hero: false
  },
  party: {
    system: false, damage: true, useitems: false,
    normal: false, shout: false, tell: true, party: true, pledge: false, ally: false, market: false, hero: false
  },
  clan: {
    system: false, damage: true, useitems: false,
    normal: false, shout: false, tell: true, party: false, pledge: true, ally: false, market: false, hero: false
  },
  alliance: {
    system: false, damage: true, useitems: false,
    normal: false, shout: false, tell: true, party: false, pledge: true, ally: true, market: false, hero: false
  },
  system: {
    system: true, damage: true, useitems: true,
    normal: false, shout: false, tell: false, party: false, pledge: false, ally: false, market: false, hero: false
  }
};

export class ChatFilterWnd {
  constructor(parent = document.body, { onSave = () => {} } = {}) {
    this.parent = parent;
    this.onSave = onSave;
    this.currentTab = 'all';
    this.tabLabels = {
      all: 'All (Global) Chat',
      trade: 'Trade Chat',
      party: 'Party Chat',
      clan: 'Clan Chat',
      alliance: 'Alliance Chat',
      system: 'System Messages'
    };

    this.filters = this._loadFilters();
    this._build();
  }

  _loadFilters() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return JSON.parse(JSON.stringify(DEFAULT_FILTERS));
  }

  _saveFilters() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.filters));
    } catch (e) {}
  }

  _build() {
    const root = document.createElement('div');
    root.id = 'l2-chatfilterwnd';
    this.root = root;

    // Header com Título e Botão X
    const header = document.createElement('div');
    header.className = 'silent-filter-header';

    this.titleEl = document.createElement('span');
    this.titleEl.className = 'silent-filter-title';
    this.titleEl.textContent = 'Chat Options';
    header.appendChild(this.titleEl);

    const closeBtn = document.createElement('span');
    closeBtn.className = 'silent-filter-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Close';
    closeBtn.addEventListener('click', () => this.hide());
    header.appendChild(closeBtn);
    root.appendChild(header);

    // Body em duas colunas
    const body = document.createElement('div');
    body.className = 'silent-filter-body';

    // Coluna 1: Sistema
    const colSys = document.createElement('div');
    colSys.className = 'silent-filter-col';
    const colSysTitle = document.createElement('div');
    colSysTitle.className = 'silent-filter-col-title';
    colSysTitle.textContent = 'System';
    colSys.appendChild(colSysTitle);

    this.inputs = {};
    const sysOptions = [
      ['showSystemMsgWnd', 'System Window (split above)'],
      ['system', 'System Messages'],
      ['damage', 'Damage Messages'],
      ['useitems', 'Item Usage'],
    ];
    for (const [key, label] of sysOptions) {
      colSys.appendChild(this._makeCheckbox(key, label));
    }
    body.appendChild(colSys);

    // Coluna 2: Canais de Chat
    const colChat = document.createElement('div');
    colChat.className = 'silent-filter-col';
    const colChatTitle = document.createElement('div');
    colChatTitle.className = 'silent-filter-col-title';
    colChatTitle.textContent = 'Channels';
    colChat.appendChild(colChatTitle);

    const chatOptions = [
      ['normal', 'General (White)'],
      ['shout', 'Shout (!)'],
      ['tell', 'Whisper (")'],
      ['party', 'Party (#)'],
      ['pledge', 'Clan (@)'],
      ['ally', 'Alliance ($)'],
      ['market', 'Trade (+)'],
      ['hero', 'Hero (%)'],
    ];
    for (const [key, label] of chatOptions) {
      colChat.appendChild(this._makeCheckbox(key, label));
    }
    body.appendChild(colChat);
    root.appendChild(body);

    // Footer com botões OK e Cancel
    const footer = document.createElement('div');
    footer.className = 'silent-filter-footer';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'silent-btn silent-btn-secondary';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => this.hide());
    footer.appendChild(cancelBtn);

    const okBtn = document.createElement('button');
    okBtn.className = 'silent-btn silent-btn-primary';
    okBtn.textContent = 'OK';
    okBtn.addEventListener('click', () => {
      this._saveCurrentToFilter();
      this._saveFilters();
      this.hide();
      this.onSave(this.filters);
    });
    footer.appendChild(okBtn);
    root.appendChild(footer);

    this.parent.appendChild(root);
  }

  _makeCheckbox(key, labelText) {
    const row = document.createElement('label');
    row.className = 'silent-filter-row';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.key = key;
    this.inputs[key] = input;
    const span = document.createElement('span');
    span.textContent = labelText;
    row.appendChild(input);
    row.appendChild(span);
    return row;
  }

  _saveCurrentToFilter() {
    const active = this.filters[this.currentTab] || {};
    for (const [key, input] of Object.entries(this.inputs)) {
      if (key === 'showSystemMsgWnd') {
        this.filters.showSystemMsgWnd = input.checked;
      } else {
        active[key] = input.checked;
      }
    }
    this.filters[this.currentTab] = active;
  }

  open(tabKey = 'all', pos = null) {
    this.currentTab = tabKey;
    const title = this.tabLabels[tabKey] || `${tabKey} Options`;
    this.titleEl.textContent = `${title} — Filters`;

    const active = this.filters[tabKey] || DEFAULT_FILTERS[tabKey] || {};
    for (const [key, input] of Object.entries(this.inputs)) {
      if (key === 'showSystemMsgWnd') {
        input.checked = !!this.filters.showSystemMsgWnd;
      } else {
        input.checked = active[key] !== false;
      }
    }

    // Trava de regra oficial do original: a aba do próprio canal fica ativa
    if (tabKey === 'trade' && this.inputs.market) this.inputs.market.disabled = true;
    else if (this.inputs.market) this.inputs.market.disabled = false;
    if (tabKey === 'party' && this.inputs.party) this.inputs.party.disabled = true;
    else if (this.inputs.party) this.inputs.party.disabled = false;
    if (tabKey === 'clan' && this.inputs.pledge) this.inputs.pledge.disabled = true;
    else if (this.inputs.pledge) this.inputs.pledge.disabled = false;

    // Posição flutuante perto do chat
    const left = pos?.left != null ? pos.left : 10;
    const bottom = pos?.bottom != null ? pos.bottom : 200;
    this.root.style.left = `${left}px`;
    this.root.style.bottom = `${bottom}px`;
    this.root.style.display = 'block';
  }

  toggle(tabKey = 'all', pos = null) {
    if (this.root.style.display !== 'none') this.hide();
    else this.open(tabKey, pos);
  }

  hide() {
    this.root.style.display = 'none';
  }

  isChannelVisible(tabKey, channelType) {
    const tabConfig = this.filters[tabKey] || DEFAULT_FILTERS[tabKey] || {};
    return tabConfig[channelType] !== false;
  }
}
