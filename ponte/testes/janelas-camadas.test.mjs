// O círculo do autofarm contra as janelas, e as opções sem efeito.
//   node --test ponte/testes/janelas-camadas.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { montar } from '../montar.mjs';
import { documento, no, todos } from './dom-falso.mjs';

// relógios do som e do céu, ligados ao importar: não podem segurar o processo do teste
for (const nome of ['setTimeout', 'setInterval']) {
  const marcar = globalThis[nome];
  globalThis[nome] = (...a) => { const t = marcar(...a); t?.unref?.(); return t; };
}

const guardado = new Map();
globalThis.localStorage ??= { getItem: k => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, String(v)), removeItem: k => guardado.delete(k) };
globalThis.location ??= { search: '' };
globalThis.window ??= { addEventListener() {} };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.document ??= { ...documento(), addEventListener() {} };
document.body.classList ??= { contains: () => false };
globalThis.MutationObserver ??= class { observe() {} };

const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'camadas-'));
test.after(() => fs.rmSync(saida, { recursive: true, force: true }));
montar({ saida });
fs.writeFileSync(path.join(saida, 'package.json'), '{"type":"module"}');
// o "three" que o importmap da página aponta para a ponte
fs.mkdirSync(path.join(saida, 'node_modules/three'), { recursive: true });
fs.writeFileSync(path.join(saida, 'node_modules/three/index.js'), "export * from '../../js/ponte/three.js';\n");
fs.writeFileSync(path.join(saida, 'node_modules/three/package.json'), '{"type":"module","exports":"./index.js"}');
const modulo = rel => import(pathToFileURL(path.join(saida, rel)).href);

/** A camada que o navegador daria ao seletor, com os nomes de css/00-layers.css. */
function camada(doc, id) {
  const camadas = Object.fromEntries([...fs.readFileSync(path.join(saida, 'css/00-layers.css'), 'utf8')
    .matchAll(/(--z-[\w-]+):\s*(-?\d+);/g)].map(m => [m[1], Number(m[2])]));
  const css = todos(doc.body).find(e => e.tag === 'style' && e.textContent.includes(`#${id} {`)).textContent;
  const [, valor] = new RegExp(`#${id} \\{[^}]*?z-index: ([^;]+);`).exec(css);
  const conta = valor.replace(/var\((--z-[\w-]+)\)/g, (_, n) => camadas[n]).replace(/^calc\((.*)\)$/, '$1');
  return { z: conta.split('+').reduce((s, n) => s + Number(n), 0), camadas };
}

test('o círculo do autofarm fica atrás de qualquer janela aberta e à frente do mundo; o menu aberto, à frente das janelas', async () => {
  const { criarCirculo } = await modulo('js/ponte/circulo-do-autofarm.js');
  const { criarMenuDoSistema } = await modulo('js/ponte/menu-do-sistema.js');
  const { WndMgr } = await modulo('js/ui/wndmgr.js');
  const doc = { ...documento(), addEventListener() {} };
  criarCirculo(doc, { raio: 900, teto: 1400 }, { abrir() {}, guarda: localStorage, janela: { innerWidth: 1200, innerHeight: 700, addEventListener() {} } });
  criarMenuDoSistema(doc, [], { ancora: () => null, janela: {} });
  // a primeira janela registrada é a mais baixa que o gerente chega a dar
  const janela = no();
  WndMgr.register('PrimeiraWnd', { root: janela });
  const circulo = camada(doc, 'circulo-autofarm'), menu = camada(doc, 'menu-do-sistema');
  const z = Number(janela.style.zIndex);
  assert.ok(circulo.z < z, `círculo ${circulo.z}, janela ${z}`);
  assert.ok(circulo.z >= circulo.camadas['--z-world-overlays'], `círculo ${circulo.z} sob o que é do mundo`);
  for (let i = 0; i < 60; i++) WndMgr.raise('PrimeiraWnd');
  assert.ok(menu.z > Number(janela.style.zIndex), `menu ${menu.z}, janela ${janela.style.zIndex}`);
});

const SEM_EFEITO = ['skillFx', 'hideSkillSpam', 'groundDecals'];

test('as três opções sem efeito saem da janela', async () => {
  const daPonte = await modulo('js/ui/options/option-defs.js');
  const chaves = daPonte.CATEGORIES.flatMap(c => c.sections.flatMap(s => s.rows.map(r => r.key)));
  assert.deepEqual(chaves.filter(k => SEM_EFEITO.includes(k)), []);
  assert.ok(daPonte.CATEGORIES.every(c => c.sections.every(s => s.rows.length)), 'seção vazia');
});

test('a escolha já gravada nas três chaves não dá erro nem se perde', async () => {
  globalThis.navigator ??= { platform: '' };
  const { OptionWnd, optionDefaults } = await modulo('js/ui/optionwnd.js');
  localStorage.setItem('brpc_options', JSON.stringify({ skillFx: false, hideSkillSpam: true, groundDecals: false, damageFloats: false }));
  const eu = { defaults: optionDefaults(), _seedAudio: s => s, _mobileLite: s => s };
  eu.settings = OptionWnd.prototype._loadSettings.call(eu);
  OptionWnd.prototype._persist.call(eu);
  const gravado = JSON.parse(localStorage.getItem('brpc_options'));
  assert.deepEqual([...SEM_EFEITO, 'damageFloats'].map(k => gravado[k]), [false, true, false, false]);
});

test('o rodapé das opções diz WebGPU, o único desenho do jogo', async t => {
  const { OptionWnd } = await modulo('js/ui/optionwnd.js');
  const antes = globalThis.window;
  t.after(() => { globalThis.window = antes; });
  globalThis.window = { __world: { renderer: { shadowMap: { enabled: false } } } };
  const eu = { statusEl: {} };
  OptionWnd.prototype._paintStatus.call(eu, 60);
  assert.match(eu.statusEl.innerHTML, /WebGPU/);
  assert.doesNotMatch(eu.statusEl.innerHTML, /WebGL/);
});
