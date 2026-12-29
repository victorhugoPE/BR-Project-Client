// A lista do que o jogador ganhou (itens dos monstros, missões), pelas mensagens do servidor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { montar } from '../montar.mjs';
import { documento, todos } from './dom-falso.mjs';

globalThis.location ??= { search: '' };
globalThis.window ??= { addEventListener() {} };
const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'ganhos-'));
test.after(() => fs.rmSync(saida, { recursive: true, force: true }));
montar({ saida });
fs.writeFileSync(path.join(saida, 'package.json'), '{"type":"module"}');
const { criarGanhos, ganhoDaMensagem, quantidade } = await import(pathToFileURL(path.join(saida, 'js/ponte/ganhos.js')).href);

const NOMES = { 57: 'Adena', 1868: 'Thread', 2369: 'Squire\'s Sword' };
function mesa({ guardado = null, celular = false } = {}) {
  const m = { t: 0, marcados: [], cofre: new Map(guardado ? [['brpc.ganhos', guardado]] : []), naJanela: {}, doc: documento() };
  const janela = { innerWidth: 1400, innerHeight: 800, addEventListener: (n, f) => { m.naJanela[n] = f; } };
  m.lista = criarGanhos(m.doc, {
    ficha: async id => ({ name: NOMES[id] ?? `Item #${id}`, icon: `/i/${id}.png` }), celular, janela,
    guarda: { getItem: k => m.cofre.get(k) ?? null, setItem: (k, v) => m.cofre.set(k, v), removeItem: k => m.cofre.delete(k) },
    marcar: (f, ms) => { const x = { em: m.t + ms, f }; m.marcados.push(x); return x; },
    desmarcar: x => { m.marcados = m.marcados.filter(y => y !== x); },
  });
  m.passar = ms => {
    const fim = m.t + ms;
    for (;;) {
      const x = m.marcados.filter(y => y.em <= fim).sort((a, b) => a.em - b.em)[0];
      if (!x) break;
      m.t = x.em; m.marcados = m.marcados.filter(y => y !== x); x.f();
    }
    m.t = fim;
  };
  m.linhas = async () => { await new Promise(r => setImmediate(r)); return m.lista.raiz.children.map(l => todos(l).map(e => e.textContent).filter(Boolean).join(' ')); };
  return m;
}

test('cada mensagem de ganho vira item e quantidade; as outras não', () => {
  assert.deepEqual(ganhoDaMensagem(52, [3928]), { itemId: 57, count: 3928, encanto: 0 });
  assert.deepEqual(ganhoDaMensagem(28, [10]), { itemId: 57, count: 10, encanto: 0 });
  assert.deepEqual(ganhoDaMensagem(53, [1868, 24]), { itemId: 1868, count: 24, encanto: 0 });
  assert.deepEqual(ganhoDaMensagem(29, [1868, 2]), { itemId: 1868, count: 2, encanto: 0 });
  assert.deepEqual(ganhoDaMensagem(54, [2369]), { itemId: 2369, count: 1, encanto: 0 });
  assert.deepEqual(ganhoDaMensagem(369, [3, 2369]), { itemId: 2369, count: 1, encanto: 3 });
  assert.deepEqual(ganhoDaMensagem(52, ['5000000000']), { itemId: 57, count: 5000000000, encanto: 0 }, 'número grande vem como texto');
  for (const [id, p] of [[95, [10, 5]], [35, [30]], [53, [1868]], [54, [null]], [52, [0]], [52, ['x']]]) assert.equal(ganhoDaMensagem(id, p), null, `${id} ${p}`);
});

test('a quantidade é curta e nunca maior que a verdadeira', () => {
  assert.deepEqual([1, 24, 3928, 9999, 10000, 128950, 999999, 1000000, 1290000, 2500000000].map(quantidade),
    ['1', '24', '3.928', '9.999', '10K', '128K', '999K', '1M', '1,2M', '2.500M']);
});

test('uma linha por item, com nome e quantidade; repetido soma na mesma linha e fica mais tempo', async () => {
  const m = mesa();
  m.lista.somar({ itemId: 57, count: 1000, encanto: 0 });
  m.lista.somar({ itemId: 1868, count: 24, encanto: 0 });
  m.lista.somar({ itemId: 2369, count: 1, encanto: 3 });
  assert.deepEqual(await m.linhas(), ['Adena (1.000)', 'Thread (24)', '+3 Squire\'s Sword (1)']);
  m.passar(4000);
  m.lista.somar({ itemId: 57, count: 500, encanto: 0 });
  m.passar(3000);
  assert.deepEqual(await m.linhas(), ['Adena (1.500)'], 'as outras venceram');
  m.passar(6000);
  assert.deepEqual(await m.linhas(), []);
});

test('não enche a tela: a mais velha sai para a nova entrar', async () => {
  for (const [celular, max] of [[false, 6], [true, 4]]) {
    const m = mesa({ celular });
    for (let id = 1; id <= 9; id++) m.lista.somar({ itemId: id, count: 1, encanto: 0 });
    const l = await m.linhas();
    assert.equal(l.length, max);
    assert.equal(l.at(-1), 'Item #9 (1)');
  }
});

test('no computador o lugar é do jogador: arrasta pelo ícone, fica guardado, cabe na tela e volta ao padrão', async () => {
  const m = mesa({ guardado: '{"x":5000,"y":-9}' });
  assert.ok(parseInt(m.lista.raiz.style.left) < 1400 && m.lista.raiz.style.top === '0px');
  m.lista.voltar();
  const padrao = [m.lista.raiz.style.left, m.lista.raiz.style.top];
  assert.equal(m.cofre.has('brpc.ganhos'), false);
  m.lista.somar({ itemId: 57, count: 1, encanto: 0 });
  const icone = todos(m.lista.raiz).find(e => e.tag === 'img');
  icone.ouvintes.pointerdown({ button: 0, clientX: 700, clientY: 300, stopPropagation() {}, preventDefault() {} });
  m.naJanela.pointermove({ buttons: 1, clientX: 600, clientY: 350 });
  m.naJanela.pointerup({});
  assert.notDeepEqual([m.lista.raiz.style.left, m.lista.raiz.style.top], padrao);
  assert.deepEqual(JSON.parse(m.cofre.get('brpc.ganhos')), { x: parseInt(padrao[0]) - 100, y: parseInt(padrao[1]) + 50 });
  m.naJanela.pointermove({ buttons: 1, clientX: 100, clientY: 100 });
  assert.equal(JSON.parse(m.cofre.get('brpc.ganhos')).x, parseInt(padrao[0]) - 100, 'solto, não segue mais');
});

test('sair do mundo limpa a lista', async () => {
  const m = mesa();
  m.lista.somar({ itemId: 57, count: 1, encanto: 0 });
  m.lista.limpar();
  assert.deepEqual(await m.linhas(), []);
  assert.deepEqual(m.marcados, []);
});
