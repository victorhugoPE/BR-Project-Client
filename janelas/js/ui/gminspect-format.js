// Regras sem tela da janela de inspeção (gminspectwnd.js).

// `request` é a aba do RequestGMCommand: as tinturas chegam junto da ficha.
export const TABS = [
  { id: 'sheet', label: 'Ficha', reply: 'gmChar', request: 'sheet' },
  { id: 'skills', label: 'Habilidades', reply: 'gmSkills', request: 'skills' },
  { id: 'quests', label: 'Missões', reply: 'gmQuests', request: 'quests' },
  { id: 'items', label: 'Itens', reply: 'gmItems', request: 'items' },
  { id: 'warehouse', label: 'Armazém', reply: 'gmWarehouse', request: 'warehouse' },
  { id: 'clan', label: 'Clã', reply: 'gmPledge', request: 'clan' },
  { id: 'henna', label: 'Tinturas', reply: 'gmHenna', request: 'sheet' },
];

export const tabForReply = (op) => TABS.find((t) => t.reply === op)?.id ?? null;

export function acceptReply({ tab, name, visible, abandoned = false }, msg) {
  if (!visible) return !abandoned;
  if (tabForReply(msg.op) !== tab) return false;
  // o armazém de um clã volta com o nome do líder
  if (msg.op === 'gmWarehouse') return true;
  return String(msg.player ?? msg.name).toLowerCase() === name.toLowerCase();
}

export const sortItems = (items) => [...items].sort((a, b) => !!b.equipped - !!a.equipped || a.itemId - b.itemId);
export const sortSkills = (skills) => [...skills].sort((a, b) => !!a.passive - !!b.passive || a.id - b.id);

export const num = (v) => Number(v || 0).toLocaleString('pt-BR');

export function sheetRows(c) {
  const of = (a, b) => `${num(a)} / ${num(b)}`;
  return [
    ['HP', of(c.hp, c.maxHp)], ['MP', of(c.mp, c.maxMp)], ['CP', of(c.cp, c.maxCp)], ['Carga', of(c.weight, c.maxWeight)],
    ['EXP', num(c.exp)], ['SP', num(c.sp)],
    ['STR', num(c.str)], ['INT', num(c.int)], ['DEX', num(c.dex)], ['WIT', num(c.wit)], ['CON', num(c.con)], ['MEN', num(c.men)],
    ['P. Atk.', num(c.pAtk)], ['M. Atk.', num(c.mAtk)], ['P. Def.', num(c.pDef)], ['M. Def.', num(c.mDef)],
    ['Precisão', num(c.accuracy)], ['Esquiva', num(c.evasion)], ['Crítico', num(c.critical)], ['Corrida', num(c.runSpeed)],
    ['Vel. atq.', num(c.pAtkSpd)], ['Vel. conj.', num(c.mAtkSpd)], ['Karma', num(c.karma)], ['PK / PvP', of(c.pkKills, c.pvpKills)],
    ['Recomend.', of(c.recomHave, c.recomLeft)], ['Posição', `${c.x}, ${c.y}, ${c.z}`],
  ];
}
