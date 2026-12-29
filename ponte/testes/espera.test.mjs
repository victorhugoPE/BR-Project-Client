// `loadScene` só volta quando o mapa está pronto, como no cliente anterior: o que vem depois dele (a linha
// "entered world as") sai depois das boas-vindas do servidor.   node --test ponte/testes/espera.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarEspera } from '../src/espera.js';

const jaVoltou = async p => Promise.race([p.then(() => true), new Promise(r => setImmediate(() => r(false)))]);

test('espera até soltar, e solta todo mundo', async () => {
  const e = criarEspera();
  const a = e.esperar(), b = e.esperar();
  assert.equal(await jaVoltou(a), false);
  e.soltar();
  assert.equal(await jaVoltou(a), true);
  assert.equal(await jaVoltou(b), true);
});

test('quem chega depois espera a próxima vez', async () => {
  const e = criarEspera();
  e.soltar();
  assert.equal(await jaVoltou(e.esperar()), false);
});
