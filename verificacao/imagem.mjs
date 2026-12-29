#!/usr/bin/env node
// Compara dois PNG do mesmo tamanho.
//   node verificacao/imagem.mjs a.png b.png [--tolerancia 8] [--saida dif.png] [--limite 2.5]
// Saída: figura com A, B e a diferença lado a lado; números em JSON. Com --limite, sai 1 se passar.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { SAIDA, argumentos } from './comum.mjs';

const FAIXA = 8;    // pontos brancos entre as figuras

export function comparar(a, b, { tolerancia = 8 } = {}) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`tamanhos diferentes: ${a.width}x${a.height} e ${b.width}x${b.height}`);
  }
  const { width: w, height: h } = a;
  const figura = new PNG({ width: w * 3 + FAIXA * 2, height: h });
  figura.data.fill(255);
  let diferentes = 0, soma = 0, maxima = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let pior = 0;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(a.data[i + c] - b.data[i + c]);
        soma += d;
        if (d > pior) pior = d;
      }
      if (pior > maxima) maxima = pior;
      const difere = pior > tolerancia;
      if (difere) diferentes++;
      const cinza = (a.data[i] + a.data[i + 1] + a.data[i + 2]) / 9;
      const marca = difere ? [255, Math.max(0, 160 - pior), 0] : [cinza, cinza, cinza];
      const pintar = (coluna, rgb) => figura.data.set([...rgb, 255], (y * figura.width + coluna + x) * 4);
      pintar(0, a.data.subarray(i, i + 3));
      pintar(w + FAIXA, b.data.subarray(i, i + 3));
      pintar((w + FAIXA) * 2, marca);
    }
  }
  return {
    numeros: { largura: w, altura: h, tolerancia, percentualDiferente: 100 * diferentes / (w * h),
      diferencaMedia: soma / (w * h * 3), diferencaMaxima: maxima },
    figura,
  };
}

export function compararArquivos(caminhoA, caminhoB, { tolerancia, saida } = {}) {
  const ler = f => PNG.sync.read(fs.readFileSync(f));
  const { numeros, figura } = comparar(ler(caminhoA), ler(caminhoB), { tolerancia });
  if (saida) {
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, PNG.sync.write(figura));
  }
  return numeros;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const a = argumentos(process.argv.slice(2));
  if (a._.length !== 2) { console.error('uso: imagem.mjs a.png b.png [--tolerancia N] [--saida x.png] [--limite %]'); process.exit(2); }
  try {
    const saida = a.saida ?? path.join(SAIDA, 'diferenca.png');
    const tolerancia = a.tolerancia === undefined ? 8 : Number(a.tolerancia);
    const numeros = compararArquivos(a._[0], a._[1], { tolerancia, saida });
    console.log(JSON.stringify({ ...numeros, figura: saida }, null, 2));
    if (a.limite !== undefined && numeros.percentualDiferente > Number(a.limite)) {
      console.error(`reprovado: ${numeros.percentualDiferente.toFixed(2)}% de pontos diferentes (limite ${a.limite}%)`);
      process.exit(1);
    }
  } catch (e) {
    console.error(`erro: ${e.message}`);
    process.exit(2);
  }
}
