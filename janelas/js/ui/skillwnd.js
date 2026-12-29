// MagicSkillWnd — Janela de Skills (Silent Dark Edition).
//
// RE-SKIN (29/out): migrada do padrão retail (L2Window + Skin + rects do xdat)
// para o "Silent Dark glass" (kit-silent.js). A LÓGICA é a canônica da
// MagicSkillWnd.uc (Silent Basic Interlude) e permanece intacta:
//   - EXATAMENTE 2 abas: ASkill (ativas+toggles) e PSkill (passivas), como o
//     HandleSkillList() roteia por ESkillCategory (não há terceira aba).
//   - passivas não são usáveis e não vão para a barra de atalhos
//   - toggles são usáveis e marcadas
//   - disabled (Lock do pacote) e weapon-mismatch (WeaponGate) ficam inertes
//   - drag & drop para o ShortcutWnd via application/x-brpc
//   - tooltip curto (Tooltip.uc:868): nome, Lv, operate-type, HP/MP/Range, desc
//
// Assinaturas públicas preservadas (main.js/WndMgr/suites):
//   construtor(parent,{onCast}), .onAssign, .root, .win(.bar/.show/.hide/.toggle),
//   setSkills/setActiveToggles/setWeaponGate/usableSkills/tickCooldowns/
//   isPassive/place/show/hide/toggle/visible/onDefaultPosition/clear.

import { makeGlassWindow, GLASS } from './kit-silent.js';
import { skillMeta, skillInfo, sysStringMeta } from '../gamedata.js';
import { SkillClass } from '../skills.js';

const WND = 'MagicSkillWnd';
const W = 256;
const H = 335;
const CELL = 36;   // slot glass (ícone 32 + 2px de respiro cada lado)

// Rótulos de tooltip (SysString ids da .uc).
const TIP_LV = 88, TIP_HP = 1195, TIP_MP = 320, TIP_RANGE = 321;
let _sys = null;
export function loadSkillTooltipStrings() {
  return sysStringMeta().then((s) => { _sys = s; return s; });
}
function S(id) {
  if (!_sys) return '';
  const r = Array.isArray(_sys) ? _sys.find(x => x.id === id) : _sys[String(id)];
  if (!r) return '';
  return typeof r === 'string' ? r : (r.string || r.text || '');
}

/** Linhas do tooltip retail para uma skill (Tooltip.uc:868). */
export function skillTooltipLines(id, level, meta) {
  const info = skillInfo(meta, id, level);
  const out = [];
  if (!info) return out;
  out.push(info.name);
  out.push(`${S(TIP_LV)} ${level}`);
  const disp = info.displayTypeId !== null ? S(info.displayTypeId) : null;
  if (disp) out.push(disp);
  const hp = info.hp;
  if (hp > 0) out.push(`${S(TIP_HP)} : ${hp}`);
  const mp = info.mp;
  if (mp > 0) out.push(`${S(TIP_MP)} : ${mp}`);
  const range = info.range;
  if (range != null && range >= 0) out.push(`${S(TIP_RANGE)} : ${range}`);
  if (info.desc) out.push(info.desc);
  return out;
}

let _types = null;
export function loadSkillTypes() {
  if (_types) return Promise.resolve(_types);
  return Promise.all([
    fetch('/gamedata/skilltypes.json')
      .then(r => (r.ok ? r.json() : null))
      .then(d => (_types = (d && d.types) || {}))
      .catch(() => (_types = {})),
    loadSkillTooltipStrings().catch(() => null),
  ]).then(() => _types);
}

/** 'ACTIVE' | 'TOGGLE' | 'PASSIVE', priorizando o flag do pacote vivo. */
export function skillType(id, passiveFlag) {
  const t = _types && _types[String(id)];
  if (passiveFlag === true) return 'PASSIVE';
  if (passiveFlag === false) return t === 'TOGGLE' ? t : 'ACTIVE';
  if (t) return t;
  return passiveFlag ? 'PASSIVE' : 'ACTIVE';
}

export class SkillWnd {
  constructor(parent = document.body, { onCast } = {}) {
    this.onCast = onCast || (() => {});
    this.skills = [];
    this.tab = 'active';
    this._activeToggles = new Set();
    this._weaponGate = null;

    const win = makeGlassWindow({
      title: 'Skills', width: W, height: H, id: 'l2-skillwnd', closable: true,
    });
    this.win = win;
    this.root = win.root;

    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;';

    // --- tira de abas (Active | Passive) ---
    const tabs = document.createElement('div');
    tabs.style.cssText = 'display:flex;height:26px;flex:none;'
      + `border-bottom:1px solid ${GLASS.borderSoft};`;
    this.tabEls = {};
    for (const [key, label] of [['active', 'Active'], ['passive', 'Passive']]) {
      const t = document.createElement('div');
      t.style.cssText = 'flex:1;display:flex;align-items:center;justify-content:center;'
        + `cursor:pointer;font-size:11px;font-weight:600;color:${GLASS.textDim};`
        + 'transition:all 0.15s;';
      t.textContent = label;
      t.addEventListener('click', () => this.setTab(key));
      tabs.appendChild(t);
      this.tabEls[key] = t;
    }
    body.appendChild(tabs);

    // --- painéis (um por aba) — 6 skills por linha ---
    this.panes = {};
    for (const key of ['active', 'passive']) {
      const p = document.createElement('div');
      p.style.cssText = 'flex:1;overflow-y:auto;overflow-x:hidden;padding:8px;'
        + 'display:none;grid-template-columns:repeat(6,36px);'
        + 'gap:3px;justify-content:space-evenly;align-content:start;';
      body.appendChild(p);
      this.panes[key] = p;
    }

    // --- rodapé: contagem ---
    this.footEl = document.createElement('div');
    this.footEl.style.cssText = 'flex:none;height:20px;display:flex;align-items:center;'
      + `padding:0 8px;font-size:9px;color:${GLASS.textDim};`
      + `border-top:1px solid ${GLASS.borderSoft};`;
    body.appendChild(this.footEl);

    parent.appendChild(win.root);
    this.defaultPlace = { right: 12, top: 60 };
    this.setTab('active');
  }

  setTab(key) {
    this.tab = key;
    for (const [k, p] of Object.entries(this.panes)) {
      p.style.display = k === key ? 'grid' : 'none';
    }
    for (const [k, t] of Object.entries(this.tabEls)) {
      const on = k === key;
      t.style.color = on ? GLASS.text : GLASS.textDim;
      t.style.background = on ? 'rgba(201,165,90,0.12)' : 'transparent';
      t.style.borderBottom = on ? `2px solid ${GLASS.accent}` : '2px solid transparent';
    }
    this._renderFoot();
    return this;
  }

  _renderFoot() {
    const list = this.skills.filter(s => this._bucket(s) === this.tab);
    this.footEl.textContent = `${list.length} skills`;
  }

  _bucket(s) {
    return skillType(s.id, s.passive) === 'PASSIVE' ? 'passive' : 'active';
  }

  /** Alimenta direto o payload skillList do bridge. */
  async setSkills(skills) {
    this.skills = skills || [];
    const meta = await skillMeta();

    for (const key of ['active', 'passive']) this.panes[key].replaceChildren();

    for (const s of this.skills) {
      const type = skillType(s.id, s.passive);
      const bucket = type === 'PASSIVE' ? 'passive' : 'active';
      const info = skillInfo(meta, s.id, s.level);

      const cell = document.createElement('div');
      cell.className = 'l2-skill-cell';
      cell.dataset.skillId = s.id;

      const weaponBlocked = type !== 'PASSIVE'
        && this._weaponGate && !this._weaponGate.allows(s.id);
      const inert = s.disabled || weaponBlocked;

      cell.style.cssText = `position:relative;width:${CELL}px;height:${CELL}px;`
        + 'border-radius:3px;overflow:hidden;background:rgba(12,11,9,0.7);'
        + `border:1px solid ${GLASS.borderSoft};`
        + 'display:flex;align-items:center;justify-content:center;';

      // classificação decodificada no dataset (runtime/shortcut/suites)
      const cls = SkillClass.get(s.id);
      if (cls) {
        if (cls.k) cell.dataset.skillKind = cls.k;
        if (cls.t) cell.dataset.skillTarget = cls.t;
        cell.dataset.skillOffensive = cls.off ? '1' : '0';
        const ti = SkillClass.targetInfo(s.id);
        if (ti) {
          cell.dataset.skillScope = ti.scope;
          cell.dataset.skillNeedsTarget = ti.needsTarget ? '1' : '0';
          if (!ti.handled) cell.dataset.skillUncastable = '1';
        }
      }

      cell.title = skillTooltipLines(s.id, s.level, meta).join('\n')
        + (s.disabled ? '\n— unavailable' : '')
        + (weaponBlocked ? '\n— wrong weapon' : '');

      if (info && info.icon) {
        const img = document.createElement('img');
        img.src = info.icon;
        img.style.cssText = 'width:32px;height:32px;display:block;';
        img.draggable = false;
        cell.appendChild(img);
      }

      // nível no canto inferior direito
      if (s.level != null) {
        const lv = document.createElement('span');
        lv.style.cssText = 'position:absolute;right:1px;bottom:0;font-size:8px;'
          + 'font-weight:700;color:#fde68a;text-shadow:0 1px 2px #000;'
          + 'pointer-events:none;font-family:monospace;';
        lv.textContent = s.level;
        cell.appendChild(lv);
      }

      if (type === 'PASSIVE') {
        cell.style.cursor = 'default';
        cell.style.opacity = '0.85';
      } else if (inert) {
        cell.classList.toggle('l2-weapon-mismatch', !!weaponBlocked);
        cell.style.cursor = 'not-allowed';
        cell.style.opacity = '0.4';
      } else {
        cell.style.cursor = 'pointer';
        cell.draggable = true;
        cell.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('application/x-brpc',
            JSON.stringify({ type: 'skill', id: s.id }));
        });
        cell.addEventListener('click', () => this.onCast(s.id, type));
        if (this.onAssign) {
          cell.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.onAssign({ type: 'skill', id: s.id });
          });
        }
      }

      if (type === 'TOGGLE') {
        const dot = document.createElement('div');
        dot.style.cssText = 'position:absolute;left:1px;top:1px;width:5px;height:5px;'
          + 'border-radius:50%;background:#e3c47e;box-shadow:0 0 3px #000;';
        cell.appendChild(dot);
      }

      this.panes[bucket].appendChild(cell);
    }

    // extension: exibe poços de slots vazios visíveis completando a grade de 6 colunas
    for (const b of ['active', 'passive']) {
      const p = this.panes[b];
      const count = p.children.length;
      const rem = count % 6;
      if (rem > 0 || count === 0) {
        const needed = rem > 0 ? (6 - rem) : 6;
        for (let k = 0; k < needed; k++) {
          const emptyCell = document.createElement('div');
          emptyCell.className = 'l2-skill-cell empty';
          emptyCell.style.cssText = `position:relative;width:${CELL}px;height:${CELL}px;`
            + 'border-radius:3px;overflow:hidden;background:rgba(14,12,10,0.45);'
            + 'border:1px solid rgba(201,165,90,0.12);pointer-events:none;';
          p.appendChild(emptyCell);
        }
      }
    }

    this._renderFoot();
    this._applyToggleMarks();
  }

  setActiveToggles(ids) {
    this._activeToggles = ids || new Set();
    this._applyToggleMarks();
    return this;
  }

  _applyToggleMarks() {
    const ids = this._activeToggles;
    for (const cell of this.root.querySelectorAll('.l2-skill-cell[data-skill-id]')) {
      const id = +cell.dataset.skillId;
      const on = ids.has(id) && skillType(id) === 'TOGGLE';
      cell.classList.toggle('l2-toggle-active', on);
      cell.style.boxShadow = on ? `0 0 6px ${GLASS.accent}` : 'none';
    }
  }

  setWeaponGate(gate) {
    this._weaponGate = gate || null;
    if (this.skills.length) this.setSkills(this.skills);
    return this;
  }

  usableSkills() {
    return this.skills.filter(
      s => skillType(s.id, s.passive) !== 'PASSIVE' && !s.disabled
        && (!this._weaponGate || this._weaponGate.allows(s.id)));
  }

  tickCooldowns(skillBar) {
    for (const cell of this.root.querySelectorAll('.l2-skill-cell[data-skill-id]')) {
      const left = skillBar.reuseLeft(+cell.dataset.skillId);
      let ov = cell.querySelector('.l2-cool-overlay');
      if (!left) { if (ov) ov.remove(); continue; }
      if (!ov) {
        ov = document.createElement('div');
        ov.className = 'l2-cool-overlay';
        ov.style.cssText = 'position:absolute;left:0;top:0;width:100%;'
          + 'background:rgba(0,0,0,0.65);pointer-events:none;';
        cell.appendChild(ov);
      }
      ov.style.height = `${(left.frac * 100).toFixed(1)}%`;
    }
  }

  isPassive(id) {
    const s = this.skills.find(x => x.id === id);
    return skillType(id, s && s.passive) === 'PASSIVE';
  }

  place(o = {}) { this.win.place(o); return this; }
  show() { this.win.show(); return this; }
  hide() { this.win.hide(); return this; }
  get visible() { return this.win.visible; }
  toggle(force) { this.win.toggle(force); return this; }

  onDefaultPosition() {
    this.setTab('active');
    this.place(this.defaultPlace);
  }

  clear() {
    this.skills = [];
    for (const key of ['active', 'passive']) this.panes[key].replaceChildren();
    this._renderFoot();
    this.hide();
  }
}
