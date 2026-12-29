import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { juntarCss, juntarJs } from '../juntar.mjs';

const b = t => Buffer.from(t);
const PAGINA = `<head>
<link rel="stylesheet" href="css/00.css">
<link rel="stylesheet" href="css/10.css">
<link rel="stylesheet" href="worldmap.css">
<link rel="preload" href="/f.woff2" as="font">
<style>a{}</style>
<link rel="stylesheet" href="css/entrada.css">
<script src="js/guarda.js"></script>
<link rel="modulepreload" href="js/entrada/arvore.js">
<link rel="modulepreload" href="js/entrada/hora.js">
<link rel="modulepreload" href="js/a.js">
<link rel="modulepreload" href="js/comum.js">
<link rel="modulepreload" href="js/main.js">
<script type="module" src="js/entrada/arvore.js"></script>
</head><body><script type="module" src="js/main.js"></script></body>`;

// Cada módulo anota quando roda: a árvore solta e a junta têm de contar a mesma história.
const modulos = () => new Map(Object.entries({
  'js/guarda.js': 'globalThis.guarda = 1;',
  'js/entrada/arvore.js': "import { hora } from './hora.js';\nlog.push('arvore', hora.n += 1);",
  'js/entrada/hora.js': "log.push('hora');\nexport const hora = { n: 0 };",
  'js/a.js': "import './ciclo.js';\nlog.push('a');\nexport const a = 'a';\nexport function fa() { return 'fa'; }",
  'js/ciclo.js': "import { fa } from './a.js';\nlog.push('ciclo', fa());",
  'js/b.js': "import { a } from './a.js';\nimport { hora } from './entrada/hora.js';\nlog.push('b', a, hora.n += 1);",
  'js/tarde.js': "import { a } from './a.js';\nlog.push('tarde', a);\nexport const t = 1;",
  'js/main.js': "import './a.js';\nimport './b.js';\nimport './comum.js';\nimport * as T from 'three';\nlog.push('main', T.v);\n"
    + "export const fim = import('./tarde.js').then(m => log.push('depois', m.t));\n"
    + "log.push(new URL('./sub/w.js', import.meta.url).pathname.split('/js/')[1]);\n"
    + "log.push(new URL('../vendor/basis/', import.meta.url).pathname.endsWith('/vendor/basis/'));\nawaitFim(fim);",
  'js/ponte/three.js': "log.push('three');\nexport const v = 3;",
  'js/sub/w.js': "import { c } from '../comum.js';\nself.onmessage = () => c;",
  'js/comum.js': 'export const c = 1;',
  'js/solto.js': 'export const s = 1;',
}).map(([k, v]) => [k, b(v)]));

/** Roda arvore.js e depois main.js num processo novo, como a página faz; devolve o registro. */
function rodar(arquivos) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'juntar-teste-'));
  try {
    for (const [rel, corpo] of arquivos) {
      fs.mkdirSync(path.dirname(path.join(pasta, rel)), { recursive: true });
      // o importmap da página, aqui: three vira o caminho
      fs.writeFileSync(path.join(pasta, rel), corpo.toString().replace("from 'three'", "from './ponte/three.js'"));
    }
    fs.writeFileSync(path.join(pasta, 'package.json'), '{"type":"module"}');
    const url = rel => JSON.stringify(pathToFileURL(path.join(pasta, rel)).href);
    const roteiro = `globalThis.log = []; globalThis.awaitFim = () => {};
      await import(${url('js/entrada/arvore.js')}); await (await import(${url('js/main.js')}));
      await new Promise(r => setTimeout(r, 100)); console.log(JSON.stringify(log));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', roteiro]).toString());
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

test('o pacote roda os módulos na mesma ordem, uma vez cada, e divide o que já rodou', () => {
  const r = juntarJs(modulos(), PAGINA);
  assert.deepEqual(rodar(r.arquivos), rodar(modulos()));
});

test('o que entrou no pacote sai da versão; o que se pede solto fica', () => {
  const { arquivos } = juntarJs(modulos(), PAGINA);
  assert.deepEqual([...arquivos.keys()].sort(), ['js/comum.js', 'js/entrada/arvore.js', 'js/entrada/hora.js',
    'js/guarda.js', 'js/main.js', 'js/solto.js', 'js/sub/w.js']);
  const junto = arquivos.get('js/main.js').toString();
  assert.doesNotMatch(junto, /log\.push\(["']hora["']\)/, 'hora já roda pela árvore: não pode ir junto');
  assert.match(junto, /from "\.\/entrada\/hora\.js"/);
});

// comum.js também vai no pacote; solto, só a tarefa o pede, e anúncio da página não serve a tarefa
test('os anúncios ficam só para o que a página ainda pede', () => {
  const { pagina } = juntarJs(modulos(), PAGINA);
  const anunciados = [...pagina.matchAll(/modulepreload" href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(anunciados, ['js/entrada/arvore.js', 'js/entrada/hora.js', 'js/main.js']);
});

test('caminho do pacote é o do main.js: URL de tarefa e de pasta saem relativas a ele', () => {
  const junto = juntarJs(modulos(), PAGINA).arquivos.get('js/main.js').toString();
  assert.match(junto, /new URL\("\.\/sub\/w\.js", import\.meta\.url\)/);
  assert.match(junto, /new URL\("\.\.\/vendor\/basis\/", import\.meta\.url\)/);
});

test('import.meta que não sei reescrever derruba a montagem', () => {
  const m = modulos().set('js/a.js', b('export const a = import.meta.url; export function fa() {}'));
  assert.throws(() => juntarJs(m, PAGINA), /import\.meta.*js\/a\.js/);
});

const folhas = () => new Map(Object.entries({
  'css/00.css': '@layer x, y;\n/* } */\n.a { content: "}"; }\n',
  'css/10.css': ".b { background: url('../ui/b.png'); }\n.c{mask:url(\"data:image/svg+xml,<svg>\")}",
  'worldmap.css': ".d { background: url('ui/d.png') }",
  'css/entrada.css': '.e {}',
  'css/avulsa.css': '.f {}',
}).map(([k, v]) => [k, b(v)]));

test('folhas seguidas viram uma, na ordem; a que vem depois do <style> fica onde está', () => {
  const r = juntarCss(folhas(), PAGINA);
  assert.deepEqual([...r.pagina.matchAll(/stylesheet" href="([^"]+)"/g)].map(m => m[1]), ['css/app.css', 'css/entrada.css']);
  assert.ok(r.pagina.indexOf('css/app.css') < r.pagina.indexOf('<style>'));
  assert.deepEqual([...r.arquivos.keys()].sort(), ['css/app.css', 'css/avulsa.css', 'css/entrada.css']);
  const css = r.arquivos.get('css/app.css').toString();
  assert.ok(css.indexOf('.a ') < css.indexOf('.b ') && css.indexOf('.b ') < css.indexOf('.d '));
  // `ui/` e `../ui/` são da raiz do servidor (daRaiz); data: não muda
  assert.ok(css.includes("url('/ui/b.png')") && css.includes("url('/ui/d.png')") && css.includes('url("data:image/svg+xml,<svg>")'));
});

test('url relativa de folha que muda de pasta continua apontando para o mesmo lugar', () => {
  const r = juntarCss(folhas().set('worldmap.css', b('.d{background:url(img/d.png)}')), PAGINA);
  assert.match(r.arquivos.get('css/app.css').toString(), /url\(\.\.\/img\/d\.png\)/);
});

test('folha com chave ou comentário aberto, @import ou @charset derruba a montagem', () => {
  for (const ruim of ['.x {', '.x { } }', '/* aberto', '@import "y.css";', '@charset "utf-8";']) {
    assert.throws(() => juntarCss(folhas().set('css/00.css', b(ruim)), PAGINA), /css\/00\.css/, ruim);
  }
});
