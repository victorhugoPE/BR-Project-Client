// A montagem leva a mudança de uma janela e falha quando ela pede algo que não existe.
//   node --test ponte/testes/montar.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { montar, JANELAS } from '../montar.mjs';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ponte-montar-'));
const janelas = path.join(base, 'janelas');
const saida = path.join(base, 'saida');

before(() => fs.cpSync(JANELAS, janelas, { recursive: true }));
after(() => fs.rmSync(base, { recursive: true, force: true }));

function comMudanca(rel, mudar, conferir) {
  const arquivo = path.join(janelas, rel);
  const antes = fs.readFileSync(arquivo, 'utf8');
  fs.writeFileSync(arquivo, mudar(antes));
  try { conferir(); } finally { fs.writeFileSync(arquivo, antes); }
}
const montarFalso = () => montar({ janelas, saida });

test('mudança numa janela aparece na montagem', () => {
  comMudanca('js/ui/statuswnd.js', s => `${s}\n// correção nova\n`, () => {
    montarFalso();
    assert.match(fs.readFileSync(path.join(saida, 'js/ui/statuswnd.js'), 'utf8'), /correção nova/);
  });
});

test('falha: janela importa um pacote desconhecido', () => {
  comMudanca('js/ui/statuswnd.js', s => `import { X } from 'three/addons/x.js';\n${s}`,
    () => assert.throws(montarFalso, /que a página não conhece/));
});

test('falha: janela importa um arquivo ou um nome que não existe', () => {
  comMudanca('js/ui/statuswnd.js', s => `import '../sumiu.js';\n${s}`, () => assert.throws(montarFalso, /js\/sumiu\.js, que não existe/));
  comMudanca('js/ui/statuswnd.js', s => `import { nomeQueNaoHa } from '../coords.js';\n${s}`, () => assert.throws(montarFalso, /"nomeQueNaoHa"/));
});

test('falha: janela usa algo do three que a ponte não tem', () => {
  comMudanca('js/ui/statuswnd.js', s => `import * as THREE from 'three';\n${s}\nexport const f = () => new THREE.SpriteMaterial();\n`,
    () => assert.throws(montarFalso, /usa THREE\.SpriteMaterial/));
});

test('cada versão do motor tem endereço próprio: o navegador não mistura duas', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'motor-'));
  const endereco = wasm => {
    const motorReal = path.join(raiz, 'web');
    fs.mkdirSync(motorReal, { recursive: true });
    for (const [nome, texto] of [['trabalho.js', ''], ['app.js', ''], ['app_bg.wasm', wasm]]) fs.writeFileSync(path.join(motorReal, nome), texto);
    const saida = path.join(raiz, 'saida');
    montar({ saida, motorReal });
    const meta = /name="brpc-motor" content="([^"]+)"/.exec(fs.readFileSync(path.join(saida, 'index.html'), 'utf8'))[1];
    assert.equal(fs.readFileSync(path.join(saida, path.dirname(meta), 'app_bg.wasm'), 'utf8'), wasm);
    return meta;
  };
  assert.notEqual(endereco('um'), endereco('dois'));
  fs.rmSync(raiz, { recursive: true, force: true });
});

test('a página anuncia os módulos da abertura e põe o motor para descer junto', () => {
  const motorReal = path.join(base, 'motor');
  fs.mkdirSync(motorReal, { recursive: true });
  fs.copyFileSync(new URL('../../web/trabalho.js', import.meta.url), path.join(motorReal, 'trabalho.js'));
  for (const f of ['app.js', 'app_bg.wasm']) fs.writeFileSync(path.join(motorReal, f), '');
  montar({ janelas, saida, motorReal });
  const html = fs.readFileSync(path.join(saida, 'index.html'), 'utf8');
  const anunciados = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m => m[1]);
  assert.ok(anunciados.length > 200, `${anunciados.length}`);
  for (const rel of ['js/main.js', 'js/ponte/principal.js', 'js/ponte/three.js', 'js/app/connection.js']) {
    assert.ok(anunciados.includes(rel), rel);
  }
  for (const rel of anunciados) assert.ok(fs.existsSync(path.join(saida, rel)), rel);
  assert.ok(html.indexOf('rel="modulepreload"') > html.indexOf('type="importmap"'));
  assert.match(html, /<link rel="preload" as="fetch" crossorigin fetchpriority="high" href="motor\/[0-9a-f]+\/app_bg\.wasm">/);
  assert.ok(html.indexOf('window.brpcMotorAdiantado') < html.indexOf('rel="stylesheet"'), 'antes das folhas de estilo');
});

test('a tela de login abre com a árvore no lugar do porto', () => {
  montarFalso();
  const pagina = fs.readFileSync(path.join(saida, 'index.html'), 'utf8');
  assert.match(pagina, /<script type="module" src="js\/entrada\/arvore\.js"><\/script>/);
  assert.match(pagina, /<link rel="stylesheet" href="css\/entrada\.css">\s*<\/head>/);
  assert.doesNotMatch(pagina, /login-atmosphere\.js/);
  const estilo = fs.readFileSync(path.join(saida, 'css/entrada.css'), 'utf8');
  assert.match(estilo, /--ent-ceu/); assert.doesNotMatch(estilo, /url\('\/rs\/dados/, 'imagem fixa no estilo pisca a hora errada');
  assert.ok(fs.existsSync(path.join(saida, 'js/entrada/medidas.js')));
});
