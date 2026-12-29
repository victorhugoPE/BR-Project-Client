// Sobe o jogo para olhar no navegador: arquivos do jogo e o gateway de mentira.
//   bash web/montar.sh && node ponte/montar.mjs --motor-real saida/web && node web/ver.mjs
//   BRPC_EMISSORES=<pasta saida das ferramentas> node web/ver.mjs   (partículas dos mapas)
//   node web/ver.mjs --sem-janelas   (painel provisório no lugar das janelas)
// Ctrl-C fecha. O navegador deve ficar mudo nos testes.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DADOS, PROJETO, argumentos } from '../verificacao/comum.mjs';
import { iniciarGateway } from './gateway-de-teste.mjs';
import { servirEmissores } from './dados-emissores.mjs';

const semJanelas = !!argumentos(process.argv.slice(2), ['sem-janelas'])['sem-janelas'];
const web = fileURLToPath(new URL(semJanelas ? '../saida/web' : '../saida/web-janelas', import.meta.url));
for (const chave of Object.keys(process.env)) if (chave.startsWith('BRPC_PERF_')) delete process.env[chave];
const { createAssetServer } = await import(pathToFileURL(path.join(PROJETO, 'servidor/src/world/server.js')).href);
const arquivos = createAssetServer({ projectRoot: DADOS, roots: { web }, port: 8580, host: '127.0.0.1', perfSink: null });
servirEmissores(arquivos.server);
await new Promise((ok, erro) => { arquivos.server.once('error', erro); arquivos.listen(ok); });
const gateway = await iniciarGateway({ porta: 8581, onde: { x: 46588, y: 60503, z: -3540 } });
console.log(`abra: http://localhost:8580/?ws=${gateway.url}\nconta e senha: qualquer uma (gateway de mentira). Ctrl-C fecha.`);
