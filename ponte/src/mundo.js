// `app.world`, `app.view` e as outras partes que no cliente anterior mexem na cena 3D. Aqui só guardam
// o que as janelas leem; o mundo é carregado e desenhado pelo motor.
import { Vector3 } from 'three';
import { Character } from '../character.js';
import { l2ToThree, threeToL2, l2HeadingToThreeYaw } from '../coords.js';
import { mobileLayout } from '../ui/mobile-layout.js';
import { MobileControls } from '../ui/mobile-controls.js';
import { L2Window } from '../ui/window.js';
import { UI_WINDOW_SOUND } from '../gamesound.js';
import { audio } from '../audio.js';
import { isMobileClient } from '../zone-policy.js';
import { startAssetVersions, versionedAssetUrl } from '../asset-versions.js';
import { createReleaseWatcher } from '../release-watch.js';
import { AtmosphereController, ATMO_DEFAULTS } from '../atmosphere.js';
import { showUpdateNotice } from '../ui/update-notice.js';
import { vigiar } from './aviso.js';
import { aprender } from '../entrada/hora.js';
import { Seres, posicaoDe } from './seres.js';
import { RedeDoMotor } from './rede.js';
import { criarEspera } from './espera.js';

const CORTINA_SEM_AVISO_MS = 4000;    // teleporte sem `Carregando` do motor
const CORTINA_LIMITE_MS = 60_000;

// O controlador do cliente anterior cuida das opções da janela e do relógio da página (um `atmoPreset`
// muda os controles que ela mostra); o que se desenha é do motor, que recebe cada chave.
function atmosfera(opcao) {
  const controle = new AtmosphereController({ urlPinsHour: new URLSearchParams(location.search).has('hour') });
  let salvo = {};
  try { salvo = JSON.parse(localStorage.getItem('brpc_options') || '{}'); } catch { /* opções padrão */ }
  controle.applyAll({ ...ATMO_DEFAULTS, ...salvo, atmoMode: 'server' });   // como na janela de opções (montar.mjs)
  return {
    applySetting(chave, valor, todas = {}) {
      opcao(chave, valor);
      if (chave !== 'atmoPreset') return controle.applySetting(chave, valor, todas);
      for (const [k, v] of Object.entries(controle.preset(valor, todas))) opcao(k, v);
      return true;
    },
    onServerTime(msg) { aprender(msg?.minutes); return controle.onServerTime(msg); },   // o login passa a saber a hora de cor
    onSsqSky: msg => controle.onSsqSky(msg),
  };
}

export function criarMundo(app, { motor, tela }) {
  const opcao = (chave, valor) => motor.mandar({ tipo: 'opcao', chave, valor });

  Object.assign(app.assets, {
    MOBILE_CLIENT: isMobileClient({ search: location.search, window, navigator }),
    startKtx2Recovery() {},
    fetchAsset(url, { priority, signal = null, tile, bytes, essential, ...init } = {}) {
      return fetch(versionedAssetUrl(url), { ...init, signal });
    },
  });

  const camera = {
    projetar: v => tela.projetar(v),
    position: new Vector3(), lookAt() {}, fov: 36, aspect: 2, updateProjectionMatrix() {},
  };
  const followCam = {
    yaw: 0, pitch: 0.35, zoom: 0, manualYaw: false, headOffset: 0, _shakeOffset: new Vector3(),
    onTutorialInput: null, onFrame: null,
    // a câmera é do motor; o pedido vai como as outras opções da câmera (`brpc.camInvert`)
    resetToDefaultView() { opcao('brpc.camReset', true); },
    setCollisionHeight() {},
  };
  Object.assign(app.view, {
    camera, followCam,
    scene: { add() {}, remove() {} },
    renderer: { shadowMap: { enabled: false } },
    atmosphere: atmosfera(opcao),
    atmosFog: { setTown() {} },
    worldLight: { setSunColor() {} },
    sky: { visible: true },
    skyLayers: null,
    postPipeline: null,
    actorHighlight: null,
    cameraWorld: null,
    worldLightHint: null,
    ktx2Runtime: null,
    setInventoryShowcaseState() {}, rotateInventoryShowcase() {}, zoomInventoryShowcase() {},
  });

  const terreno = tile => ({
    def: { tile }, geodata: null, bsp: null, interior: false, fireLights: [],
    heightAtWorld: (x, z, y = null) => y ?? 0,
  });

  Object.assign(app.world, {
    terrain: null, character: null, selfModelId: null, selfRiderState: null, manifest: [], availableScenes: [],
    currentTile: null, pendingSceneSwitch: null, sceneLoading: false, staticCollision: null, staticWorldSource: null,
    lastWorldPick: null, neighbors: null, mobileControls: null, regionStreamer: null, perfProbe: null,
    pickingInspection: null, HD_ENABLED: false, NEIGHBORS_ENABLED: false, CC_ENABLED: true,
    keys: new Set(),
    gameSoundLoad: Promise.resolve(false),
    heightRouter: { heightAtWorld: (x, z, y = null) => y ?? 0, passable: () => true },
    noteSelfRider(patch) { app.world.selfRiderState = { ...app.world.selfRiderState, ...patch }; },
    // barcos e portas são do motor, que recebe as mesmas mensagens
    vehicles: { info() {}, departure() {}, check() {}, start() {}, has: () => false, remove() {}, boats: new Map() },
    vehiclePassengers: {
      getOn() {}, getOff() {}, move() {}, stop() {}, validate() {}, boatRemoved() {}, entityRemoved() {}, aboard: false,
    },
    doors: { info() {}, status() {}, visuals: new Map() },
  });

  // --- curtain: sobe na entrada e no teleporte, desce com `Carregando` 1 -------------
  let portao = null;   // { token, colocado, pronto, avisou, relogios }
  const mapaPronto = criarEspera();
  function fechar() {
    mapaPronto.soltar();
    if (!portao) return;
    for (const t of portao.relogios) clearTimeout(t);
    app.shell.curtain.hide(portao.token);
    portao = null;
  }
  function abrirSeDer() {
    if (!portao || !portao.colocado || !portao.pronto) return;
    fechar();
    if (window.__world) window.__world.ready = true;
  }
  function subir(motivo, colocado) {
    if (portao) return;
    portao = { token: app.shell.curtain.show(motivo), colocado, pronto: false, avisou: false, relogios: [] };
    portao.relogios.push(setTimeout(() => {
      console.error(`[ponte] o motor não disse Carregando 1 em ${CORTINA_LIMITE_MS / 1000} s`);
      app.shell.curtain.showError('O mundo não carregou. Recarregue a página.', () => location.reload());
    }, CORTINA_LIMITE_MS));
  }
  motor.ouvir('carregando', ({ parte }) => {
    if (!portao) return;
    portao.avisou = true;
    app.shell.loadingBar.advance(Math.round(parte * 100));
    app.shell.paintLoadingBar();
    portao.pronto = parte >= 1;
    if (portao.pronto) mapaPronto.soltar();
    abrirSeDer();
  });

  Object.assign(app.streaming, {
    loginGate: null, teleportGate: null,
    beginLoginCurtain() { subir('login', false); },
    markLoginPlaced() {
      if (window.__world) window.__world.ready = true;
      if (!portao) return;
      portao.colocado = true;
      abrirSeDer();
    },
    beginTeleport(msg) {
      if (app.connection.tileNameFor(msg.x || 0, msg.y || 0) === app.world.currentTile) return false;
      subir('teleport', true);
      const meu = portao;
      meu.relogios.push(setTimeout(() => { if (portao === meu && !meu.avisou) fechar(); }, CORTINA_SEM_AVISO_MS));
      return true;
    },
    canCrossSeamlessly: () => true,
    resetZone() {},
    resetStreamingGates() { fechar(); },
  });

  Object.assign(app.sceneLoad, {
    sceneLoadGeneration: 0, sceneLoadAbort: null, sceneCurtainToken: null,
    async loadScene(tile, { isCurrentSession = () => true } = {}) {
      if (!isCurrentSession()) return false;
      // com a cortina de pé, só volta quando o motor terminou o mapa (cliente anterior: carga de verdade)
      if (portao && !portao.pronto) await mapaPronto.esperar();
      if (!isCurrentSession()) return false;
      app.world.currentTile = tile;
      app.world.terrain = terreno(tile);
      return true;
    },
    clearSceneLoadFailures() {}, canAutomaticallyLoadScene: () => true, showBlockedSceneRetry() {},
  });

  function vestirPosicao(ch, id) {
    ch.group.position.seguir = posicaoDe(id, ch.heightM).seguir;
  }
  Object.assign(app.characterLoad, {
    async loadCharacter(id) {
      const antes = app.world.character;
      const ch = new Character();
      ch.modelId = id;
      if (antes) ch.group.position.copy(antes.group.position);
      vestirPosicao(ch, app.session.selfId);
      app.world.character = ch;
      app.world.selfModelId = id;
      return true;
    },
    visitInspection() {}, navigateInspection() {}, inspectionState: () => null,
  });

  Object.assign(app.navigation, {
    moveQueue: [], linkCounters: { selfSnaps: 0 }, SELF_SNAP_M: 5, SELF_CORR_MAX_FRAC: 0.3,
    clickMark: { debug: null, update() {} },
    nav: { findPath: () => null, geoAt: () => null },
    cancelFineNavigation() {}, noteSelfSegment() {}, selfSegmentIsFinal: () => true, hideClickMark() {},
    resetSelfSpeedCorr() {}, snapSelfIfFar() {},
    rememberServerPosition(msg) {
      if (['x', 'y', 'z'].every(k => Number.isFinite(msg[k]))) app.session.selfServerPosition = { x: msg.x, y: msg.y, z: msg.z };
    },
    applySelfStopMove(msg) {
      app.navigation.rememberServerPosition(msg);
      if (app.world.character && Number.isFinite(msg.x)) l2ToThree(msg.x, msg.y, msg.z, app.world.character.group.position);
    },
  });

  Object.assign(app.movement, {
    pendingGoal: null, wasdLeg: null,
    walkToServer(ponto) {
      const p = threeToL2(ponto);
      return app.world.net.send('moveTo', { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) });
    },
  });

  Object.assign(app.display, { userFov: null, los: null, adaptiveRes: { scale: 1 } });

  // A chave de volta ao mundo depois de um F5, na mesma caixa do cliente anterior (connection.js).
  motor.ouvir('retomada', ({ retomada }) => {
    try {
      if (retomada) sessionStorage.setItem('brpc.resume', JSON.stringify({ token: retomada.token, slot: retomada.slot }));
      else sessionStorage.removeItem('brpc.resume');
    } catch { /* armazenamento bloqueado: sem volta depois do F5 */ }
  });

  // --- o que o motor diz do mundo ----------------------------------------------------
  motor.ouvir('situacao', ({ eu, giro_camera: giro, mapa, seres }) => {
    if (app.session.online && app.world.character && eu) {
      const ch = app.world.character;
      vestirPosicao(ch, app.session.selfId);
      l2ToThree(eu.x, eu.y, eu.z, ch.group.position);
      ch.group.rotation.y = l2HeadingToThreeYaw(eu.rumo);
    }
    app.quadro?.giroDoMotor(giro);
    if (mapa && app.session.online && mapa !== app.world.currentTile && app.world.terrain) {
      app.world.currentTile = mapa;
      app.world.terrain = terreno(mapa);
    }
    app.world.entities.situacao(seres);
  });

  return {
    iniciar() {
      startAssetVersions();
      // publicada por `publicar/`, quem avisa da versão nova é o versao.js dela
      if (!document.querySelector('meta[name="brpc-versao"]')) {
        createReleaseWatcher({ onUpdate: () => showUpdateNotice({ onReload: () => location.reload() }) }).start();
      }
      L2Window.soundHook = (nome, i) => {
        const par = UI_WINDOW_SOUND[nome] || UI_WINDOW_SOUND._default;
        if (par?.[i]) audio.play2D(par[i], { bus: 'ui' });
      };
      // o link-meter (app/diagnostics.js) escreve o ping; o FPS vem do motor e não há contagem de desenhos
      app.world._fpsEl = document.createElement('span');
      app.world._msEl = document.getElementById('ms-val');
      app.world._dcEl = document.createElement('span');
      const dc = document.getElementById('dc-val');
      if (dc) dc.textContent = '--';
      const net = app.world.net = new RedeDoMotor(motor, { retomada: () => app.connection.resumeAttempt });
      // criação de personagem pela tela: o gateway não cria sozinho no primeiro login (world.js)
      app.world.CC_ENABLED = new URLSearchParams(location.search).get('cc') !== '0';
      if (app.world.CC_ENABLED) {
        const cru = net.send.bind(net);
        net.send = (op, fields = {}) => cru(op, op === 'login' ? { noAutoCreate: true, ...fields } : fields);
      }
      app.world.entities = vigiar('app.world.entities', new Seres(), ['lod']);
      const controles = app.world.mobileControls = new MobileControls({
        keys: app.world.keys,
        followCam: app.view.followCam,
        onNextTarget: () => app.combat.selectNextTarget(),
        onAttack: () => {
          const id = app.combat.combat.targetId;
          const alvo = id != null ? app.world.entities.getEntity(id) : null;
          if (!app.session.online || !alvo || alvo.dead) return false;
          app.skillEvents.notePlayerAction('attack');
          app.world.net.send('attack', { id });
          return true;
        },
      });
      // o motor inverte o arrasto do dedo no mundo quando o botão do menu pede
      let invertido = controles.invertCamera;
      Object.defineProperty(controles, 'invertCamera', {
        get: () => invertido,
        set: v => { invertido = v; opcao('brpc.camInvert', !!v); },
      });
      opcao('brpc.camInvert', !!invertido);
      window.__mobileControls = controles;
      // Com a queda da placa de vídeo, o navegador devolve os canvas 2D em branco e sem a escala, que o cliente anterior dá uma vez só.
      // Só a escala e o desenho: refazer a roda toda trocaria os atalhos do jogador pelos de fábrica.
      document.addEventListener('contextrestored', e => {
        if (e.target.id === 'mobile-combat-wheel-canvas') {
          const k = e.target.width / controles.canvasWidth; controles.ctx.setTransform(k, 0, 0, k, 0, 0);
          controles._needsRedraw = true; controles.render();
        } else if (e.target.id === 'mobile-utility-strip-canvas') {
          const k = Math.min(window.devicePixelRatio || 1, 2); controles.utilityCtx.setTransform(k, 0, 0, k, 0, 0);
          controles._needsUtilityRedraw = true; controles.renderUtility();
        }
      }, true);
      window.mobileLayout = mobileLayout;
      window.toggleMobileDebug = () => mobileLayout.toggleDebug();
    },
  };
}
