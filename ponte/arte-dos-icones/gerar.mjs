// Ícones em alta definição (imagens do dono, 27/12), desenhados aqui em SVG.
//   node ponte/arte-dos-icones/gerar.mjs                   refaz ponte/src/icones-gerados.js
//   node ponte/arte-dos-icones/gerar.mjs <pasta> [lado...]  PNG para olhar
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROJETO, fecharNavegador } from '../../verificacao/comum.mjs';
const AQUI = path.dirname(fileURLToPath(import.meta.url)), [saida, ...lados] = process.argv.slice(2);
const BOTOES = ['mais', 'menos', 'alfinete'];
const ler = f => fs.readFileSync(path.join(AQUI, `${f}.svg`), 'utf8').trim();
const pp = (await import(pathToFileURL(createRequire(path.join(PROJETO, 'verificacao/package.json')).resolve('puppeteer-core')).href)).default;
const b = await pp.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--mute-audio'] });
try {
  const p = await b.newPage();
  const png = (nome, lado, figura = lado) => p.evaluate(async (svg, lado, figura) => {
    const i = new Image(); i.src = `data:image/svg+xml;base64,${btoa(svg)}`; await i.decode();
    const c = document.createElement('canvas'); c.width = c.height = lado;
    const k = figura / Math.max(i.width, i.height); c.getContext('2d').drawImage(i, 0, 0, i.width * k, i.height * k);
    return c.toDataURL('image/png');
  }, ler(nome).replace(/ width="320" height="398"/, '').replace(/viewBox="(\S+) (\S+) (\S+) (\S+)"/, 'viewBox="$1 $2 $3 $4" width="$3" height="$4"'), lado, figura);
  if (saida) {
    fs.mkdirSync(saida, { recursive: true });
    for (const f of fs.readdirSync(AQUI).filter(f => f.endsWith('.svg')).map(f => path.basename(f, '.svg'))) {
      for (const lado of (lados.length ? lados : [32, 64]).map(Number)) fs.writeFileSync(path.join(saida, `${f}-${lado}.png`), Buffer.from((await png(f, lado)).split(',')[1], 'base64'));
    }
  } else {
    const linhas = ['// Gerado por ponte/arte-dos-icones/gerar.mjs: não editar à mão.', 'export const FIGURAS = {'];
    for (const nome of BOTOES) linhas.push(`  ${nome}: 'data:image/svg+xml;base64,${Buffer.from(ler(nome)).toString('base64')}',`);
    fs.writeFileSync(path.join(AQUI, '../src/icones-gerados.js'), linhas.concat('};', '').join('\n'));
  }
} finally { await fecharNavegador(b); }
