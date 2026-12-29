// Servidor de arquivos de saida/web para teste. `--rede` abre para a rede local.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(fileURLToPath(new URL('..', import.meta.url)), 'saida', 'web');
const PORTA = 8500;
const rede = process.argv.includes('--rede');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.wasm': 'application/wasm' };

createServer(async (pedido, resposta) => {
  try {
    const caminho = decodeURIComponent(new URL(pedido.url, 'http://x').pathname);
    const arquivo = join(RAIZ, caminho === '/' ? 'index.html' : caminho);
    if (!arquivo.startsWith(RAIZ + sep)) throw new Error('fora da pasta');
    const corpo = await readFile(arquivo);
    resposta.writeHead(200, {
      'content-type': TIPOS[extname(arquivo)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    resposta.end(corpo);
  } catch {
    resposta.writeHead(404).end('não encontrado');
  }
}).listen(PORTA, rede ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`http://localhost:${PORTA}/`);
  if (rede) {
    console.log('Aberto na rede local. O WebGPU só liga em https ou localhost: no Android, use o cabo e');
    console.log(`  adb reverse tcp:${PORTA} tcp:${PORTA}   (e abra http://localhost:${PORTA}/ no celular)`);
  }
});
