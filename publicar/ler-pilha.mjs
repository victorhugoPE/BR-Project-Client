#!/usr/bin/env node
// Transforma a pilha de um jogador em nomes de funções e linhas dos nossos arquivos.
//
//   pbpaste | node publicar/ler-pilha.mjs [--versao <id>] [--releases <pasta>]
//
// --versao só é preciso quando a pilha não cita nenhum arquivo com hash (wasm://wasm/...).
import fs from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RELEASES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'saida', 'releases');
const ARQUIVO = /[^\s()]*?\/?\b(a\/[\w./-]+?\.[0-9a-f]{16}\.(?:m?js|css|wasm|bin))/g;
// o pacote das janelas (juntar.mjs): o endereço diz a versão, e o mapa guardado diz a origem
const PACOTE = /[^\s()]*?\ba\/([0-9a-f]{16})\/(js\/main\.js):(\d+):(\d+)/g;
const WASM = /[^\s()]*(?::|\/)wasm-function\[(\d+)\]:(0x[0-9a-f]+)/g;

function doPacote(release, rel, linha, coluna) {
  try {
    const mapa = new SourceMap(JSON.parse(fs.readFileSync(path.join(release.dir, 'privado', 'mapas', `${rel}.map`), 'utf8')));
    const e = mapa.findEntry(linha - 1, coluna - 1);
    if (!e.originalSource) return null;
    return `${path.posix.join(path.posix.dirname(rel), e.originalSource)}:${e.originalLine + 1}:${e.originalColumn + 1}`;
  } catch {
    return null;
  }
}

function carregar(pasta, versao) {
  const ids = versao ? [versao] : fs.existsSync(pasta) ? fs.readdirSync(pasta) : [];
  return ids.flatMap(id => {
    const dir = path.join(pasta, id);
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifesto.json'), 'utf8'));
      return [{ ...m, dir, nomes: new Map(m.arquivos.map(a => [a.saida, a.origem])) }];
    } catch {
      return [];
    }
  });
}

export function ler(texto, { releases = RELEASES, versao } = {}) {
  const todas = carregar(releases, versao);
  const citados = [...texto.matchAll(ARQUIVO)].map(m => m[1]);
  // o wasm identifica a versão melhor que um .js que não mudou entre várias
  const chaves = [...citados.filter(c => c.endsWith('.wasm')), ...citados];
  const doEndereco = /\ba\/([0-9a-f]{16})\//.exec(texto)?.[1];
  const release = versao ? todas[0]
    : todas.find(r => r.versao === doEndereco)
      ?? todas.find(r => chaves.length && r.nomes.has(chaves[0]) && citados.every(c => r.nomes.has(c)));
  const funcoes = release ? JSON.parse(fs.readFileSync(path.join(release.dir, 'privado', 'funcoes.json'), 'utf8')) : {};
  const saida = texto
    .replace(PACOTE, (tudo, _id, rel, linha, coluna) => (release && doPacote(release, rel, +linha, +coluna)) || tudo)
    .replace(WASM, (tudo, n, pos) => (funcoes[n] ? `${funcoes[n]} [wasm-function[${n}]:${pos}]` : tudo))
    .replace(ARQUIVO, (tudo, nome) => (release?.nomes.get(nome) ?? tudo));
  const aviso = release ? `versão ${release.versao} (commit ${release.commit ?? '?'})`
    : 'versão não encontrada: passe --versao <id> (está no <meta name="brpc-versao"> da página)';
  return `${aviso}\n${saida}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const opcao = nome => {
    const i = process.argv.indexOf(nome);
    return i < 0 ? undefined : process.argv[i + 1];
  };
  console.log(ler(fs.readFileSync(0, 'utf8'), { releases: opcao('--releases') && path.resolve(opcao('--releases')), versao: opcao('--versao') }));
}
