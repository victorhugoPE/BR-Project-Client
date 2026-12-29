#!/usr/bin/env node
// Abre no Chrome (mudo, sem gateway) o artefato montado que será enviado: instala numa pasta
// temporária, serve pelo servidor de arquivos e espera o motor desenhar na tela de entrada.
//   BRPC_DADOS=<pasta dados> node publicar/fumaca.mjs <saida/releases/id>
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { instalar } from './destino.mjs';

import { DADOS, PROJETO } from '../verificacao/comum.mjs';

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const release = path.resolve(process.argv[2] ?? '');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fumaca-'));
for (const chave of Object.keys(process.env)) if (chave.startsWith('BRPC_PERF_')) delete process.env[chave];
const problemas = [];
let servidor, navegador;
const prazo = setTimeout(() => { console.log('fumaça: passou do prazo'); navegador?.process()?.kill(); process.exit(1); }, 90000);
try {
  const raiz = path.join(tmp, 'raiz');
  fs.cpSync(path.join(DADOS, 'editor/world/ui'), path.join(raiz, 'ui'), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  instalar(release, path.join(raiz, 'rs'));
  // Os dados que moram em rs/dados no servidor (partículas, água, entrada): a mesma cópia que foi enviada para lá.
  if (process.env.BRPC_DADOS) fs.cpSync(process.env.BRPC_DADOS, path.join(raiz, 'rs', 'dados'), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  const { createAssetServer } = await import(pathToFileURL(path.join(PROJETO, 'servidor/src/world/server.js')).href);
  servidor = createAssetServer({ projectRoot: DADOS, roots: { web: raiz }, port: 0, host: '127.0.0.1', perfSink: null });
  await new Promise(ok => servidor.listen(ok));
  const require = createRequire(path.join(PROJETO, 'verificacao/package.json'));
  const puppeteer = (await import(pathToFileURL(require.resolve('puppeteer-core')).href)).default;
  navegador = await puppeteer.launch({ executablePath: CHROME, headless: true,
    args: ['--mute-audio', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const p = await navegador.newPage();
  let motor = false;
  p.on('console', m => {
    if (m.text().startsWith('[motor]')) motor = true;
    else if (m.text().startsWith('[ponte] worker') || m.text().includes('O jogo não pôde iniciar')) problemas.push(m.text().slice(0, 200));
  });
  p.on('pageerror', e => problemas.push(e.message.slice(0, 200)));
  p.on('response', r => { if (r.status() >= 400 && new URL(r.url()).pathname.startsWith('/rs/')) problemas.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  // porta 1: a fumaça não encosta em gateway nenhum
  await p.goto(`http://127.0.0.1:${servidor.server.address().port}/rs/index.html?ws=ws://127.0.0.1:1`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.querySelector('#login-btn')?.getClientRects().length, { timeout: 40000 }).catch(() => problemas.push('a tela de entrada não apareceu'));
  for (let i = 0; i < 100 && !motor; i += 1) await new Promise(r => setTimeout(r, 300));
  if (!motor) problemas.push('o motor não disse pronto');
} catch (e) {
  problemas.push(e.message);
} finally {
  clearTimeout(prazo);
  await navegador?.close();
  if (servidor) {
    servidor.server.closeAllConnections();
    await new Promise(ok => servidor.close(ok));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(problemas.length ? `fumaça reprovada:\n  ${[...new Set(problemas)].join('\n  ')}` : `fumaça passou: ${release}`);
process.exit(problemas.length ? 1 : 0);
