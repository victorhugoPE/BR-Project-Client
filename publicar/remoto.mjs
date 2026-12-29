// Destino remoto: só monta os comandos (scp e ssh); quem executa é o publicar.mjs,
// e apenas com --remoto. Lá roda o mesmo destino.mjs daqui.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Falha } from './destino.mjs';

// Sem aspas, espaços nem metacaracteres: o texto vai parar num shell do outro lado, e o scp
// (SFTP desde o OpenSSH 9) leva o caminho ao pé da letra, sem aspas.
const HOST = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/;
const PASTA = /^[A-Za-z0-9._:\\/-]+$/;

export function lerConfig(arquivo) {
  if (!fs.existsSync(arquivo)) throw new Falha(`falta ${arquivo} (veja remoto.config.exemplo.json)`);
  let noGit = true;
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', path.basename(arquivo)], { cwd: path.dirname(arquivo), stdio: 'ignore' });
  } catch {
    noGit = false;
  }
  if (noGit) throw new Falha(`${arquivo} está no git: tire antes de publicar`);
  return validar(JSON.parse(fs.readFileSync(arquivo, 'utf8')));
}

export function validar({ host, pasta, temporaria } = {}) {
  if (!HOST.test(host ?? '')) throw new Falha('config: "host" deve ser usuario@maquina');
  for (const [nome, valor] of [['pasta', pasta], ['temporaria', temporaria]]) {
    if (!PASTA.test(valor ?? '') || valor.includes('..')) throw new Falha(`config: "${nome}" inválida`);
  }
  return { host, pasta, temporaria };
}

/** `acao`: instalar (precisa de `release`), voltar (`id` opcional) ou listar. */
export function comandos(config, acao, { release, id, aqui }) {
  const { host, pasta, temporaria } = validar(config);
  const la = `${temporaria.replaceAll('\\', '/').replace(/\/+$/, '')}/brpc-publicar`;
  const ssh = (...args) => ['ssh', ['-o', 'BatchMode=yes', host, ...args]];
  const scp = (...origens) => ['scp', ['-o', 'BatchMode=yes', '-r', '-q', ...origens, `${host}:${la}/`]];
  const node = (...args) => ssh('node', `"${la}/destino.mjs"`, ...args);
  const preparar = [
    ssh('node', '-e', `"require('fs').mkdirSync('${la}/release',{recursive:true})"`),
    scp(path.join(aqui, 'destino.mjs'), path.join(aqui, 'pacote.mjs')),
  ];
  if (acao === 'listar') return [...preparar, node('listar', `"${pasta}"`)];
  if (acao === 'voltar') {
    if (id && !/^[0-9a-f]{16}$/.test(id)) throw new Falha(`id inválido: ${id}`);
    return [...preparar, node('voltar', `"${pasta}"`, ...(id ? [id] : []))];
  }
  const nome = path.basename(release);
  // Um pacote só: arquivo por arquivo, são quase mil idas e voltas até o servidor (7 minutos).
  const tgz = `${release}.tgz`;
  return [
    ...preparar,
    // privado/ (nomes e fontes) fica só nesta máquina
    ['tar', ['-czf', tgz, '--no-xattrs', '-C', release, 'publico', 'manifesto.json']],
    scp(tgz),
    ssh('node', '-e', `"require('fs').mkdirSync('${la}/release/${nome}',{recursive:true})"`),
    ssh('tar', '-xzf', `"${la}/${nome}.tgz"`, '-C', `"${la}/release/${nome}"`),
    ssh('node', '-e', `"require('fs').rmSync('${la}/${nome}.tgz')"`),
    node('instalar', `"${la}/release/${nome}"`, `"${pasta}"`),
  ];
}
