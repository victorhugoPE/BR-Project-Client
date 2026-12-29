'use strict';
// GM inspection, read only. BRProject serverpackets/GMView*.java and GMHennaInfo.java;
// the request is clientpackets/RequestGMCommand.java (S target, D command).
// The server refuses non-GMs by staying silent.

const { PacketWriter } = require('../l2io.js');

// RequestGMCommand.runImpl cases
const TABS = new Map([['sheet', 1], ['clan', 2], ['skills', 3], ['quests', 4], ['items', 5], ['warehouse', 6]]);
const TYPE2_EQUIPABLE = 2; // Item.TYPE2_WEAPON 0, SHIELD_ARMOR 1, ACCESSORY 2
const HENNA_STATS = ['INT', 'STR', 'CON', 'MEN', 'DEX', 'WIT']; // writeImpl order

const many = (n, read) => Array.from({ length: n }, read);
const fields = (r, names) => Object.fromEntries(names.split(' ').map(key => [key, r.readD()]));

function charInfo(r) {
  const out = { op: 'gmChar', ...fields(r, 'x y z heading objectId'), name: r.readS(), ...fields(r, 'race sex classId level') };
  out.exp = Number(r.readQ());
  Object.assign(out, fields(r, 'str dex con int wit men maxHp hp maxMp mp sp weight maxWeight'));
  r.readD(); // 0x28
  const objectIds = many(17, () => r.readD());
  const itemIds = many(17, () => r.readD());
  out.equipped = itemIds.flatMap((itemId, slot) => (itemId ? [{ slot, objectId: objectIds[slot], itemId }] : []));
  many(34, () => r.readH());
  Object.assign(out, fields(r, 'pAtk pAtkSpd pDef evasion accuracy critical mAtk mAtkSpd'));
  r.readD(); // pAtkSpd again
  Object.assign(out, fields(r, 'mDef pvpFlag karma'));
  const [run, walk] = many(8, () => r.readD()); // then swim x2, 0, 0, fly x2
  const speed = r.readF();
  out.runSpeed = Math.round(run * speed);
  out.walkSpeed = Math.round(walk * speed);
  r.readF(); r.readF(); r.readF(); // attack multiplier, collision radius and height
  r.readD(); r.readD(); r.readD(); // hair style, hair color, face
  out.isGM = r.readD() !== 0;
  out.title = r.readS();
  Object.assign(out, fields(r, 'clanId crestId allyId'));
  r.readC(); r.readC(); r.readC(); // mount, operate type, crystallize
  Object.assign(out, fields(r, 'pkKills pvpKills'));
  out.recomLeft = r.readH();
  out.recomHave = r.readH();
  r.readD(); r.readD(); // class id again, 0
  Object.assign(out, fields(r, 'maxCp cp'));
  r.readC(); r.readC(); // running, 321
  r.readD(); // pledge class
  out.noble = r.readC() !== 0;
  out.hero = r.readC() !== 0;
  r.readD(); r.readD(); // name and title colors
  return out;
}

function pledgeInfo(r) {
  const out = { op: 'gmPledge', player: r.readS(), clanId: r.readD() };
  r.readD();
  out.name = r.readS();
  out.leader = r.readS();
  Object.assign(out, fields(r, 'crestId level castleId clanHallId rank reputation'));
  out.dissolving = r.readD() !== 0;
  r.readD();
  out.allyId = r.readD();
  out.allyName = r.readS();
  out.allyCrestId = r.readD();
  out.atWar = r.readD() !== 0;
  out.members = many(r.readD(), () => ({
    name: r.readS(), ...fields(r, 'level classId sex race'), online: r.readD() !== 0, sponsor: r.readD() !== 0,
  }));
  return out;
}

function skillInfo(r) {
  return { op: 'gmSkills', name: r.readS(), skills: many(r.readD(), () => {
    const passive = r.readD() !== 0, level = r.readD(), id = r.readD();
    return { id, level, passive, disabled: r.readC() !== 0 };
  }) };
}

function questList(r) {
  return { op: 'gmQuests', name: r.readS(), quests: many(r.readH(), () => fields(r, 'id flags')) };
}

// Fields shared by both item lists
function itemHead(r) {
  r.readH(); // type1
  const out = fields(r, 'objectId itemId count');
  out.type2 = r.readH();
  r.readH(); // custom type 1
  return out;
}

function itemList(r) {
  const out = { op: 'gmItems', name: r.readS(), limit: r.readD() };
  r.readH(); // 1
  out.items = many(r.readH(), () => {
    const item = itemHead(r);
    item.equipped = r.readH() !== 0;
    item.bodyPart = r.readD();
    item.enchant = r.readH();
    r.readH(); // custom type 2
    item.augment = r.readD();
    r.readD(); // shadow mana
    return item;
  });
  return out;
}

function warehouse(r) {
  const out = { op: 'gmWarehouse', name: r.readS(), adena: r.readD() };
  out.items = many(r.readH(), () => {
    const item = { ...itemHead(r), enchant: 0, augment: 0 };
    // only equipable rows carry the block (GMViewWarehouseWithdrawList.java)
    if (item.type2 <= TYPE2_EQUIPABLE) {
      r.readD(); // body part
      item.enchant = r.readH();
      r.readH(); r.readH(); // soulshot and spiritshot counts
      const low = r.readD();
      item.augment = r.readD() * 0x10000 + low;
    }
    r.readD();
    return item;
  });
  return out;
}

function hennaInfo(r, ctx) {
  const signed = () => (r.readC() << 24) >> 24;
  const stats = Object.fromEntries(HENNA_STATS.map(key => [key, signed()]));
  const maxSlots = r.readD();
  const symbols = many(r.readD(), () => ({ symbolId: r.readD(), usable: r.readD() !== 0 }));
  // the packet has no name: it follows the character or item page of the last request
  return { op: 'gmHenna', name: ctx.state.name || '', maxSlots, stats, symbols };
}

function view(msg, ctx) {
  const { name, tab } = msg;
  const command = TABS.get(tab);
  if (command === undefined || typeof name !== 'string' || !name || name.length > 35 || name.includes('\0'))
    throw new RangeError('bad gmView');
  ctx.state.name = name;
  ctx.send(new PacketWriter().writeC(0x6e).writeS(name).writeD(command));
}

module.exports = {
  receive: {
    0x8f: charInfo,
    0x90: pledgeInfo,
    0x91: skillInfo,
    0x93: questList,
    0x94: itemList,
    0x95: warehouse,
    0xea: hennaInfo,
  },
  requests: { gmView: view },
};
