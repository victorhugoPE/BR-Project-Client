// Prova em rede de celular ruim: Chrome sem janela e mudo entra em Elven (21_19) e espera o fim
// da carga do mapa, contra o servidor de arquivos do cliente anterior (só leitura) e o gateway de mentira.
// Desenha o jogo num Chrome: rode com a trava, um navegador por vez na máquina
// (lockf -k /tmp/brpc-navegador.lock node ...). Mapa inteiro a 1,5 Mbit/s leva de 3 a 7 min.
//   bash web/montar.sh && node crates/arquivos/tests/rede_lenta.mjs --caso lenta|queda|livre
// Opções: --web <pasta montada> (saida/web), --porta 8560 (usa 3 portas a partir dela),
// --limite 1500 (s), --queda_apos 6 (MiB entregues antes de cair), --mapa 21_19, --mbits 1.5.
// lenta: 1,5 Mbit/s divididos entre todas as conexões e 150 ms de ida e volta.
// queda: idem, e no meio 5 s sem rede: as conexões caem e as novas são recusadas.
// A banda é limitada num proxy TCP daqui: o `Network.emulateNetworkConditions` do CDP não vale
// para os downloads feitos em Worker (na página não os alcança; no Worker responde "Not supported").
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DADOS, PROJETO, argumentos } from '../../../verificacao/comum.mjs';
import { iniciarGateway } from '../../../web/gateway-de-teste.mjs';

const opcoes = argumentos(process.argv.slice(2));
const caso = opcoes.caso ?? 'lenta';
const porta = Number(opcoes.porta ?? 8560);
const limite = Number(opcoes.limite ?? 1500) * 1000;
const montado = path.resolve(opcoes.web ?? fileURLToPath(new URL('../../../saida/web', import.meta.url)));
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MBITS = Number(opcoes.mbits ?? 1.5), ATRASO_MS = 150, QUEDA_MS = 5000;
const MAPA = opcoes.mapa ?? '21_19';
// Elven, onde os personagens da prova nascem; nos outros mapas, o meio do quadrado.
const [tx, ty] = MAPA.split('_').map(Number);
const ONDE = MAPA === '21_19' ? { x: 46588, y: 60503, z: -3540 }
  : { x: (tx - 20) * 32768 + 16384, y: (ty - 18) * 32768 + 16384, z: -3000 };
/** A queda começa depois de tantos bytes servidos: no meio dos chunks, com downloads no ar. */
const QUEDA_APOS = Number(opcoes.queda_apos ?? 6) * 1048576;

const require = createRequire(path.join(PROJETO, 'verificacao/package.json'));
const puppeteer = (await import(pathToFileURL(require.resolve('puppeteer-core')).href)).default;
const dormir = ms => new Promise(r => setTimeout(r, ms));

// Cópia da pasta montada com um aviso no console para o pedido do mapa e o fim da carga.
const web = mkdtempSync(path.join(tmpdir(), 'rede-lenta-'));
cpSync(montado, web, { recursive: true });
const trabalho = readFileSync(path.join(web, 'trabalho.js'), 'utf8')
  .replace('da_carga(data.meta, data.blocos);', `if (data.meta.includes('"tipo":"fim"')) console.log('PROVA ' + data.meta);
      da_carga(data.meta, data.blocos);`)
  .replace('pedirCarga = json => carga.postMessage(json);', `pedirCarga = json => {
      if (json.includes('${MAPA}')) console.log('PROVA ' + json);
      carga.postMessage(json);
    };`);
if (!trabalho.includes("'PROVA '")) throw new Error('trabalho.js mudou: ajuste a prova');
writeFileSync(path.join(web, 'trabalho.js'), trabalho);

for (const chave of Object.keys(process.env)) if (chave.startsWith('BRPC_PERF_')) delete process.env[chave];
const { createAssetServer } = await import(pathToFileURL(path.join(PROJETO, 'servidor/src/world/server.js')).href);
const arquivos = createAssetServer({ projectRoot: DADOS, roots: { web }, port: porta + 2, host: '127.0.0.1', perfSink: null });
await new Promise((ok, erro) => { arquivos.server.once('error', erro); arquivos.listen(ok); });
const pedidos = [];
arquivos.server.on('request', (pedido, resposta) => {
  const p = { url: pedido.url, inteiro: false, desde: performance.now(), dura: null, bytes: 0 };
  pedidos.push(p);
  resposta.on('finish', () => { p.inteiro = true; });
  resposta.on('close', () => {
    p.dura = (performance.now() - p.desde) / 1000;
    p.bytes = Number(resposta.getHeader('content-length') ?? 0);
  });
});

// --- o enlace: atraso nos dois sentidos e uma banda só para todas as conexões ---------------
const lento = caso !== 'livre';
const meioAtraso = lento ? ATRASO_MS / 2 : 0;
const ligacoes = new Set();
let entregues = 0, caida = false, limitando = false;
const derrubar = () => { for (const l of ligacoes) { l.cliente.destroy(); l.servidor.destroy(); } };
const frente = net.createServer(cliente => {
  if (caida) return cliente.destroy();
  const servidor = net.connect(porta + 2, '127.0.0.1');
  const l = { cliente, servidor, fila: [], guardado: 0, fim: false };
  ligacoes.add(l);
  const soltar = () => { ligacoes.delete(l); cliente.destroy(); servidor.destroy(); };
  cliente.on('data', d => setTimeout(() => servidor.writable && servidor.write(d), meioAtraso));
  servidor.on('data', d => {
    l.guardado += d.length;
    if (l.guardado > 65536) servidor.pause();
    setTimeout(() => l.fila.push(d), meioAtraso);
  });
  servidor.on('end', () => setTimeout(() => { l.fim = true; }, meioAtraso + 1));
  for (const s of [cliente, servidor]) s.on('error', soltar);
  cliente.on('close', soltar);
});
await new Promise((ok, erro) => { frente.once('error', erro); frente.listen(porta, '127.0.0.1', ok); });
let antes = performance.now(), credito = 0;
const bomba = setInterval(() => {
  const agora = performance.now();
  credito = limitando ? Math.min(credito + (agora - antes) * (MBITS * 1e6) / 8000, 16384) : Infinity;
  antes = agora;
  // Uma fatia por vez para cada conexão com dados, em rodízio.
  for (let andou = true; andou && credito > 0;) {
    andou = false;
    for (const l of ligacoes) {
      const d = l.fila[0];
      if (!d) { if (l.fim && l.guardado === 0) l.cliente.end(); continue; }
      if (credito <= 0 || l.cliente.writableLength > 65536) continue;
      const n = Math.min(d.length, 1460, Math.ceil(credito));
      l.cliente.write(d.subarray(0, n));
      if (n === d.length) l.fila.shift(); else l.fila[0] = d.subarray(n);
      l.guardado -= n;
      entregues += n;
      credito -= n;
      andou = true;
      if (l.guardado <= 65536) l.servidor.resume();
    }
  }
}, 10);

const gateway = await iniciarGateway({ porta: porta + 1, onde: ONDE });
const navegador = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--mute-audio', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'],
});

let falhou = true;
try {
  const pagina = await navegador.newPage();
  const linhas = [], avisos = [];
  pagina.on('console', m => {
    const t = m.text();
    if (t.startsWith('PROVA ')) linhas.push({ em: Date.now(), ...JSON.parse(t.slice(6)) });
    else if (['error', 'warn'].includes(m.type())) avisos.push(t.slice(0, 220));
  });
  await pagina.goto(`http://localhost:${porta}/?ws=${gateway.url}`);
  await pagina.waitForSelector('#painel:not([hidden])', { timeout: 60000 });

  await pagina.type('#conta', 'prova');
  await pagina.type('#senha', crypto.randomUUID());
  // A página e o wasm chegam sem limite; o que se mede é a carga do mapa.
  limitando = lento;
  const inicio = Date.now(), jaEntregues = entregues;
  await pagina.click('#painel button');

  let queda = null, fim = null, ultimoRelato = inicio;
  while (!fim && Date.now() - inicio < limite) {
    await dormir(200);
    const centro = linhas.find(l => l.op === 'mapa' && !l.aquecer);
    fim = linhas.find(l => l.tipo === 'fim' && l.id === centro?.id);
    if (caso === 'queda' && !queda && entregues - jaEntregues > QUEDA_APOS) {
      queda = { em: Date.now() - inicio, noAr: pedidos.filter(p => !p.inteiro).length, conexoes: ligacoes.size };
      caida = true;
      derrubar();
      await dormir(QUEDA_MS);
      caida = false;
      console.log(`queda de ${QUEDA_MS / 1000} s aos ${(queda.em / 1000).toFixed(0)} s, ${queda.conexoes} conexões derrubadas`);
    }
    if (Date.now() - ultimoRelato > 30000) {
      ultimoRelato = Date.now();
      console.log(`  ${((ultimoRelato - inicio) / 1000).toFixed(0)} s: ${((entregues - jaEntregues) / 1048576).toFixed(1)} MiB, ${pedidos.length} pedidos`);
    }
  }

  const s = (((fim?.em ?? Date.now()) - inicio) / 1000);
  const bytes = entregues - jaEntregues;
  // Duração vista pelo servidor: o fim do arquivo ainda leva o que está no caminho.
  const demorados = pedidos.filter(p => p.dura !== null).sort((a, b) => b.dura - a.dura);
  console.log(`acima de 45 s: ${demorados.filter(p => p.dura > 45).length}; o mais demorado: ${demorados[0]?.dura.toFixed(0)} s, ${(demorados[0]?.bytes / 1048576).toFixed(1)} MiB ${demorados[0]?.url.split('?')[0]}`);
  console.log(`maior arquivo: ${(Math.max(...pedidos.map(p => p.bytes)) / 1048576).toFixed(1)} MiB`);
  const doJogo = await pagina.evaluate(() => window.__jogo.erros);
  console.log(`caso ${caso}: ${(bytes / 1048576).toFixed(1)} MiB em ${s.toFixed(0)} s (${(bytes * 8 / 1e6 / s).toFixed(2)} Mbit/s)`);
  console.log(`pedidos: ${pedidos.length}, cortados: ${pedidos.filter(p => !p.inteiro).length}`);
  console.log(fim ? `carga de ${MAPA}: ${fim.erro ?? 'completa'}; faltas: ${fim.faltas.length} ${fim.faltas.slice(0, 4).join(' | ')}` : `carga de ${MAPA}: NÃO terminou`);
  console.log(`erros ao jogador: ${doJogo.join(' | ') || 'nenhum'}`);
  console.log(`avisos no console: ${avisos.length} ${avisos.slice(0, 5).join('\n  ')}`);
  falhou = !fim || fim.erro != null || (caso === 'queda' && !queda);
} finally {
  await navegador.close().catch(() => {});
  await gateway.fechar();
  clearInterval(bomba);
  derrubar();
  frente.close();
  arquivos.server.closeAllConnections();
  await new Promise(ok => arquivos.close(ok));
  rmSync(web, { recursive: true, force: true });
}
console.log(falhou ? 'FALHOU' : 'ok');
process.exit(falhou ? 1 : 0);
