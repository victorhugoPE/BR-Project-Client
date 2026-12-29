#!/usr/bin/env node
// Mede uma página no Android ligado no cabo (ou num Chrome do Mac com --desktop).
//   node verificacao/celular.mjs [endereço] [--segundos 60] [--aquecer 10] [--nome "teste"] [--saida x.json] [--desktop]
// O endereço padrão é http://localhost:8500/ (o `adb reverse` leva o celular até o Mac).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { SAIDA, argumentos, rodar } from './comum.mjs';
import { conectar } from './cdp.mjs';
import { preparar, contagem } from './pagina-medida.mjs';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORTA_DEVTOOLS = 8519;
const dormir = ms => new Promise(r => setTimeout(r, ms));

export function resumo(valores) {
  const v = valores.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = p => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  return { n: v.length, media: v.reduce((a, b) => a + b, 0) / v.length, p10: q(0.1), mediana: q(0.5), p95: q(0.95), p99: q(0.99), max: v.at(-1) };
}

async function adb(...args) {
  const r = await rodar('adb', args);
  if (r.codigo !== 0) throw new Error(`adb ${args.join(' ')}: ${r.texto.trim()}`);
  return r.texto;
}

export async function temperatura() {
  const texto = await adb('shell', 'dumpsys thermalservice | grep -m1 "Thermal Status"; dumpsys battery | grep temperature');
  const nivel = texto.match(/Status: (\d+)/), bateria = texto.match(/temperature: (\d+)/);
  return { nivelTermico: nivel ? Number(nivel[1]) : null, bateriaC: bateria ? Number(bateria[1]) / 10 : null };
}

async function abas(porta) {
  return (await (await fetch(`http://127.0.0.1:${porta}/json/list`)).json()).filter(t => t.type === 'page');
}

async function esperar(fn, o_que, ms = 20000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await dormir(300);
  }
  throw new Error(`${o_que} não apareceu`);
}

/** Abre um Chrome próprio, sem janela e mudo -> aba, e como fechar. */
async function abrirDesktop(porta) {
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'medida-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--mute-audio', `--remote-debugging-port=${porta}`,
    `--user-data-dir=${perfil}`, '--no-first-run', '--window-size=915,412', 'about:blank'], { stdio: 'ignore' });
  const fechar = async () => {
    if (chrome.exitCode === null) {
      const saiu = new Promise(ok => chrome.once('exit', ok));
      chrome.kill();
      await saiu;
    }
    fs.rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const aba = await esperar(async () => (await abas(porta))[0], 'o Chrome do Mac');
    return { aba, fechar };
  } catch (e) {
    await fechar();
    throw e;
  }
}

/** Liga o cabo (forward para o DevTools, reverse para o endereço local) e abre uma aba nova. */
async function abrirCelular(porta, url) {
  const ligados = (await adb('devices')).split('\n').slice(1).filter(l => /\tdevice$/.test(l));
  if (ligados.length !== 1) throw new Error(`preciso de um celular no cabo com depuração USB (achei ${ligados.length}); ou use --desktop`);
  const u = new URL(url);
  const local = ['localhost', '127.0.0.1'].includes(u.hostname) ? `tcp:${u.port || 80}` : null;
  const desfazer = [];
  const fechar = async () => { for (const f of desfazer.reverse()) await f().catch(e => console.error(e.message)); };
  try {
    if (local) { await adb('reverse', local, local); desfazer.push(() => adb('reverse', '--remove', local)); }
    await adb('forward', `tcp:${porta}`, 'localabstract:chrome_devtools_remote');
    desfazer.push(() => adb('forward', '--remove', `tcp:${porta}`));
    const marca = `medida-${Date.now()}`;
    const inicio = new URL(url);
    inicio.searchParams.set('medida', marca);
    await adb('shell', `am start -a android.intent.action.VIEW -d '${inicio.href.replaceAll("'", '%27')}' com.android.chrome`);
    const aba = await esperar(async () => (await abas(porta)).find(t => t.url.includes(marca)), 'a aba no celular');
    desfazer.push(() => fetch(`http://127.0.0.1:${porta}/json/close/${aba.id}`));
    const aparelho = (await adb('shell', 'getprop ro.product.model')).trim();
    return { aba, fechar, aparelho };
  } catch (e) {
    await fechar();
    throw e;
  }
}

export async function medir({ url = 'http://localhost:8500/', segundos = 60, aquecer = 10, nome = 'medida', desktop = false, porta = PORTA_DEVTOOLS } = {}) {
  const alvo = desktop ? await abrirDesktop(porta) : await abrirCelular(porta, url);
  let pagina;
  try {
    pagina = await conectar(alvo.aba.webSocketDebuggerUrl);
    const erros = [];
    pagina.ouvir(({ method, params, sessionId }) => {
      if (method === 'Runtime.exceptionThrown') erros.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') erros.push(params.args.map(a => a.value ?? a.description).join(' '));
      if (method === 'Log.entryAdded' && params.entry.level === 'error') erros.push(`${params.entry.text} ${params.entry.url ?? ''}`.trim());
      if (method === 'Target.attachedToTarget' && !sessionId) pagina.mandar('Runtime.enable', {}, params.sessionId).catch(() => {});
    });
    await pagina.mandar('Page.enable');
    await pagina.mandar('Runtime.enable');
    await pagina.mandar('Log.enable');
    await pagina.mandar('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await pagina.mandar('Page.addScriptToEvaluateOnNewDocument', { source: `(${preparar})()` });
    await pagina.mandar('Page.navigate', { url });
    await esperar(() => pagina.avaliar('!!window.__medida && document.readyState === "complete"'), 'a página', 60000);
    await pagina.mandar('Page.bringToFront');
    await dormir(aquecer * 1000);
    await pagina.avaliar(`(${contagem})(${JSON.stringify({ segundos, nome })}); __medida.quadros.length = 0; __medida.motor.length = 0;`);

    const temperaturas = [];
    const fim = Date.now() + segundos * 1000;
    while (Date.now() < fim) {
      if (!desktop) temperaturas.push({ s: Math.round(segundos - (fim - Date.now()) / 1000), ...await temperatura() });
      await dormir(Math.min(5000, Math.max(0, fim - Date.now())));
    }
    const m = await pagina.avaliar('({ ...__medida, visivel: document.visibilityState, gpu: !!navigator.gpu, seguro: isSecureContext, navegador: navigator.userAgent })');
    const somaMs = m.quadros.reduce((a, b) => a + b, 0);
    return {
      nome, url, alvo: desktop ? 'chrome-do-mac' : alvo.aparelho, quando: new Date().toISOString(), segundos,
      navegador: m.navegador, webgpu: m.gpu, contextoSeguro: m.seguro, visivel: m.visivel, placa: m.placa,
      pagina: { fps: somaMs ? 1000 * m.quadros.length / somaMs : 0, quadroMs: resumo(m.quadros) },
      motor: m.motor.length ? { fps: resumo(m.motor.map(q => q.fps)), msCpu: resumo(m.motor.map(q => q.ms_cpu)), msGpu: resumo(m.motor.map(q => q.ms_gpu)) } : null,
      temperaturas, erros: [...new Set([...erros, ...m.erros])],
    };
  } finally {
    pagina?.fechar();
    await alvo.fechar();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const a = argumentos(process.argv.slice(2), ['desktop']);
  try {
    const r = await medir({ url: a._[0], segundos: Number(a.segundos ?? 60), aquecer: Number(a.aquecer ?? 10),
      nome: a.nome, desktop: !!a.desktop });
    const saida = a.saida ?? path.join(SAIDA, `medida-${Date.now()}.json`);
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, `${JSON.stringify(r, null, 2)}\n`);
    const n = v => (v == null ? '-' : v.toFixed(1));
    console.log(`${r.alvo}: página ${n(r.pagina.fps)} fps, quadro p95 ${n(r.pagina.quadroMs?.p95)} ms`);
    if (r.motor) console.log(`motor: ${n(r.motor.fps?.mediana)} fps, processador ${n(r.motor.msCpu?.mediana)} ms, placa ${n(r.motor.msGpu?.mediana)} ms`);
    if (r.temperaturas.length) console.log(`bateria ${n(r.temperaturas[0].bateriaC)} -> ${n(r.temperaturas.at(-1).bateriaC)} graus`);
    console.log(`${r.erros.length} erro(s)${r.erros.length ? `:\n${r.erros.slice(0, 10).join('\n')}` : ''}\n${saida}`);
  } catch (e) {
    console.error(`erro: ${e.message}`);
    process.exit(1);
  }
}
