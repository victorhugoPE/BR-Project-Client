#!/usr/bin/env node
// A pasta que o servidor entrega (a raiz web do cliente anterior + /rs). Só depende do Node:
// o mesmo arquivo roda aqui e, no destino remoto, lá.
//
//   index.html        o ponteiro: trocá-lo (uma renomeação) é a publicação inteira
//   a/...             arquivos com hash no nome, nunca mudam
//   versoes/<id>.*    o que cada versão usa, para voltar e para limpar
//
//   node destino.mjs instalar <release> <pasta> | voltar <pasta> [id] | listar <pasta>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sha } from './pacote.mjs';

export const MANTER = 5;
export const MANTER_HORAS = 48;   // abas abertas há pouco ainda pedem os arquivos da versão delas
const ID = /^[0-9a-f]{16}$/;
// O prefixo pode ser o de outra instalação: a página que já está no ar também conta.
const META = /<meta name="[a-z]+-(versao|anterior)" content="([0-9a-f]*)">/g;

export class Falha extends Error {}

const ler = arquivo => { try { return fs.readFileSync(arquivo); } catch { return null; } };
const json = (arquivo, padrao) => JSON.parse(ler(arquivo)?.toString() ?? padrao);

/** Escreve ao lado e renomeia: quem lê vê o arquivo antigo ou o novo, nunca metade. */
function trocar(arquivo, corpo) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const tmp = `${arquivo}.tmp-${process.pid}`;
  const f = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(f, corpo);
    fs.fsyncSync(f);
  } finally {
    fs.closeSync(f);
  }
  renomear(tmp, arquivo);
}

/** No Windows a renomeação falha enquanto o servidor está lendo o destino: tenta de novo por até 2 s. */
function renomear(de, para) {
  for (let vez = 1; ; vez += 1) {
    try {
      return fs.renameSync(de, para);
    } catch (e) {
      if (vez >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

const vivo = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function comTrava(pasta, fn) {
  fs.mkdirSync(pasta, { recursive: true });
  const trava = path.join(pasta, '.trava');
  const tomar = () => fs.writeFileSync(trava, String(process.pid), { flag: 'wx' });
  try {
    tomar();
  } catch (e) {
    const dono = Number(ler(trava));
    if (e.code !== 'EEXIST' || (dono && vivo(dono))) throw new Falha(`outra publicação está em andamento (${trava})`);
    fs.rmSync(trava, { force: true });   // o dono morreu no meio
    tomar();
  }
  try { return fn(); } finally { fs.rmSync(trava, { force: true }); }
}

export function noAr(pasta) {
  const html = ler(path.join(pasta, 'index.html'))?.toString() ?? '';
  const metas = Object.fromEntries([...html.matchAll(META)].map(m => [m[1], m[2]]));
  return { atual: metas.versao || null, anterior: metas.anterior || null };
}

const comAnterior = (html, anterior) =>
  html.replace(/(<meta name="[a-z]+-anterior" content=")[0-9a-f]*(">)/, `$1${anterior ?? ''}$2`);

function conferir(pasta, arquivos) {
  for (const a of arquivos) {
    const corpo = ler(path.join(pasta, a.saida));
    if (!corpo || sha(corpo) !== a.sha256) throw new Falha(`${a.saida} falta ou está diferente em ${pasta}`);
  }
}

/** Copia o que falta. Nada que já está no ar é sobrescrito. */
function enviar(release, pasta, arquivos, aoCopiar) {
  for (const a of arquivos) {
    const origem = path.join(release, 'publico', a.saida);
    const destino = path.join(pasta, a.saida);
    const atual = ler(destino);
    const corpo = fs.readFileSync(origem);
    if (sha(corpo) !== a.sha256) throw new Falha(`${origem} não confere com o manifesto: monte de novo`);
    if (atual && sha(atual) !== a.sha256) throw new Falha(`${destino} existe com outro conteúdo`);
    if (!atual) trocar(destino, corpo);
    for (const fim of ['br', 'gz']) {
      const comprimido = ler(`${origem}.${fim}`);
      if (comprimido && ler(`${destino}.${fim}`)?.length !== comprimido.length) trocar(`${destino}.${fim}`, comprimido);
    }
    aoCopiar?.(a.saida);
  }
}

function versoes(pasta) {
  let nomes = [];
  try { nomes = fs.readdirSync(path.join(pasta, 'versoes')); } catch { return []; }
  return nomes.filter(n => n.endsWith('.json')).map(n => json(path.join(pasta, 'versoes', n), '{}'))
    .filter(v => ID.test(v.versao)).sort((a, b) => b.publicadoEm - a.publicadoEm);
}

export function manter(lista, { atual, anterior }, agora) {
  return lista.filter((v, i) => i < MANTER || v.versao === atual || v.versao === anterior
    || agora - (v.substituidaEm ?? v.publicadoEm) < MANTER_HORAS * 3600_000);
}

/** Anota em `versoes/<id>.json` quando ela saiu do ar; `undefined` apaga a marca (voltou). */
function marcar(pasta, id, substituidaEm) {
  const arquivo = path.join(pasta, 'versoes', `${id}.json`);
  const v = id && json(arquivo, 'null');
  if (v) trocar(arquivo, JSON.stringify({ ...v, substituidaEm }));
}

function* arvore(pasta) {
  let itens = [];
  try { itens = fs.readdirSync(pasta, { withFileTypes: true }); } catch { return; }
  for (const e of itens) {
    const caminho = path.join(pasta, e.name);
    if (e.isDirectory()) yield* arvore(caminho);
    else yield caminho;
  }
}

function limpar(pasta, agora) {
  const todas = versoes(pasta);
  const ficam = manter(todas, noAr(pasta), agora);
  const usados = new Set(ficam.flatMap(v => v.arquivos.map(a => path.join(pasta, a.saida))));
  for (const arquivo of arvore(path.join(pasta, 'a'))) {
    if (!usados.has(arquivo.replace(/\.(br|gz)$/, ''))) fs.rmSync(arquivo);
  }
  for (const v of todas.filter(v => !ficam.includes(v))) {
    for (const fim of ['json', 'html']) fs.rmSync(path.join(pasta, 'versoes', `${v.versao}.${fim}`), { force: true });
  }
  for (const arquivo of fs.readdirSync(pasta)) {   // sobra de uma publicação morta no meio
    if (/\.tmp-\d+$/.test(arquivo)) fs.rmSync(path.join(pasta, arquivo), { force: true });
  }
}

export function instalar(release, pasta, { aoCopiar, agora = Date.now() } = {}) {
  const manifesto = json(path.join(release, 'manifesto.json'), 'null');
  if (!manifesto || !ID.test(manifesto.versao)) throw new Falha(`${release} não é uma versão montada`);
  const { versao, arquivos } = manifesto;
  const html = fs.readFileSync(path.join(release, 'publico', 'index.html'), 'utf8');
  // numa pasta errada (a raiz do cliente anterior) trocar o index.html derrubaria o jogo no ar, sem volta
  if (fs.existsSync(path.join(pasta, 'index.html')) && !fs.existsSync(path.join(pasta, 'versoes'))) {
    throw new Falha(`${pasta} já tem um index.html e não é uma pasta desta ferramenta (falta versoes/): nada foi feito`);
  }
  return comTrava(pasta, () => {
    enviar(release, pasta, arquivos, aoCopiar);
    conferir(pasta, arquivos);
    trocar(path.join(pasta, 'versoes', `${versao}.html`), html);
    trocar(path.join(pasta, 'versoes', `${versao}.json`), JSON.stringify(
      { versao, publicadoEm: agora, arquivos: arquivos.map(a => ({ saida: a.saida, sha256: a.sha256 })) }));
    const { atual, anterior } = noAr(pasta);
    trocar(path.join(pasta, 'index.html'), comAnterior(html, atual === versao ? anterior : atual));
    if (atual !== versao) marcar(pasta, atual, agora);
    limpar(pasta, agora);
    return { versao, anterior: atual };
  });
}

/** Sem `id`, volta para a anterior, uma vez só: a segunda volta não pode republicar o defeito. */
export function voltar(pasta, id, { agora = Date.now() } = {}) {
  return comTrava(pasta, () => {
    const { atual, anterior } = noAr(pasta);
    const alvo = id ?? anterior;
    if (!alvo) throw new Falha('não há versão anterior; diga o id (veja --listar)');
    if (!ID.test(alvo) || alvo === atual) throw new Falha(`não dá para voltar para "${alvo}"`);
    const manifesto = json(path.join(pasta, 'versoes', `${alvo}.json`), 'null');
    const html = ler(path.join(pasta, 'versoes', `${alvo}.html`))?.toString();
    if (!manifesto || !html) throw new Falha(`a versão ${alvo} não está no destino`);
    conferir(pasta, manifesto.arquivos);
    trocar(path.join(pasta, 'index.html'), comAnterior(html, null));
    marcar(pasta, alvo, undefined);
    marcar(pasta, atual, agora);
    return { versao: alvo, anterior: atual };
  });
}

export function listarVersoes(pasta) {
  const { atual, anterior } = noAr(pasta);
  return versoes(pasta).map(v => `${v.versao}  ${new Date(v.publicadoEm).toISOString()}`
    + (v.versao === atual ? '  <- no ar' : v.versao === anterior ? '  (anterior)' : ''));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [acao, um, dois] = process.argv.slice(2);
  try {
    if (acao === 'instalar') console.log(JSON.stringify(instalar(um, dois)));
    else if (acao === 'voltar') console.log(JSON.stringify(voltar(um, dois)));
    else if (acao === 'listar') console.log(listarVersoes(um).join('\n'));
    else throw new Falha('uso: destino.mjs instalar <release> <pasta> | voltar <pasta> [id] | listar <pasta>');
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
