#!/usr/bin/env node
// Monta uma versão em saida/releases/<id>/:
//   publico/   o que o navegador baixa (index.html + a/ com hash no nome, .br e .gz)
//   privado/   nunca vai ao ar: nomes das funções do wasm e os fontes, para ler pilhas
//   manifesto.json
//
//   node publicar/montar.mjs [--de <janelas montadas>] [--saida <releases>]
//
// Sem --de, compila (saida/web, o mesmo que web/montar.sh, de onde a barreira mede), monta as
// janelas sobre o motor (saida/web-janelas) e publica essas.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { montar as montarJanelas } from '../ponte/montar.mjs';
import { pacoteDasJanelas } from './janelas.mjs';
import { juntarCss, juntarJs } from './juntar.mjs';
import { motorEmBin } from './motor.mjs';
import { empacotar, semNomes, sha } from './pacote.mjs';

export const PROJETO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RELEASES = path.join(PROJETO, 'saida', 'releases');
const VERSAO_JS = path.join(PROJETO, 'publicar', 'pagina', 'versao.js');

// Um arquivo que não carrega deixaria "carregando..." para sempre.
const VIGIA = `<script>addEventListener('error', function (e) {
  if (!e.target || e.target.tagName !== 'SCRIPT' || document.getElementById('falha-abertura')) return;
  var b = document.createElement('button');
  b.id = 'falha-abertura';
  b.textContent = 'O jogo não carregou. Toque para recarregar.';
  b.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:10070;padding:16px';
  b.onclick = function () { location.reload(); };
  document.body.appendChild(b);
}, true);</script>`;

/** Compila e escreve em `destino`; devolve o wasm ainda com os nomes. */
export function compilar(destino = path.join(PROJETO, 'saida', 'web'), env = process.env) {
  const rodar = (cmd, args) => execFileSync(cmd, args, { cwd: PROJETO, env, stdio: 'inherit' });
  const alvo = path.resolve(PROJETO, env.CARGO_TARGET_DIR ?? 'target');
  const cargo = ['build', '--release', '--target', 'wasm32-unknown-unknown', '-p', 'app', '-j', '4'];
  rodar('cargo', cargo);
  fs.rmSync(destino, { recursive: true, force: true });
  rodar('wasm-bindgen', ['--target', 'web', '--no-typescript', '--out-dir', destino,
    path.join(alvo, 'wasm32-unknown-unknown', 'release', 'app.wasm')]);
  const web = path.join(PROJETO, 'web');
  for (const e of fs.readdirSync(web, { withFileTypes: true })) {
    if (e.isFile() && !/\.(mjs|sh)$/.test(e.name)) fs.copyFileSync(path.join(web, e.name), path.join(destino, e.name));
  }
  return destino;
}

function listar(pasta) {
  return fs.readdirSync(pasta, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => path.relative(pasta, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .filter(rel => !/(^|\/)\.|\.(mjs|sh|map|br|gz)$/.test(rel)).sort();
}

function gravar(arquivo, corpo) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, corpo);
}

/** Grava o arquivo e as duas versões comprimidas; devolve os tamanhos. */
function gravarPublico(arquivo, corpo) {
  const br = brotliCompressSync(corpo, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
  const gz = gzipSync(corpo, { level: 9 });
  // o original primeiro: o servidor ignora comprimido mais velho que a fonte
  gravar(arquivo, corpo);
  gravar(`${arquivo}.br`, br);
  gravar(`${arquivo}.gz`, gz);
  return { bytes: corpo.length, br: br.length, gz: gz.length, sha256: sha(corpo) };
}

function commit() {
  try {
    const sujo = execFileSync('git', ['status', '--porcelain'], { cwd: PROJETO }).length ? '+local' : '';
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: PROJETO }).toString().trim() + sujo;
  } catch {
    return null;
  }
}

/** `de`: pasta com index.html na raiz (as janelas montadas; a `prova.mjs` usa a página do motor). */
export function montar({ de, saida = RELEASES, cabecalho = process.env.BRPC_CABECALHO }) {
  const arquivos = new Map(listar(de).map(rel => [rel, fs.readFileSync(path.join(de, rel))]));
  const pagina = arquivos.get('index.html')?.toString('utf8');
  if (!pagina) throw new Error(`${de} não tem index.html`);
  arquivos.delete('index.html');
  arquivos.set('versao.js', fs.readFileSync(VERSAO_JS));

  const privados = [];
  let funcoes = {};
  for (const [rel, corpo] of arquivos) {
    if (!rel.endsWith('.wasm') || rel.startsWith('vendor/')) continue;
    const r = semNomes(corpo);
    privados.push([rel, corpo]);
    if (rel.endsWith('app_bg.wasm')) funcoes = r.funcoes;
    arquivos.set(rel, r.wasm);
  }

  const janelas = arquivos.has('janelas.json');
  let conteudo = motorEmBin(arquivos, pagina);
  let mapas = {};
  if (janelas) {
    const js = juntarJs(conteudo.arquivos, conteudo.pagina);
    mapas = js.mapas;
    conteudo = juntarCss(js.arquivos, js.pagina);
  }
  const comVigia = conteudo.pagina.replace(/<head>/i, `<head>\n${VIGIA}`)
    .replace(/<\/body>/i, '  <script type="module" src="./versao.js"></script>\n</body>');
  const pacote = (janelas ? pacoteDasJanelas : empacotar)(conteudo.arquivos, comVigia);
  // Trecho só desta instalação (`{versao}` vira o id), fora do repositório.
  const extra = cabecalho ? `\n${fs.readFileSync(cabecalho, 'utf8').trim()}` : '';
  const html = pacote.html.replace(/<head>/i,
    `<head>\n  <meta name="brpc-versao" content="${pacote.versao}">\n  <meta name="brpc-anterior" content="">${extra.replaceAll('{versao}', pacote.versao)}`);

  const dir = path.join(saida, pacote.versao);
  if (fs.existsSync(path.join(dir, 'manifesto.json'))) return { versao: pacote.versao, dir };
  const tmp = `${dir}.tmp-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  const lista = pacote.arquivos.map(a => ({
    saida: a.saida, origem: a.origem, ...gravarPublico(path.join(tmp, 'publico', a.saida), a.corpo),
  }));
  gravar(path.join(tmp, 'publico', 'index.html'), html);
  gravar(path.join(tmp, 'privado', 'funcoes.json'), JSON.stringify(funcoes));
  for (const [rel, corpo] of privados) gravar(path.join(tmp, 'privado', 'com-nomes', rel), corpo);
  for (const [rel, corpo] of arquivos) if (!rel.endsWith('.wasm')) gravar(path.join(tmp, 'privado', 'origem', rel), corpo);
  for (const [rel, mapa] of Object.entries(mapas)) gravar(path.join(tmp, 'privado', 'mapas', rel), mapa);
  gravar(path.join(tmp, 'manifesto.json'), JSON.stringify(
    { versao: pacote.versao, criadoEm: new Date().toISOString(), commit: commit(), arquivos: lista }, null, 1));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
  return { versao: pacote.versao, dir };
}

/**
 * Compila, monta as janelas sobre o motor e publica essas. `de`: janelas já montadas
 * (`node ponte/montar.mjs --motor-real ...`). Sem as janelas, falha: nunca sai versão sem elas.
 */
export function montarTudo({ de, saida = RELEASES } = {}) {
  let entrada = de;
  let compilado = null;
  if (!entrada) {
    compilado = compilar();
    entrada = montarJanelas({ motorReal: compilado }).saida;
  }
  if (!fs.existsSync(path.join(entrada, 'janelas.json'))) {
    throw new Error(`as janelas não estão em ${entrada} (falta janelas.json): nada foi montado`);
  }
  const r = montar({ de: entrada, saida });
  // saida/web fica como o web/montar.sh deixa (sem nomes), que é o que a barreira mede.
  if (compilado) {
    const wasm = path.join(compilado, 'app_bg.wasm');
    fs.writeFileSync(wasm, semNomes(fs.readFileSync(wasm)).wasm);
  }
  return r;
}

export function resumo(dir) {
  const { versao, arquivos } = JSON.parse(fs.readFileSync(path.join(dir, 'manifesto.json'), 'utf8'));
  const kib = n => `${(n / 1024).toFixed(1)} KiB`;
  const soma = chave => arquivos.reduce((n, a) => n + a[chave], 0);
  return [`versão ${versao}: ${arquivos.length} arquivos, ${kib(soma('bytes'))}, br ${kib(soma('br'))}, gzip ${kib(soma('gz'))}`,
    ...arquivos.map(a => `  ${a.saida}  ${kib(a.bytes)}  br ${kib(a.br)}  gzip ${kib(a.gz)}`), dir].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const opcao = nome => {
    const i = process.argv.indexOf(nome);
    return i < 0 ? undefined : path.resolve(process.argv[i + 1]);
  };
  const r = montarTudo({ de: opcao('--de'), saida: opcao('--saida') });
  console.log(resumo(r.dir));
}
