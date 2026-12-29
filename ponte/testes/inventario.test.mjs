// As regras do inventário original.   node --test ponte/testes/inventario.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { comPontos, CORPO, paraOComeco, paraOFim, porExtenso, vestidos } from '../src/inventario.js';

const peca = (objectId, slot) => ({ objectId, itemId: objectId, slot, equipped: 1 });
const lugares = (itens, objetos) => Object.fromEntries([...vestidos(itens, objetos)].map(([l, v]) => [l, `${v.item.objectId}${v.ocupado ? ' ocupado' : ''}`]));

test('armadura inteira, traje e enfeite inteiro ocupam os outros lugares', () => {
  assert.deepEqual(lugares([peca(1, 0x8000)]), { chest: '1', legs: '1 ocupado' });
  assert.deepEqual(lugares([peca(1, 0x20000)]), { chest: '1', head: '1 ocupado', gloves: '1 ocupado', legs: '1 ocupado', feet: '1 ocupado' });
  assert.deepEqual(lugares([peca(1, 0x80000)]), { hair: '1', hair2: '1 ocupado' });
  assert.deepEqual(lugares([peca(1, 0x10000), peca(2, 0x40000)]), { hair: '1', hair2: '2' });
});

test('arma de duas mãos ocupa o escudo, menos quando há flecha nele, em qualquer ordem', () => {
  const arco = peca(1, 0x4000), flecha = peca(2, 0x100);
  assert.deepEqual(lugares([arco]), { rhand: '1', lhand: '1 ocupado' });
  assert.deepEqual(lugares([arco, flecha]), { rhand: '1', lhand: '2' });
  assert.deepEqual(lugares([flecha, arco]), { rhand: '1', lhand: '2' });
});

test('brinco e anel ficam onde o servidor diz; sem ele dizer, não aparecem dobrados', () => {
  assert.deepEqual(lugares([peca(1, 6), peca(2, 48)], { rear: 1, lfinger: 2 }), { rear: '1', lfinger: '2' });
  assert.deepEqual(lugares([peca(1, 6)]), {});
  assert.deepEqual(lugares([{ ...peca(1, 0x40), equipped: 0 }]), {});
});

test('todo lugar do corpo aparece uma vez', () => {
  assert.equal(new Set(CORPO.map(([l]) => l)).size, 15);
});

test('a ordem: novo no começo, vazio leva ao fim', () => {
  assert.deepEqual(paraOComeco([1, 2, 3], 3), [3, 1, 2]);
  assert.deepEqual(paraOComeco([1, 2], 9), [9, 1, 2]);
  assert.deepEqual(paraOFim([1, 2, 3], 1), [2, 3, 1]);
  assert.deepEqual(paraOFim([1, 2], 9), [1, 2]);   // de outra janela: não entra na mochila
});

test('adena com pontos e por extenso', () => {
  assert.deepEqual([0, 999, 85234, 2147483647].map(comPontos), ['0', '999', '85.234', '2.147.483.647']);
  assert.deepEqual([0, 1, 16, 100, 101, 1000, 1100, 2001, 85234, 1000000, 2500000].map(porExtenso), ['zero', 'um', 'dezesseis', 'cem', 'cento e um', 'mil',
    'mil e cem', 'dois mil e um', 'oitenta e cinco mil duzentos e trinta e quatro', 'um milhão', 'dois milhões e quinhentos mil']);
});
