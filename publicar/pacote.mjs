// Partes puras da montagem: nomes com hash, referências entre arquivos e as seções do wasm.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

export const sha = corpo => createHash('sha256').update(corpo).digest('hex');
const curto = corpo => sha(corpo).slice(0, 16);

// import/export from, import(), new URL(), url() do CSS e src/href do HTML.
const REFERENCIA = /(\bfrom\s*["']|\bimport\s*\(?\s*["']|\bnew URL\(\s*["']|\burl\(\s*["']?|\b(?:src|href)=["'])([^"'()\s?#]+)/g;
const TEXTO = /\.(?:js|mjs|css|html)$/;

function alvo(de, spec, arquivos) {
  if (/^(?:[a-z]+:|\/|#)/i.test(spec)) return null;   // http:, data:, caminho do servidor de arquivos
  const caminho = posix.normalize(posix.join(posix.dirname(de), spec));
  return arquivos.has(caminho) ? caminho : null;
}

function referencias(de, corpo, arquivos) {
  if (!TEXTO.test(de)) return [];
  return [...corpo.toString('utf8').matchAll(REFERENCIA)].map(m => alvo(de, m[2], arquivos)).filter(Boolean);
}

function alcance(inicio, grafo) {
  const vistos = new Set([inicio]);
  for (const atual of vistos) for (const prox of grafo.get(atual)) vistos.add(prox);
  return [...vistos].sort();
}

function reescrever(de, saidaDe, corpo, arquivos, nomes) {
  if (!TEXTO.test(de)) return corpo;
  return Buffer.from(corpo.toString('utf8').replace(REFERENCIA, (tudo, antes, spec) => {
    const destino = alvo(de, spec, arquivos);
    if (!destino) return tudo;
    const rel = posix.relative(posix.dirname(saidaDe), nomes.get(destino));
    return antes + (rel.startsWith('.') ? rel : `./${rel}`);
  }));
}

/**
 * Dá a cada arquivo um nome com o hash do próprio conteúdo e de tudo que ele alcança
 * (assim ciclos entre módulos não atrapalham) e reescreve as referências.
 * `arquivos`: Map caminho -> Buffer; `html`: a página, que carrega os demais.
 */
export function empacotar(arquivos, html) {
  const grafo = new Map([...arquivos].map(([c, corpo]) => [c, referencias(c, corpo, arquivos)]));
  const usados = new Set(referencias('index.html', Buffer.from(html), arquivos).flatMap(c => alcance(c, grafo)));
  const soltos = [...arquivos.keys()].filter(c => !usados.has(c));
  if (soltos.length) {
    throw new Error(`ninguém referencia (caminho montado em tempo de execução não é reescrito): ${soltos.join(', ')}`);
  }
  const nomes = new Map([...arquivos.keys()].map(c => {
    const { dir, name, ext } = posix.parse(c);
    const marca = curto(alcance(c, grafo).map(f => `${f}\0${sha(arquivos.get(f))}`).join('\n'));
    return [c, posix.join('a', dir, `${name}.${marca}${ext}`)];
  }));
  const saida = [...arquivos].map(([origem, corpo]) => ({
    origem, saida: nomes.get(origem), corpo: reescrever(origem, nomes.get(origem), corpo, arquivos, nomes),
  })).sort((a, b) => (a.saida < b.saida ? -1 : 1));
  const versao = curto([html, ...saida.map(a => a.saida)].join('\n'));
  return { versao, arquivos: saida, html: reescrever('index.html', 'index.html', Buffer.from(html), arquivos, nomes).toString('utf8') };
}

function leb(buf, pos) {
  let valor = 0, passo = 0, byte;
  do {
    byte = buf[pos++];
    valor += (byte & 0x7f) * 2 ** passo;
    passo += 7;
  } while (byte & 0x80);
  return [valor, pos];
}

function texto(buf, pos) {
  const [n, ini] = leb(buf, pos);
  return [buf.toString('utf8', ini, ini + n), ini + n];
}

function nomesDeFuncoes(buf, pos, fim, funcoes) {
  while (pos < fim) {
    const tipo = buf[pos];
    let [tam, p] = leb(buf, pos + 1);
    pos = p + tam;
    if (tipo !== 1) continue;
    let total;
    [total, p] = leb(buf, p);
    for (let i = 0; i < total; i += 1) {
      let indice;
      [indice, p] = leb(buf, p);
      [funcoes[indice], p] = texto(buf, p);
    }
  }
}

/**
 * Tira do wasm o que só serve para ler pilhas. Os números das funções não mudam,
 * então `wasm-function[N]` de um jogador continua valendo na tabela guardada.
 */
export function semNomes(wasm) {
  const partes = [wasm.subarray(0, 8)];
  const funcoes = {};
  for (let pos = 8; pos < wasm.length;) {
    const id = wasm[pos];
    const [tam, ini] = leb(wasm, pos + 1);
    const fim = ini + tam;
    const [nome, dados] = id === 0 ? texto(wasm, ini) : [null, ini];
    if (nome === 'name') nomesDeFuncoes(wasm, dados, fim, funcoes);
    if (nome !== 'name' && nome !== 'producers') partes.push(wasm.subarray(pos, fim));
    pos = fim;
  }
  return { wasm: Buffer.concat(partes), funcoes };
}
