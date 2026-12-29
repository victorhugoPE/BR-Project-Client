// Contas da tela de entrada.   node --test ponte/testes/entrada.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraDoPersonagem, cameraEntre, fundoParado, recorte, recorteDoPersonagem, recorteEntre, ritmo } from '../entrada/medidas.js';

const IMAGEM = 16 / 9;
const PE = [.55, .828], BUSTO = [.55, .435];
const dentro = ([l, a, x, y]) => x - l / 2 >= -1e-9 && x + l / 2 <= 1 + 1e-9 && y - a / 2 >= -1e-9 && y + a / 2 <= 1 + 1e-9;

test('a tela nunca mostra fora da imagem nem a estica', () => {
  for (const tela of [16 / 9, 21 / 9, 4 / 3, 20 / 9, 9 / 20, 1]) for (const r of [recorte(tela, IMAGEM), recorte(tela, IMAGEM, .7), recorteDoPersonagem(tela, IMAGEM, PE, BUSTO), recorteDoPersonagem(tela, IMAGEM, PE, BUSTO, 1)]) {
    assert.ok(dentro(r), `${tela} ${r}`);
    assert.ok(Math.abs(r[0] * IMAGEM / r[1] - tela) < 1e-9, `proporção ${tela}`);
  }
});

test('com o celular em pé, o tronco fica no meio', () => {
  const [l, , x] = recorte(9 / 20, IMAGEM);
  assert.ok(x - l / 2 < .66 && x + l / 2 > .66 && Math.abs(x - .66) < .02);
});

test('teto de quadros: 30 numa tela de 120', () => {
  const passa = ritmo(30); let n = 0;
  for (let i = 0; i < 1200; i++) if (passa(i * 1000 / 120)) n++;
  assert.ok(n >= 285 && n <= 305, String(n));
});

test('os pés do personagem ficam no mesmo lugar da tela, no PC e no celular', () => {
  for (const [tela, baixa, de, ate] of [[16 / 9, false, .78, .84], [16 / 10, false, .78, .84], [20 / 9, true, .74, .78]]) {
    const [l, a, x, y] = recorteDoPersonagem(tela, IMAGEM, PE, BUSTO, 0, baixa);
    const naTela = [(PE[0] - x) / l + .5, (PE[1] - y) / a + .5];
    assert.ok(Math.abs(naTela[0] - .55) < .02, `${tela} ${naTela}`);
    assert.ok(naTela[1] > de && naTela[1] < ate, `${tela} ${naTela}`);
  }
});

test('de perto, o busto fica no meio da tela', () => {
  const [, a, , y] = recorteDoPersonagem(IMAGEM, IMAGEM, PE, BUSTO, 1);
  assert.ok(Math.abs((BUSTO[1] - y) / a + .5 - .46) < .02);
});

test('a imagem parada mostra o mesmo recorte', () => {
  const f = fundoParado([.5, .5, .75, .25]);
  assert.deepEqual(f, { backgroundSize: '200% 200%', backgroundPosition: '100% 0%' });
  assert.equal(fundoParado([1, .8, .5, .5]).backgroundPosition, '50% 50%');
});

// As duas câmeras de verdade (saida/entrada/dados/cenas.json).
const LOGIN = { olho: [11.7613, .5, -5.9927], frente: [-.95647, .24943, .15149], direita: [.15643, 0, .98769], cima: [.24636, .96839, -.03902], tan: .57735 };
const PRACA = { olho: [10.877, .321, -5.2557], frente: [-.97772, .02967, .20782], direita: [.20791, 0, .97815], cima: [.02902, .99956, -.00617], tan: .36397 };
const QUEM = { olho: [-.0841, .27, 1.3] };
const ponto = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
/** Onde um ponto do mundo cai na tela (0 a 1). */
const naTela = (c, [l, a, x, y], p) => {
  const d = p.map((v, i) => v - c.olho[i]), z = ponto(d, c.frente);
  return [(ponto(d, c.direita) / (c.tan * IMAGEM) / z * .5 + .5 - x) / l + .5, (-ponto(d, c.cima) / c.tan / z * .5 + .5 - y) / a + .5];
};

test('a câmera sai do login e chega ao personagem sem pulo nem volta', () => {
  assert.equal(cameraEntre(LOGIN, PRACA, 0), LOGIN); assert.equal(cameraEntre(LOGIN, PRACA, 1), PRACA);
  const quase = cameraEntre(LOGIN, PRACA, 1e-6);
  for (const n of ['olho', 'frente', 'direita', 'cima']) quase[n].forEach((v, i) => assert.ok(Math.abs(v - LOGIN[n][i]) < 1e-3, `${n} ${quase[n]}`));
  const a = recorte(IMAGEM, IMAGEM, .945), b = recorteDoPersonagem(IMAGEM, IMAGEM, PE, BUSTO);
  const alturaDoTronco = t => { const c = cameraEntre(LOGIN, PRACA, t), r = recorteEntre(a, b, t); return naTela(c, r, [0, 0, 0])[1] - naTela(c, r, [0, 3, 0])[1]; };
  let antes = 0; for (let t = 0; t <= 1.0001; t += .05) { const h = alturaDoTronco(Math.min(1, t)); assert.ok(h > antes, `${t}: ${h}`); antes = h; }
});

test('a caminho, o personagem fica preso ao chão', () => {
  // Um ponto a 1,3 m na frente da câmera final, no piso: no palco é (0, y, z).
  const h = Math.hypot(PRACA.frente[0], PRACA.frente[2]), reta = [PRACA.frente[0] / h, 0, PRACA.frente[2] / h];
  const mundo = PRACA.olho.map((v, i) => v + reta[i] * 1.3 - (i === 1 ? .27 : 0)), palco = [QUEM.olho[0], 0, 0];
  for (const t of [.3, .6, .9, 1]) {
    const v = cameraEntre(LOGIN, PRACA, t), r = recorteEntre([.945, .945, .5, .47], [1, 1, .5, .5], t), c = cameraDoPersonagem(v, PRACA, QUEM, r, IMAGEM), i = c.inclinacao;
    const doPalco = { olho: c.olho, tan: c.tan, frente: [0, Math.sin(i), -Math.cos(i)], direita: [1, 0, 0], cima: [0, Math.cos(i), Math.sin(i)] };
    const p = naTela(v, r, mundo), q = naTela(doPalco, c.recorte, palco);
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < .02, `${t}: ${p} ${q}`);
  }
});
