import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { paginaDasJanelas, pacoteDasJanelas } from '../janelas.mjs';
import { montarTudo } from '../montar.mjs';

const b = t => Buffer.from(t);
const HTML = '<link href="css/a.css"><link href="worldmap.css"><meta name="brpc-motor" content="motor/trabalho.js">'
  + '<script type="importmap">{ "imports": { "three": "./js/ponte/three.js" } }</script>'
  + '<style>a{background:url(\'ui/fundo.webp\')}</style><img src="ui/x.png"><audio src="audio/m.ogg"></audio><script src="js/main.js"></script>';
const base = () => new Map([['js/main.js', b("import '../ui/skin.js'; x.innerHTML = '<img src=\"ui/y.png\">';")], ['css/a.css', b("a{background:url('../ui/z.png')}")],
  ['worldmap.css', b('')], ['motor/trabalho.js', b("import './app.js';")], ['ui/x.png', b('png')], ['janelas.json', b('{}')]]);

test('tudo numa pasta da versão; imagens e sons vêm da raiz do servidor', () => {
  const r = pacoteDasJanelas(base(), HTML);
  const p = `a/${r.versao}`;
  assert.deepEqual(r.arquivos.map(a => a.saida), [`${p}/css/a.css`, `${p}/js/main.js`, `${p}/motor/trabalho.js`, `${p}/worldmap.css`]);
  for (const parte of [`href="${p}/css/a.css"`, `href="${p}/worldmap.css"`, `content="${p}/motor/trabalho.js"`,
    `"./${p}/js/ponte/three.js"`, 'src="/ui/x.png"', 'src="/audio/m.ogg"', `src="${p}/js/main.js"`]) {
    assert.ok(r.html.includes(parte), parte);
  }
  assert.ok(r.arquivos[0].corpo.toString().includes("url('/ui/z.png')"));
  assert.ok(r.arquivos[1].corpo.toString().includes('src="/ui/y.png"'));
  assert.ok(r.arquivos[1].corpo.toString().includes("import '../ui/skin.js'"), 'import de js/ui não muda');
  assert.ok(r.html.includes("url('/ui/fundo.webp')"));
});

test('a versão muda com qualquer arquivo', () => {
  const outro = base().set('js/main.js', b('1'));
  assert.notEqual(pacoteDasJanelas(outro, HTML).versao, pacoteDasJanelas(base(), HTML).versao);
});

test('sem as janelas a publicação falha e nada é montado', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-janelas-'));
  try {
    fs.writeFileSync(path.join(pasta, 'index.html'), '<html><head></head><body></body></html>');
    const saida = path.join(pasta, 'releases');
    assert.throws(() => montarTudo({ de: pasta, saida }), /as janelas não estão/);
    assert.throws(() => montarTudo({ de: path.join(pasta, 'nao-existe'), saida }), /as janelas não estão/);
    assert.equal(fs.existsSync(saida), false);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test('a versão é calculada sobre a página final: correção só na página muda o id', () => {
  const corrigida = (html, pasta) => `${paginaDasJanelas(html, pasta)}<!-- correção -->`;
  const antes = pacoteDasJanelas(base(), HTML);
  const depois = pacoteDasJanelas(base(), HTML, corrigida);
  assert.notEqual(depois.versao, antes.versao);
  assert.ok(depois.html.includes(`a/${depois.versao}/js/main.js`) && !depois.html.includes('@VERSAO@'));
  const comAviso = pacoteDasJanelas(base(), `${HTML}<script type="module" src="./versao.js"></script>`);
  assert.ok(comAviso.html.includes(`src="a/${comAviso.versao}/versao.js"`));
});

test('os anúncios da abertura apontam para a pasta da versão, como quem os pede', () => {
  const r = pacoteDasJanelas(base(), `${HTML}<link rel="modulepreload" href="js/main.js"><link rel="preload" as="fetch" href="motor/v/app_bg.wasm">`);
  assert.ok(r.html.includes(`rel="modulepreload" href="a/${r.versao}/js/main.js"`));
  assert.ok(r.html.includes(`as="fetch" href="a/${r.versao}/motor/v/app_bg.wasm"`));
});
