#!/usr/bin/env node
// Compila, monta, passa pela barreira, abre o que foi montado (fumaça) e publica.
//
//   node publicar/publicar.mjs --local <pasta>                 publica numa pasta
//   node publicar/publicar.mjs --local <pasta> --voltar [id]   volta (não passa pela barreira)
//   node publicar/publicar.mjs --local <pasta> --listar
//   node publicar/publicar.mjs --remoto [--voltar [id] | --listar]
//        usa publicar/remoto.config.json (fora do git); sem --remoto nada sai desta máquina
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Falha, instalar, listarVersoes, voltar } from './destino.mjs';
import { montarTudo, PROJETO, resumo } from './montar.mjs';
import { comandos, lerConfig } from './remoto.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));

export function barreiraDoProjeto() {
  const r = spawnSync(process.execPath, [path.join(PROJETO, 'verificacao', 'barreira.mjs')], { cwd: PROJETO, stdio: 'inherit' });
  return r.status === 0;
}

export function fumacaDoArtefato(dir) {
  const fumaca = path.join(AQUI, 'fumaca.mjs');
  return spawnSync(process.execPath, [fumaca, dir], { cwd: PROJETO, stdio: 'inherit' }).status === 0;
}

export function lerArgumentos(args) {
  const r = { acao: 'publicar', local: null, remoto: false, id: undefined };
  for (let i = 0; i < args.length; i += 1) {
    const [a, prox] = [args[i], args[i + 1]];
    const valor = prox && !prox.startsWith('--') ? (i += 1, prox) : undefined;
    if (a === '--local' && valor) r.local = path.resolve(valor);
    else if (a === '--remoto' && !valor) r.remoto = true;
    else if (a === '--voltar') Object.assign(r, { acao: 'voltar', id: valor });
    else if (a === '--listar' && !valor) r.acao = 'listar';
    else throw new Falha(`argumento não entendido: ${a}`);
  }
  if (!!r.local === r.remoto) throw new Falha('diga o destino: --local <pasta> ou --remoto (um só)');
  return r;
}

/** Monta e só devolve a versão se a barreira abrir e o artefato montado passar na fumaça. */
export function preparar({ montarVersao = montarTudo, barreira = barreiraDoProjeto, fumaca = fumacaDoArtefato } = {}) {
  const r = montarVersao();
  if (!barreira()) throw new Falha('barreira fechada: nada foi publicado');
  if (!fumaca(r.dir)) throw new Falha('a fumaça reprovou o que seria enviado: nada foi publicado');
  return r;
}

export function principal(args, deps = {}) {
  const { executar = (cmd, a) => execFileSync(cmd, a, { stdio: 'inherit' }), configuracao = path.join(AQUI, 'remoto.config.json') } = deps;
  const o = lerArgumentos(args);
  if (o.remoto) {
    const config = lerConfig(configuracao);
    const release = o.acao === 'publicar' ? preparar(deps).dir : undefined;
    for (const [cmd, a] of comandos(config, o.acao, { release, id: o.id, aqui: AQUI })) executar(cmd, a);
    return 'feito no destino remoto';
  }
  if (o.acao === 'listar') return listarVersoes(o.local).join('\n') || 'nada publicado';
  if (o.acao === 'voltar') return `no ar: ${voltar(o.local, o.id).versao}`;
  const { dir } = preparar(deps);
  console.log(resumo(dir));
  const r = instalar(dir, o.local);
  return `no ar: ${r.versao} (antes: ${r.anterior ?? 'nada'}) em ${o.local}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(principal(process.argv.slice(2)));
  } catch (e) {
    console.error(e instanceof Falha ? e.message : e);
    process.exit(1);
  }
}
