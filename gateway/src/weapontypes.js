// itemId -> WeaponType name, lazily parsed from the server's item XML (the
// same files the item table loads server-side, so this is authoritative —
// exactly what Creature.getAttackType() returns for a wielded weapon).
//
// Why the bridge needs it: the attack code switches on the attack type to
// decide WHEN inside a swing each hit of the broadcast Attack packet is
// actually applied. Without the type there is no way to place the hit in time,
// and the client ends up drawing the damage at the start of the swing.
//
// Two datapack schemas are understood:
// server: <item id="N" type="Weapon"...>... <set name="weapon_type" val="BOW"/>
// server: <weapon id="N"...>... <set name="type" value="BOW"/>
// The directory is L2_ITEM_XML_DIR when set, else the first candidate below
// that exists. Both servers use the same names for the timing-relevant types
// (BOW, DUAL, DUALFIST, POLE), and NpcInfo's rhand is an item id from the
// same table, so NPC attackers resolve through here too.
'use strict';

const fs = require('fs');
const path = require('path');

const CANDIDATE_DIRS = [
  path.resolve(__dirname, '../../dados-do-jogo/servidor/items'),
];

const ITEM_RE = /<item id="(\d+)" type="Weapon"[\s\S]*?<\/item>/g;
const ITEM_TYPE_RE = /<set name="weapon_type" val="([A-Z_]+)"/;
const WEAPON_RE = /<weapon id="(\d+)"[\s\S]*?<\/weapon>/g;
const WEAPON_TYPE_RE = /<set name="type" value="([A-Z_]+)"/;

let table = null;

function itemDir() {
  if (process.env.L2_ITEM_XML_DIR) return process.env.L2_ITEM_XML_DIR;
  return CANDIDATE_DIRS.find(dir => fs.existsSync(dir)) || CANDIDATE_DIRS[0];
}

/** Adds every weapon of one item XML file (either schema) to `into`. */
function parseItemXml(text, into) {
  for (const [blockRe, typeRe] of [[ITEM_RE, ITEM_TYPE_RE], [WEAPON_RE, WEAPON_TYPE_RE]]) {
    blockRe.lastIndex = 0;
    let m;
    while ((m = blockRe.exec(text)) !== null) {
      const t = typeRe.exec(m[0]);
      if (t) into.set(Number(m[1]), t[1]);
    }
  }
  return into;
}

function loadTable() {
  if (table) return table;
  table = new Map(); // itemId -> WeaponType name
  const dir = itemDir();
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.xml')) continue;
      parseItemXml(fs.readFileSync(path.join(dir, file), 'utf8'), table);
    }
    console.log(`[weapontypes] ${table.size} weapons loaded from ${dir}`);
  } catch (err) {
    // The gateway must still serve without the datapack checked out; hit
    // timing then falls back to the default (non-bow, non-dual) branch.
    console.error(`[weapontypes] item XML unavailable at ${dir} (set L2_ITEM_XML_DIR):`, err.message);
  }
  return table;
}

/** WeaponType name for an equipped right-hand item id, or 'NONE'. */
function weaponType(itemId) {
  if (!itemId) return 'NONE';
  return loadTable().get(Number(itemId)) || 'NONE';
}

function size() { return loadTable().size; }

module.exports = { weaponType, size, parseItemXml };
