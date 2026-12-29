// trabalho.js com um app.js de mentira: ordem dos recados e a queda para uma tarefa só.
// Uso: node --test web/trabalho.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const APP = `
const v = (...a) => globalThis.visto.push(a);
export default async o => { globalThis.ligados?.push(o?.module_or_path); };
export const iniciar = async (tela, l, a, enviar, pedirCarga) => {
  await new Promise(ok => setTimeout(ok, 20));
  v('iniciar');
  globalThis.pedirCarga = pedirCarga;
};
export const recado = r => v('recado', r);
export const recado_com_tela = () => v('tela');
export const da_carga = meta => v('da_carga', meta);
export const iniciar_pesado = async (config, entregar) => { v('iniciar_pesado', config); entregar('pronto', []); };
export const pedido_pesado = json => v('pedido_pesado', json);
`;

const esperar = () => new Promise(ok => setTimeout(ok, 60));

async function abrir(t, modo, Worker) {
  const pasta = await mkdtemp(path.join(tmpdir(), 'trabalho-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  await writeFile(path.join(pasta, 'package.json'), '{"type":"module"}');
  await writeFile(path.join(pasta, 'app.js'), APP);
  await copyFile(path.join(AQUI, 'trabalho.js'), path.join(pasta, 'trabalho.js'));
  globalThis.visto = [];
  globalThis.Worker = Worker;
  globalThis.ligados = [];
  globalThis.self = { name: t.nomeDaTarefa ?? '', postMessage: () => {} };
  await import(`${pathToFileURL(path.join(pasta, 'trabalho.js')).href}${modo}`);
  return globalThis.self;
}

test('recado que chega antes do motor montado espera, na ordem', async t => {
  const eu = await abrir(t, '?pesado=0', undefined);
  eu.onmessage({ data: { tela: {}, largura: 1, altura: 1 } });
  eu.onmessage({ data: 'a' });
  eu.onmessage({ data: 'b' });
  await esperar();
  assert.deepEqual(globalThis.visto, [['iniciar'], ['recado', 'a'], ['recado', 'b']]);
});

test('sem a segunda tarefa, a carga roda nesta com os mesmos pedidos, na ordem', async t => {
  let tarefa;
  class Recusada {
    constructor() { tarefa = this; }
    postMessage() {}
    terminate() { this.parada = true; }
  }
  const eu = await abrir(t, '', Recusada);
  eu.onmessage({ data: { tela: {}, largura: 1, altura: 1 } });
  eu.onmessage({ data: 'opcao' });
  await esperar();
  globalThis.pedirCarga('config');
  globalThis.pedirCarga('indice');
  await tarefa.onerror();
  await esperar();
  globalThis.pedirCarga('mapa');
  assert.ok(tarefa.parada);
  assert.deepEqual(globalThis.visto, [
    ['iniciar'], ['recado', 'opcao'], ['iniciar_pesado', 'config'], ['pedido_pesado', 'indice'],
    ['da_carga', 'pronto'], ['pedido_pesado', 'mapa'],
  ]);
});

test('a recusa que chega antes do primeiro pedido também cai nesta tarefa', async t => {
  class Recusada {
    constructor() { throw new Error('recusado'); }
  }
  const eu = await abrir(t, '', Recusada);
  eu.onmessage({ data: { tela: {}, largura: 1, altura: 1 } });
  await esperar();
  globalThis.pedirCarga('config');
  globalThis.pedirCarga('indice');
  await esperar();
  assert.deepEqual(globalThis.visto, [
    ['iniciar'], ['iniciar_pesado', 'config'], ['pedido_pesado', 'indice'], ['da_carga', 'pronto'],
  ]);
});

/** Finge o navegador: cada compilação devolve um módulo novo e é contada. */
function compilador(t) {
  const compilados = [];
  t.mock.method(globalThis, 'fetch', async () => 'resposta');
  t.mock.method(WebAssembly, 'compileStreaming', async () => { compilados.push(`modulo${compilados.length}`); return compilados.at(-1); });
  return compilados;
}

class Carga {
  static postos = [];
  postMessage(m) { Carga.postos.push(m); }
  terminate() {}
}

test('o wasm é compilado uma vez e o mesmo módulo vai para a segunda tarefa, antes dos pedidos', async t => {
  const compilados = compilador(t);
  Carga.postos = [];
  const eu = await abrir(t, '', Carga);
  eu.onmessage({ data: { tela: {}, largura: 1, altura: 1 } });
  await esperar();
  globalThis.pedirCarga('config');
  assert.deepEqual(compilados, ['modulo0']);
  assert.deepEqual(globalThis.ligados, ['modulo0']);
  assert.deepEqual(Carga.postos, [{ modulo: 'modulo0' }, 'config']);
});

test('com o módulo vindo da página, a tarefa não baixa nada e os recados mantêm a ordem', async t => {
  const compilados = compilador(t);
  Carga.postos = [];
  const eu = await abrir(t, '?modulo=pagina', Carga);
  eu.onmessage({ data: { tela: {}, largura: 1, altura: 1 } });
  eu.onmessage({ data: 'a' });
  await esperar();
  assert.deepEqual(globalThis.visto, [], 'espera o módulo');
  eu.onmessage({ data: { modulo: 'da-pagina' } });
  await esperar();
  assert.deepEqual(compilados, []);
  assert.deepEqual(globalThis.ligados, ['da-pagina']);
  assert.deepEqual(globalThis.visto, [['iniciar'], ['recado', 'a']]);
  assert.deepEqual(Carga.postos, [{ modulo: 'da-pagina' }]);
});

test('a segunda tarefa liga o módulo que recebe, sem baixar nem compilar', async t => {
  const compilados = compilador(t);
  t.nomeDaTarefa = 'pesado';
  const eu = await abrir(t, '', undefined);
  const config = eu.onmessage({ data: 'config' });
  await eu.onmessage({ data: { modulo: 'recebido' } });
  await config;
  assert.deepEqual(compilados, []);
  assert.deepEqual(globalThis.ligados, ['recebido']);
  assert.deepEqual(globalThis.visto, [['iniciar_pesado', 'config']]);
});
