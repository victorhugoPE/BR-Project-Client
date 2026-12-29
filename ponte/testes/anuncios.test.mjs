// O que a página anuncia para a abertura.   node --test ponte/testes/anuncios.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
import { modulosDaAbertura, anunciar } from '../montar.mjs';

const ARQUIVOS = {
  'js/main.js': "import './ponte/principal.js';\n",
  'js/ponte/principal.js': "import { a } from '../a.js';\nimport * as THREE from 'three';\nexport * from '../b.js';\n"
    + "const c = () => import('../tarde.js');\nnew Worker(new URL('../tarefa.js', import.meta.url));\n// import './comentado.js';\n",
  'js/ponte/three.js': 'export const x = 1;',
  'js/a.js': "import './b.js';\nimport './ponte/principal.js';\n",
  'js/b.js': '',
};
const PAGINA = '<head><script type="importmap">{}</script></head><body><script src="js/classico.js"></script>'
  + '<script type="module" src="js/main.js"></script></body>';

test('só o que os imports fixos alcançam, uma vez cada, sem os adiados nem as tarefas', () => {
  assert.deepEqual(modulosDaAbertura(PAGINA, rel => ARQUIVOS[rel]),
    ['js/a.js', 'js/b.js', 'js/main.js', 'js/ponte/principal.js', 'js/ponte/three.js']);
});

test('os anúncios entram depois do importmap, que o navegador exige primeiro', () => {
  const html = anunciar(PAGINA, ['js/a.js', 'js/main.js']);
  assert.ok(html.indexOf('<link rel="modulepreload" href="js/a.js">') > html.indexOf('</script>'));
  assert.equal(html.match(/rel="modulepreload"/g).length, 2);
});

function partir({ compilar, meta = 'motor/v/trabalho.js', janela = {} }) {
  const postos = [];
  const criados = [];
  class Worker {
    constructor(url, opcoes) { criados.push({ url: String(url), opcoes }); this.w = true; }
    postMessage(m) { postos.push(m); }
  }
  const pedidos = [];
  const window = { ...janela };
  vm.runInNewContext(fs.readFileSync(new URL('../partida.js', import.meta.url), 'utf8'), {
    window, Worker, URL, URLSearchParams,
    location: { search: '?perf=1' },
    document: { baseURI: 'https://x/rs/index.html', querySelector: () => ({ content: meta }) },
    fetch: url => { pedidos.push(String(url)); return 'resposta'; },
    WebAssembly: { compileStreaming: compilar },
  });
  return { window, postos, criados, pedidos };
}

test('a partida cria a tarefa, baixa o motor uma vez e manda o módulo pronto', async () => {
  const r = partir({ compilar: async () => 'MODULO' });
  await new Promise(ok => setImmediate(ok));
  assert.equal(r.criados.length, 1);
  assert.equal(r.criados[0].url, 'https://x/rs/motor/v/trabalho.js?perf=1&modulo=pagina');
  assert.equal(r.criados[0].opcoes.type, 'module');
  assert.deepEqual(r.pedidos, ['https://x/rs/motor/v/app_bg.wasm']);
  assert.equal(r.postos.length, 1);
  assert.equal(r.postos[0].modulo, 'MODULO');
  // o que a tarefa disser antes de as janelas existirem não se perde
  r.window.brpcMotorAdiantado.worker.onmessage('recado');
  r.window.brpcMotorAdiantado.worker.onerror('falha');
  assert.equal(r.window.brpcMotorAdiantado.antes.length, 2);
});

test('sem compilar na página a tarefa fica sabendo; com motor trocado por fora, nada é criado', async () => {
  const r = partir({ compilar: async () => { throw new Error('tipo errado'); } });
  await new Promise(ok => setImmediate(ok));
  assert.equal(r.postos[0].modulo, null);
  assert.equal(partir({ compilar: async () => 1, janela: { BRPC_MOTOR: 'outro.js' } }).criados.length, 0);
});
