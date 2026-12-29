// `?perf=1` com o motor novo: as linhas têm o formato do cliente anterior (o mesmo que o servidor dele
// aceita) e a bateria passa sozinha pelas chaves.   node --test ponte/testes/perf.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JANELAS } from '../montar.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ponte-perf-'));
let perf, parsePerfBatch;

before(async () => {
  for (const d of ['ponte', 'perf', 'core']) fs.mkdirSync(path.join(base, d));
  fs.writeFileSync(path.join(base, 'package.json'), '{"type":"module"}');
  const world = path.join(JANELAS, 'js');
  for (const f of ['perf/frame-stats.js', 'perf/perf-uploader.js', 'core/release-id.js', 'coords.js']) fs.copyFileSync(path.join(world, f), path.join(base, f));
  // o `three` da página montada é o da ponte
  fs.mkdirSync(path.join(base, 'node_modules/three'), { recursive: true });
  fs.writeFileSync(path.join(base, 'node_modules/three/package.json'), '{"type":"module","main":"index.js"}');
  for (const f of ['three.js', 'aviso.js']) fs.copyFileSync(path.join(AQUI, '../src', f), path.join(base, 'node_modules/three', f === 'three.js' ? 'index.js' : f));
  fs.copyFileSync(path.join(AQUI, '../src/perf.js'), path.join(base, 'ponte/perf.js'));
  perf = await import(pathToFileURL(path.join(base, 'ponte/perf.js')));
  ({ parsePerfBatch } = await import(pathToFileURL(path.join(AQUI, '../../servidor/src/world/perf-ingest.js'))));
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

function montar(busca) {
  const mandados = [], ouvintes = new Map(), pedidos = [];
  const motor = {
    mandar: r => mandados.push(r),
    ouvir: (tipo, f) => ouvintes.set(tipo, [...(ouvintes.get(tipo) ?? []), f]),
  };
  const relogio = { ms: 1000 };
  const app = {
    assets: { MOBILE_CLIENT: true },
    world: { character: { group: { position: { x: 1, y: 2, z: 3 } } }, currentTile: '21_19', entities: { entities: new Map([[1, {}], [2, {}]]) } },
  };
  const amb = {
    location: { search: busca }, navigator: { userAgent: 'teste', hardwareConcurrency: 8 },
    screen: { width: 915, height: 412 }, devicePixelRatio: 2.75, performance: { now: () => relogio.ms },
    fetch: (...a) => { pedidos.push(a); }, console: { log() {}, warn() {} },
  };
  const medida = perf.ligarPerf(app, motor, amb);
  const emitir = r => (ouvintes.get(r.tipo) ?? []).forEach(f => f(r));
  const janela = (extra = {}) => {
    relogio.ms += 2000;
    emitir({
      tipo: 'perf',
      tempos: { intervalos: Array(100).fill(20), cpu: Array(100).fill(9), render: Array(100).fill(4), gpu: Array(100).fill(7), janela: 2000 },
      cena: { tile: '21_19', x: 100, y: 200, z: -5, entities: 9, point_lights: 2, canvas_w: 1281, canvas_h: 577, escala: 1 },
      contadores: { desenhos: 31200, triangulos: 5_000_000, texturas: 120, buffers: 300, programas: 14, wasm_mb: 90 },
      ...extra,
    });
  };
  return { medida, mandados, pedidos, emitir, janela, relogio };
}

test('a linha tem o formato do cliente anterior', () => {
  const m = montar('?perf=1');
  m.emitir({ tipo: 'pronto', placa: 'Adreno 619' });
  m.janela();
  const [linha] = m.medida.samples;
  assert.equal(linha.variant, 'base');
  assert.equal(linha.fps, 50);
  assert.equal(linha.frames, 100);
  assert.equal(linha.frame_p95_ms, 20);
  assert.deepEqual([linha.cpu_avg_ms, linha.render_avg_ms, linha.gpu_avg_ms], [9, 4, 7]);
  assert.deepEqual([linha.draw_calls, linha.triangles, linha.textures, linha.programs], [312, 50000, 120, 14]);
  assert.deepEqual([linha.entities, linha.point_lights, linha.canvas_w, linha.x, linha.tile], [2, 2, 1281, 100, '21_19']);
  // o servidor do cliente anterior aceita o lote sem tirar campo nenhum
  const lote = parsePerfBatch({ session: m.medida.session, samples: m.medida.samples, events: m.medida.events });
  assert.equal(lote.samples[0].draw_calls, 312);
  assert.equal(lote.session.gpu, 'Adreno 619');
});

test('as chaves do endereço vão ao motor com os nomes do cliente anterior', () => {
  const m = montar('?perf=1&grass=0&props=0&neighbors=0&lights=0&shadows=0&fx=0&scale=0.6');
  assert.deepEqual(m.mandados.at(-1), { tipo: 'perf', sem: ['grass', 'statics', 'neighbors', 'lights', 'shadows', 'fx'], escala: 0.6 });
  m.janela();
  assert.equal(m.medida.samples[0].variant, 'fx=0,grass=0,lights=0,neighbors=0,scale=0.6,shadows=0,statics=0');
});

test('a bateria passa por cada chave em menos de 3 min, e volta ao que era', () => {
  const m = montar('?perf=1');
  m.medida.bateria();
  const passos = perf.BATERIA.length;
  for (let i = 0; i < passos * 10 + 2; i++) m.janela();
  const variantes = new Set(m.medida.samples.map(s => s.variant));
  for (const v of ['base', 'grass=0', 'statics=0', 'neighbors=0', 'ground=0', 'water=0', 'shadows=0', 'fx=0', 'entities=0', 'norender=1']) {
    assert.ok(variantes.has(v), v);
  }
  assert.equal(m.medida.emBateria(), false);
  assert.deepEqual(m.mandados.at(-1), { tipo: 'perf', sem: [] });
  assert.ok(m.medida.events.some(e => e.kind === 'battery-end'));
  assert.ok(m.medida.samples.some(s => s.extra?.warmup));
});
