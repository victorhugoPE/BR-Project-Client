// Sobe o servidor de arquivos para os testes marcados com `ignore`.
//   node servidor.mjs <pasta dos dados do jogo> <porta> <pasta web vazia>
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [dados, porta, web] = process.argv.slice(2);
for (const chave of Object.keys(process.env)) if (chave.startsWith('BRPC_PERF_')) delete process.env[chave];
const { createAssetServer } = await import(pathToFileURL(new URL('../../../servidor/src/world/server.js', import.meta.url).pathname).href);
const s = createAssetServer({ projectRoot: dados, roots: { web, ...(process.env.BRPC_MUNDO && { world: process.env.BRPC_MUNDO }), ...(process.env.BRPC_PACOTES && { ktx2PkgBase: process.env.BRPC_PACOTES }) }, port: Number(porta), host: '127.0.0.1', perfSink: null });
// BRPC_MUNDO e BRPC_PACOTES: cópias do que está no servidor, quando difere da pasta de dados.
// BRPC_PACOTE: pasta da camada comprimida, para a foto de depois; diz no fim quantos arquivos dela saíram.
if (process.env.BRPC_PACOTE) {
  const { readFile } = await import('node:fs/promises'), BASE = '/rs/dados/pacote/', outros = s.server.listeners('request'); let saiu = 0;
  s.server.removeAllListeners('request');
  s.server.on('request', async (req, res) => {
    if (!req.url.startsWith(BASE)) { for (const f of outros) f.call(s.server, req, res); return; }
    const d = await readFile(path.join(process.env.BRPC_PACOTE, path.basename(req.url).endsWith('.json') ? path.basename(req.url) : req.url.slice(BASE.length))).catch(() => null);
    if (d) { saiu += 1; if (saiu % 25 === 0) console.error(`comprimidos: ${saiu}`); if (req.url.startsWith(`${BASE}mapas-`)) console.error(`mapas: ${req.url.slice(BASE.length)}`); }
    res.writeHead(d ? 200 : 404).end(d ?? undefined);
  });
}
s.server.once('error', e => { console.error(e.message); process.exit(1); });
s.listen(() => console.log('pronto'));
// Se o teste morrer, a entrada padrão fecha e o servidor sai junto.
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
