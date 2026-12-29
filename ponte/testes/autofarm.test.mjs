// O círculo do autofarm no computador, contra as páginas de verdade do BrProject.
//   node --test ponte/testes/autofarm.test.mjs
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
const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'autofarm-'));
test.after(() => fs.rmSync(saida, { recursive: true, force: true }));
montar({ saida });
fs.writeFileSync(path.join(saida, 'package.json'), '{"type":"module"}');
const modulo = rel => import(pathToFileURL(path.join(saida, rel)).href);

// Trechos de `html/mods/autofarm/index.htm` e `arealist_options.htm`, já preenchidos pelo servidor.
const indice = (estado, alerta = '') => `<html><body><font color=LEVEL>AUTO FARM</font><font color=00FF00>
 <a action="bypass autofarm change_status">${estado}</a></font>${alerta && `<table bgcolor="FF0000"><tr><td width=246 align=center>
 <font color="FFFFFF">${alerta}</font></td></tr></table>`}</body></html>`;
const opcoes = (raio, aviso = '') => `<html><body><td width=80>
            Raio (${raio})
        </td><combobox var=Radius list="${raio};100;200;300;1300;1400" width=100>
 <button value="Set" action="bypass autofarm options radius $Radius" width=60>${aviso && `${aviso}<br>`}</body></html>`;
const areas = '<html><body><button value="Open" action="bypass autofarm list_areas OPEN"></body></html>';

/** Relógio de mão, para não esperar de verdade. */
function mesa({ vivo = true } = {}) {
  const m = { t: 0, mandados: [], paginas: [], avisos: [], marcados: [] };
  m.deps = {
    enviar: c => { if (vivo) m.mandados.push(c); return vivo; },
    mostrarPagina: h => m.paginas.push(h), avisar: a => m.avisos.push(a),
    agora: () => m.t,
    marcar: (f, ms) => { const x = { em: m.t + ms, f }; m.marcados.push(x); return x; },
    desmarcar: x => { m.marcados = m.marcados.filter(y => y !== x); },
  };
  m.passar = ms => {
    const fim = m.t + ms;
    for (;;) {
      const x = m.marcados.filter(y => y.em <= fim).sort((a, b) => a.em - b.em)[0];
      if (!x) break;
      m.t = x.em; m.marcados = m.marcados.filter(y => y !== x); x.f();
    }
    m.t = fim;
  };
  return m;
}

test('ligar usa a configuração do jogador, sem abrir a página, e acende pelo servidor', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.alternar();
  assert.deepEqual(m.mandados, ['autofarm change_status']);
  assert.deepEqual([farm.ligado, farm.esperando], [false, true]);
  farm.alternar();
  assert.equal(m.mandados.length, 1, 'toque duplo desligaria de novo');
  farm.time(2);
  assert.deepEqual([farm.ligado, farm.esperando], [true, false]);
  assert.equal(farm.consumir(indice('ON')), true, 'a página de confirmação não abre');
  m.passar(5000);
  assert.deepEqual(m.paginas, []);
  assert.equal(farm.consumir(indice('ON')), false, 'depois disso, página pedida pelo jogador abre');
});

test('na primeira vez o servidor escolhe a área e liga: nenhuma das três páginas aparece', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.alternar();
  assert.equal(farm.consumir(indice('OFF', 'It is necessary to select an area.')), true);
  assert.equal(farm.consumir(areas), true);
  assert.equal(farm.consumir(indice('ON')), true);
  farm.time(2);
  m.passar(5000);
  assert.deepEqual([m.paginas, m.avisos], [[], []]);
});

test('se o servidor recusa, a página com o motivo abre; se cala, o jogador é avisado', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  const nao = indice('OFF', 'It is not possible to start in the city');
  farm.alternar();
  assert.equal(farm.consumir(nao), true);
  m.passar(5000);
  assert.deepEqual(m.paginas, [nao]);
  assert.deepEqual([farm.ligado, farm.esperando], [false, false]);
  farm.alternar();
  m.passar(5000);
  assert.equal(m.avisos.length, 1);
});

test('o raio anda de 100 em 100 entre 100 e o teto do servidor, num pedido só por série de cliques', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.mudarRaio(1);
  assert.deepEqual(m.mandados, ['autofarm options'], 'primeiro pergunta o raio de agora');
  assert.equal(farm.consumir(opcoes(650)), true);
  assert.deepEqual([farm.raio, farm.teto], [700, 1400]);
  farm.mudarRaio(1); farm.mudarRaio(1);
  m.passar(1000);
  assert.deepEqual(m.mandados, ['autofarm options', 'autofarm options radius 900']);
  assert.equal(farm.consumir(opcoes(900)), true);
  for (let i = 0; i < 20; i++) farm.mudarRaio(1);
  assert.equal(farm.raio, 1400);
  for (let i = 0; i < 20; i++) farm.mudarRaio(-1);
  assert.equal(farm.raio, 100);
  m.passar(1000);
  assert.equal(m.mandados.at(-1), 'autofarm options radius 100');
});

test('cliques antes de saber o raio contam todos, com uma pergunta só', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.mudarRaio(1); farm.mudarRaio(1); farm.mudarRaio(1);
  assert.deepEqual(m.mandados, ['autofarm options']);
  farm.consumir(opcoes(700));
  assert.equal(farm.raio, 1000);
});

test('raio recusado volta ao valor do servidor e diz por quê, em português', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.perguntarRaio();
  farm.consumir(opcoes(900));
  farm.mudarRaio(1);
  m.passar(1000);
  farm.consumir(opcoes(900, 'Choose your area first.'));
  assert.equal(farm.raio, 900);
  assert.match(m.avisos[0], /área/);
  assert.equal(farm.consumir(opcoes(500)), false, 'página aberta pelo jogador não some');
  assert.equal(farm.raio, 500, 'mas o número acompanha');
});

test('página aberta pelo jogador logo depois de ligar aparece, mesmo com o pedido no ar', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const alvos = '<html><body><a action="bypass autofarm targets page 2">2</a></body></html>';
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.alternar();
  assert.equal(farm.consumir(alvos), false);
  assert.equal(farm.consumir(indice('ON')), true);
  assert.equal(farm.consumir(alvos), false);
  farm.abrir('autofarm list_areas');
  assert.equal(farm.consumir(areas), false, 'a lista de áreas também, quando foi ele que pediu');
  farm.abrir('autofarm index');
  assert.equal(farm.consumir(indice('ON')), false);
});

test('pergunta do raio sem resposta vence: avisa, e nada fica acumulado', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.mudarRaio(1); farm.mudarRaio(1);
  m.passar(15000);
  assert.equal(m.avisos.length, 1);
  farm.mudarRaio(1);
  assert.equal(m.mandados.length, 2, 'o clique seguinte pergunta de novo');
  m.passar(15000);
  assert.equal(farm.consumir(opcoes(700)), false);
  assert.equal(farm.raio, 700, 'cliques velhos não mudam o raio');
});

test('área recusada na primeira vez: abre a página com o motivo de verdade', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const longe = areas.replace('<body>', '<body>Area too far to be used.');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.alternar();
  farm.consumir(indice('OFF', 'It is necessary to select an area.'));
  farm.consumir(longe);
  m.passar(5000);
  assert.deepEqual(m.paginas, [longe]);
});

test('botão solto fora do círculo: passar o ponteiro depois não o arrasta', async () => {
  const { criarCirculo } = await modulo('js/ponte/circulo-do-autofarm.js');
  const naJanela = {};
  const farm = { ligado: false, esperando: false, raio: 900, teto: 1400 };
  const circulo = criarCirculo(documento(), farm, { abrir() {}, guarda: { getItem: () => null, setItem() {} }, janela: { innerWidth: 1200, innerHeight: 700, addEventListener(n, f) { naJanela[n] = f; } } });
  const { raiz } = circulo, antes = raiz.style.left;
  raiz.ouvintes.pointerdown({ button: 0, pointerId: 1, clientX: 900, clientY: 300, stopPropagation() {} });
  naJanela.pointermove({ buttons: 0, pointerId: 1, clientX: 700, clientY: 300 });
  assert.equal(raiz.style.left, antes);
  raiz.ouvintes.pointerdown({ button: 0, pointerId: 1, clientX: 900, clientY: 300, stopPropagation() {} });
  naJanela.pointermove({ buttons: 1, pointerId: 1, clientX: 700, clientY: 300 });
  assert.notEqual(raiz.style.left, antes);
});

test('o círculo pergunta o estado ao entrar e quando o título vira Auto Farming, sem abrir a página', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa(), farm = criarAutofarm(m.deps);
  farm.aoVerTitulo('');
  farm.aoVerTitulo('');
  m.passar(5000);
  assert.deepEqual(m.mandados, []);
  farm.aoVerTitulo('Auto Farming');
  m.passar(1000);
  assert.deepEqual(m.mandados, ['autofarm index']);
  assert.equal(farm.consumir(indice('ON')), true);
  assert.equal(farm.ligado, true);
  assert.equal(farm.consumir(indice('ON')), false, 'a próxima é do jogador');
  farm.perguntarEstado();
  farm.abrir('autofarm index');
  assert.equal(farm.consumir(indice('ON')), false, 'se ele pediu, abre');
});

test('fora do jogo nada é pedido, e página de NPC passa direto', async () => {
  const { criarAutofarm } = await modulo('js/ponte/autofarm.js');
  const m = mesa({ vivo: false }), farm = criarAutofarm(m.deps);
  farm.alternar(); farm.mudarRaio(1);
  assert.deepEqual([farm.esperando, m.mandados], [false, []]);
  const outra = mesa(), f2 = criarAutofarm(outra.deps);
  f2.alternar();
  assert.equal(f2.consumir('<html><body><a action="bypass -h npc_1_Quest">Oi</a></body></html>'), false);
});

test('o círculo: centro liga, − e + mudam o raio, a engrenagem abre a configuração do BrProject', async () => {
  const { criarCirculo } = await modulo('js/ponte/circulo-do-autofarm.js');
  const doc = documento(), feito = [];
  const farm = { ligado: false, esperando: false, raio: 900, teto: 1400, alternar: () => feito.push('liga'), mudarRaio: d => feito.push(d) };
  const circulo = criarCirculo(doc, farm, { abrir: c => feito.push(c), guarda: { getItem: () => null, setItem() {} }, janela: { innerWidth: 1200, innerHeight: 700, addEventListener() {} } });
  const botao = rotulo => todos(doc.body).find(e => e['aria-label']?.startsWith(rotulo));
  botao('Ligar autofarm').clicar();
  botao('Diminuir raio').clicar();
  botao('Aumentar raio').clicar();
  botao('Configurar').clicar();
  assert.deepEqual(feito, ['liga', -1, 1, 'autofarm index']);
  farm.ligado = true;
  circulo.pintar();
  assert.ok(botao('Desligar autofarm'));
  assert.match(circulo.raiz.className, /ligado/);
  assert.ok(todos(doc.body).some(e => e.textContent === '900'));
});

test('o círculo cabe na tela mesmo com posição guardada de outra tela, ou estragada', async () => {
  const { lerLugar } = await modulo('js/ponte/circulo-do-autofarm.js');
  const tela = { innerWidth: 1000, innerHeight: 600 };
  const p = lerLugar('{"x":5000,"y":-40,"recolhido":true}', tela);
  assert.ok(p.x < 1000 && p.x > 700 && p.y >= 0 && p.recolhido === true);
  for (const ruim of [null, '{', '[]', '{"x":"a"}']) {
    const q = lerLugar(ruim, tela);
    assert.ok(q.x >= 0 && q.x < 1000 && q.y >= 0 && q.y < 600 && q.recolhido === false, String(ruim));
  }
});

test('menu de baixo: mesmos botões na ordem da Silent, com o mapa; sem a imagem o medalhão fica; e recolhe', async () => {
  const { vestirMenu } = await modulo('js/ponte/menu-de-baixo.js');
  const doc = documento(), feito = [], guarda = { v: null, getItem() { return this.v; }, setItem(_, v) { this.v = v; } };
  const comClasses = e => { const c = new Set(); e.classList = { add: x => c.add(x), toggle: (x, v) => (v ? c.add(x) : c.delete(x)), contains: x => c.has(x) }; return e; };
  const criar = doc.createElement;
  doc.createElement = t => comClasses(criar(t));
  const root = doc.createElement('div');
  const buttons = Object.fromEntries(['BtnCharInfo', 'BtnInventory', 'BtnActions', 'BtnSkills', 'BtnQuest', 'BtnClan', 'BtnMacro', 'BtnFriends', 'BtnMarket', 'BtnSystemMenu'].map(id => {
    const b = doc.createElement('div'); b.dataset.id = id; b.textContent = 'medalhão'; root.appendChild(b); return [id, b];
  }));
  vestirMenu(doc, { root, buttons, onAction: id => feito.push(id) }, { guarda });
  assert.deepEqual(root.children.map(b => b.dataset.id).filter(Boolean), ['BtnMarket', 'BtnFriends', 'BtnMacro', 'BtnCharInfo', 'BtnSkills', 'BtnActions', 'BtnInventory', 'BtnMap', 'BtnClan', 'BtnQuest', 'BtnSystemMenu']);
  root.children.find(b => b.dataset.id === 'BtnMap').clicar();
  assert.ok(feito.includes('BtnMap'));
  assert.equal(buttons.BtnClan.children.length, 0, 'imagem ainda não chegou');
  todos(root).find(e => e['aria-label'] === 'Recolher').clicar();
  assert.ok(root.classList.contains('recolhido'));
  assert.equal(guarda.v, '1');
});
