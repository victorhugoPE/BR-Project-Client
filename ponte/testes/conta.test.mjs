// Preferências que seguem a conta, lugares das janelas e os botões de voltar ao padrão.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { montar } from '../montar.mjs';
import { no } from './dom-falso.mjs';

// o relógio do jogo (gameclock.js) liga um intervalo ao ser lido, e ele seguraria o teste aberto
const repetirDeVerdade = globalThis.setInterval;
globalThis.setInterval = (...a) => repetirDeVerdade(...a).unref();
globalThis.location ??= { search: '' };
globalThis.window ??= { addEventListener() {} };
const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'conta-'));
test.after(() => fs.rmSync(saida, { recursive: true, force: true }));
montar({ saida });
fs.writeFileSync(path.join(saida, 'package.json'), '{"type":"module"}');
const modulo = rel => import(pathToFileURL(path.join(saida, rel)).href);

const cofre = (inicio = {}) => { const m = new Map(Object.entries(inicio)); return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const TELA = { w: 1471, h: 770 };

/** Um servidor com várias contas, e quantas abas se quiser em quantos navegadores se quiser. */
function servidor() {
  const contas = {};
  const abas = [];
  return {
    contas,
    aba(ligar, { guarda = cofre(), conta = 'a', personagens = ['Tester'], personagem = personagens[0], tela = TELA, conhece = true } = {}) {
      const ouvintes = {}, daJanela = {}, n = { guarda, aplicadas: [], mandados: 0, confirma: true, t: 0 };
      const janela = { innerWidth: tela.w, innerHeight: tela.h, addEventListener: (nome, f) => { daJanela[nome] = f; } };
      const net = {
        on: (op, f) => { (ouvintes[op] ??= []).push(f); },
        send: (op, msg) => {
          if (!conhece) return true;
          const m = JSON.parse(JSON.stringify(msg));
          if (op === 'prefsGet') n.ouvir('prefs', { profile: 'pc', account: `id-${conta}`, screen: contas[conta]?.screen ?? null, data: contas[conta]?.data ?? null });
          else { n.mandados += 1; if (n.confirma) { contas[conta] = { screen: m.screen, data: m.data }; n.ouvir('prefsSaved', { profile: 'pc', n: m.n }); } }
          return true;
        },
      };
      n.ouvir = (op, msg) => { for (const f of ouvintes[op] ?? []) f(msg); };
      ligar(net, { perfil: 'pc', nome: () => personagem, aplicar: tudo => n.aplicadas.push(tudo), guarda, janela, repetir: f => { n.tique = f; }, agora: () => n.t });
      n.passar = () => { for (let i = 0; i < 2; i++) { n.t += 1500; n.tique(); } };
      n.entrar = () => { n.ouvir('auth_ok', { chars: personagens.map(name => ({ name })) }); return n; };
      n.mudar = (k, v) => {      // como o navegador: as outras abas dele recebem `storage`
        guarda.setItem(k, v);
        for (const o of abas) if (o !== n && o.guarda === guarda) o.outraAba(k, v);
      };
      n.outraAba = (k, v) => daJanela.storage({ key: k, newValue: v });
      n.redimensionar = (w, h) => { janela.innerWidth = w; janela.innerHeight = h; daJanela.resize(); };
      n.fechar = () => daJanela.pagehide();
      abas.push(n);
      return n;
    },
  };
}
const pos = (left, top = 10) => JSON.stringify({ ChatWnd: { left, top } });

test('o que um navegador muda, o outro recebe ao entrar; e o que já existia aqui sobe na primeira vez', async () => {
  const { ligarPreferencias } = await modulo('js/ponte/preferencias.js');
  const s = servidor();
  const casa = s.aba(ligarPreferencias, { guarda: cofre({ 'brpc.wndpos': pos(10), 'brpc.barras.Tester': '{"page":1}', 'brpc.savedAccounts': 'segredo' }) });
  casa.passar();
  assert.deepEqual(s.contas, {}, 'antes de entrar na conta nada sai');
  casa.entrar();
  assert.deepEqual(Object.keys(s.contas.a.data), ['brpc.wndpos', 'brpc.barras.Tester'], 'conta e senha nunca vão');
  casa.passar(); casa.passar();
  assert.equal(casa.mandados, 1, 'sem mudança, sem novo envio');
  const trabalho = s.aba(ligarPreferencias, { guarda: cofre({ 'brpc.radarSize': '300' }) }).entrar();
  assert.deepEqual(trabalho.aplicadas, [true]);
  assert.equal(trabalho.guarda.getItem('brpc.barras.Tester'), '{"page":1}');
  assert.equal(trabalho.guarda.getItem('brpc.radarSize'), null, 'a conta vale mais que o resto deste navegador');
});

test('duas abas do mesmo navegador com contas diferentes não trocam o arranjo', async () => {
  const { ligarPreferencias } = await modulo('js/ponte/preferencias.js');
  const s = servidor(), guarda = cofre();
  const a = s.aba(ligarPreferencias, { guarda, conta: 'a', personagens: ['Ana'] }).entrar();
  const b = s.aba(ligarPreferencias, { guarda, conta: 'b', personagens: ['Bia'] }).entrar();
  a.mudar('brpc.wndpos', pos(100)); a.passar(); b.passar();
  b.mudar('brpc.wndpos', pos(200)); a.passar(); b.passar(); a.passar();
  assert.equal(s.contas.a.data['brpc.wndpos'], pos(100));
  assert.equal(s.contas.b.data['brpc.wndpos'], pos(200));
});

test('mudar o tamanho da janela do navegador e voltar não estraga as posições, nem na conta', async () => {
  const { ligarPreferencias } = await modulo('js/ponte/preferencias.js');
  const s = servidor();
  const n = s.aba(ligarPreferencias, { tela: { w: 1920, h: 1000 } }).entrar();
  n.mudar('brpc.wndpos', pos(1500)); n.passar();
  n.redimensionar(1280, 700);
  assert.equal(n.guarda.getItem('brpc.wndpos'), pos(860));
  assert.equal(n.aplicadas.at(-1), false, 'só as posições');
  n.mudar('brpc_options', '{"fov":80}'); n.passar();
  assert.deepEqual(s.contas.a.screen, { w: 1920, h: 1000 }, 'a posição vai com a tela em que foi posta');
  assert.equal(s.contas.a.data['brpc.wndpos'], pos(1500));
  n.redimensionar(600, 400); n.redimensionar(1920, 1000);
  assert.equal(n.guarda.getItem('brpc.wndpos'), pos(1500));
  // reabrir o navegador com outro tamanho, sem gateway
  const depois = s.aba(ligarPreferencias, { guarda: n.guarda, tela: { w: 1280, h: 700 }, conhece: false });
  assert.equal(depois.guarda.getItem('brpc.wndpos'), pos(860));
});

test('gravação que se perdeu é repetida, e não é desfeita no próximo login', async () => {
  const { ligarPreferencias } = await modulo('js/ponte/preferencias.js');
  const s = servidor();
  const n = s.aba(ligarPreferencias).entrar();
  n.mudar('brpc.wndpos', pos(1)); n.passar();
  n.confirma = false;
  n.mudar('brpc.wndpos', pos(2)); n.passar();
  const antes = n.mandados;
  n.passar();
  assert.equal(n.mandados, antes, 'espera a resposta');
  n.t += 10000; n.tique();
  assert.equal(n.mandados, antes + 1);
  n.mudar('brpc.wndpos', pos(3)); n.fechar();
  assert.equal(s.contas.a.data['brpc.wndpos'], pos(1), 'o servidor ficou para trás');
  // outra conta passa por este navegador no meio do caminho
  s.aba(ligarPreferencias, { guarda: n.guarda, conta: 'b' }).entrar().mudar('brpc.wndpos', pos(999));
  const volta = s.aba(ligarPreferencias, { guarda: n.guarda }).entrar();
  assert.equal(volta.guarda.getItem('brpc.wndpos'), pos(3));
  volta.passar();
  assert.equal(s.contas.a.data['brpc.wndpos'], pos(3));
  assert.deepEqual([...volta.guarda.m.keys()].filter(k => k.startsWith('brpc.prefs.pendente.id-a')), [], 'confirmada, a cópia sai');
});

test('cada personagem tem o seu arranjo; o de quem foi apagado sai da conta', async () => {
  const { ligarPreferencias } = await modulo('js/ponte/preferencias.js');
  const s = servidor(), dois = ['Mago', 'Arqueiro'];
  const a = s.aba(ligarPreferencias, { personagens: dois, personagem: 'Mago' }).entrar();
  a.mudar('brpc.barras.Mago', '1'); a.passar();
  const b = s.aba(ligarPreferencias, { personagens: dois, personagem: 'Arqueiro' }).entrar();
  b.mudar('brpc.barras.Arqueiro', '2'); b.passar();
  assert.deepEqual(s.contas.a.data, { 'brpc.barras.Mago': '1', 'brpc.barras.Arqueiro': '2' });
  const c = s.aba(ligarPreferencias, { personagens: ['Arqueiro'] }).entrar(); c.passar();
  assert.deepEqual(s.contas.a.data, { 'brpc.barras.Arqueiro': '2' });
});

test('gateway antigo não responde: tudo continua valendo neste navegador', async () => {
  const { ligarPreferencias } = await modulo('js/ponte/preferencias.js');
  const s = servidor();
  const n = s.aba(ligarPreferencias, { conhece: false, guarda: cofre({ 'brpc.wndpos': pos(5) }) }).entrar();
  n.passar();
  assert.deepEqual(s.contas, {});
  assert.equal(n.guarda.getItem('brpc.wndpos'), pos(5));
});

test('em tela de outro tamanho, o que estava à direita ou embaixo continua junto da borda, e à vista', async () => {
  const { reancorar } = await modulo('js/ponte/preferencias.js');
  const dados = { 'brpc.wndpos': JSON.stringify({ ChatWnd: { left: 8, top: 575 }, Radar: { left: 1255, top: 14 } }), 'brpc.autofarm.T': '{"x":1170,"y":503,"recolhido":true}', 'brpc.autofarm.Z': '{', brpc_options: '{"fov":65}' };
  const r = reancorar(dados, TELA, { w: 1920, h: 1000 });
  assert.deepEqual(JSON.parse(r['brpc.wndpos']), { ChatWnd: { left: 8, top: 805 }, Radar: { left: 1704, top: 14 } });
  assert.deepEqual(JSON.parse(r['brpc.autofarm.T']), { x: 1619, y: 733, recolhido: true });
  assert.equal(r['brpc.autofarm.Z'], '{');
  assert.equal(r.brpc_options, dados.brpc_options);
  const menor = JSON.parse(reancorar(dados, { w: 1000, h: 500 }, { w: 900, h: 300 })['brpc.wndpos']);
  assert.ok(menor.Radar.left <= 860 && menor.ChatWnd.top <= 260);
});

test('a barra de atalhos fica no meio do vão entre o chat e o menu, com o pé a 9 px da borda', async () => {
  const { lugarDaBarra } = await modulo('js/ponte/lugares.js');
  const p = lugarDaBarra({ chat: { right: 356 }, menu: { left: 1023 }, barra: { width: 504 }, pe: 40, tela: TELA });
  assert.deepEqual(p, { left: 438, top: 721 });
  const estreita = lugarDaBarra({ chat: { right: 356 }, menu: { left: 500 }, barra: { width: 504 }, pe: 40, tela: { w: 800, h: 600 } });
  assert.ok(estreita.left >= 0 && estreita.left + 504 <= 800);
});

test('vídeo no padrão: só mexe no vídeo; som, chat e alvo ficam', async () => {
  const { videoAoPadrao, chavesDeVideo } = await modulo('js/ponte/opcoes-padrao.js');
  const chaves = chavesDeVideo();
  assert.ok(chaves.includes('shadows') && !chaves.some(k => k.startsWith('audio') || /Opacity$/.test(k)));
  const postas = {};
  const ow = { mobile: true, defaults: { shadows: true, postProcessEnabled: true, audioMaster: 0.7 }, settings: { shadows: false, postProcessEnabled: true, audioMaster: 0 }, _set(k, v) { postas[k] = v; }, _render() {} };
  videoAoPadrao(ow);
  assert.deepEqual(postas, { shadows: true, postProcessEnabled: false });
});

test('voltar ao padrão pede confirmação, e desiste sozinho', async () => {
  const { botaoComConfirmacao } = await modulo('js/ponte/opcoes-padrao.js');
  let feito = 0, vencer = null;
  const b = botaoComConfirmacao({ createElement: no }, no(), 'Janelas no padrão', () => { feito += 1; }, { marcar: f => { vencer = f; return 1; }, desmarcar() {} });
  b.clicar();
  assert.equal(feito, 0);
  assert.match(b.textContent, /confirmar/);
  vencer();
  assert.equal(b.textContent, 'Janelas no padrão');
  b.clicar(); b.clicar();
  assert.equal(feito, 1);
});
