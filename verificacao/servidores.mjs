#!/usr/bin/env node
// Servidor de arquivos (com a pasta web pedida) e gateway de mentira.
//   node verificacao/servidores.mjs [--web pasta] [--porta-arquivos 8515] [--porta-mock 8516]
// Ctrl-C fecha os dois.
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { DADOS, PROJETO, argumentos } from './comum.mjs';

export const ONDE_ELVEN = { x: 46588, y: 60503, z: -3540 };

export async function iniciar({ web = path.join(PROJETO, 'web'), portaArquivos = 8515, portaMock = 8516, onde = ONDE_ELVEN } = {}) {
  for (const porta of [portaArquivos, portaMock]) {
    if (porta < 8510 || porta > 8519) throw new Error(`porta ${porta} fora de 8510-8519`);
  }
  // Sem banco de medições: o servidor não pode gravar nada em lugar nenhum.
  for (const chave of Object.keys(process.env)) if (chave.startsWith('BRPC_PERF_')) delete process.env[chave];
  const { createAssetServer } = await import(pathToFileURL(path.join(PROJETO, 'servidor/src/world/server.js')).href);
  const arquivos = createAssetServer({ projectRoot: DADOS, roots: { web: path.resolve(web) }, port: portaArquivos, host: '127.0.0.1', perfSink: null });
  await new Promise((ok, erro) => { arquivos.server.once('error', erro); arquivos.listen(ok); });
  const fecharArquivos = () => new Promise(ok => { arquivos.server.closeAllConnections(); arquivos.close(ok); });

  const mock = spawn(process.execPath, [path.join(PROJETO, 'servidor/gateway-de-mentira.cjs'), String(portaMock)],
    { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, BENCH_SPAWN: JSON.stringify(onde) } });
  try {
    await new Promise((ok, erro) => {
      mock.stdout.on('data', d => { if (String(d).includes('mock gateway on')) ok(); });
      mock.once('exit', c => erro(new Error(`gateway de mentira saiu com ${c} (porta ${portaMock} ocupada?)`)));
    });
  } catch (e) {
    await fecharArquivos();
    throw e;
  }
  return {
    web: `http://localhost:${portaArquivos}/`,
    ws: `ws://localhost:${portaMock}`,
    async fechar() {
      if (mock.exitCode === null && mock.signalCode === null) {
        const saiu = new Promise(ok => mock.once('exit', ok));
        mock.kill();
        await saiu;
      }
      await fecharArquivos();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const a = argumentos(process.argv.slice(2));
  const s = await iniciar({ web: a.web, portaArquivos: Number(a['porta-arquivos'] ?? 8515), portaMock: Number(a['porta-mock'] ?? 8516) });
  console.log(`arquivos: ${s.web}\ngateway de mentira: ${s.ws}\nCtrl-C para fechar.`);
  let fechando = false;
  const sair = async () => {
    if (fechando) return;
    fechando = true;
    await s.fechar();
    console.log('fechado.');
    process.exit(0);
  };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
}
