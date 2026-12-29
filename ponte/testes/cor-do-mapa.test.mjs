// O radar e o mapa grande mudam de cor com a hora; o que se lê por cima (ícones, nomes, setas) não.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { montar } from '../montar.mjs';

const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-')); test.after(() => fs.rmSync(saida, { recursive: true, force: true }));
montar({ saida }); fs.writeFileSync(path.join(saida, 'package.json'), '{"type":"module"}');
const { CORES, corDaHora, pintarHora, horaMudou } = await import(pathToFileURL(path.join(saida, 'js/ponte/cor-do-mapa.js')).href);
const { gameClock } = await import(pathToFileURL(path.join(saida, 'js/gameclock.js')).href);
const ler = a => fs.readFileSync(path.join(saida, 'js/ui', a), 'utf8');
const papel = () => { const passos = []; return { passos, save() { passos.push('guarda'); }, restore() { passos.push('devolve'); }, fillRect() { passos.push(this.globalCompositeOperation); } }; };

test('de dia o mapa fica como sempre foi, sem nenhuma pintura a mais', () => {
  assert.deepEqual(corDaHora(12), CORES.dia);
  const p = papel(); pintarHora(p, 10, 10, corDaHora(12)); assert.deepEqual(p.passos, []);
});

test('de noite e de tarde pinta e devolve o papel como estava', () => {
  assert.deepEqual(corDaHora(2), CORES.noite); assert.deepEqual(corDaHora(20.5), CORES.tarde);
  const p = papel(); pintarHora(p, 10, 10, corDaHora(2)); assert.deepEqual(p.passos, ['guarda', 'saturation', 'multiply', 'lighter', 'devolve']);
});

test('a cor passa aos poucos: nenhum salto em 24 horas', () => {
  let antes = corDaHora(0);
  for (let m = 1; m <= 1440; m++) { const c = corDaHora((m / 60) % 24); c.vezes.forEach((v, i) => assert.ok(Math.abs(v - antes.vezes[i]) <= 3, `salto às ${(m / 60).toFixed(2)}`)); antes = c; }
});

test('a tinta entra depois da imagem e antes de tudo o que se lê', () => {
  const radar = ler('radarwnd.js'), mapa = ler('worldmap/worldmap-render.js');
  assert.match(radar, /ctx\.filter = 'none';\n\s*pintarHora\(ctx, size, size\);/);
  const tinta = radar.indexOf('pintarHora(ctx'); assert.ok(radar.indexOf('this._drawPlaces(', tinta) > tinta);
  assert.match(mapa, /drawImagery\(ctx, st\) : false;\n\s*pintarHora\(ctx, st\.size\.w, st\.size\.h\);/);
});

test('o mapa grande parado se redesenha só quando a cor muda', () => {
  const eu = {}; gameClock.setFrozen(true); gameClock.setHour(12);
  assert.equal(horaMudou(eu), true); assert.equal(horaMudou(eu), false);
  gameClock.setHour(2); assert.equal(horaMudou(eu), true); assert.equal(horaMudou(eu), false);
  assert.match(ler('worldmap/worldmapwnd.js'), /this\._fading \|\| horaMudou\(this\)/);
});
