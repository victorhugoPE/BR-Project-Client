// Atalhos, mochila e itens de cada jogador.   node --test ponte/testes/janelas-atalhos.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { montar } from '../montar.mjs';

globalThis.location ??= { search: '' };
globalThis.window ??= { addEventListener() {} };
const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'atalhos-'));
test.after(() => fs.rmSync(saida, { recursive: true, force: true }));
montar({ saida });
fs.writeFileSync(path.join(saida, 'package.json'), '{"type":"module"}');
const modulo = rel => import(pathToFileURL(path.join(saida, rel)).href);
const ler = rel => fs.readFileSync(path.join(saida, rel), 'utf8');

const barra = () => {
  const sc = { data: {}, page: 0, page2: 1, page3: 2, page4: 3, page5: 4, expanded: 0, vertical: false, locked: false, desenhos: 0,
    assign(p, s, v) { (this.data[p] ||= {})[s] = v; return true; },
    render() { this.desenhos++; },
    flipPage(d, linha = 0) { const k = ['page', 'page2', 'page3', 'page4', 'page5'][linha]; this[k] = (this[k] + d + 10) % 10; },
    toggleExpand() { this.expanded = (this.expanded + 1) % 5; },
    toggleRotate() { this.vertical = !this.vertical; },
    toggleLock() { this.locked = !this.locked; } };
  return sc;
};
const guarda = (dados = {}) => ({ getItem: k => dados[k] ?? null, setItem: (k, v) => { dados[k] = v; }, dados });

// --- 12. páginas ------------------------------------------------------------------

test('a primeira página da roda é a de sempre, e as 10 páginas alcançam as 120 posições', async () => {
  const p = await modulo('js/ponte/paginas.js');
  const todas = [...Array(16).keys()];
  p.usarArranjo(() => todas);
  assert.deepEqual(p.posicaoNaRoda(0, 0), { page: 0, slot: 0 });
  assert.deepEqual(p.posicaoNaRoda(15, 0), { page: 1, slot: 3 });
  const vistas = new Set();
  for (let pg = 0; pg < 10; pg++) for (const n of todas) vistas.add(Object.values(p.posicaoNaRoda(n, pg)).join(':'));
  assert.equal(vistas.size, 120);
  p.irParaPagina(-1);
  assert.equal(p.paginaDaRoda(), 9);
  p.irParaPagina(0);
  assert.match(ler('js/ui/mobile-controls.js'), /export function wheelShortcutPos\(n\) \{ return posicaoNaRoda\(n\); \}/);
});

test('"Na barra" no celular cai à vista: na página da roda, ou vai até ela', async () => {
  const p = await modulo('js/ponte/paginas.js');
  const ativos = [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13];   // duas rodas pequenas
  p.usarArranjo(() => ativos);
  const sc = barra();
  for (const n of ativos) sc.assign(0, p.posicaoNaRoda(n, 0).slot, 'x'), sc.assign(p.posicaoNaRoda(n, 0).page, p.posicaoNaRoda(n, 0).slot, 'x');
  assert.equal(p.colocarNaRoda(sc, 'macro'), true);
  const visiveis = ativos.map(n => p.posicaoNaRoda(n));
  assert.ok(visiveis.some(v => sc.data[v.page]?.[v.slot] === 'macro'), 'posição invisível');
  assert.notEqual(p.paginaDaRoda(), 0);
  p.irParaPagina(0);
});

test('"Na barra" no computador prefere as barras abertas e, cheias, vira a principal', async () => {
  const p = await modulo('js/ponte/paginas.js');
  const sc = barra();
  sc.assign(0, 0, 'x');
  p.colocarNaBarra(sc, 'a');
  assert.equal(sc.data[0][1], 'a');
  for (let s = 0; s < 12; s++) sc.assign(0, s, 'x');
  p.colocarNaBarra(sc, 'b');
  assert.equal(sc.data[sc.page][0], 'b');
  assert.equal(sc.page, 1);
});

test('o editor da roda oferece macro, poção e item', async () => {
  const { itensDaRoda } = await modulo('js/ponte/paginas.js');
  const itens = new Map([[1, { itemId: 57 }], [2, { itemId: 100, count: 3 }], [3, { itemId: 200 }], [4, { itemId: 300, equipped: true }], [5, { itemId: 400 }]]);
  const r = itensDaRoda(itens, id => id === 100, new Set([5]));
  assert.deepEqual([r.pocoes.map(i => i.objectId), r.outros.map(i => i.objectId)], [[2], [3]]);
  const editor = ler('js/ui/wheelshortcutwnd.js');
  for (const secao of ['MACROS', 'POÇÕES', 'ITENS']) assert.ok(editor.includes(`'${secao}'`), secao);
  assert.match(ler('js/app/friends.js'), /app\.ui\.naBarra\?\.\(\{ type: 'macro', id \}\)/);
  assert.match(ler('js/app/friends.js'), /app\.friends\.macros = \(\) => macroList\.macros/);
});

// Dono, 27/12: a roda é das habilidades e ações; macro só entra se o jogador escolher.
test('macro do servidor não aparece na roda; a que o jogador põe aparece e é lembrada', async () => {
  const { lembrarMacros, naRoda, porNaRoda } = await modulo('js/ponte/macros-da-roda.js');
  const g = guarda();
  let quem = 'Ana';
  const carregar = lembrarMacros({ nome: () => quem, guarda: g });
  carregar();
  const sc = barra();
  const macro = { type: 'macro', id: 7 }, skill = { type: 'skill', id: 3 };
  sc.data = { 1: { 0: macro, 1: skill } };
  const ver = (p, s) => naRoda(sc.data[p]?.[s], p, s);
  assert.equal(ver(1, 0), null);
  assert.equal(ver(1, 1), skill);
  assert.equal(porNaRoda(sc, 2, 4, macro), true);
  assert.deepEqual(ver(2, 4), macro);
  assert.equal(ver(1, 0), null, 'a outra posição da mesma macro continua escondida');
  quem = 'Bia'; carregar();
  assert.equal(ver(2, 4), null);
  quem = 'Ana'; carregar();
  assert.deepEqual(ver(2, 4), macro);
  porNaRoda(sc, 2, 4, null);
  sc.data[2][4] = macro;   // o servidor pôs de volta: não foi o jogador
  assert.equal(ver(2, 4), null);
  g.dados['brpc.roda.macros.Ana'] = '{'; carregar();
  assert.equal(ver(2, 4), null);
});

test('pôr uma habilidade sobre uma macro escondida não perde a macro da barra', async () => {
  const { lembrarMacros, naRoda, porNaRoda } = await modulo('js/ponte/macros-da-roda.js');
  lembrarMacros({ nome: () => 'Caio', guarda: guarda() })();
  const sc = barra();
  sc.data = { 0: Object.fromEntries([...Array(12).keys()].map(s => [s, { type: 'action', id: s }])), 1: { 0: { type: 'macro', id: 7 } } };
  assert.equal(porNaRoda(sc, 1, 0, { type: 'skill', id: 3 }), true);
  assert.deepEqual(sc.data[1][0], { type: 'skill', id: 3 });
  assert.deepEqual(sc.data[1][1], { type: 'macro', id: 7 });
  assert.equal(naRoda(sc.data[1][1], 1, 1), null);
  sc.assign = () => false;
  assert.equal(porNaRoda(sc, 3, 0, { type: 'macro', id: 7 }), false);
  sc.data[3] = { 0: { type: 'macro', id: 7 } };
  assert.equal(naRoda(sc.data[3][0], 3, 0), null, 'recusada não fica marcada');
});

test('a roda e o editor passam pela regra das macros, e o editor lista as habilidades primeiro', () => {
  const roda = ler('js/ui/mobile-controls.js'), editor = ler('js/ui/wheelshortcutwnd.js');
  assert.match(roda, /const at = \(page, slot\) => naRoda\(scWnd\.data/);
  assert.match(roda, /porNaRoda\(scWnd, pos\.page, pos\.slot/);
  assert.match(roda, /naRoda\(w\?\.shortcutWnd\?\.data\?\.\[pos\.page\]/);
  assert.match(editor, /naRoda\(sc\.data/);
  assert.match(editor, /porNaRoda\(sc, page, slot, entry\)/);
  const em = s => editor.indexOf(s);
  assert.ok(em("label: 'ATAQUE'") < em("label: 'PERGAMINHOS'") && em("'ITENS'") > 0);
  assert.ok(em("label: 'PERGAMINHOS'") < em("label: 'MACROS'"));
});

// --- 13. barras no computador -------------------------------------------------------

test('o arranjo das barras volta por personagem, e dado estragado vira o padrão', async () => {
  const { lembrarBarras, lerBarras } = await modulo('js/ponte/barras.js');
  const g = guarda();
  let quem = 'Ana';
  const sc = barra();
  const restaurar = lembrarBarras(sc, { nome: () => quem, guarda: g });
  sc.flipPage(1); sc.flipPage(2, 1); sc.toggleExpand(); sc.toggleRotate(); sc.toggleLock();
  quem = 'Bia';
  restaurar();
  assert.deepEqual([sc.page, sc.page2, sc.expanded, sc.vertical, sc.locked], [0, 1, 0, false, false]);
  quem = 'Ana';
  restaurar();
  assert.deepEqual([sc.page, sc.page2, sc.expanded, sc.vertical, sc.locked], [1, 3, 1, true, true]);
  for (const ruim of ['{', 'null', '{"page":99}', JSON.stringify({ ...JSON.parse(g.dados['brpc.barras.Ana']), expanded: 9 })]) {
    assert.equal(lerBarras(ruim).page, 0, ruim);
    assert.equal(lerBarras(ruim).expanded, 0, ruim);
  }
});

// --- 14 e 15. mochila ---------------------------------------------------------------

test('a ordem guardada volta sem perder nem duplicar, e o novo vai para o começo', async () => {
  const { ordenar, lerOrdem } = await modulo('js/ponte/mochila.js');
  const itens = new Map([[1, { itemId: 10 }], [2, { itemId: 20 }], [3, { itemId: 10 }], [4, { itemId: 99 }]]);
  assert.deepEqual(ordenar([1, 2, 3, 4], itens, [20, 10, 30]), [4, 2, 1, 3]);
  assert.deepEqual(ordenar([1, 2, 3, 4], itens, []), [1, 2, 3, 4]);
  assert.equal(lerOrdem('[1,"a"]'), null);
  assert.equal(lerOrdem('{'), null);
});

test('arrastar grava; ao entrar de novo a mochila do cliente anterior usa a ordem', async () => {
  globalThis.fetch = async () => ({ ok: false, json: async () => [] });   // as fichas do balão não vêm ao caso
  const { InventoryWnd } = await modulo('js/ui/inventorywnd.js');
  const { lembrarOrdem } = await modulo('js/ponte/mochila.js');
  const g = guarda();
  const nova = () => {
    const m = Object.assign(Object.create(InventoryWnd.prototype), { items: new Map(), order: [], sessionRevision: 0, meta: {}, sysMsg: {},
      pendingUse: null, render() {} });
    lembrarOrdem(m, { nome: () => 'Ana', guarda: g });
    return m;
  };
  const pacote = () => [1, 2, 3].map(n => ({ objectId: n, itemId: n * 10, count: 1 }));
  const antes = nova();
  await antes.setItems(pacote());
  antes._dropOnGrid({ preventDefault() {}, dataTransfer: { getData: () => JSON.stringify({ type: 'item', id: 3, from: 'inventory' }) },
    target: { closest: () => ({ dataset: { oid: '1' } }) } });
  assert.deepEqual(antes.order, [3, 1, 2]);
  const depois = nova();
  await depois.setItems(pacote());
  assert.deepEqual(depois.order, [3, 1, 2]);
  await depois.applyUpdate([{ objectId: 4, itemId: 40, count: 1, change: 1 }]);
  assert.deepEqual(depois.order, [4, 3, 1, 2]);
});

test('o limite de espaço é o do servidor, no celular e no computador', () => {
  const s = ler('js/ui/inventorywnd.js');
  assert.doesNotMatch(s, /\/250\)/);
  assert.match(s, /this\.limite \? `\/\$\{this\.limite\}` : ''/);
  assert.match(s, /this\._pintarContagem\(\);/);
  assert.match(ler('js/app/window-events.js'), /inventory\?\.definirLimite\(msg\.inventory\)/);
});

// --- 16. itens do BrProject ---------------------------------------------------------

test('a ficha extra completa a do cliente anterior sem trocar nenhuma; sem o arquivo, nada muda', async () => {
  const m = await modulo('js/ponte/itens-extra.js');
  const do_jogo = { 57: { name: 'Adena' } };
  assert.equal(await m.comItensExtras(Promise.resolve(do_jogo), async () => ({ ok: false })), do_jogo);
  m.esquecer();
  const extra = async () => ({ ok: true, json: async () => ({ 57: { name: 'Outro' }, 15017: { name: 'Box', icon: '/rs/dados/itens/icons/b.png' } }) });
  const junta = await m.comItensExtras(Promise.resolve(do_jogo), extra);
  assert.deepEqual([junta[57].name, junta[15017].name], ['Adena', 'Box']);
  assert.equal(await m.comItensExtras(Promise.resolve(do_jogo), extra), junta);
  const { itemInfo } = await modulo('js/gamedata.js');
  assert.equal(itemInfo(junta, 15017).icon, '/rs/dados/itens/icons/b.png');
});
