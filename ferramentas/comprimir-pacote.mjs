// Comprime sem perda os chunks e as texturas soltas do jogo: fatias zstd de 256 KB, depois AES-256-GCM com a chave do pacote.
//   node ferramentas/comprimir-pacote.mjs <bc7|astc> [--saida saida/pacote] [--vagas 4]
// Só lê os originais. Cada arquivo gravado é relido do disco, aberto e comparado com o original, byte por byte; diferença para tudo.
// Quem abre é `crates/arquivos/src/pacote/camada.rs`; vai para `rs/dados/pacote` no servidor.
import { createCipheriv, createDecipheriv, createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { constants as K, zstdCompressSync, zstdDecompressSync } from 'node:zlib';

const DADOS = process.env.DADOS_DO_JOGO || new URL('../dados-do-jogo', import.meta.url).pathname;
const FATIA = 256 * 1024;
const GANHO_MINIMO = 16 * 1024;   // arquivo solto que encolhe menos fica como está: só engordaria o índice
const NOME = 16;   // letras do SHA-256 no índice; quem garante o conteúdo é o AES-GCM
const CENAS = `${DADOS}/assets/world`, PERSONAGENS = `${DADOS}/editor/characters`;
// O pacote tem de ser o que está no servidor: PACOTE_ASTC ou PACOTE_BC7 aponta outra pasta. Confira o `kid` com `/ktx2-pkg/<perfil>/manifest.json`.
const pacoteDe = perfil => process.env[`PACOTE_${perfil.toUpperCase()}`] ?? `${DADOS}/assets/rebuild/full/ktx2-runtime-chunks-scene-v10-${perfil}`;
const hash = d => createHash('sha256').update(d).digest('hex');

export function comprimir(claro, nivel = 19) {
  const v = [];
  for (let i = 0; i < claro.length; i += FATIA) v.push(zstdCompressSync(claro.subarray(i, i + FATIA), { params: { [K.ZSTD_c_compressionLevel]: nivel } }));
  return Buffer.concat(v);
}

/** O IV sai do conteúdo: o mesmo arquivo dá sempre o mesmo resultado, e conteúdos diferentes nunca repetem IV. */
export function cifrar(chave, original, zstd) {
  const iv = createHmac('sha256', chave).update(`elbera-z1-iv:${hash(zstd)}:${original}`).digest().subarray(0, 12);
  const c = createCipheriv('aes-256-gcm', chave, iv);
  c.setAAD(Buffer.from(`elbera-z1:${original}`));
  return Buffer.concat([iv, c.update(zstd), c.final(), c.getAuthTag()]);
}

export function abrir(chave, original, dados) {
  const d = createDecipheriv('aes-256-gcm', chave, dados.subarray(0, 12));
  d.setAAD(Buffer.from(`elbera-z1:${original}`));
  d.setAuthTag(dados.subarray(-16));
  return zstdDecompressSync(Buffer.concat([d.update(dados.subarray(12, -16)), d.final()]));
}

function lerChunk(raiz, m, chave, c) {
  const cifrado = fs.readFileSync(`${raiz}/chunks/${c.file}`);
  if (hash(cifrado) !== c.sha256) throw new Error(`original estragado: ${c.file}`);
  const d = createDecipheriv('aes-256-gcm', chave, cifrado.subarray(0, 12));
  d.setAAD(Buffer.from(`elbera-chunk:${m.package_id}:${c.index}`));
  d.setAuthTag(cifrado.subarray(-16));
  const claro = Buffer.concat([d.update(cifrado.subarray(12, -16)), d.final()]);
  if (hash(claro) !== c.raw_sha256) throw new Error(`conteúdo diferente do manifesto: ${c.file}`);
  return claro;
}

function soltos(perfil, geodata) {
  const v = [];
  const andar = (pasta, url, serve) => {
    for (const e of fs.readdirSync(pasta, { withFileTypes: true })) {
      if (e.isDirectory()) andar(`${pasta}/${e.name}`, `${url}/${e.name}`, serve);
      else if (serve(e.name)) v.push([`${url}/${e.name}`, `${pasta}/${e.name}`]);
    }
  };
  andar(CENAS, '/scenes', n => n.endsWith(`.${perfil}.ktx2`));
  andar(PERSONAGENS, '/characters', n => n.endsWith('.bin'));
  if (fs.existsSync(geodata)) andar(geodata, '/rs/dados/geodata', n => n === 'bspfloor.bin');
  return v;
}

function trabalhar({ perfil, destino, tarefas }) {
  const raiz = pacoteDe(perfil), m = JSON.parse(fs.readFileSync(`${raiz}/manifest.json`)), chave = Buffer.from(JSON.parse(fs.readFileSync(`${raiz}/key.json`)).k, 'base64');
  for (const [tipo, nome, onde] of tarefas) {
    const claro = tipo === 'chunk' ? lerChunk(raiz, m, chave, onde) : fs.readFileSync(onde);
    const original = hash(claro).slice(0, NOME), dados = cifrar(chave, original, comprimir(claro));
    if (tipo === 'solto' && claro.length - dados.length < GANHO_MINIMO) { parentPort.postMessage({ tipo, nome, fica: true, claro: claro.length }); continue; }
    const novo = hash(dados).slice(0, NOME), arquivo = `${destino}/${novo}.bin`;
    fs.writeFileSync(arquivo, dados);
    if (!abrir(chave, original, fs.readFileSync(arquivo)).equals(claro)) throw new Error(`NÃO É IDÊNTICO: ${nome}`);
    parentPort.postMessage({ tipo, nome, item: [novo, dados.length, claro.length, original] });
  }
}

async function principal() {
  const args = process.argv.slice(2), valor = (n, p) => (args.includes(n) ? args[args.indexOf(n) + 1] : p), perfil = args[0];
  if (!['bc7', 'astc'].includes(perfil)) throw new Error('perfil: bc7 ou astc');
  const saida = path.resolve(valor('--saida', 'saida/pacote')), vagas = Number(valor('--vagas', 4)), destino = `${saida}/${perfil}`;
  const raiz = pacoteDe(perfil), m = JSON.parse(fs.readFileSync(`${raiz}/manifest.json`)), { kid } = JSON.parse(fs.readFileSync(`${raiz}/key.json`));
  fs.mkdirSync(destino, { recursive: true });
  const tarefas = [...m.chunks.map(c => ['chunk', c.sha256.slice(0, NOME), c]), ...soltos(perfil, path.resolve('saida/geodata')).map(([u, f]) => ['solto', u, f])];
  const nuvem = fs.existsSync(`${saida}/${perfil}.json`) ? JSON.parse(fs.readFileSync(`${saida}/${perfil}.json`)).nuvem : undefined;   // ferramentas/nuvem.ps1
  const indice = { versao: 1, kid, ...(nuvem && { nuvem }), chunks: {}, arquivos: {} }, conta = { chunk: [0, 0, 0], solto: [0, 0, 0], fica: 0 };
  const lotes = Array.from({ length: vagas }, (_, v) => tarefas.filter((_, i) => i % vagas === v));
  await Promise.all(lotes.map(l => new Promise((bom, ruim) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { perfil, destino, tarefas: l } });
    w.on('message', r => {
      if (r.fica) { conta.fica += 1; return; }
      (r.tipo === 'chunk' ? indice.chunks : indice.arquivos)[r.nome] = r.item;
      const c = conta[r.tipo]; c[0] += 1; c[1] += r.item[2]; c[2] += r.item[1];
    });
    w.on('error', ruim); w.on('exit', n => (n ? ruim(new Error(`saiu com ${n}`)) : bom()));
  })));
  const ordenar = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(`${saida}/${perfil}.json`, JSON.stringify({ ...indice, chunks: ordenar(indice.chunks), arquivos: ordenar(indice.arquivos) }));
  const usados = new Set([...Object.values(indice.chunks), ...Object.values(indice.arquivos)].map(i => `${i[0]}.bin`));
  const sobra = fs.readdirSync(destino).filter(f => !usados.has(f)); for (const f of sobra) fs.rmSync(`${destino}/${f}`);
  const mb = n => (n / 1e6).toFixed(0);
  for (const t of ['chunk', 'solto']) console.log(`${perfil} ${t}: ${conta[t][0]} arquivos idênticos, ${mb(conta[t][1])} -> ${mb(conta[t][2])} MB (${(100 * conta[t][2] / conta[t][1]).toFixed(0)}%)`);
  console.log(`${perfil}: ${conta.fica} soltos ficam como estão; ${usados.size} arquivos no disco`);
}

if (isMainThread) { if (process.argv[1] === new URL(import.meta.url).pathname) await principal(); } else trabalhar(workerData);
