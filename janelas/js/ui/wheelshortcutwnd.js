// WheelShortcutWnd — "Atalhos da roda" (mobile). Abre ao segurar um slot da
// roda de combate. Em cima os 16 slots (bancos 1–8 e 9–16); embaixo as skills
// aprendidas (Ataque / Outras skills) e as ações (Básicas / Grupo / Sociais).
// Toque num slot para escolhê-lo e toque numa skill ou ação para colocá-la
// nele; o × de um slot ocupado o esvazia. Grava pela própria ShortcutWnd
// (assign → RequestShortCutReg/Del), então desktop e mobile ficam iguais.
import { criarSeletorDePagina as criarPagina, itensDaRoda } from '../ponte/paginas.js';
import { naRoda, porNaRoda } from '../ponte/macros-da-roda.js';
import { potionKindOf } from '../auto-potions.js';
import { skillMeta, skillInfo, actionMeta, actionInfo, itemMeta, itemInfo } from '../gamedata.js';
import { SkillClass } from '../skillclass.js';
import { skillType } from './skillwnd.js';
import { activeInventory } from './inventorywnd.js';
import { applyWndStandard } from './wnd-standard.js';
import { SCALE_MIN, SCALE_MAX, sanitizeWheelLayout, wheelScrolls } from './wheel-layout.js';

// Mesmas seções da ActionWnd (actionname.json category).
export const WHEEL_ACTION_SECTIONS = [
  { cat: 1, label: 'AÇÕES BÁSICAS' },
  { cat: 2, label: 'AÇÕES DE GRUPO' },
  { cat: 3, label: 'AÇÕES SOCIAIS' },
];

/** Skills que podem ir para a roda: aprendidas, não passivas, não bloqueadas.
 *  Ataque = SkillClass ofensiva (off); o resto vai para "Outras skills". */
export function wheelSkillGroups(learned, skillClass = SkillClass, typeOf = skillType) {
  const attack = [], other = [];
  for (const [id, sk] of learned || []) {
    if (!sk || sk.disabled || typeOf(id, sk.passive) === 'PASSIVE') continue;
    (skillClass.get(id)?.off ? attack : other).push(sk);
  }
  return { attack, other };
}

const secoesDaMochila = (itens, im, jaListados) => {
  const { pocoes, outros } = itensDaRoda(itens, id => !!potionKindOf(id), new Set(jaListados.map(s => s.id)));
  const entrada = it => {
    const info = itemInfo(im, it.itemId);
    return { type: 'item', id: it.objectId, icon: info?.icon || null, name: info.name, count: it.count };
  };
  return [{ label: 'POÇÕES', items: pocoes.map(entrada) }, { label: 'ITENS', items: outros.map(entrada) }];
};

const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class WheelShortcutWnd {
  /** getShortcutWnd() → ShortcutWnd viva; posOf(n) → {page, slot} do slot n
   *  da roda; slots = quantos (16); onChange() repinta a roda. */
  constructor(parent = document.body, { getShortcutWnd, posOf, slots = 16, onChange = () => {},
    getLayout = null, onLayoutChange = null } = {}) {
    this.getShortcutWnd = getShortcutWnd;
    this.posOf = posOf;
    this.slotCount = slots;
    this.onChange = onChange;
    // Arranjo das rodas (dono, 2026-12-20): 1 ou 2 rodas, cada uma pequena
    // (6 slots) ou grande (8) e com a sua escala. Só o mobile passa isto.
    this.getLayout = getLayout;
    this.onLayoutChange = onLayoutChange;
    this.activeSlots = null;          // números (0..15) que existem no arranjo
    this.selected = 0;
    const root = document.createElement('div');
    root.id = 'l2-wheelsc';
    root.className = 'wsc-panel';
    root.style.display = 'none';
    root.innerHTML = `
      <div class="wsc-head"><span class="wsc-title">◆ ATALHOS DA RODA ◆</span>
        <button type="button" class="wsc-close" aria-label="Fechar">×</button></div>
      <div class="wsc-tabs" role="tablist">
        <button type="button" class="wsc-tab is-on" data-tab="slots" role="tab">Atalhos</button>
        <button type="button" class="wsc-tab" data-tab="layout" role="tab">Rodas</button>
      </div>
      <div class="wsc-pane wsc-pane-slots">
        <div class="wsc-slots"></div>
        <div class="wsc-hint">Escolha um slot e toque numa skill, ação, macro ou item. O × esvazia o slot.</div>
        <div class="wsc-scroll"></div>
      </div>
      <div class="wsc-pane wsc-pane-layout wsc-layout" hidden></div>`;
    root.querySelector('.wsc-close').addEventListener('click', () => this.hide());
    // Duas abas (dono, 2026-12-20): a configuração das rodas não pode empurrar
    // a lista de skills/ações/pergaminhos para fora da tela.
    this.tab = 'slots';
    for (const t of root.querySelectorAll('.wsc-tab')) t.addEventListener('click', () => this.showTab(t.dataset.tab));
    // toques na janela não chegam à câmera/joystick
    root.addEventListener('pointerdown', (e) => e.stopPropagation());
    applyWndStandard(root);
    parent.appendChild(root);
    this.root = root;
    this.slotsEl = root.querySelector('.wsc-slots');
    this.layoutEl = root.querySelector('.wsc-layout');
    this.listEl = root.querySelector('.wsc-scroll');
  }

  get visible() { return this.root.style.display !== 'none'; }

  showTab(tab) {
    this.tab = tab === 'layout' && this.getLayout && this.onLayoutChange ? 'layout' : 'slots';
    for (const t of this.root.querySelectorAll('.wsc-tab')) t.classList.toggle('is-on', t.dataset.tab === this.tab);
    this.root.querySelector('.wsc-pane-slots').hidden = this.tab !== 'slots';
    this.layoutEl.hidden = this.tab !== 'layout';
  }

  /** Slots que existem no arranjo atual (os demais somem da grade). */
  setActiveSlots(list) {
    this.activeSlots = Array.isArray(list) && list.length ? list.slice() : null;
    if (this.activeSlots && !this.activeSlots.includes(this.selected)) this.selected = this.activeSlots[0];
    if (this.visible) this.render();
  }
  // aberta, todas as outras janelas e o HUD somem (dono, 2026-12-13;
  // body.brpc-wheelsc-open em style.css)
  hide() { this.root.style.display = 'none'; document.body.classList.remove('brpc-wheelsc-open'); }

  /** Abre com o slot n (0..15) já escolhido. */
  async open(n = 0) {
    this.selected = Math.max(0, Math.min(this.slotCount - 1, n | 0));
    this.root.style.display = 'flex';
    document.body.classList.add('brpc-wheelsc-open');
    this.showTab('slots');
    await this.render();
  }

  async render() {
    const sc = this.getShortcutWnd();
    if (!sc) return;
    this._pintarPagina();
    const [sm, am, im] = await Promise.all([skillMeta(), actionMeta(), itemMeta()]);
    this._renderLayout();
    this._renderSlots(sc, sm, am, im);
    this._renderList(sc, sm, am, im);
  }

  /** A página que está na roda, com a troca, no cabeçalho. */
  _pintarPagina() {
    const head = this.root.querySelector?.('.wsc-head');
    if (!head) return;
    if (!this.paginaEl) {
      this.paginaEl = criarPagina(document, () => this.render());
      head.insertBefore(this.paginaEl, head.querySelector('.wsc-close'));
    }
  }

  /** Seção RODAS: uma ou duas; por roda, pequena (6) / grande (8) e escala. */
  _renderLayout() {
    if (!this.layoutEl) return;
    const tabs = this.root.querySelector('.wsc-tabs');
    if (!this.getLayout || !this.onLayoutChange) { this.layoutEl.innerHTML = ''; if (tabs) tabs.hidden = true; return; }
    const raw = this.getLayout() || {};
    const cfg = sanitizeWheelLayout(raw);
    const at = raw.placement || {};          // posição real (0..1 dentro do BR)
    const pct = (v) => Math.round((v ?? 1) * 100);
    const slider = (key, value, label) => `<label class="wsc-scale">${label} <input type="range" data-k="${key}"
      min="0" max="100" step="1" value="${value}"><b>${value}%</b></label>`;
    const seg = (key, val, label, on) =>
      `<button type="button" class="wsc-seg${on ? ' is-on' : ''}" data-k="${key}" data-v="${val}">${label}</button>`;
    const field = (label, control) => `<div class="wsc-field"><span class="wsc-flabel">${label}</span>${control}</div>`;
    const segs = (...b) => `<div class="wsc-segs">${b.join('')}</div>`;
    const range = (key, value, min = 0, max = 100, step = 1) => `<div class="wsc-range"><input type="range"
      data-k="${key}" min="${min}" max="${max}" step="${step}" value="${value}"><b>${value}%</b></div>`;
    const wheelCard = (i, title, sub) => {
      const w = cfg.wheels[i];
      return `<section class="wsc-card"><h4>${title}<small>${sub}</small></h4>
        ${field('Slots', segs(seg(`slots${i}`, 6, 'Pequena · 6', w.slots === 6), seg(`slots${i}`, 8, 'Grande · 8', w.slots === 8)))}
        ${field('Tamanho', range(`scale${i}`, Math.round(w.scale * 100), Math.round(SCALE_MIN * 100), Math.round(SCALE_MAX * 100), 5))}
        ${field('Altura', range(`y${i}`, 100 - pct(w.y ?? (i ? at.y1 : at.y0))))}
      </section>`;
    };
    this.layoutEl.innerHTML = `
      <section class="wsc-card wsc-card-wide"><h4>Arranjo<small>${cfg.count === 2 ? 'botão de banco só com uma roda' : 'o botão ↻ troca os slots 1–8 / 9–16'}</small></h4>
        ${field('Rodas', segs(seg('count', 1, 'Uma roda', cfg.count === 1), seg('count', 2, 'Duas rodas', cfg.count === 2)))}
        ${cfg.count === 2 ? field('Distância', segs(seg('join', 0, 'Separadas', !cfg.join), seg('join', 1, 'Juntas', cfg.join))) : ''}
        ${field(cfg.count === 2 ? 'Posição do par' : 'Posição', `<div class="wsc-range wsc-range-x"><span>esq.</span>${range('x', pct(cfg.x ?? at.x))}<span>dir.</span></div>`)}
      </section>
      <div class="wsc-cards">
        ${wheelCard(0, 'Roda principal', 'ATK no centro · slots 1–8')}
        ${cfg.count === 2 ? wheelCard(1, 'Segunda roda', 'próximo alvo no centro · slots 9–16') : ''}
      </div>
      <div class="wsc-foot">As rodas ficam sempre no canto inferior direito da tela (quadrante BR).</div>`;
    const apply = (mut) => {
      const next = sanitizeWheelLayout(this.getLayout());
      mut(next);
      this.onLayoutChange(next);
    };
    for (const b of this.layoutEl.querySelectorAll('.wsc-seg')) {
      b.addEventListener('click', () => apply((c) => {
        const k = b.dataset.k, v = Number(b.dataset.v);
        if (k === 'count') c.count = v;
        else if (k === 'join') c.join = v === 1;
        else c.wheels[Number(k.slice(5))].slots = v;
      }));
    }
    for (const r of this.layoutEl.querySelectorAll('input[type=range]')) {
      // enquanto arrasta só mostra o número; aplica ao soltar
      r.addEventListener('input', () => { if (r.nextElementSibling) r.nextElementSibling.textContent = `${r.value}%`; });
      r.addEventListener('change', () => apply((c) => {
        const k = r.dataset.k, v = Number(r.value) / 100;
        if (k === 'x') c.x = v;                                   // 0 = esquerda do BR
        else if (k[0] === 'y') c.wheels[Number(k.slice(1))].y = 1 - v;   // 100% = no alto do BR
        else c.wheels[Number(k.slice(5))].scale = v;
      }));
    }
  }

  /** Ícone e nome do que está gravado num slot (skill, ação ou item). */
  _describe(sc, s, sm, am, im) {
    if (!s) return null;
    if (s.type === 'skill') {
      const info = skillInfo(sm, s.id, sc._skills?.get(s.id)?.level ?? undefined);
      return { icon: info.icon, name: info.name };
    }
    if (s.type === 'action') { const info = actionInfo(am, s.id); return { icon: info.icon, name: info.name }; }
    if (s.type === 'macro') {
      const m = sc.getMacro?.(s.id);
      return { icon: m?.icon || null, name: m?.name || 'Macro' };
    }
    if (s.type === 'item') {
      const it = activeInventory()?.items?.get(s.id);
      const info = it ? itemInfo(im, it.itemId) : null;
      return { icon: info?.icon || null, name: info?.name || 'Item' };
    }
    return { icon: null, name: s.type };
  }

  _renderSlots(sc, sm, am, im) {
    const list = this.activeSlots || Array.from({ length: this.slotCount }, (_, i) => i);
    const two = sanitizeWheelLayout(this.getLayout?.() || null).count === 2;
    const groups = [
      { title: two ? 'Roda principal' : 'Banco 1', items: list.filter(n => n < 8) },
      { title: two ? 'Segunda roda' : 'Banco 2', items: list.filter(n => n >= 8) },
    ].filter(g => g.items.length);
    const cell = (n) => {
      const { page, slot } = this.posOf(n);
      const d = this._describe(sc, naRoda(sc.data?.[page]?.[slot], page, slot), sm, am, im);
      return `<div class="wsc-slot${n === this.selected ? ' is-sel' : ''}${d ? ' is-full' : ''}" data-n="${n}" title="${d ? esc(d.name) : ''}">
        ${d && d.icon ? `<img src="${esc(d.icon)}" alt="" draggable="false">` : ''}
        <span class="wsc-num">${n + 1}</span>
        ${d ? `<button type="button" class="wsc-del" data-del="${n}" aria-label="Esvaziar slot ${n + 1}">×</button>` : ''}
      </div>`;
    };
    this.slotsEl.innerHTML = groups.map(g => `<div class="wsc-sgroup"><span class="wsc-sgname">${g.title}</span>
      <div class="wsc-sgrid">${g.items.map(cell).join('')}</div></div>`).join('');
    for (const el of this.slotsEl.querySelectorAll('.wsc-slot')) {
      el.addEventListener('click', () => { this.selected = Number(el.dataset.n); this.render(); });
    }
    for (const b of this.slotsEl.querySelectorAll('.wsc-del')) {
      b.addEventListener('click', (e) => { e.stopPropagation(); this._put(Number(b.dataset.del), null); });
    }
  }

  _renderList(sc, sm, am, im) {
    const { attack, other } = wheelSkillGroups(sc._skills);
    const skillEntry = (sk) => {
      const info = skillInfo(sm, sk.id, sk.level ?? undefined);
      return { type: 'skill', id: sk.id, icon: info.icon, name: info.name };
    };
    const byName = (a, b) => a.name.localeCompare(b.name);
    const scrolls = wheelScrolls(activeInventory()?.items, (id) => itemInfo(im, id)?.name).map((it) => {
      const info = itemInfo(im, it.itemId);
      return { type: 'item', id: it.objectId, icon: info?.icon || null, name: it.name, count: it.count };
    });
    const sections = [
      { label: 'ATAQUE', items: attack.map(skillEntry).sort(byName) },
      { label: 'OUTRAS SKILLS', items: other.map(skillEntry).sort(byName) },
      ...WHEEL_ACTION_SECTIONS.map(sec => ({
        label: sec.label,
        items: (am?.list || []).filter(a => a.category === sec.cat).map(a => {
          const info = actionInfo(am, a.id);
          return { type: 'action', id: a.id, icon: info.icon, name: info.name };
        }),
      })),
      { label: 'PERGAMINHOS', items: scrolls },
      ...secoesDaMochila(activeInventory()?.items, im, scrolls),
      { label: 'MACROS', items: (sc.listarMacros?.() ?? []).map(m => ({ type: 'macro', id: m.id, icon: sc.getMacro?.(m.id)?.icon || null, name: m.name })) },
    ].filter(sec => sec.items.length);
    this.listEl.innerHTML = sections.map(sec => `
      <div class="wsc-sec">◆ ${sec.label}</div>
      <div class="wsc-grid">${sec.items.map(it => `
        <button type="button" class="wsc-item" data-type="${it.type}" data-id="${it.id}">
          <span class="wsc-ico">${it.icon ? `<img src="${esc(it.icon)}" alt="" draggable="false">` : ''}${it.count > 1 ? `<i class="wsc-qty">${it.count}</i>` : ''}</span>
          <span class="wsc-lbl">${esc(it.name)}</span></button>`).join('')}
      </div>`).join('');
    for (const b of this.listEl.querySelectorAll('.wsc-item')) {
      b.addEventListener('click', () => this._put(this.selected, { type: b.dataset.type, id: Number(b.dataset.id) }));
    }
  }

  /** Grava (ou esvazia, com null) o slot n da roda. */
  _put(n, entry) {
    const sc = this.getShortcutWnd();
    if (!sc) return;
    const { page, slot } = this.posOf(n);
    if (porNaRoda(sc, page, slot, entry) && navigator.vibrate) navigator.vibrate(25);
    this.onChange();
    this.render();
  }
}
