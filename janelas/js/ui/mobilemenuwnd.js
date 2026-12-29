// MobileMenuWnd — janela "MENU" do mobile (aberta pelo 4º botão da barra do topo).
// Grade de medalhões (os mesmos ícones do desktop, menu-icons.js) + seção
// "Controles de toque". Só itens que já funcionam no jogo: nada de botão morto.
import { MENU_GLYPHS, medallionSVG } from './menu-icons.js';

export const MOBILE_MENU_ITEMS = [
  { id: 'inventory', label: 'Inventário', glyph: 'inventory' },
  { id: 'skills', label: 'Skills', glyph: 'skills' },
  { id: 'status', label: 'Status', glyph: 'character' },
  { id: 'quests', label: 'Missões', glyph: 'quest' },
  { id: 'map', label: 'Mapa', glyph: 'map' },
  { id: 'clan', label: 'Clã', glyph: 'clan' },
  { id: 'friends', label: 'Amigos', glyph: 'friends' },
  { id: 'buffs', label: 'Buffs', glyph: 'buffs' },
  { id: 'actions', label: 'Ações', glyph: 'actions' },
  { id: 'market', label: 'Market', glyph: 'market' },
  { id: 'services', label: 'Serviços', glyph: 'map' },   // só nas cidades
  { id: 'system', label: 'Sistema', glyph: 'menu' },
  { id: 'gminspect', label: 'Inspecionar', glyph: 'character' },   // só GM
  { id: 'restart', label: 'Personagens', glyph: 'character' },   // volta à seleção
  { id: 'logout', label: 'Sair', glyph: 'quit', danger: true },   // desloga → tela de login
];

export const MOBILE_MENU_CONTROLS = [
  { id: 'macros', label: 'Macros' },
  { id: 'cam-reset', label: 'Repor câmera' },
  { id: 'cam-invert', label: 'Inverter câmera', toggle: true },
  { id: 'options', label: 'Opções' },
  { id: 'unstuck', label: 'Destravar' },
  { id: 'petition', label: 'Reportar problema' },
  { id: 'community', label: 'Comunidade' },
  { id: 'bosses', label: 'Chefes e armas' },
  { id: 'sevensigns', label: 'Sete Selos' },
  { id: 'heroes', label: 'Heróis' },
];

export class MobileMenuWnd {
  /** onAction(id) executa; isOn(id) diz o estado dos itens de liga/desliga. */
  constructor(parent = document.body, { onAction = () => {}, isOn = () => false } = {}) {
    this.onAction = onAction;
    this.isOn = isOn;
    const root = document.createElement('div');
    root.id = 'l2-mobilemenu';
    root.className = 'mm-panel';
    root.style.display = 'none';
    root.innerHTML = `
      <div class="mm-head"><span class="mm-title">◆ MENU ◆</span>
        <button type="button" class="mm-close" aria-label="Fechar">×</button></div>
      <div class="mm-scroll">
        <div class="mm-grid">${MOBILE_MENU_ITEMS.map(i => `
          <button type="button" class="mm-item" data-act="${i.id}">
            <span class="mm-ico">${medallionSVG(MENU_GLYPHS[i.glyph], { danger: !!i.danger })}</span>
            <span class="mm-lbl">${i.label}</span></button>`).join('')}
        </div>
        <div class="mm-sec">◆ CONTROLES DE TOQUE</div>
        <div class="mm-btns">${MOBILE_MENU_CONTROLS.map(c => `
          <button type="button" class="mm-btn" data-act="${c.id}"${c.toggle ? ' data-toggle="1"' : ''}>${c.label}</button>`).join('')}
        </div>
      </div>`;
    root.querySelector('.mm-close').addEventListener('click', () => this.hide());
    for (const b of root.querySelectorAll('[data-act]')) {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = b.dataset.act;
        if (b.classList.contains('is-off')) return;   // Serviços fora da cidade
        this.onAction(id);
        if (b.dataset.toggle) this._paintToggles();
        // abrir outra janela fecha o menu; liga/desliga e câmera mantêm aberto
        else if (!['buffs', 'cam-reset'].includes(id)) this.hide();
      });
    }
    // toques no painel não chegam à câmera/joystick
    root.addEventListener('pointerdown', (e) => e.stopPropagation());
    parent.appendChild(root);
    this.root = root;
  }

  _paintToggles() {
    // Serviços (Teleporte/Suporte Mágico/Itens Shop): só clicável na cidade
    const svc = this.root.querySelector('[data-act="services"]');
    if (svc) svc.classList.toggle('is-off', !this.isOn('services'));
    const gm = this.root.querySelector('[data-act="gminspect"]');
    if (gm) gm.hidden = !this.isOn('gminspect');
    for (const b of this.root.querySelectorAll('[data-toggle]')) {
      const on = this.isOn(b.dataset.act);
      b.classList.toggle('is-on', on);
      b.textContent = `${MOBILE_MENU_CONTROLS.find(c => c.id === b.dataset.act)?.label}${on ? ': ligado' : ''}`;
    }
  }

  get visible() { return this.root.style.display !== 'none'; }
  // com o MENU aberto, as demais janelas e o HUD somem (body.brpc-mobilemenu-open)
  show() { this._paintToggles(); this.root.style.display = 'flex'; document.body.classList.add('brpc-mobilemenu-open'); }
  hide() { this.root.style.display = 'none'; document.body.classList.remove('brpc-mobilemenu-open'); }
  toggle() { if (this.visible) this.hide(); else this.show(); }
}
