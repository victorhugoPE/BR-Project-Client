// Na versão publicada, os módulos que a página baixava um a um vão num arquivo só (js/main.js) e
// as folhas seguidas viram css/app.css. A montagem de desenvolvimento continua solta.
//
// Um pacote só, sem divisão: é o que mantém a ordem de avaliação do navegador. O juntador é o esbuild.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { importacoes } from '../ponte/montar.mjs';
import { PROJETO } from '../verificacao/comum.mjs';
import { daRaiz } from './janelas.mjs';

const { posix } = path;
const PRINCIPAL = 'js/main.js';
const TRES = 'js/ponte/three.js';   // o mesmo que o importmap da página diz para `three`
const URL_DO_MODULO = /new URL\(\s*(['"])(\.[^'"]*)\1\s*,\s*import\.meta\.url\s*\)/g;

const esbuild = () => createRequire(path.join(PROJETO, 'verificacao/package.json'))('esbuild');

/** Os scripts da página que são arquivos da versão, na ordem em que aparecem. */
const scripts = (pagina, arquivos) => [...pagina.matchAll(/<script\b([^>]*?)\bsrc="(?:\.\/)?([^"]+)"/g)]
  .map(m => ({ rel: m[2], modulo: /type="module"/.test(m[1]) })).filter(s => arquivos.has(s.rel));

/** Tudo o que os arquivos dados pedem solto, por import, import() ou tarefa. */
function alcance(inicio, arquivos) {
  const vistos = new Set(inicio.filter(rel => arquivos.has(rel)));
  for (const rel of vistos) {
    for (const { de } of importacoes(arquivos.get(rel).toString('utf8'))) {
      const alvo = de === 'three' ? TRES : posix.join(posix.dirname(rel), de);
      if (arquivos.has(alvo)) vistos.add(alvo);
    }
  }
  return vistos;
}

/** `new URL(x, import.meta.url)` de `rel`, reescrito para quem passa a morar no pacote. */
function mudarUrls(rel, codigo, tarefas) {
  return codigo.replace(URL_DO_MODULO, (_, _aspas, spec) => {
    const alvo = posix.join(posix.dirname(rel), spec);
    if (alvo.endsWith('.js')) tarefas.push(alvo);
    const novo = posix.relative(posix.dirname(PRINCIPAL), alvo) + (spec.endsWith('/') ? '/' : '');
    return `new URL("${novo.startsWith('.') ? novo : `./${novo}`}", import.meta.url)`;
  });
}

/**
 * `arquivos`: Map caminho -> Buffer. Devolve os arquivos sem os módulos que entraram no pacote,
 * a página com os anúncios deles retirados e o mapa de fontes (para ler pilhas).
 * O que os scripts anteriores ao main.js já rodaram (o cenário de entrada) fica solto e é só
 * importado pelo pacote: cada módulo continua existindo uma vez na página.
 */
export function juntarJs(arquivos, pagina) {
  if (!arquivos.has(PRINCIPAL)) return { arquivos, pagina, mapas: {} };
  const naPagina = scripts(pagina, arquivos);
  const posicao = naPagina.findIndex(s => s.rel === PRINCIPAL);
  const antes = alcance(naPagina.slice(0, Math.max(posicao, 0)).filter(s => s.modulo).map(s => s.rel), arquivos);

  const pasta = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'juntar-')));
  try {
    const tarefasDe = new Map();
    for (const [rel, corpo] of arquivos) {
      if (!/^(js|vendor)\/.+\.js$/.test(rel)) continue;
      const tarefas = [];
      const codigo = mudarUrls(rel, daRaiz(corpo.toString('utf8')), tarefas);
      tarefasDe.set(rel, { codigo, tarefas });
      fs.mkdirSync(path.join(pasta, posix.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(pasta, rel), codigo);
    }
    const r = esbuild().buildSync({
      absWorkingDir: pasta, entryPoints: [PRINCIPAL], outfile: PRINCIPAL, allowOverwrite: true, write: false,
      bundle: true, format: 'esm', target: 'esnext', charset: 'utf8', treeShaking: false, legalComments: 'inline',
      sourcemap: 'external', sourcesContent: false, metafile: true, logLevel: 'silent',
      alias: arquivos.has(TRES) ? { three: `./${TRES}` } : {},
      external: [...antes].map(rel => `./${rel}`),
      // o three de mentira não tem tudo o que o do cliente anterior testa com `if (THREE.X)`
      logOverride: { 'import-is-undefined': 'silent' },
    });
    if (r.warnings.length) throw new Error(`o juntador avisou: ${r.warnings.map(w => `${w.location?.file}: ${w.text}`).join('; ')}`);

    const dentro = Object.keys(r.metafile.inputs);
    for (const rel of dentro) {
      const resto = tarefasDe.get(rel).codigo.replace(/new URL\("[^"]*", import\.meta\.url\)/g, '').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      if (/\bimport\.meta\b/.test(resto)) throw new Error(`import.meta que o pacote não sabe reescrever em ${rel}`);
    }
    const depois = naPagina.slice(posicao + 1);
    const soltos = alcance([...dentro.flatMap(rel => tarefasDe.get(rel).tarefas),
      ...naPagina.filter(s => !s.modulo).map(s => s.rel)], arquivos);
    for (const rel of alcance(depois.filter(s => s.modulo).map(s => s.rel), arquivos)) {
      if (dentro.includes(rel)) throw new Error(`${rel} rodaria duas vezes: está no pacote e um script depois dele o pede`);
    }
    const fora = new Set(dentro.filter(rel => rel !== PRINCIPAL && !soltos.has(rel) && !antes.has(rel)));

    const saida = new Map([...arquivos].filter(([rel]) => !fora.has(rel)));
    const [codigo, mapa] = ['.js', '.map'].map(fim => r.outputFiles.find(f => f.path.endsWith(fim)));
    saida.set(PRINCIPAL, Buffer.from(codigo.contents));
    return {
      arquivos: saida,
      // o que foi junto não se anuncia solto, mesmo que fique na versão para uma tarefa
      pagina: pagina.replace(/<link rel="modulepreload" href="(?:\.\/)?([^"]+)">\n?/g,
        (tudo, rel) => (rel !== PRINCIPAL && dentro.includes(rel) ? '' : tudo)),
      mapas: { [`${PRINCIPAL}.map`]: mapa.text },
    };
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

/** Chave, comentário ou aspa aberta numa folha engoliria as seguintes; @import só vale no começo. */
function conferirFolha(rel, css) {
  const limpo = css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g, '');
  let fundo = 0;
  for (const c of limpo) {
    if (c === '{') fundo += 1;
    else if (c === '}' && (fundo -= 1) < 0) break;
  }
  if (fundo !== 0 || /\/\*|["']/.test(limpo)) throw new Error(`${rel}: chave, comentário ou aspa sem par`);
  if (/@(import|charset|namespace)\b/.test(limpo)) throw new Error(`${rel}: @import, @charset e @namespace não sobrevivem à junção`);
}

/** `url()` relativa de uma folha, válida a partir da folha junta. */
const moverUrls = (css, de, para) => css.replace(/url\(\s*(['"]?)(?!\/|data:|https?:|#)([^'")]+)\1\s*\)/g, (_, aspas, rel) => {
  const alvo = posix.join(posix.dirname(de), rel);
  return `url(${aspas}${posix.relative(posix.dirname(para), alvo)}${aspas})`;
});

/**
 * Junta só folhas pedidas uma atrás da outra: um `<style>` no meio (o do login) separa a cascata,
 * e o que vem depois dele continua depois.
 */
export function juntarCss(arquivos, pagina) {
  const saida = new Map(arquivos);
  let numero = 0;
  const nova = pagina.replace(/(?:<link rel="stylesheet" href="[^"]+">\s*){2,}/g, bloco => {
    const folhas = [...bloco.matchAll(/href="([^"]+)"/g)].map(m => m[1]);
    if (!folhas.every(rel => arquivos.has(rel))) return bloco;
    numero += 1;
    const junta = numero === 1 ? 'css/app.css' : `css/app-${numero}.css`;
    saida.set(junta, Buffer.from(folhas.map(rel => {
      const css = daRaiz(arquivos.get(rel).toString('utf8'), true);
      conferirFolha(rel, css);
      return `/* ${rel} */\n${moverUrls(css, rel, junta)}\n`;
    }).join('')));
    folhas.forEach(rel => saida.delete(rel));
    return `<link rel="stylesheet" href="${junta}">${bloco.match(/\s*$/)[0]}`;
  });
  return { arquivos: saida, pagina: nova };
}
