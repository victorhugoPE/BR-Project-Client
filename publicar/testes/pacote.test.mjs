import assert from 'node:assert/strict';
import { test } from 'node:test';
import { empacotar, semNomes } from '../pacote.mjs';

const b = t => Buffer.from(t);
const base = () => new Map([
  ['pagina.js', b("new Worker(new URL('./trabalho.js', import.meta.url), { type: 'module' });")],
  ['trabalho.js', b("import init from './app.js';\nimport './ponte/a.js';")],
  ['app.js', b("const u = new URL('app_bg.wasm', import.meta.url);")],
  ['app_bg.wasm', b('wasm-1')],
  ['ponte/a.js', b("import './b.js';\nimport('../app.js');")],
  ['ponte/b.js', b("import './a.js';")],
]);
const HTML = '<script type="module" src="./pagina.js"></script>';
const nome = (r, origem) => r.arquivos.find(a => a.origem === origem).saida;

test('nomes com hash e todas as referências reescritas, inclusive em ciclo', () => {
  const r = empacotar(base(), HTML);
  assert.match(nome(r, 'app_bg.wasm'), /^a\/app_bg\.[0-9a-f]{16}\.wasm$/);
  assert.match(nome(r, 'ponte/a.js'), /^a\/ponte\/a\.[0-9a-f]{16}\.js$/);
  const texto = origem => r.arquivos.find(a => a.origem === origem).corpo.toString();
  const curto = origem => nome(r, origem).slice(2);
  assert.ok(texto('app.js').includes(`'./${curto('app_bg.wasm')}'`));
  assert.ok(texto('trabalho.js').includes(`'./${curto('app.js')}'`));
  assert.ok(texto('ponte/a.js').includes(`'../${curto('app.js')}'`));
  assert.ok(texto('ponte/b.js').includes(`'./${curto('ponte/a.js').slice(6)}'`));
  assert.ok(r.html.includes(`src="./${nome(r, 'pagina.js')}"`));
});

test('mudar uma dependência muda o nome de quem importa e a versão; o resto fica igual', () => {
  const a = empacotar(base(), HTML);
  const outro = base().set('app_bg.wasm', b('wasm-2'));
  const n = empacotar(outro, HTML);
  assert.notEqual(n.versao, a.versao);
  for (const f of ['app_bg.wasm', 'app.js', 'trabalho.js', 'pagina.js']) assert.notEqual(nome(n, f), nome(a, f), f);
  assert.equal(empacotar(base(), HTML).versao, a.versao);
});

test('arquivo que ninguém referencia derruba a montagem', () => {
  assert.throws(() => empacotar(base().set('solto.js', b('1')), HTML), /solto\.js/);
});

test('tira as seções name e producers e guarda os nomes das funções', () => {
  const secao = (id, dados) => [id, dados.length, ...dados];
  const texto = t => [t.length, ...Buffer.from(t)];
  const nomes = secao(0, [...texto('name'), ...secao(1, [2, 0, ...texto('um'), 7, ...texto('app::sete')])]);
  const tipo = secao(1, [0]);
  const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, ...tipo, ...nomes, ...secao(0, [...texto('producers'), 0])]);
  const r = semNomes(wasm);
  assert.deepEqual([...r.wasm], [0, 97, 115, 109, 1, 0, 0, 0, ...tipo]);
  assert.deepEqual(r.funcoes, { 0: 'um', 7: 'app::sete' });
});
