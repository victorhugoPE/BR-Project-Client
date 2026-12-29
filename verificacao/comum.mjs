// Caminhos e utilidades usados por mais de uma ferramenta.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const PROJETO = path.resolve(AQUI, '..');
export const SAIDA = path.join(PROJETO, 'saida');
export { DADOS } from './dados.mjs';

/** Roda um programa sem shell -> { codigo, texto }. Nunca rejeita. */
export function rodar(programa, args, { cwd, env = process.env } = {}) {
  return new Promise(resolve => {
    let texto = '';
    const filho = spawn(programa, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    filho.stdout.on('data', d => { texto += d; });
    filho.stderr.on('data', d => { texto += d; });
    filho.on('error', e => resolve({ codigo: 127, texto: `${programa}: ${e.message}` }));
    filho.on('close', codigo => resolve({ codigo: codigo ?? 1, texto }));
  });
}

/** `--nome valor` e `--opcao` -> { nome: 'valor', opcao: true, _: [soltos] } */
export function argumentos(lista, semValor = []) {
  const saida = { _: [] };
  for (let i = 0; i < lista.length; i++) {
    if (!lista[i].startsWith('--')) { saida._.push(lista[i]); continue; }
    const nome = lista[i].slice(2);
    saida[nome] = semValor.includes(nome) || i + 1 >= lista.length ? true : lista[++i];
  }
  return saida;
}

/** Fecha o navegador de teste (puppeteer) e apaga o perfil dele: cada um deixa uns 300 MB na pasta temporária. */
export async function fecharNavegador(navegador) {
  const processo = navegador.process(), perfil = processo.spawnargs.find(a => a.startsWith('--user-data-dir='))?.slice(16);
  if (processo.exitCode === null && processo.signalCode === null) {
    const saiu = new Promise(ok => { processo.once('exit', ok); setTimeout(ok, 3000); });
    processo.kill(); await saiu;
  }
  // Só o perfil descartável, criado pelo próprio puppeteer.
  if (perfil && path.basename(perfil).startsWith('puppeteer_dev_')) fs.rmSync(perfil, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}

/** O cargo nunca apaga o que ficou velho: passando do limite, a pasta de testes sai e a compilação de agora a refaz (dono, 26/12). */
export function apagarCompilacaoVelha(alvo, limiteGb = 8) {
  const pasta = path.join(alvo, 'debug');
  if (!fs.existsSync(path.join(alvo, 'CACHEDIR.TAG')) || !fs.existsSync(pasta)) return 0;
  const gb = Number(execFileSync('du', ['-sk', pasta], { encoding: 'utf8' }).split('\t')[0]) / 1024 / 1024;
  if (gb <= limiteGb) return 0;
  fs.rmSync(pasta, { recursive: true, force: true });
  return gb;
}
