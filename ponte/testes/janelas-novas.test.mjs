// O que as janelas ganharam no jogo novo.   node --test ponte/testes/janelas-novas.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { montar, DADOS } from '../montar.mjs';
import { documento, no, todos } from './dom-falso.mjs';

globalThis.location ??= { search: '' };   // skin.js e wndmgr.js leem o navegador ao serem importados
globalThis.window ??= { addEventListener() {} };
const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'janelas-'));
test.after(() => fs.rmSync(saida, { recursive: true, force: true }));
montar({ saida });
fs.writeFileSync(path.join(saida, 'package.json'), '{"type":"module"}');
const modulo = rel => import(pathToFileURL(path.join(saida, rel)).href);
const ler = rel => fs.readFileSync(path.join(saida, rel), 'utf8');
const semDados = { skip: !fs.existsSync(path.join(DADOS, 'assets/gamedata')) && 'precisa dos dados do jogo (docs/DADOS.md)' };
const gamedata = nome => JSON.parse(fs.readFileSync(path.join(DADOS, 'assets/gamedata', nome), 'utf8'));

// --- 1. botões à vista no celular ----------------------------------------------

/** A janela com os botões onde o `interface.json` do cliente os põe (y já dentro da janela). */
function janelaDoCliente(nome, botoes) {
  const w = gamedata('interface.json').windows.find(x => x.name === nome);
  assert.ok(w, nome);
  const janela = { root: no(), bar: no(), body: no(), backdrop: no() };
  janela.root.append(janela.bar, janela.body);
  janela.body.appendChild(janela.backdrop);
  janela.root.style.display = 'block';
  janela.bar.style.height = '20px';
  janela.body.style.height = `${w.height}px`;
  const lista = botoes.map(n => {
    const c = w.children.find(x => x.name === n);
    assert.ok(c, `${nome}.${n}`);
    const b = no();
    Object.assign(b.style, { top: `${c.y}px`, height: `${c.height}px` });
    janela.body.appendChild(b);
    return b;
  });
  return { janela, lista, altura: w.height };
}

/** Onde o botão aparece na tela: a janela corta em `tela - 20`; no corpo que rola só vale o que cabe. */
function visivel(janela, botao, tela) {
  const n = v => parseFloat(v) || 0;
  const emRodape = botao.parentElement !== janela.body;
  const corpo = n(janela.body.style.height);
  const fim = n(botao.style.top) + n(botao.style.height);
  if (!emRodape && janela.body.style.overflowY === 'auto' && fim > corpo) return false;
  const base = n(janela.bar.style.height) + (emRodape ? corpo : 0) + fim;
  return base <= tela - 20;
}

const CASOS = [
  ['TradeWnd', ['OKButton', 'CancelButton'], 6],
  ['PrivateShopWnd', ['OKButton', 'StopButton', 'MessageButton'], 44],
  ['MultiSellWnd', ['OKButton', 'CancelButton'], 6],
];

for (const tela of [390, 412]) {
  for (const [nome, botoes, sobra] of CASOS) {
    test(`${nome}: os botões ficam à vista numa tela de ${tela} de altura`, semDados, async () => {
      const { ajustarAoCelular } = await modulo('js/ponte/caber.js');
      const { janela, lista } = janelaDoCliente(nome, botoes);
      assert.equal(lista.every(b => visivel(janela, b, tela)), false, 'sem o ajuste já caberia: o teste não prova nada');
      ajustarAoCelular(janela, () => lista[0], { sobra, telaH: () => tela, movel: () => true, doc: documento() })();
      for (const b of lista) assert.ok(visivel(janela, b, tela), botoes[lista.indexOf(b)]);
      const total = 20 + parseFloat(janela.body.style.height) + parseFloat(janela.root.children.at(-1).style.height);
      assert.ok(total <= tela - 20, `${total}`);
    });
  }
}

test('tela alta ou computador: a janela fica como no cliente anterior, e volta ao normal ao girar', semDados, async () => {
  const { ajustarAoCelular } = await modulo('js/ponte/caber.js');
  const { janela, lista, altura } = janelaDoCliente('TradeWnd', ['OKButton']);
  const topo = lista[0].style.top;
  let tela = 390;
  const ajustar = ajustarAoCelular(janela, () => lista[0], { telaH: () => tela, movel: () => true, doc: documento() });
  ajustar();
  tela = 900;
  ajustar();
  assert.equal(janela.body.style.height, `${altura}px`);
  assert.equal(lista[0].parentElement, janela.body);
  assert.equal(lista[0].style.top, topo);
  assert.equal(janela.root.children.length, 2);
  ajustarAoCelular(janela, () => lista[0], { telaH: () => 390, movel: () => false, doc: documento() })();
  assert.equal(janela.body.style.height, `${altura}px`);
});

test('com o teclado aberto num campo a janela não se mexe; ao sair dele, se ajusta', semDados, async () => {
  const { ajustarAoCelular } = await modulo('js/ponte/caber.js');
  const { janela, lista, altura } = janelaDoCliente('TradeWnd', ['OKButton']);
  let sair = null;
  const doc = documento();
  doc.activeElement = { tagName: 'INPUT', addEventListener: (_, f) => { sair = f; } };
  janela.root.contains = el => el === doc.activeElement;
  ajustarAoCelular(janela, () => lista[0], { telaH: () => 390, movel: () => true, doc })();
  assert.equal(janela.body.style.height, `${altura}px`);
  doc.activeElement = null;
  sair();
  await new Promise(r => setTimeout(r, 5));
  assert.notEqual(janela.body.style.height, `${altura}px`);
});

// --- 2. loja de criação ---------------------------------------------------------

test('as ações 37 e 51 abrem a loja de criação, levantando antes', async () => {
  const { initActions, dispatchAction } = await modulo('js/actions.js');
  const enviados = [], falas = [];
  let adiado = null;
  initActions({ net: { send: (op, f) => enviados.push([op, f]) }, isOnline: () => true, isMobile: true,
    say: t => falas.push(t), levantarPara: f => { adiado = f; } });
  for (const id of [37, 51]) {
    assert.equal(dispatchAction(id), true);
    assert.equal(enviados.length, 0, 'só depois de levantar');
    adiado();
    assert.deepEqual(enviados.pop(), ['action', { actionId: id, ctrl: false, shift: false }]);
  }
  assert.deepEqual(falas, []);
  assert.match(ler('js/app/window-events.js'), /function levantarPara\(fazer\) \{\s*if \(app\.session\.selfSitting && !app\.session\.selfStoreOpen\)/);
});

// --- 3. destruir e cristalizar --------------------------------------------------

test('o cartão do item destrói sempre e cristaliza só quando dá', () => {
  const s = ler('js/ui/inventorywnd.js');
  assert.match(s, /sc-popup-destroy-btn[^\n]*>Destruir</);
  assert.match(s, /this\._podeCristalizar\(item\) \? '<button[^\n]*>Cristalizar</);
  assert.match(s, /this\.requestItemAction\(acao, item\.objectId, \{ source: item\.equipped \? 'equip' : this\._paneOf\(item\) \}\)/);
  const corpo = /  _podeCristalizar\(item\) \{\n([\s\S]*?)\n  \}\n/.exec(s)[1];
  const pode = new Function('item', corpo);
  const janela = (skill, crystallizable, aba = 'inventory') => ({ getCharSheet: () => ({ crystallizeAbility: skill }),
    meta: { 5: { crystallizable } }, _paneOf: () => aba });
  assert.equal(pode.call(janela(1, 1), { itemId: 5 }), true);
  assert.equal(pode.call(janela(0, 1), { itemId: 5 }), false, 'sem a habilidade');
  assert.equal(pode.call(janela(1, 0), { itemId: 5 }), false, 'item sem cristal');
  assert.equal(pode.call(janela(1, 1, 'quest'), { itemId: 5 }), false, 'item de missão');
});

// --- 4. forçar ------------------------------------------------------------------

test('sem forçar a magia sai como antes; forçando leva ctrl, e desliga ao trocar de alvo', async () => {
  const f = await modulo('js/ponte/forcar.js');
  (await modulo('js/actions.js')).initActions({ isMobile: false });
  const motor = [];
  f.ligarForcar({ aoMudar: v => motor.push(v) });
  assert.deepEqual(f.modificadoresDaMagia(), {});
  assert.deepEqual(f.modificadoresDaMagia({ ctrlKey: true, shiftKey: true }), { ctrl: true, shift: true });
  f.alvoMudou(10);
  f.forcar(true);
  assert.deepEqual(f.modificadoresDaMagia(), { ctrl: true });
  f.alvoMudou(10);
  assert.equal(f.forcado(), true, 'o mesmo alvo não desliga');
  f.alvoMudou(11);
  assert.equal(f.forcado(), false);
  f.forcar(true);
  f.alvoMudou(null);
  assert.equal(f.forcado(), false, 'tirar o alvo também desliga');
  assert.deepEqual(motor, [true, false, true, false]);
  assert.match(ler('js/app/combat.js'), /\.\.\.modificadoresDaMagia\(\),\n\s*\}\);/);
});

test('o botão mostra o estado e só aparece com alvo', async () => {
  const f = await modulo('js/ponte/forcar.js');
  const doc = documento();
  f.forcar(false); f.alvoMudou(null);
  const { botao, pintar } = f.criarBotaoForcar(doc);
  assert.equal(botao.style.display, 'none');
  f.alvoMudou(3); pintar();
  assert.equal(botao.style.display, 'block');
  botao.clicar();
  assert.equal(botao.textContent, 'Forçar: ligado');
  assert.equal(botao['aria-pressed'], 'true');
  botao.clicar();
  assert.equal(botao.textContent, 'Forçar');
});

// --- 5. comandos ----------------------------------------------------------------

test('o chat deixa passar os comandos conhecidos e recusa os outros em português', async () => {
  const { COMANDOS_DO_SERVIDOR, comandoDeBarra } = await modulo('js/ponte/comandos.js');
  assert.equal(COMANDOS_DO_SERVIDOR['/unstuck'], 52);
  assert.equal(COMANDOS_DO_SERVIDOR['/loc'], 0);
  assert.equal(comandoDeBarra('/UnStuck '), '/unstuck');
  assert.equal(comandoDeBarra('/sit'), '/sit');
  assert.equal(comandoDeBarra('/socialdance'), '/socialdance');
  assert.equal(comandoDeBarra('/constructor'), null);
  assert.match(ler('js/chat.js'), /const barra = comandoDeBarra\(text\);\n\s*if \(barra\) return this\.onSend/);
  assert.match(ler('js/chat.js'), /Comando desconhecido/);
  assert.match(ler('js/app/ui.js'), /send\('userCommand', \{ id: COMANDOS_DO_SERVIDOR\[text\] \}\)/);
});

// --- 6. onde renascer -----------------------------------------------------------

function telaDeMorte() {
  const doc = documento();
  const caixa = no();
  const cidade = no('button');
  Object.assign(cidade, { id: 'respawn-btn', textContent: 'Respawn' });
  caixa.appendChild(cidade);
  doc.body.appendChild(caixa);
  return { doc, caixa, cidade };
}

test('sem respawnOptions a tela de morte fica como era', async () => {
  const { montarBotoes } = await modulo('js/ponte/renascer.js');
  const { doc, caixa, cidade } = telaDeMorte();
  montarBotoes(doc, undefined, () => {});
  assert.equal(caixa.children.length, 1);
  assert.equal(cidade.textContent, 'Respawn');
  assert.equal(cidade.dataset.tipo, undefined);
  assert.match(ler('js/app/combat.js'), /send\('respawn', document\.getElementById\('respawn-btn'\)\.dataset\.tipo \? \{ type: 0 \} : \{\}\)/);
});

test('só aparecem os lugares verdadeiros, cada um com o seu tipo', async () => {
  const { montarBotoes } = await modulo('js/ponte/renascer.js');
  const { doc, caixa, cidade } = telaDeMorte();
  const tipos = [];
  montarBotoes(doc, { village: true, clanHall: true, castle: false, siegeFlag: true }, t => tipos.push(t));
  assert.deepEqual(caixa.children.map(b => b.textContent), ['Cidade', 'Sede do clã', 'Acampamento do cerco']);
  caixa.children.slice(1).forEach(b => b.clicar());
  assert.deepEqual(tipos, [1, 3]);
  assert.equal(cidade.dataset.tipo, '0');
  montarBotoes(doc, { village: false, castle: true }, () => {});
  assert.equal(cidade.style.display, 'none');
  assert.deepEqual(caixa.children.slice(1).map(b => b.textContent), ['Castelo']);
  montarBotoes(doc, { village: false }, () => {});
  assert.equal(cidade.style.display, '', 'nunca sem botão');
  montarBotoes(doc, null, () => {});
  assert.equal(caixa.children.length, 1);
  assert.equal(cidade.textContent, 'Respawn');
});

// --- 7. saque -------------------------------------------------------------------

test('o convite leva a regra de saque e o recebido a mostra', async () => {
  const { convidarComSaque, textoDoSaque } = await modulo('js/ponte/saque.js');
  const enviados = [];
  const net = { send: (op, f) => (enviados.push([op, f]), true) };
  let escolha = 3;
  convidarComSaque(net, () => escolha);
  net.send('partyInvite', { name: 'Ana' });
  escolha = undefined;
  net.send('partyInvite', { name: 'Bia' });
  net.send('say', { text: 'oi' });
  assert.deepEqual(enviados, [['partyInvite', { name: 'Ana', loot: 3 }], ['partyInvite', { name: 'Bia', loot: 0 }], ['say', { text: 'oi' }]]);
  assert.equal(textoDoSaque(1), 'Saque: aleatório.');
  assert.equal(textoDoSaque(undefined), '');
  assert.match(ler('js/app/window-events.js'), /showAsk\(msg\.from, msg\.loot\)/);
  assert.match(ler('js/ui/partywnd.js'), /textoDoSaque\(loot\)/);
  assert.match(ler('js/ui/options/option-defs.js'), /key: 'partyLoot'/);
  assert.match(ler('js/ui/optionwnd.js'), /partyLoot: 0,/);
});

// --- 8. duelo -------------------------------------------------------------------

test('o placar mostra o rival, some no fim do duelo e os avisos são em português', async () => {
  const { criarPlacarDeDuelo } = await modulo('js/ponte/duelo.js');
  const ouvintes = {};
  const net = { on: (op, f) => (ouvintes[op] ||= []).push(f) };
  const dizer = (op, m = {}) => ouvintes[op].forEach(f => f(m));
  const doc = documento();
  const { raiz } = criarPlacarDeDuelo(net, { doc, eu: () => 1 });
  const textos = () => todos(raiz).map(e => e.textContent).filter(Boolean);
  const rival = { objId: 2, name: 'Rival', level: 40, curHp: 50, maxHp: 100, curMp: 10, maxMp: 20, curCp: 5, maxCp: 5 };
  dizer('duelUpdateUserInfo', { ...rival, objId: 1, name: 'Eu' });
  assert.equal(raiz.style.display, 'none');
  dizer('duelUpdateUserInfo', rival);
  dizer('duelUpdateUserInfo', { ...rival, curHp: 30 });
  assert.equal(raiz.style.display, 'flex');
  assert.equal(raiz.children.length, 1);
  assert.deepEqual(textos(), ['Rival', 'Nv 40', 'CP 5 / 5', 'HP 30 / 100', 'MP 10 / 20']);
  dizer('duelUpdateUserInfo', { ...rival, objId: 3, name: 'Outro' });
  assert.equal(raiz.children.length, 2);
  dizer('duelEnd');
  assert.equal(raiz.style.display, 'none');
  const avisos = ler('js/app/window-events.js');
  assert.match(avisos, /DUELO: PREPARE-SE!/);
  assert.doesNotMatch(avisos, /Duel(ed)? (started|ended)|DUEL FINISHED/);
});

// --- 9, 10, 11 ------------------------------------------------------------------

test('menu do sistema: as quatro linhas mortas abrem as janelas', () => {
  const menu = ler('js/ui/menuwnd.js'), hud = ler('js/app/windows-hud.js');
  assert.doesNotMatch(/const SYSMENU_ROWS = \[[\s\S]*?\];/.exec(menu)[0], /enabled: false/);
  for (const [linha, janela] of [['btnBBS', 'boardWnd'], ['btnMacro', 'macroWnd'], ['btnPetition', 'petitionWnd'], ['btnHelpHtml', 'abrirAjuda']]) {
    assert.match(hud, new RegExp(`${linha}: \\(\\) => app\\.ui\\.${janela}`), linha);
  }
});

test('a ajuda lista os comandos que o chat aceita', async () => {
  const fonte = ler('js/ponte/ajuda.js');
  const { COMANDOS_DO_SERVIDOR } = await modulo('js/ponte/comandos.js');
  for (const c of ['/unstuck', '/loc', '/time', '/partyinfo']) assert.ok(c in COMANDOS_DO_SERVIDOR && fonte.includes(c), c);
});

test('Esc manda cancelar também sem alvo (para a conjuração)', () => {
  assert.match(ler('js/app/input.js'), /if \(!WndMgr\.closeTopmost\(\)\) \{\s*if \(app\.combat\.combat\.targetId != null\) app\.combat\.combat\.clearTarget\(\);\s*\/\/[^\n]*\n\s*if \(app\.session\.online\) app\.world\.net\.send\('cancelTarget', \{\}\);/);
});

test('Esc no meio de uma magia cancela a magia e deixa as janelas e o alvo', () => {
  const corpo = ler('js/app/input.js').match(/if \(e\.code === 'Escape'\) \{([\s\S]*?)\n        \}\n/)[1];
  const apertar = new Function('app', 'WndMgr', corpo);
  const cena = cast => {
    const feito = [];
    const app = { session: { online: true }, world: { net: { send: op => feito.push(op) } },
      combat: { skillBar: { cast }, combat: { targetId: 7, clearTarget: () => feito.push('largou o alvo') } } };
    apertar(app, { closeTopmost: () => { feito.push('fechou janela'); return true; } });
    return feito;
  };
  assert.deepEqual(cena({ skillId: 1177 }), ['cancelTarget']);
  assert.deepEqual(cena(null), ['fechou janela']);
  assert.deepEqual(cena({ skillId: null, gauge: 'blue' }), ['cancelTarget']);
  assert.deepEqual(cena({ skillId: null, gauge: 'cyan' }), ['fechou janela'], 'barra de fôlego não é magia');
});

test('o aviso de missão sai de dados que já existem e o diário leva ao mapa', semDados, async () => {
  const { dadosDoAviso } = await modulo('js/ponte/missao.js');
  const d = await dadosDoAviso(async url => ({ ok: true, json: async () => gamedata(path.basename(url)) }));
  assert.equal(d.layout.button.sourceTextures.length, 5);
  assert.ok(d.strings.find(s => s.id === d.layout.behavior.labelId));
  assert.ok(gamedata('quests.json').records.filter(q => q.targetLoc?.[0]).length > 1500);
  const diario = ler('js/ui/questwnd.js');
  assert.match(diario, /'Ver no mapa'/);
  assert.match(diario, /setMarker\(\{ x, y, name: data\.targetName \|\| data\.journal \}\)/);
});

// --- 16. qualquer jogador muda o próprio título ---------------------------------

test('o campo do título aparece para quem não é nobre nem tem clã, e pede a troca do próprio', async () => {
  globalThis.document ??= documento();
  const { renderOwnTitle } = await modulo('js/ui/clantabs.js');
  const pedidos = [];
  const ex = { state: { self: { noble: false, privileges: 0, title: 'L2 Exemplo' }, drafts: {} }, send: (...a) => pedidos.push(a) };
  const linha = no();
  renderOwnTitle(linha, ex, { clan: null, getSelfName: () => 'Humano' });
  const campo = todos(linha).find(n => n.dataset?.key === 'myTitle');
  assert.equal(campo?.value, 'L2 Exemplo');
  campo.value = '';
  todos(linha).find(n => n.textContent === 'Usar título').clicar();
  assert.deepEqual(pedidos, [['clanTitle', { name: 'Humano', title: '' }]]);
  assert.match(ler('js/ui/charpanel-pages.js'), /if \(!clan\) \{[\s\S]{0,420}renderOwnTitle\(titulo, ex, w\)/);
});
