import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motorEmBin } from '../motor.mjs';

const b = t => Buffer.from(t);
const PAGINA = '<link rel="preload" as="fetch" crossorigin href="motor/v/app_bg.wasm">\n'
  + "<script>WebAssembly.compileStreaming(fetch(new URL('app_bg.wasm', url))).then(mandar);</script>";
const base = () => new Map([['motor/v/app_bg.wasm', b('w')], ['motor/v/app.js', b("new URL('app_bg.wasm', import.meta.url)")],
  ['motor/v/trabalho.js', b("fetch(new URL('app_bg.wasm', import.meta.url))")], ['vendor/t.wasm', b('t')]]);

test('o motor sai .bin e todos os pedidos (inclusive o anúncio) casam com o nome novo', () => {
  const r = motorEmBin(base(), PAGINA);
  assert.deepEqual([...r.arquivos.keys()], ['motor/v/app_bg.bin', 'motor/v/app.js', 'motor/v/trabalho.js', 'vendor/t.wasm']);
  for (const [rel, corpo] of r.arquivos) assert.ok(!corpo.toString().includes('app_bg.wasm'), rel);
  assert.ok(r.pagina.includes('href="motor/v/app_bg.bin"') && !r.pagina.includes('app_bg.wasm'));
});

test('a página compila o .bin como wasm, ainda em streaming', async () => {
  const { pagina } = motorEmBin(base(), PAGINA);
  const codigo = pagina.match(/<script>(.*)<\/script>/)[1];
  // o menor wasm que existe, entregue como o servidor entrega um .bin
  const fetch = async () => new Response(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), { headers: { 'content-type': 'application/octet-stream' } });
  const modulo = await new Promise(mandar => new Function('fetch', 'url', 'mandar', codigo)(fetch, 'http://x/', mandar));
  assert.ok(modulo instanceof WebAssembly.Module);
});

test('página que anuncia o motor mas compila de um jeito desconhecido derruba a montagem', () => {
  assert.throws(() => motorEmBin(base(), '<script>compileStreaming(fetch(outro))</script>'), /compileStreaming/);
});

test('sem motor, nada muda', () => {
  const r = motorEmBin(new Map([['js/a.js', b('1')]]), '<p>');
  assert.deepEqual([[...r.arquivos.keys()], r.pagina], [['js/a.js'], '<p>']);
});
