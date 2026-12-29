#!/usr/bin/env node
// A barreira: nada entra no projeto sem passar por aqui.
//   node verificacao/barreira.mjs [--raiz pasta] [--so regra,regra] [--sem-testes-proprios]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJETO, apagarCompilacaoVelha, argumentos, rodar } from './comum.mjs';
import * as A from './barreira/arquivos.mjs';
import * as C from './barreira/cargo.mjs';

async function testesProprios(raiz) {
  const pasta = path.join(raiz, 'verificacao/testes');
  const arquivos = fs.existsSync(pasta) ? fs.globSync('*.test.mjs', { cwd: pasta }).map(f => path.join(pasta, f)) : [];
  if (!arquivos.length) return ['verificacao/testes sem testes'];
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = await rodar(process.execPath, ['--test', '--test-concurrency=1', ...arquivos], { cwd: raiz, env });
  return r.codigo === 0 ? [] : [`testes da verificacao falharam:\n${r.texto.trim().split('\n').slice(-60).join('\n')}`];
}

export async function barreira(raiz, { so = null, semTestesProprios = false, relatar = () => {} } = {}) {
  const falhas = {};
  const quer = regra => (!so || so.includes(regra)) && !(regra === 'verificacao' && semTestesProprios);
  async function passo(regra, fn) {
    if (!quer(regra)) return;
    const inicio = Date.now();
    let problemas, nota = '';
    try {
      const r = await fn();
      if (Array.isArray(r)) problemas = r; else ({ problemas, nota } = r);
    } catch (e) {
      problemas = [`a própria regra quebrou: ${e.message}`];
    }
    if (problemas.length) falhas[regra] = problemas;
    relatar({ regra, problemas, nota, segundos: (Date.now() - inicio) / 1000 });
  }
  let lista;
  const arquivos = () => (lista ??= A.listarArquivos(raiz));
  const velha = apagarCompilacaoVelha(path.resolve(raiz, process.env.CARGO_TARGET_DIR ?? 'target'));
  if (velha) console.log(`compilação velha apagada: ${velha.toFixed(1)} GB`);
  await Promise.all([
    passo('proibidos', async () => A.proibidos(raiz, await arquivos())),
    passo('origens', () => A.origens(raiz)),
    // Projetos sem a tabela (as cópias dos testes) não têm o que conferir.
    passo('fmt', () => C.fmt(raiz)),
    (async () => {                                   // fila do cargo
      await passo('clippy', () => C.clippy(raiz));
      await passo('testes', () => C.testes(raiz));
      await passo('wasm', () => C.wasm(raiz));
      await passo('recursos', () => C.recursos(raiz));
      await passo('tamanho', () => A.tamanho(raiz));
      await passo('verificacao', () => testesProprios(raiz));   // também usa o cargo
    })(),
  ]);
  return falhas;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const a = argumentos(process.argv.slice(2), ['sem-testes-proprios']);
  const raiz = path.resolve(a.raiz ?? PROJETO);
  const falhas = await barreira(raiz, {
    so: a.so ? String(a.so).split(',') : null,
    semTestesProprios: !!a['sem-testes-proprios'],
    relatar: ({ regra, problemas, nota, segundos }) => {
      console.log(`${problemas.length ? 'FALHOU' : 'passou'}  ${regra.padEnd(12)} ${segundos.toFixed(1)} s${nota ? `  ${nota}` : ''}`);
      for (const p of problemas) console.log(`        ${p.replaceAll('\n', '\n        ')}`);
    },
  });
  const nomes = Object.keys(falhas);
  console.log(nomes.length ? `\nBarreira FECHADA: ${nomes.join(', ')}` : '\nBarreira aberta: tudo passou.');
  process.exit(nomes.length ? 1 : 0);
}
