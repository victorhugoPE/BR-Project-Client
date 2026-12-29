// SkillEnchantWnd — encantar habilidade no treinador. Lista, custo e chance vêm
// do servidor (ExEnchantSkillList / ExEnchantSkillInfo).

import { el, button, itemRow, makeForgeWindow, keepOnScreen } from './itemenchantwnd.js';
import { skillMeta, skillInfo, itemMeta } from '../gamedata.js';
import { confirmDialog, RESEND_MS } from './confirm-dialog.js';
import { fmtInt } from './kit-cliente.js';

/** 101.. é a primeira rota, 141.. a segunda (RequestExEnchantSkill). */
export const enchantStep = level => (level > 140 ? level - 140 : level - 100);

export class SkillEnchantWnd {
  constructor(parent = document.body, { send = () => {}, getPlayer = () => ({}), getItems = () => [],
    loadSkills = skillMeta, loadItems = itemMeta, confirm = confirmDialog } = {}) {
    this.send = send;
    this.getPlayer = getPlayer;
    this.getItems = getItems;
    this.loadSkills = loadSkills;
    this.loadItems = loadItems;
    this.ask = confirm;
    this.skills = [];
    this.info = null;
    this.meta = this.items = null;
    this.win = makeForgeWindow(parent, { title: 'Encantar habilidade', id: 'l2-skillenchantwnd' });
    this.root = this.win.root;
  }

  async list({ skills }) {
    this.skills = skills;
    this.info = null;
    this._free();
    this.win.show();
    this.render();
    [this.meta, this.items] = await Promise.all([this.loadSkills(), this.loadItems()]);
    this.render();
  }

  details(info) {
    if (!this.win.visible) return;
    this.info = info;
    this._free();
    this.render();
  }

  hide() { this.win.hide(); return this; }
  toggle(force) { return (force ?? !this.win.visible) ? (this.win.show(), this) : this.hide(); }
  reset() { this.skills = []; this.info = null; this._free(); this.win.hide(); }
  _free() { clearTimeout(this.busy); this.busy = null; }

  select(id, level) { this.send('enchantSkillInfo', { id, level }); }

  async learn() {
    const info = this.info;
    if (!info) return;
    const ok = await this.ask({ title: 'Encantar habilidade', confirmLabel: 'Encantar',
      text: `Chance de ${info.rate}%. SP e experiência são gastos mesmo se falhar, e a falha remove o encantamento desta habilidade.` });
    if (!ok || this.busy || this.info !== info || !this.win.visible) return;
    this.send('enchantSkill', { id: info.id, level: info.level });
    this.busy = setTimeout(() => { this.busy = null; this.render(); }, RESEND_MS);
    this.render();
  }

  _row(parent, { id, level }, note, onClick) {
    const skill = skillInfo(this.meta, id, level);
    const row = el(onClick ? 'button' : 'div', 'ar-forge-row');
    if (onClick) { row.type = 'button'; row.addEventListener('click', onClick); }
    const icon = el('img', 'ar-forge-icon');
    if (skill.icon) icon.src = skill.icon;
    icon.alt = '';
    const text = el('span', 'ar-forge-text');
    text.appendChild(el('span', 'ar-forge-name', skill.name));
    // sem o skilltext.json não há o nome da rota, e 101 e 141 ficariam iguais
    text.appendChild(el('span', 'ar-forge-note', `+${enchantStep(level)} ${skill.enchantName || `(rota ${level > 140 ? 2 : 1})`}`));
    if (note) text.appendChild(el('span', 'ar-forge-note', note));
    row.append(icon, text);
    parent.appendChild(row);
    return skill;
  }

  render() {
    this._draw();
    keepOnScreen(this.win);
  }

  _draw() {
    const body = this.win.body;
    body.replaceChildren();
    body.appendChild(el('div', 'ar-forge-msg', `Seu SP: ${fmtInt(this.getPlayer()?.sp)}`));
    if (!this.info) {
      const list = el('div', 'ar-forge-list ar-forge-list--tall');
      body.appendChild(list);
      for (const s of this.skills)
        this._row(list, s, `SP ${fmtInt(s.sp)} · EXP ${fmtInt(s.exp)}`, () => this.select(s.id, s.level));
      return;
    }
    const { id, level, sp, exp, rate, requirements } = this.info;
    const skill = this._row(body, { id, level });
    if (skill.enchantDesc) body.appendChild(el('div', 'ar-forge-msg', skill.enchantDesc));
    for (const line of [`Chance: ${rate}%`, `SP: ${fmtInt(sp)}`, `Experiência: ${fmtInt(exp)}`])
      body.appendChild(el('div', 'ar-forge-attr', line));
    for (const req of requirements) {
      const owned = this.getItems().filter(i => i.itemId === req.itemId).reduce((n, i) => n + i.count, 0);
      itemRow(body, this.items, { itemId: req.itemId }, { note: `precisa de ${fmtInt(req.count)}, você tem ${fmtInt(owned)}` });
    }
    button(body, 'Encantar', () => this.learn(), 'ar-forge-btn--main').disabled = !!this.busy;
    button(body, 'Voltar', () => { this.info = null; this.render(); });
  }
}
