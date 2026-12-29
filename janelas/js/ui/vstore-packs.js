// Loja Valliance — página 1 "Starter Pack" (print do dono, 2026-12-13;
//
// Três cards nativos (VIP Bronze / Silver / Gold). A compra entrega um BAÚ
// (itens 9306/9307/9308); o conteúdo e o VIP só saem quando alguém abre o baú
// (o VIP vai para quem abrir). O conteúdo abaixo é só a vitrine: quem decide
// preço, itens, VIP e "uma compra por conta" é o servidor (.vstore pack buy N).
// O cliente pede `.vstore pack status` e o servidor responde a página
// `vstore-packs` com `bought=a,b,c`.

import { itemMeta, itemInfo } from '../gamedata.js';

const CHEST_ICON = '/gamedata/icons/etc_treasure_box_i00.png';
const TICKET_ICON = '/gamedata/icons/etc_ticket_i00.png';   // item 9305 do servidor
const GHP = 1539, MP = 728, GCP = 5592, BSOE = 1538, BSOR = 3936;

export const STARTER_PACKS = Object.freeze([
  { id: 1, tier: 'bronze', badge: 'VIP Bronze', title: 'Start Pack 1', price: 20, was: 30, off: 33,
    vip: 'VIP Bronze 7 Days', items: [[GHP, 1000], [MP, 1000], [GCP, 1000], [BSOE, 10], [BSOR, 10]], tickets: 100 },
  { id: 2, tier: 'silver', badge: 'VIP Silver', title: 'Start Pack 2', price: 35, was: 60, off: 42,
    vip: 'VIP Silver 15 Days', items: [[GHP, 2000], [MP, 2000], [GCP, 2000], [BSOE, 20], [BSOR, 20]], tickets: 200 },
  { id: 3, tier: 'gold', badge: 'VIP Gold', title: 'Start Pack 3', price: 60, was: 90, off: 33,
    vip: 'VIP Gold 30 Days', items: [[GHP, 5000], [MP, 5000], [GCP, 5000], [BSOE, 30], [BSOR, 30]], tickets: 500 },
]);

/** Corpo da página `vstore-packs` do servidor → [bool, bool, bool] (null se não for ela). */
export function parsePacksStatus(html) {
  if (!/<title>\s*vstore-packs\s*<\/title>/i.test(html || '')) return null;
  const m = /bought=([01]),([01]),([01])/.exec(html);
  return m ? [m[1] === '1', m[2] === '1', m[3] === '1'] : [false, false, false];
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const fmt = (n) => n.toLocaleString('pt-BR');

function itemRow(icon, qty, name, extraCls = '') {
  const row = el('div', 'sp-item');
  const ic = el('div', `sp-ic ${extraCls}`.trim());
  if (icon) {
    const img = el('img');
    img.src = icon;
    img.alt = '';
    img.draggable = false;
    ic.appendChild(img);
  }
  row.append(ic, el('b', 'sp-qty', fmt(qty)), el('span', 'sp-name', name));
  return row;
}

/**
 * Desenha a página em `container`.
 * @param {{bought?: boolean[], onBuy?: (pack: object) => void}} opts
 */
export async function renderStarterPacks(container, { bought = [false, false, false], onBuy } = {}) {
  const meta = await itemMeta();
  const page = el('div', 'sp');
  page.append(el('h2', 'sp-h', 'Starter Pack'),
    el('p', 'sp-sub', 'Acelere sua jornada com suprimentos essenciais. Escolha o pacote que melhor combina com seu estilo.'));
  const grid = el('div', 'sp-grid');
  STARTER_PACKS.forEach((p, i) => {
    const card = el('section', `sp-card is-${p.tier}`);
    const head = el('div', 'sp-head');
    const chest = el('div', 'sp-ic sp-chest');
    const chestImg = el('img');
    chestImg.src = CHEST_ICON;
    chestImg.alt = '';
    chest.appendChild(chestImg);
    const ttl = el('div', 'sp-ttl');
    ttl.append(el('b', null, p.title), el('span', null, 'Uma compra por conta · baú'));
    head.append(chest, ttl);

    const price = el('div', 'sp-price');
    price.append(el('b', 'sp-now', String(p.price)), el('span', 'sp-cur', 'CoK'),
      el('s', 'sp-was', `${p.was} CoK`), el('i', 'sp-off', `${p.off}% OFF`));

    const list = el('div', 'sp-list');
    list.appendChild(itemRow(null, 1, p.vip, `sp-vip sp-vip-${p.id}`));
    for (const [id, qty] of p.items) {
      const info = itemInfo(meta, id);
      list.appendChild(itemRow(info.icon, qty, info.name));
    }
    list.appendChild(itemRow(TICKET_ICON, p.tickets, 'Soulshot Ticket'));

    const foot = el('div', 'sp-foot');
    if (bought[i]) {
      foot.appendChild(el('span', 'sp-done', 'Comprado'));
    } else {
      const buy = el('button', 'sp-buy', 'Comprar');
      buy.type = 'button';
      buy.addEventListener('click', () => onBuy?.(p));
      foot.appendChild(buy);
    }
    card.append(el('span', 'sp-badge', p.badge), head, price, list, foot);
    grid.appendChild(card);
  });
  page.appendChild(grid);
  container.replaceChildren(page);
}

/** Confirmação dentro da página; resolve true se o jogador confirmou. */
export function confirmPack(container, pack) {
  return new Promise((resolve) => {
    const shade = el('div', 'sp-confirm');
    const box = el('div', 'sp-confirm-box');
    box.append(el('b', null, `Comprar ${pack.title}?`),
      el('span', null, `${pack.price} Donate Coin (CoK). Uma compra por conta. Você recebe o baú ${pack.title} no inventário; os itens e o VIP saem quando você (ou quem receber o baú) abrir. Pode ser trocado, não pode ser vendido.`));
    const row = el('div', 'sp-confirm-row');
    const no = el('button', 'sp-btn-ghost', 'Cancelar');
    const yes = el('button', 'sp-buy', 'Confirmar');
    no.type = yes.type = 'button';
    const done = (v) => { shade.remove(); resolve(v); };
    no.addEventListener('click', () => done(false));
    yes.addEventListener('click', () => done(true));
    row.append(no, yes);
    box.appendChild(row);
    shade.appendChild(box);
    container.appendChild(shade);
  });
}
