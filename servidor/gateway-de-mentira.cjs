// Mock gateway of the CPU benchmark: one character, N creatures around it, all
// decided by index (no Math.random), so every run asks the client for the same work.
//   node servidor/gateway-de-mentira.cjs <port>
// Ops of its own: {op:'benchSpawn', creatures:[...]} adds creatures (the page works out
// their ground height first), {op:'benchFight', targetId} starts the player's own swings.
'use strict';
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { WebSocketServer } = require(require.resolve('ws', { paths: [path.join(ROOT, 'gateway')] }));

const SELF_ID = 1000001;
const LEG_MS = 4000;             // walkers: one MoveToLocation per leg, like the server
const SWING_MS = 1840;           // pAtkSpd 272: 500000 / 272
const SELF_SWING_MS = 1200;
const SPAWN = JSON.parse(process.env.BENCH_SPAWN || '{"x":16384,"y":147456,"z":-3000}');

const port = Number(process.argv[2]);
const wss = new WebSocketServer({ host: '127.0.0.1', port });
wss.on('listening', () => console.log(`mock gateway on ws://127.0.0.1:${port}`));
process.stdin.on('end', () => process.exit(0)).resume();   // the bench was stopped halfway: do not hold the port
wss.on('error', e => { console.error(e.message); process.exit(98); });

wss.on('connection', (ws) => {
  const timers = [];
  const send = (op, fields = {}) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ op, ...fields })); };
  const every = (ms, phase, fn) => timers.push(setTimeout(() => { fn(); timers.push(setInterval(fn, ms)); }, phase));

  function spawn(c, i) {
    send('addNpc', {
      id: c.id, npcId: c.npcId, isAttackable: 1, name: '', level: 40, x: c.x, y: c.y, z: c.z, heading: (i * 7919) % 65536,
      runSpeed: 120, walkSpeed: 40, speedMul: 1.1, running: c.role === 'fight', waitType: 1, combat: 0,
      pAtkSpd: 272, mAtkSpd: 333, atkSpdMul: 1.2, collisionRadius: 12, collisionHeight: 26, dead: false, rhand: 0, chest: 0, lhand: 0,
    });
    if (c.role === 'walk') {
      const legs = [c.to, { x: c.x, y: c.y, z: c.z }];   // there and back
      let leg = 0;
      every(LEG_MS, 500 + (i * 137) % LEG_MS, () => {
        const from = legs[(leg + 1) % 2], to = legs[leg++ % 2];
        send('move', { id: c.id, tx: to.x, ty: to.y, tz: to.z, x: from.x, y: from.y, z: from.z });
      });
    }
    if (c.role === 'fight') {
      send('autoAttack', { id: c.id, on: true });
      let n = 0;
      every(SWING_MS, 500 + (i * 211) % SWING_MS, () => {
        const miss = n++ % 8 === 7;
        send('attack', { id: c.id, targetId: SELF_ID, damage: miss ? 0 : 10 + (n % 9), x: c.x, y: c.y, z: c.z, hitIndex: 0, hitCount: 1,
          hitDelay: SWING_MS / 2, attackType: 'NONE', soulshot: false, ssGrade: 0, critical: n % 11 === 0, shield: false, miss });
      });
    }
  }

  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.op === 'ping') send('pong', { t: m.t });
    else if (m.op === 'login' || m.op === 'resume') {
      send('auth_ok', { chars: [{ slot: 0, name: 'Bench', race: 'Human', classId: 0, level: 40 }] });
    } else if (m.op === 'enterChar') {
      send('enterWorld', { char: { id: SELF_ID, name: 'Bench', race: 'Human', classId: 0, sex: 0, hairStyle: 0, hairColor: 0, face: 0, ...SPAWN, heading: 32768 } });
      send('selfStatus', { hp: 8000, maxHp: 8000, mp: 2000, maxMp: 2000, cp: 4000, maxCp: 4000, level: 40, exp: 0, sp: 0 });
      send('skillList', { skills: [{ id: 3, level: 1, passive: false, disabled: false }, { id: 28, level: 1, passive: false, disabled: false }] });
      send('itemList', { items: [
        { objectId: 90001, itemId: 57, count: 1200, type2: 4, slot: 0, equipped: 0, enchant: 0 },
        { objectId: 90003, itemId: 2369, count: 1, type2: 0, slot: 128, equipped: 1, enchant: 3 },
        { objectId: 90005, itemId: 1060, count: 12, type2: 5, slot: 0, equipped: 0, enchant: 0 },
      ] });
      send('charSheet', { str: 35, dex: 26, con: 32, int: 21, wit: 19, men: 25, pAtk: 42, pDef: 36, mAtk: 28, mDef: 31, accuracy: 33, evasion: 29,
        critical: 44, runSpeed: 115, walkSpeed: 80, speedMul: 1.1, pAtkSpd: 416, mAtkSpd: 213, atkSpdMul: 1.525, running: true, curLoad: 3140, maxLoad: 69000,
        collisionRadius: 9, collisionHeight: 23 });
      send('buffs', { effects: [{ skillId: 1040, level: 3, duration: 1200 }, { skillId: 1035, level: 4, duration: 1200 }] });
    } else if (m.op === 'moveTo') {
      send('move', { id: SELF_ID, tx: m.x, ty: m.y, tz: m.z, x: m.ox, y: m.oy, z: m.oz });
    } else if (m.op === 'target') {
      send('target_ok', { id: m.id, color: 0 });
      send('status', { id: m.id, hp: 5000, maxHp: 5000 });
    } else if (m.op === 'benchSpawn') {
      for (const c of m.creatures) spawn(c, c.id % 1000);
    } else if (m.op === 'benchFight') {
      let n = 0;
      every(SELF_SWING_MS, 300, () => {
        n++;
        send('attack', { id: SELF_ID, targetId: m.targetId, damage: 40 + (n % 17), hitIndex: 0, hitCount: 1, hitDelay: SELF_SWING_MS / 2,
          attackType: 'SWORD', soulshot: false, ssGrade: 0, critical: n % 7 === 0, shield: false, miss: false });
        send('status', { id: m.targetId, hp: 5000 - (n % 40) * 50, maxHp: 5000 });
      });
    }
  });
  ws.on('close', () => { for (const t of timers) { clearTimeout(t); clearInterval(t); } });
});
