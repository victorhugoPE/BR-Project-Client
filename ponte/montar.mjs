#!/usr/bin/env node
// Monta saida/web-janelas: as janelas (janelas/), a ponte entre elas e o motor (ponte/) e o motor.
//   node ponte/montar.mjs [--saida pasta] [--motor url | --motor-real pasta-do-wasm]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DADOS } from '../verificacao/dados.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PROJETO = path.resolve(AQUI, '..');
export { DADOS };
export const JANELAS = path.join(PROJETO, 'janelas');
/** Marca, na raiz do que foi montado, de que esta pasta tem as janelas e não só o motor. */
export const MARCA = 'janelas.json';

const semComentarios = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

export function importacoes(codigo) {
  const s = semComentarios(codigo);
  const saida = [];
  const re = /(?:^|\n|;)[ \t]*(import|export)\b([^'";()=]*?)\bfrom\s*['"]([^'"]+)['"]|(?:^|\n|;)[ \t]*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"](\.[^'"]+\.js)['"]\s*,\s*import\.meta\.url/g;
  for (const m of s.matchAll(re)) {
    const de = m[3] || m[4] || m[5] || m[6];
    const nomes = [];
    const chaves = m[2]?.match(/\{([^}]*)\}/);
    if (chaves) for (const n of chaves[1].split(',')) if (n.trim()) nomes.push(n.trim().split(/\s+as\s+/)[0]);
    saida.push({ de, nomes, adiado: !!(m[5] || m[6]) });   // import() ou tarefa: não é da abertura
  }
  return saida;
}

export function exportacoes(codigo) {
  const s = semComentarios(codigo);
  const nomes = new Set();
  for (const m of s.matchAll(/(?:^|\n)\s*export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) nomes.add(m[1]);
  for (const m of s.matchAll(/(?:^|\n)\s*export\s*\{([^}]*)\}/g)) {
    for (const n of m[1].split(',')) if (n.trim()) nomes.add(n.trim().split(/\s+as\s+/).at(-1));
  }
  return nomes;
}

const alvoDe = (rel, de) => (de === 'three' ? 'js/ponte/three.js'
  : de.startsWith('/') ? de.slice(1) : path.posix.join(path.posix.dirname(rel), de));

/** Os módulos que a página baixa ao abrir: os `<script type="module">` e o que eles importam sem adiar. */
export function modulosDaAbertura(pagina, ler) {
  const vistos = new Set([...pagina.matchAll(/<script type="module" src="(?:\.\/)?([^"]+\.js)"/g)].map(m => m[1]));
  for (const rel of vistos) {
    for (const i of importacoes(ler(rel))) if (!i.adiado) vistos.add(alvoDe(rel, i.de));
  }
  return [...vistos].sort();
}

/** Anuncia os módulos para descerem de uma vez. Depois do importmap: antes, o navegador o recusa. */
export function anunciar(pagina, modulos) {
  const links = modulos.map(rel => `<link rel="modulepreload" href="${rel}">`).join('\n');
  return pagina.replace(/<script type="importmap">[\s\S]*?<\/script>/, mapa => `${mapa}\n${links}`);
}

// Imagens da tela de entrada: são dados do jogo, ficam no servidor e fora do repositório.
export const DADOS_DA_ENTRADA = '/rs/dados/entrada/';

function listar(pasta, base = pasta) {
  if (!fs.existsSync(pasta)) return [];
  return fs.readdirSync(pasta, { withFileTypes: true }).flatMap(e => e.isDirectory()
    ? listar(path.join(pasta, e.name), base) : [path.relative(base, path.join(pasta, e.name))]);
}

export function montar({ saida = path.join(PROJETO, 'saida', 'web-janelas'), motor, motorReal, saguao, janelas = JANELAS, dados = DADOS } = {}) {
  const problemas = [];
  fs.rmSync(saida, { recursive: true, force: true });
  const gravar = (rel, conteudo) => {
    const alvo = path.join(saida, rel);
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    fs.writeFileSync(alvo, conteudo);
  };
  for (const f of listar(janelas)) gravar(f, fs.readFileSync(path.join(janelas, f)));
  // Imagens e tabelas das janelas são do jogo: vêm da pasta de dados, quando ela existe.
  const ui = path.join(dados, 'editor/world/ui');
  for (const f of listar(ui)) gravar(`ui/${f}`, fs.readFileSync(path.join(ui, f)));

  // --- página ------------------------------------------------------------------
  let pagina = fs.readFileSync(path.join(janelas, 'index.html'), 'utf8');
  let meta = motor || 'motor-de-mentira.js';
  if (motorReal) {
    const arquivos = ['trabalho.js', 'app.js', 'app_bg.wasm'].map(nome => [nome, fs.readFileSync(path.join(motorReal, nome))]);
    // Pasta com o resumo do conteúdo: o servidor guarda o wasm por um dia, e o wasm de uma versão
    // com o app.js de outra não abre o jogo.
    const versao = arquivos.reduce((h, [, bytes]) => h.update(bytes), crypto.createHash('sha256')).digest('hex').slice(0, 16);
    meta = `motor/${versao}/trabalho.js`;
    for (const [nome, bytes] of arquivos) gravar(`motor/${versao}/${nome}`, bytes);
  }
  // Só um motor que recebe a tela do saguão: o que não recebe tomaria o recado por outra abertura.
  saguao ??= motorReal ? fs.readFileSync(path.join(motorReal, 'trabalho.js'), 'utf8').includes('recado_com_tela') : !motor;
  if (saguao) pagina = pagina.replace('<script type="importmap">', mapa => `<meta name="brpc-saguao" content="1">\n${mapa}`);
  // Antes das folhas de estilo, que segurariam o script. Só para o motor que sabe receber o módulo.
  // O wasm anunciado vai na frente na fila do navegador: sem isso ele esperava centenas de módulos.
  const partida = motorReal && fs.readFileSync(path.join(motorReal, 'trabalho.js'), 'utf8').includes("get('modulo')")
    ? `\n<link rel="preload" as="fetch" crossorigin fetchpriority="high" href="${meta.replace(/trabalho\.js$/, 'app_bg.wasm')}">`
      + `\n<script>\n${fs.readFileSync(path.join(AQUI, 'partida.js'), 'utf8')}</script>` : '';
  pagina = pagina.replace(/<head>/i, cabeca => `${cabeca}\n<meta name="brpc-motor" content="${meta}">${partida}`);

  const daEntrada = listar(path.join(AQUI, 'entrada')).sort().map(f => [f, fs.readFileSync(path.join(AQUI, 'entrada', f), 'utf8')]);
  gravar('css/entrada.css', daEntrada.filter(([f]) => f.endsWith('.css')).map(([, t]) => t).join('\n').replaceAll('__DADOS__', DADOS_DA_ENTRADA));
  for (const [f, texto] of daEntrada) if (f.endsWith('.js')) gravar(`js/entrada/${f}`, texto);

  // --- a ponte e o tocador de som do motor ---------------------------------------
  gravar('js/main.js', "import './ponte/principal.js';\n");
  for (const f of listar(path.join(AQUI, 'src'))) gravar(`js/ponte/${f}`, fs.readFileSync(path.join(AQUI, 'src', f)));
  gravar('js/ponte/som.js', fs.readFileSync(path.join(PROJETO, 'crates/som/pagina/som.js')));
  gravar('motor-de-mentira.js', fs.readFileSync(path.join(AQUI, 'motor-de-mentira.js')));

  // --- todo import existe, e o `three` da ponte tem o que as janelas usam ------------
  const codigos = new Map(listar(path.join(saida, 'js')).filter(f => f.endsWith('.js'))
    .map(f => [`js/${f}`, fs.readFileSync(path.join(saida, 'js', f), 'utf8')]));
  const three = exportacoes(codigos.get('js/ponte/three.js'));
  const exporta = rel => {
    const codigo = codigos.get(rel) ?? '';
    const nomes = exportacoes(codigo);
    for (const t of semComentarios(codigo).matchAll(/export \* from\s*['"]([^'"]+)['"]/g)) for (const n of exporta(alvoDe(rel, t[1]))) nomes.add(n);
    return nomes;
  };
  for (const [rel, codigo] of codigos) {
    if (/import\s+\*\s+as\s+THREE\s+from\s+['"]three['"]/.test(codigo) && !DESENHO.has(rel)) {
      for (const u of semComentarios(codigo).matchAll(/\bTHREE\.([A-Z]\w*)/g)) if (!three.has(u[1])) problemas.push(`${rel} usa THREE.${u[1]}, que ponte/src/three.js não tem`);
    }
    for (const i of importacoes(codigo)) {
      if (!/^[./]/.test(i.de) && i.de !== 'three') { problemas.push(`${rel} importa "${i.de}", que a página não conhece`); continue; }
      const alvo = alvoDe(rel, i.de);
      if (!fs.existsSync(path.join(saida, alvo))) { problemas.push(`${rel} importa ${alvo}, que não existe`); continue; }
      if (i.de === 'three' || !codigos.has(alvo)) continue;
      const tem = exporta(alvo);
      const declara = n => new RegExp(`export (?:const|let) [^;]*\\b${n}\\b`).test(codigos.get(alvo));   // `export const A = 1, B = 2`
      for (const n of i.nomes) if (n !== 'default' && !tem.has(n) && !declara(n)) problemas.push(`${rel} pede "${n}" de ${alvo}, que não o exporta`);
    }
  }
  gravar(MARCA, `${JSON.stringify({ modulos: codigos.size })}\n`);
  if (problemas.length) throw new Error(`a montagem falhou:\n  - ${[...new Set(problemas)].join('\n  - ')}`);
  const abertura = modulosDaAbertura(pagina, rel => codigos.get(rel));
  gravar('index.html', anunciar(pagina, abertura));
  return { saida, modulos: codigos.size };
}

// Só desenham quando chamados, e a ponte nunca chama: a chuva e o palco são do motor.
const DESENHO = new Set(['js/rain.js', 'js/ui/cs-common-base.js']);

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const valor = nome => (args.includes(nome) ? args[args.indexOf(nome) + 1] : undefined);
  try {
    const r = montar({ saida: valor('--saida'), motor: valor('--motor'), motorReal: valor('--motor-real') });
    console.log(`montado em ${r.saida}: ${r.modulos} módulos`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
