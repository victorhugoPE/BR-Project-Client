// Junta os arquivos pequenos de cada mapa em dois pacotes: `anel` (o que o vizinho visto de longe pede)
// e `mapa` (o resto). Mesma compressão e cifra da camada (`comprimir-pacote.mjs`), em arquivos à parte:
// `mapas-<perfil>.json` e `mapas-<perfil>/<hash>.bin`. Nada do que já está no ar muda.
//   node ferramentas/juntar-mapas.mjs <bc7|astc> [--saida saida/pacote]
// Só lê os originais, que continuam soltos. Cada pacote gravado é relido, aberto e comparado byte por byte.
// Quem abre é `crates/arquivos/src/pacote/mapas.rs`, que tem a mesma regra de nomes.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants as K } from 'node:zlib';
import { abrir, cifrar, comprimir } from './comprimir-pacote.mjs';

const DADOS = process.env.DADOS_DO_JOGO || new URL('../dados-do-jogo', import.meta.url).pathname;
const CENAS = `${DADOS}/assets/world`;
const NOME = 16;
const pacoteDe = perfil => process.env[`PACOTE_${perfil.toUpperCase()}`] ?? `${DADOS}/assets/rebuild/full/ktx2-runtime-chunks-scene-v10-${perfil}`;
const hash = d => createHash('sha256').update(d).digest('hex').slice(0, NOME);

/** Fora daqui de propósito: `scene.json` e `light.json` (o jogo os espera antes de pedir o resto),
 *  `audio.json` (pedido de novo depois da carga), luz gravada (duas de oito variantes), `props.pack` e o que não tem versão. */
function arquivosDoMapa(perfil, tile) {
  const pasta = `${CENAS}/${tile}`, ler = n => JSON.parse(fs.readFileSync(`${pasta}/${n}`)), tem = n => fs.existsSync(`${pasta}/${n}`);
  const cena = ler('scene.json');
  const anel = ['ring.json', 'heightmap.u16', 'terrain-edges.json', 'terrain-topology.json'];
  const mapa = ['bsp.gltf', 'bsp.bin', 'timedlights.json', ...(cena.layers ?? []).map(l => l.splat).filter(s => s?.startsWith('textures/') && s.endsWith('.png'))];
  const irmaos = new Map();   // irmão do formato da placa → arquivo cuja versão o manifesto traz
  if (!cena.interior && tem('decolayers.json')) {
    mapa.push('decolayers.json', 'decolayers.bin');
    for (const { gltf } of ler('decolayers.json').layers ?? []) {
      if (!tem(gltf)) continue;
      const g = ler(gltf), base = path.posix.dirname(gltf), junto = u => path.posix.join(base, decodeURIComponent(u));
      mapa.push(gltf, ...(g.buffers ?? []).map(b => junto(b.uri)));
      for (const { uri } of g.images ?? []) {
        if (!uri?.endsWith('.ktx2')) continue;
        const listado = junto(uri), irmao = listado.replace(/\.ktx2$/, `.${perfil}.ktx2`);
        if (tem(listado) && tem(irmao)) { mapa.push(irmao); irmaos.set(irmao, listado); }
      }
    }
  }
  const um = nome => {
    const dados = fs.readFileSync(`${pasta}/${nome}`), base = irmaos.get(nome);
    return { nome, dados, v: hash(base ? fs.readFileSync(`${pasta}/${base}`) : dados), arquivo: `${pasta}/${nome}` };
  };
  return { anel: [...new Set(anel)].filter(tem).map(um), mapa: [...new Set(mapa)].filter(tem).map(um) };
}

/** `[u32 do tamanho do índice][índice em JSON][arquivos, um depois do outro]`. */
function montar(lista) {
  const indice = Buffer.from(JSON.stringify({ arquivos: lista.map(a => [a.nome, a.dados.length, a.v]) }));
  const n = Buffer.alloc(4); n.writeUInt32LE(indice.length);
  return Buffer.concat([n, indice, ...lista.map(a => a.dados)]);
}

function conferir(claro, lista) {
  let onde = 4 + claro.readUInt32LE(0);
  const nomes = JSON.parse(claro.subarray(4, onde)).arquivos;
  if (nomes.length !== lista.length) throw new Error('índice incompleto');
  nomes.forEach(([nome, bytes], i) => {
    const dentro = claro.subarray(onde, onde + bytes); onde += bytes;
    if (nome !== lista[i].nome || !dentro.equals(fs.readFileSync(lista[i].arquivo))) throw new Error(`NÃO É IDÊNTICO: ${lista[i].arquivo}`);
  });
  if (onde !== claro.length) throw new Error('sobra no pacote');
}

/** Os bytes que hoje saem do servidor: o `.br` ao lado, quando há. */
const noFio = a => (fs.existsSync(`${a.arquivo}.br`) ? fs.statSync(`${a.arquivo}.br`).size : a.dados.length);

function principal() {
  const args = process.argv.slice(2), valor = (n, p) => (args.includes(n) ? args[args.indexOf(n) + 1] : p), perfil = args[0];
  if (!['bc7', 'astc'].includes(perfil)) throw new Error('perfil: bc7 ou astc');
  const saida = path.resolve(valor('--saida', 'saida/pacote')), destino = `${saida}/mapas-${perfil}`;
  const { kid, k } = JSON.parse(fs.readFileSync(`${pacoteDe(perfil)}/key.json`)), chave = Buffer.from(k, 'base64');
  fs.mkdirSync(destino, { recursive: true });
  const tiles = fs.readdirSync(CENAS).filter(t => fs.existsSync(`${CENAS}/${t}/scene.json`)).sort();
  const mapas = {}, usados = new Set(), conta = { anel: [0, 0, 0, 0], mapa: [0, 0, 0, 0] };
  for (const tile of tiles) {
    const grupos = arquivosDoMapa(perfil, tile);
    for (const [grupo, lista] of Object.entries(grupos)) {
      if (lista.length < 2) continue;
      const claro = montar(lista), original = hash(claro), dados = cifrar(chave, original, comprimir(claro));
      const nome = hash(dados), arquivo = `${destino}/${nome}.bin`;
      fs.writeFileSync(arquivo, dados);
      const volta = abrir(chave, original, fs.readFileSync(arquivo));
      if (!volta.equals(claro)) throw new Error(`NÃO É IDÊNTICO: ${tile} ${grupo}`);
      conferir(volta, lista);
      (mapas[tile] ??= {})[grupo] = [nome, dados.length, claro.length, original];
      usados.add(`${nome}.bin`);
      const c = conta[grupo]; c[0] += 1; c[1] += lista.length; c[2] += lista.reduce((s, a) => s + noFio(a), 0); c[3] += dados.length;
    }
  }
  const indice = JSON.stringify({ versao: 1, kid, mapas });
  fs.writeFileSync(`${saida}/mapas-${perfil}.json`, indice);
  for (const f of fs.readdirSync(destino)) if (!usados.has(f)) fs.rmSync(`${destino}/${f}`);
  for (const [grupo, [n, arquivos, soltos, junto]] of Object.entries(conta)) {
    console.log(`${perfil} ${grupo}: ${n} pacotes com ${arquivos} arquivos idênticos; no fio ${(soltos / 1e6).toFixed(2)} -> ${(junto / 1e6).toFixed(2)} MB`);
  }
  const br = brotliCompressSync(indice, { params: { [K.BROTLI_PARAM_QUALITY]: 11 } }).length;
  console.log(`${perfil}: ${tiles.length} mapas, ${usados.size} pacotes; índice ${indice.length} B (${br} B em brotli)`);
}

principal();
