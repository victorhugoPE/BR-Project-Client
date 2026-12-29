#!/usr/bin/env node
// A tela de seleção inteira, como um jogador usa, com o jogo de `web/ver.mjs` (8580) aberto. Chrome mudo, servidor de mentira.
//   node verificacao/selecao.mjs [--celular] [--url <endereço>?ws=] [--fotos <pasta>] [--parte tela|queda|volta|carga]
//   [--hora 12]: a hora do jogo; 12 dia, 20.5 tarde, 2 noite
// Troca entre os três, muda o tamanho, tela cheia (celular), tela de criar e volta, derruba a placa de vídeo, entra no mundo e
// volta para trocar. Depois de cada coisa, cada personagem tem de estar no mesmo lugar e na mesma câmera da chegada.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { iniciarGateway } from '../web/gateway-de-teste.mjs';
import { PROJETO, argumentos, fecharNavegador } from './comum.mjs';
import { PNG } from 'pngjs';

const { celular, url = 'http://localhost:8580/?ws=', fotos, parte, hora = '12' } = argumentos(process.argv.slice(2), ['celular']);
const quer = p => !parte || parte === p;
if (fotos) mkdirSync(fotos, { recursive: true });
const PORTA = 8591, DIFERENCA = Number(hora) < 6 ? 8 : 14;   // de noite tudo é mais escuro, e as diferenças menores
await iniciarGateway({ porta: PORTA, onde: { x: 45243, y: 47900, z: -3023 }, chars: [
  { name: 'Tester', race: 'Elf', classId: 25, sex: 0, level: 13, curHp: 460, maxHp: 460, curMp: 317, maxMp: 317 },
  { name: 'Nyla', race: 'Elf', classId: 25, sex: 1, level: 21, curHp: 600, maxHp: 600, curMp: 400, maxMp: 400 },
  { name: 'Agaze', race: 'Human', classId: 10, sex: 0, level: 80, curHp: 2713, maxHp: 2713, curMp: 1402, maxMp: 1402 },
] });
const puppeteer = (await import(pathToFileURL(createRequire(path.join(PROJETO, 'verificacao/package.json')).resolve('puppeteer-core')).href)).default;
const navegador = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  args: ['--mute-audio', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--disable-features=LocalNetworkAccessChecks'] });
const problemas = [];
const sair = async () => { await fecharNavegador(navegador); console.log(problemas.length ? `REPROVADA:\n  ${problemas.join('\n  ')}` : 'seleção: tudo passou'); process.exit(problemas.length ? 1 : 0); };
setTimeout(() => { problemas.push('passou do prazo'); sair(); }, url.includes('localhost') ? 100000 : 200000);
const dormir = ms => new Promise(r => setTimeout(r, ms));
const tela = celular ? { width: 800, height: 330, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { width: 1280, height: 720 };
const p = await navegador.newPage();
if (celular) await p.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0 Mobile Safari/537.36');
await p.setViewport(tela);
p.on('pageerror', e => problemas.push(`erro na página: ${e.message.slice(0, 160)}`));
const aparece = s => p.waitForFunction(q => document.querySelector(q)?.getClientRects().length, { timeout: 25000, polling: 50 }, s);

let numero = 0;
async function foto(nome) {
  const dados = Buffer.from(await p.screenshot());
  if (fotos) writeFileSync(path.join(fotos, `${String(numero++).padStart(2, '0')}-${nome}.png`), dados);
  return PNG.sync.read(dados);
}
/** Diferença média num pedaço da tela (frações); por padrão, o personagem e o chão dele. */
function diferenca(a, b, [x0, y0, x1, y1] = [.44, .12, .68, celular ? .74 : .88]) {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  let soma = 0, n = 0;
  for (let y = Math.round(a.height * y0); y < a.height * y1; y += 2) for (let x = Math.round(a.width * x0); x < a.width * x1; x += 2) {
    const i = (y * a.width + x) * 4; for (let c = 0; c < 3; c++) { soma += Math.abs(a.data[i + c] - b.data[i + c]); n++; }
  }
  return soma / n;
}
const escolher = async i => { const c = (await p.$$('.cs-card'))[i]; await (celular ? c.tap() : c.click()); await dormir(500); await pronto(); await dormir(800); };
// Pela internet o personagem e o mundo demoram: a foto só vale com o aviso de carregamento fora da tela.
const sumiu = s => p.waitForFunction(q => !document.querySelector(q)?.checkVisibility({ opacityProperty: true, visibilityProperty: true }), { timeout: 45000, polling: 100 }, s).catch(() => problemas.push(`${s} não terminou de carregar`));
const pronto = () => sumiu('#charsel-overlay .cs-loading');
const derrubar = async () => (await navegador.target().createCDPSession()).send('Browser.crashGpuProcess').catch(() => {});
const certos = [];
/** Cada personagem igual ao da chegada. */
async function conferir(quando, quais = [2, 1, 0]) {
  for (const i of quais) {
    await escolher(i); const d = diferenca(certos[i], await foto(`${quando}-${i}`));
    console.log(`${d < DIFERENCA ? 'ok   ' : 'FALHA'} ${quando}, personagem ${i + 1}: diferença ${d.toFixed(1)}`);
    if (d >= DIFERENCA) problemas.push(`${quando}: o personagem ${i + 1} não está como na chegada (${d.toFixed(1)})`);
  }
}

await p.goto(`${url}${encodeURIComponent(`ws://localhost:${PORTA}`)}&hour=${hora}`); await aparece('#login-btn');
await p.waitForFunction(() => globalThis.__entrada?.vista().cenas.length === 2, { timeout: 20000 });
await p.evaluate(() => { document.getElementById('login-account').value = 'prova'; document.getElementById('login-password').value = 'q7Zr-tamborim-Lx92vK'; });
while (!await p.evaluate(() => { if (document.querySelector('#server-enter-btn')?.getClientRects().length) return true; document.getElementById('login-btn').click(); return false; })) await dormir(150);
await dormir(600); await p.evaluate(() => document.getElementById('server-enter-btn').click()); await aparece('.cs-card'); await dormir(3500);
for (const i of [0, 1, 2]) { await escolher(i); certos[i] = await foto(`chegada-${i}`); }
// A régua tem de enxergar: dois personagens diferentes não podem passar por iguais.
if (diferenca(certos[0], certos[1]) < DIFERENCA) problemas.push(`a régua não separa os personagens (${diferenca(certos[0], certos[1]).toFixed(1)})`);

if (quer('tela')) {
  await conferir('troca');
  if (celular) {
    await (await p.$('.mobile-fullscreen-btn')).tap(); await dormir(400);
    if (!await p.evaluate(() => !!document.fullscreenElement)) problemas.push('a tela cheia não abriu');
    for (const height of [345, 372, 360]) { await p.setViewport({ ...tela, height }); await dormir(60); }
    await dormir(900); await foto('tela-cheia'); await escolher(1); await foto('tela-cheia-troca');
    await p.evaluate(() => document.exitFullscreen()); await p.setViewport(tela); await dormir(900); await conferir('saiu-da-tela-cheia');
  } else {
    for (const [width, height] of [[1600, 900], [1024, 640]]) { await p.setViewport({ width, height }); await dormir(700); await foto(`janela-${width}`); }
    await p.setViewport(tela); await dormir(700); await conferir('voltou-o-tamanho');
  }
  await p.evaluate(() => [...document.querySelectorAll('#charsel-overlay .cs-btn')].find(b => b.textContent === 'Criar').click()); await aparece('#charcreate-overlay'); await dormir(2500); await foto('criar');
  await p.evaluate(() => [...document.querySelectorAll('#charcreate-overlay button')].find(b => /voltar|cancelar/i.test(b.textContent)).click()); await aparece('#charsel-overlay .cs-card'); await dormir(2000); await conferir('voltou-de-criar', [2, 0]);
}
if (quer('queda')) {
  await derrubar(); await dormir(6000); await conferir('placa-caiu');
}
if (parte === 'carga') {
  // A placa cai com o mapa ainda chegando: era quando o motor entrava em pânico e a tela ficava vazia até recarregar.
  await p.evaluate(() => document.querySelector('.cs-start').click()); await dormir(Number(process.env.BRPC_QUEDA_MS || 1500)); await derrubar(); await dormir(5000); await sumiu('#loading'); await dormir(3000);
  const cores = new Set(), tela = await foto('caiu-carregando'); for (let i = 0; i < tela.data.length; i += 4 * 997) cores.add(`${tela.data[i] >> 3},${tela.data[i + 1] >> 3},${tela.data[i + 2] >> 3}`);
  console.log(`${cores.size > 60 ? 'ok   ' : 'FALHA'} mundo depois de cair carregando: ${cores.size} cores`); if (cores.size <= 60) problemas.push('o mundo não abriu depois de a placa cair no carregamento');
}
if (quer('volta')) {
  await p.evaluate(() => document.querySelector('.cs-start').click()); await p.waitForFunction(() => !document.getElementById('charsel-overlay'), { timeout: 20000 }); await sumiu('#loading'); await dormir(3000);
  // Dentro do mundo a placa também cai, e o jogo tem de voltar a desenhar o mesmo lugar.
  const antes = await foto('mundo'); await derrubar(); await dormir(7000); await sumiu('#loading'); await dormir(2000); const depois = await foto('mundo-depois-da-queda'), d = diferenca(antes, depois);
  // A roda de habilidades e o menu de cima, que são canvas 2D e perdem a escala na queda.
  if (celular) for (const [nome, x0, y0, x1, y1] of [['a roda', .76, .52, .92, .84], ['o menu', .63, .03, .83, .13]]) {
    const r = diferenca(antes, depois, [x0, y0, x1, y1]); console.log(`${r < 12 ? 'ok   ' : 'FALHA'} ${nome} depois da queda: diferença ${r.toFixed(1)}`); if (r >= 12) problemas.push(`${nome} não voltou depois da queda (${r.toFixed(1)})`);
  }
  console.log(`${d < 25 ? 'ok   ' : 'FALHA'} mundo depois da queda: diferença ${d.toFixed(1)}`); if (d >= 25) problemas.push(`o mundo não voltou depois da queda da placa (${d.toFixed(1)})`);
  // O mesmo que `returnToSelect` do cliente anterior faz ao trocar de personagem dentro do jogo.
  await p.evaluate(() => { const c = 'brpc.resume', r = JSON.parse(sessionStorage.getItem(c)); sessionStorage.setItem(c, JSON.stringify({ ...r, slot: 0, select: true })); });
  await p.reload(); await aparece('.cs-card'); await dormir(3500); await conferir('voltou-do-mundo');
}
sair();
