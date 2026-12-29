// Ponte: o main.js do cliente anterior com o motor (Worker) no lugar da cena 3D. As partes das janelas
// são os arquivos do cliente anterior, sem mudança; as que mexem na cena vêm de ponte/mundo.js.
// montar.mjs grava este arquivo como js/main.js e confere que nenhuma parte nova do
// main.js do cliente anterior ficou de fora.
import { horaDoJogo } from '../entrada/hora.js';
import '../settings-boot.js';   // primeiro: migra as opções salvas antes de qualquer leitura
import '../gameclock.js';
import { shotMeta } from '../gamedata.js';
import { audio } from '../audio.js';
import { gameSound } from '../gamesound.js';
import { NpcHtml } from '../ui/npchtml.js';
import { Skin } from '../ui/skin.js';
import { Font } from '../ui/font.js';
import { Layout } from '../ui/layout.js';
import { loadExpTable } from '../ui/statuswnd.js';
import { loadSkillTypes } from '../ui/skillwnd.js';
import { loadSkillClass } from '../skills.js';
import { createShell } from '../app/shell.js';
import { createSession } from '../app/session.js';
import { createUi } from '../app/ui.js';
import { createCombat } from '../app/combat.js';
import { createSheet } from '../app/sheet.js';
import { createWindowEvents } from '../app/window-events.js';
import { createSkillEvents } from '../app/skill-events.js';
import { createConnection } from '../app/connection.js';
import { createEntry } from '../app/entry.js';
import { createWorldEvents } from '../app/world-events.js';
import { createCombatEvents } from '../app/combat-events.js';
import { createInspect } from '../app/inspect.js';
import { createInput } from '../app/input.js';
import { createWindowsMain } from '../app/windows-main.js';
import { createWindowsExtra } from '../app/windows-extra.js';
import { createWindowsHud } from '../app/windows-hud.js';
import { createLoginScreen } from '../app/login-screen.js';
import { NITIDEZ, criarNivel, lerSinais } from './nivel.js';
import { confirmDialog } from '../ui/confirm-dialog.js';
import { createConfirms } from '../app/confirms.js';
import { createPets } from '../app/pets.js';
import { createForge } from '../app/forge.js';
import { createPlayerState } from '../app/player-state.js';
import { createWorldFx } from '../app/world-fx.js';
import { createFriends } from '../app/friends.js';
import { createPartyExtra } from '../app/party-extra.js';
import { createClanExtra } from '../app/clan-extra.js';
import { createCastles } from '../app/castles.js';
import { createStadium } from '../app/stadium.js';
import { createShopExtra } from '../app/shop-extra.js';
import { createCommunity } from '../app/community.js';
import { createGmTools } from '../app/gm-tools.js';
import { createFishing } from '../app/fishing.js';
import { createDiagnostics } from '../app/diagnostics.js';
import { ligarPerf } from './perf.js';
import { ligarMotor } from './motor.js';
import { ligarTela } from './tela.js';
import { criarMundo } from './mundo.js';
import { criarQuadro } from './quadro.js';
import { ligarEntrada } from './entrada.js';
import { ligarSaguao } from './saguao.js';
import { vigiar } from './aviso.js';
import { ligarJanelasNovas } from './janelas-novas.js';
import { ligarIcones } from './icones-novos.js';

ligarIcones();

const app = {
  shell: {}, session: {}, ui: {}, combat: {}, sheet: {}, windowEvents: {}, skillEvents: {}, connection: {},
  entry: {}, worldEvents: {}, combatEvents: {}, inspect: {}, input: {}, windowsMain: {}, windowsExtra: {},
  windowsHud: {}, loginScreen: {}, confirms: {}, pets: {}, forge: {}, playerState: {}, worldFx: {}, friends: {},
  partyExtra: {}, clanExtra: {}, castles: {}, stadium: {}, shopExtra: {}, community: {}, gmTools: {}, fishing: {},
  // partes que a ponte fornece no lugar das que mexem na cena
  assets: vigiar('app.assets', {}, ['MOBILE_CLIENT', 'worldStore', 'chunkStore', 'chunkMode', 'scheduler', 'assetCatalog']),
  world: vigiar('app.world'),
  view: vigiar('app.view'),
  streaming: vigiar('app.streaming'),
  sceneLoad: vigiar('app.sceneLoad'),
  characterLoad: vigiar('app.characterLoad'),
  navigation: vigiar('app.navigation', {}, ['fineNavFollower']),
  movement: vigiar('app.movement'),
  display: vigiar('app.display'),
  diagnostics: {},
};

// --- motor ----------------------------------------------------------------------

const canvas = document.getElementById('view');
const celular = () => !!app.assets.MOBILE_CLIENT;
let nitidez = NITIDEZ.medio;
const FALHA_AO_INICIAR = 'O jogo não pôde iniciar. Recarregue a página.';
function tamanho() {
  const pedido = Number(new URLSearchParams(location.search).get('dpr'));
  const dpr = pedido > 0 ? pedido : Math.min(window.devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches || celular() ? nitidez : 1.25);
  return {
    largura: Math.max(1, Math.round((canvas.clientWidth || window.innerWidth) * dpr)),
    altura: Math.max(1, Math.round((canvas.clientHeight || window.innerHeight) * dpr)),
  };
}
const urlDoMotor = window.BRPC_MOTOR || document.querySelector('meta[name="brpc-motor"]')?.content || 'motor/trabalho.js';
const enderecoDoMotor = new URL(urlDoMotor, document.baseURI);
// a tarefa do motor conta os desenhos só quando se vai medir
if (new URLSearchParams(location.search).get('perf') === '1') enderecoDoMotor.searchParams.set('perf', '1');
const motor = ligarMotor({ tela: canvas, url: enderecoDoMotor, tamanho });
const tela = ligarTela(motor, tamanho, () => [app.session.selfId, app.combat.combat?.targetId], () => app.display.userFov);
if (document.querySelector('meta[name="brpc-saguao"]')) ligarSaguao(motor);

// --- partes ---------------------------------------------------------------------

const shell = createShell(app);
const mundo = criarMundo(app, { motor, tela });
const session = createSession(app);
const diagnostics = createDiagnostics(app);
const ui = createUi(app);
const combat = createCombat(app);
const sheet = createSheet(app);
const windowEvents = createWindowEvents(app);
const skillEvents = createSkillEvents(app);
const connection = createConnection(app);
const entry = createEntry(app);
const worldEvents = createWorldEvents(app);
const combatEvents = createCombatEvents(app);
const inspect = createInspect(app);
const input = createInput(app);
const windowsMain = createWindowsMain(app);
const windowsExtra = createWindowsExtra(app);
const windowsHud = createWindowsHud(app);
createLoginScreen(app);
const areas = [createConfirms(app), createPets(app), createForge(app), createPlayerState(app), createWorldFx(app), createFriends(app),
  createPartyExtra(app), createClanExtra(app), createCastles(app), createStadium(app), createShopExtra(app),
  createCommunity(app), createGmTools(app), createFishing(app)];
app.quadro = criarQuadro(app, { motor, tela });
window.__ponte = { motor, situacao: null, parte: null, opcao: (chave, valor) => motor.mandar({ tipo: 'opcao', chave, valor }) };
if (window.__ponteTeste) window.__ponte.app = app;
// para os testes: o último lugar e a última parte carregada que o motor disse
motor.ouvir('situacao', r => { window.__ponte.situacao = r; });
motor.ouvir('carregando', r => { window.__ponte.parte = r.parte; });

shell.start();
mundo.iniciar();
session.start();
diagnostics.start();
ui.start1();
combat.start();
ui.start2();
sheet.start1();
sheet.start2();
windowEvents.start();
for (const area of areas) {
  try { area.start(); } catch (e) { console.error('[area]', e); app.diagnostics.clientLog.error('area', e); }
}
skillEvents.start();
connection.start();
entry.start();
worldEvents.start();
combatEvents.start();
inspect.start();
// input.js também lê o clique no mundo, que aqui é do motor: ele recebe uma tela solta.
app.shell.canvas = document.createElement('canvas');
input.start();
app.shell.canvas = canvas;
app.entrada = ligarEntrada(app, { motor, canvas, tamanho });

// O número de dano é desenhado pelo motor: a página só mantém as linhas de EXP e SP.
if (new URLSearchParams(location.search).get('dano') !== 'pagina') {
  const criar = app.combat.combat._spawnFloat.bind(app.combat.combat);
  app.combat.combat._spawnFloat = (lugar, dado) => { if (dado.kind === 'exp' || dado.kind === 'sp') criar(lugar, dado); };
}
motor.mandar({ tipo: 'opcao', chave: 'prefers-reduced-motion', valor: matchMedia('(prefers-reduced-motion: reduce)').matches });
app.worldFx.aoPular = () => motor.mandar({ tipo: 'pularCena' });
app.stadium.aoParar = () => motor.mandar({ tipo: 'pararDeObservar' });
motor.ouvir('sons', ({ comandos }) => audio.doMotor(comandos));

// --- motor <-> janelas ----------------------------------------------------------

{
  app.nivelPronto = lerSinais(!celular()).then(sinais => {
    app.nivel = criarNivel({ sinais, confirmar: confirmDialog, aplicar: nivel => {
      nitidez = NITIDEZ[nivel];
      motor.mandar({ tipo: 'opcao', chave: 'brpc.nivel', valor: nivel });
      medir();
    } });
    return app.nivel;
  });
}
const medir = () => {
  const t = tamanho();
  motor.mandar({ tipo: 'tamanho', ...t });
  motor.mandar({ tipo: 'densidade', dpr: t.largura / (canvas.clientWidth || window.innerWidth) });
};
medir();
new ResizeObserver(medir).observe(canvas);
window.addEventListener('resize', medir);
const visibilidade = () => motor.mandar({ tipo: 'visivel', visivel: !document.hidden });
document.addEventListener('visibilitychange', visibilidade);
if (document.hidden) visibilidade();

// o alvo escolhido ou tirado por uma janela aparece no mundo
let alvoNoMotor = null;
function dizerAlvo() {
  const id = app.combat.combat.targetId ?? null;
  if (id === alvoNoMotor) return;
  alvoNoMotor = id;
  motor.mandar({ tipo: 'alvo', id });
}
for (const nome of ['setTarget', 'clearTarget']) {
  const original = app.combat.combat[nome].bind(app.combat.combat);
  app.combat.combat[nome] = (...args) => { original(...args); dizerAlvo(); };
}
motor.ouvir('tocou', ({ id }) => {
  if (id == null || !app.session.online) return;
  alvoNoMotor = id;   // o motor já sabe
  app.world.net.calado(() => app.combat.clickEntity(id));
});
motor.ouvir('erro', ({ mensagem: detalhe }) => {
  console.warn('[motor]', detalhe);
  app.diagnostics.clientLog.report('error', { msg: `motor: ${detalhe}` });
  // ao jogador só uma frase: o detalhe técnico (placa, shader) fica no registro
  const mensagem = detalhe.length <= 90 && !detalhe.includes('[') ? detalhe : FALHA_AO_INICIAR;
  app.ui.chat?.addSystem(mensagem);
  const status = document.getElementById('login-status');
  if (status) { status.textContent = mensagem; status.className = 'login-status login-error'; }
});
motor.ouvir('pronto', ({ placa }) => console.info(`[motor] ${placa}`));
if (new URLSearchParams(location.search).get('perf') === '1') ligarPerf(app, motor);
motor.ouvir('diario', ({ texto }) => app.diagnostics.clientLog?.report('system', { msg: texto }));
// o radar mostra o FPS do motor; o ping é do link-meter do cliente anterior
motor.ouvir('quadros', ({ fps, ms_cpu: ms, ms_gpu: gpu }) => {
  const jogando = app.session.selfId && !document.hidden && !document.getElementById('loading')?.checkVisibility();
  if (jogando) app.nivel?.medida({ ms: 500, fps, gpu });
  const f = document.getElementById('fps-val');
  if (f) f.textContent = fps.toFixed(0);
  window.__currentFps = Math.round(fps);
  window.__currentMs = ms.toFixed(1);
});

// `?hour=` e `?timescale=` valem no relógio do cliente anterior (gameclock.js); o motor tem o dele.
function horaDoEndereco() {
  const q = new URLSearchParams(location.search);
  // `?fpsCap=0|30|60` e `?adaptive=0|1`, como no cliente anterior.
  if (q.get('fpsCap')) window.__ponte.opcao('brpc.fpsCap', Number(q.get('fpsCap')));
  if (q.get('adaptive') === '0' || q.get('adaptive') === '1') window.__ponte.opcao('brpc.adaptive', q.get('adaptive') === '1');
  if (q.get('piso')) testeDoPiso(Number(q.get('piso')));
  // `?sombra=passagem|passos`: teste, no celular, de como a sombra acompanha o sol.
  if (/^(passagem|passos)$/.test(q.get('sombra'))) window.__ponte.opcao('brpc.sombra', q.get('sombra'));
  const hora = parseFloat(q.get('hour')), ritmo = parseFloat(q.get('timescale'));
  if (Number.isFinite(hora)) {
    window.__ponte.opcao('atmoMode', 'client');
    window.__ponte.opcao('atmoHour', hora);
  }
  // `?tempo=garoa|chuva`: abre com o tempo ruim.
  if (/^(garoa|chuva)$/.test(q.get('tempo'))) window.__ponte.opcao('atmoPreset', q.get('tempo'));
  if (Number.isFinite(ritmo)) window.__ponte.opcao('atmoSpeed', ritmo);
}
window.__ponte.horaDoEndereco = horaDoEndereco;   // o que vem no endereço vale mais que as opções da conta

// `?piso=1|2` (leve, completo): botão para comparar com o piso do cliente anterior na hora.
function testeDoPiso(novo) {
  const botao = document.createElement('button');
  botao.type = 'button';
  botao.style.cssText = 'position:fixed;left:50%;top:44px;transform:translateX(-50%);z-index:10050;cursor:pointer;'
    + 'padding:5px 12px;border-radius:6px;border:1px solid rgba(250,204,21,0.4);background:rgba(8,11,16,0.85);'
    + 'color:#fde047;font:12px -apple-system,"Segoe UI",sans-serif;';
  let ligado = false;
  const trocar = () => {
    ligado = !ligado;
    window.__ponte.opcao('brpc.piso', ligado ? novo : 0);
    botao.textContent = ligado ? 'Piso: NOVO (clique para o atual)' : 'Piso: ATUAL (clique para o novo)';
    botao.blur();
  };
  botao.addEventListener('click', trocar);
  trocar();
  document.body.appendChild(botao);
}

// --- abertura (main.js do cliente anterior) ------------------------------------------------

window.addEventListener('unhandledrejection', e => {
  console.error('[unhandled]', e.reason);
  if (app.shell.curtain.isActive()) {
    app.shell.curtain.showError('Something failed to load — see the console.', () => location.reload());
  }
});

windowsMain.start();
window.__brpcBoot?.alive();

(async function boot() {
  try {
    audio.init({ fetchAsset: app.assets.fetchAsset, isLoading: () => app.shell.curtain.isActive() })
      .catch(err => console.warn('[audio] init failed, running silent:', err));
    app.world.gameSoundLoad = gameSound.load({ fetchAsset: app.assets.fetchAsset }).catch(() => false);
    await Promise.all([Skin.load(), Font.load(), Layout.load(), NpcHtml.load(),
                       loadExpTable(), loadSkillTypes(), app.combat.weaponGate.load(),
                       loadSkillClass(), app.connection.npcNames(), shotMeta()]);
    app.ui.makeChat();
    app.windowsMain.mountCoreWindows();
    app.windowsMain.mountSocialWindows();
    app.windowsExtra.mountExtraWindows();
    app.windowsExtra.mountTradeWindows();
    for (const area of areas) {
      try { area.mountWindows(); } catch (e) { console.error('[area]', e); app.diagnostics.clientLog.error('area', e); }
    }
    if (app.assets.MOBILE_CLIENT) { app.windowsHud.mountMobilePanels(); app.windowsHud.mountAutofarm(); }
    app.windowsHud.mountMenusAndHud();
    try { ligarJanelasNovas(app, { motor }); } catch (e) { console.error('[janelas-novas]', e); app.diagnostics.clientLog.error('area', e); }
    // As sombras são do jogo novo: ligadas uma vez por aparelho, por cima do desligar do cliente anterior
    // no celular; depois vale a escolha do jogador.
    if (app.ui.optionWnd && !localStorage.getItem('rs.sombrasV1')) {
      app.ui.optionWnd.settings.shadows = true;
      app.ui.optionWnd._persist();
      localStorage.setItem('rs.sombrasV1', '1');
    }
    for (const [chave, valor] of Object.entries(app.ui.optionWnd?.settings ?? {})) window.__ponte.opcao(chave, valor);
    window.__ponte.opcao('atmoHour', horaDoJogo());   // até o aviso do servidor chegar
    horaDoEndereco();
    await app.loginScreen.loadFirstScene();
    app.loginScreen.installLoginScreen();
    app.quadro.iniciar();
  } catch (e) {
    window.__bootError = e;
    console.error('[BOOT_ERROR]', e.stack || e);
    app.session.setLoading('boot failed: ' + e.message);
    document.body.classList.remove('in-login-mode');
    app.shell.curtain.showError('Não foi possível iniciar o jogo. Recarregue a página.', () => location.reload());
  }
})();
