import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { comparar } from '../imagem.mjs';

function lisa(w, h, rgb) {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) p.data.set([...rgb, 255], i * 4);
  return p;
}

test('figuras iguais não diferem', () => {
  const { numeros, figura } = comparar(lisa(4, 2, [10, 20, 30]), lisa(4, 2, [10, 20, 30]));
  assert.deepEqual([numeros.percentualDiferente, numeros.diferencaMedia, numeros.diferencaMaxima], [0, 0, 0]);
  assert.equal(figura.width, 4 * 3 + 16);
});

test('um ponto diferente conta só acima da tolerância', () => {
  const a = lisa(10, 10, [100, 100, 100]), b = lisa(10, 10, [100, 100, 100]);
  b.data.set([130, 100, 100], 0);
  const r = comparar(a, b, { tolerancia: 8 }).numeros;
  assert.equal(r.percentualDiferente, 1);
  assert.equal(r.diferencaMaxima, 30);
  assert.ok(Math.abs(r.diferencaMedia - 0.1) < 1e-9);
  assert.equal(comparar(a, b, { tolerancia: 30 }).numeros.percentualDiferente, 0);
});

test('tamanhos diferentes são recusados', () => {
  assert.throws(() => comparar(lisa(2, 2, [0, 0, 0]), lisa(3, 2, [0, 0, 0])), /tamanhos diferentes/);
});
