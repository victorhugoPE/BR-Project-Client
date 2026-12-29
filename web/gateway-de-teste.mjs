// Gateway de mentira do `ver.mjs` e das provas: entra, anda, cria sessão retomável e teleporta.
// O de medidas (servidor/gateway-de-mentira.cjs) não manda `session` nem `teleport`.
import { horaDoJogo } from '../ponte/entrada/hora.js';
import { createRequire } from 'node:module';

const EU = 1000001;
const CRIATURAS = 40;
// Conjuntos reais (todos com malha para humano e elfo).
export const CONJUNTOS = {
  devocao: { chest: 1101, legs: 1104, rhand: 2369 },
  placas: { chest: 356, feet: 2439, rhand: 2369 },
  cotaDeMalha: { chest: 354, legs: 381, rhand: 2369 },
  karmian: { chest: 436, legs: 471, rhand: 6 },
  loboAzul: { chest: 358, legs: 2380, feet: 2439, rhand: 2369 },
};

export async function iniciarGateway({ porta, onde, personagem = { race: 'Elf', classId: 18, paperdoll: CONJUNTOS.devocao }, velocidade = 600, chars = null }) {
  const require = createRequire(new URL('../gateway/package.json', import.meta.url));
  const { WebSocketServer } = require('ws');
  const wss = new WebSocketServer({ host: '127.0.0.1', port: porta });
  await new Promise((ok, erro) => { wss.once('listening', ok); wss.once('error', erro); });
  const chaves = new Map();
  const registro = [];
  let pos = { ...onde };
  let numero = 0;

  wss.on('connection', ws => {
    const relogios = [setInterval(() => send('hb'), 5000)];
    const send = (op, campos = {}) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ op, ...campos })); };
    const personagens = () => send('auth_ok', { chars: (chars ?? [{ name: 'Teste', sex: 0, level: 40, curHp: 800, maxHp: 800, curMp: 320, maxMp: 320 }]).map((c, slot) => ({ slot, ...personagem, ...pos, ...c })) });
    const povoar = () => {
      // Outros jogadores, cada um com um conjunto.
      Object.values(CONJUNTOS).slice(1).forEach((paperdoll, i) => {
        send('addPlayer', { id: 3000 + i, name: `Outro${i + 1}`, title: '', race: 'Human', classId: 0, sex: i % 2, paperdoll,
          x: pos.x - 180 + i * 90, y: pos.y - 150, z: pos.z, heading: 49152, runSpeed: 120, collisionRadius: 9, collisionHeight: 23 });
      });
      for (let i = 0; i < CRIATURAS; i++) {
        const a = i * 2.4, r = 200 + i * 25;
        const x = Math.round(pos.x + Math.cos(a) * r), y = Math.round(pos.y + Math.sin(a) * r);
        send('addNpc', { id: 2000 + i, npcId: 20003, isAttackable: 1, name: '', level: 3, x, y, z: pos.z, heading: i * 997 % 65536,
          runSpeed: 120, walkSpeed: 40, speedMul: 1, running: false, collisionRadius: 10, collisionHeight: 22, dead: false });
        if (i % 3 === 0) {
          let ida = false;
          relogios.push(setInterval(() => {
            ida = !ida;
            send('move', { id: 2000 + i, x: ida ? x : x + 120, y, z: pos.z, tx: ida ? x + 120 : x, ty: y, tz: pos.z });
          }, 4000 + i * 50));
        }
      }
    };
    let alvo = 0;
    const lutas = new Set();
    // Golpes dos dois lados até o bicho morrer (4 golpes).
    const lutar = id => {
      if (lutas.has(id)) return;
      lutas.add(id);
      let n = 0;
      const golpe = (de, para) => {
        send('attack', { id: de, targetId: para, damage: 30, hitIndex: 0, hitDelay: 600,
          attackType: 'SWORD', soulshot: de === EU, critical: false, miss: false });
        // O número na tela vem da mensagem de sistema, como no servidor.
        send('sysMsg', de === EU ? { id: 35, params: [30] } : { id: 36, params: [null, 20] });
      };
      send('autoAttack', { id: EU, on: true });
      send('autoAttack', { id, on: true });
      const relogio = setInterval(() => {
        n++;
        golpe(EU, id);
        golpe(id, EU);
        send('status', { id, hp: 100 - n * 25, maxHp: 100 });
        send('selfStatus', { hp: 800 - n * 20, maxHp: 800 });
        if (n < 4) return;
        clearInterval(relogio);
        setTimeout(() => {
          send('die', { id });
          send('autoAttack', { id: EU, on: false });
        }, 700);
      }, 1400);
      relogios.push(relogio);
    };
    ws.on('message', dado => {
      let m;
      try { m = JSON.parse(dado); } catch { return; }
      // Só o nome da operação: o login leva senha.
      registro.push(m.op);
      if (m.op === 'ping') send('pong', { t: m.t });
      else if (m.op === 'login') { pos = { ...onde }; personagens(); }
      else if (m.op === 'resume') {
        if (!chaves.delete(m.token)) return send('resume_failed');
        send('resume_ok', { slot: 0 });
        personagens();
      } else if (m.op === 'enterChar') {
        send('enterWorld', { char: { id: EU, name: 'Teste', ...personagem, sex: 0, ...pos, heading: 32768 } });
        // Como o servidor de verdade (`GameTimeController`, Brasília).
        send('clientSetTime', { minutes: Math.floor(horaDoJogo(Date.now(), 0) * 60), ratio: 6 });
        const chave = `chave-${++numero}`;
        chaves.set(chave, true);
        send('session', { token: chave, slot: 0 });
        send('selfStatus', { hp: 800, maxHp: 800, level: 40 });
        // Rápido de propósito: atravessar o mapa cabe no minuto do roteiro.
        send('charSheet', { runSpeed: velocidade, walkSpeed: 80, speedMul: 1, running: true, collisionRadius: 9, collisionHeight: 23 });
        povoar();
      } else if (m.op === 'moveTo') {
        send('move', { id: EU, tx: m.x, ty: m.y, tz: m.z, x: m.ox, y: m.oy, z: m.oz });
        pos = { x: m.ox, y: m.oy, z: m.oz };
      } else if (m.op === 'validatePosition') pos = { x: m.x, y: m.y, z: m.z };
      else if (m.op === 'target') {
        alvo = m.id;
        send('target_ok', { id: m.id });
        send('status', { id: m.id, hp: 100, maxHp: 100 });
      } else if (m.op === 'attack') {
        lutar(m.id);
      } else if (m.op === 'useSkill') {
        const para = m.targetId ?? alvo;
        send('skillCast', { casterId: EU, targetId: para, skillId: m.skillId, level: 1, hitTime: 1800 });
        relogios.push(setTimeout(() => {
          send('skillLaunch', { casterId: EU, targetId: para, skillId: m.skillId });
          send('sysMsg', { id: 35, params: [77] });
        }, 1500));
      } else if (m.op === 'sceneReady') {
        console.log('gateway recebeu sceneReady', Date.now() % 100000);
      } else if (m.op === 'testeMensagem') {
        // A prova manda o que este servidor de mentira não sabe gerar (ficha, brasão, hora).
        const { op, ...campos } = m.msg;
        send(op, campos);
      } else if (m.op === 'testeTeleporte') {
        pos = { x: m.x, y: m.y, z: m.z };
        send('teleport', { id: EU, ...pos });
      }
    });
    ws.on('close', () => relogios.forEach(clearInterval));
  });
  return {
    url: `ws://localhost:${porta}`,
    registro,
    async fechar() {
      for (const c of wss.clients) c.terminate();
      await new Promise(ok => wss.close(ok));
    },
  };
}
