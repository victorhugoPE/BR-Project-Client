// O que o cliente anterior fazia a cada quadro pelas janelas (app/frame.js), sem a cena.
import { createFrameSystems } from '../core/frame-systems.js';
import { threeToL2 } from '../coords.js';
import { audio } from '../audio.js';
import { seguirCamera } from './mapa-que-gira.js';

const PASSO_MANCHE = 0.02;
// Sensibilidades do motor (crates/regras/src/jogo/entrada.rs): o que os controles do celular
// mudam na câmera vai como o mesmo gesto em `ponteiro`, sem recado novo.
const GIRO_POR_PX = 0.005;
const INCLINA_POR_PX = 0.004;
const ZOOM_POR_PX = 0.015;
const PINCA_INICIAL_PX = 1000;

export function criarQuadro(app, { motor, tela }) {
  const cam = () => app.view.followCam;
  const vista = { yaw: 0, pitch: 0.35, zoom: 0 };
  let manche = { x: 0, y: 0 };
  let antes = 0;

  const ponteiro = (fase, id, x, y, botao, toque) =>
    motor.mandar({ tipo: 'ponteiro', fase, id, x, y, botao, toque });

  function camera() {
    const c = cam();
    const giro = c.yaw - vista.yaw, inclinacao = c.pitch - vista.pitch, zoom = c.zoom - vista.zoom;
    if (!giro && !inclinacao && !zoom) return;
    Object.assign(vista, { yaw: c.yaw, pitch: c.pitch, zoom: c.zoom });
    // com dedo no mundo o próprio motor já vê o gesto
    if (app.entrada?.dedosNoMundo()) return;
    if (giro || inclinacao) {
      const x = giro / GIRO_POR_PX, y = inclinacao / INCLINA_POR_PX;
      ponteiro('baixou', -1, 0, 0, 2, false);
      ponteiro('moveu', -1, x, y, 2, false);
      ponteiro('soltou', -1, x, y, 2, false);
    }
    if (zoom) {
      const afastados = PINCA_INICIAL_PX - zoom / ZOOM_POR_PX;
      ponteiro('baixou', -2, 0, 0, 2, true);
      ponteiro('baixou', -3, PINCA_INICIAL_PX, 0, 2, true);
      ponteiro('moveu', -3, afastados, 0, 2, true);
      ponteiro('soltou', -3, afastados, 0, 2, true);
      ponteiro('soltou', -2, 0, 0, 2, true);
    }
  }

  function direcional() {
    const controles = app.world.mobileControls;
    if (!controles?.active) return;
    const j = controles.joystick;
    const agora = j.active && j.magnitude > 0 ? { x: j.normX, y: j.normY } : { x: 0, y: 0 };
    const parou = !agora.x && !agora.y;
    if (parou && !manche.x && !manche.y) return;
    if (!parou && Math.abs(agora.x - manche.x) < PASSO_MANCHE && Math.abs(agora.y - manche.y) < PASSO_MANCHE) return;
    if (!manche.x && !manche.y && app.session.online && app.session.selfSitting && !app.world.character?.dead) {
      app.combat.requestStandUp();
    }
    manche = agora;
    motor.mandar({ tipo: 'direcional', x: agora.x, y: agora.y });
  }

  const sistemas = createFrameSystems({
    report: (nome, erro) => app.diagnostics.clientLog.error(`quadro ${nome}`, erro),
  });
  const noMundo = f => q => { if (q.noMundo) f(q); };
  // travadas da página, cortina presa e ping/perdas (cliente anterior app/frame.js)
  sistemas.add('diagnostico', q => { app.diagnostics.watchFrame(q.agora); app.diagnostics.linkMeter?.frame(); });
  sistemas.add('camera', camera);
  sistemas.add('direcional', direcional);
  sistemas.add('combate', noMundo(() => app.combat.combat.update(app.combat.entityHeadPos)));
  sistemas.add('conjuracao', noMundo(() => app.combat.skillFx.update()));
  sistemas.add('mapa', noMundo(() => app.ui.minimapWnd?.tick(app.world.character, app.world.entities, app.combat.combat.targetId)));
  sistemas.add('radar', noMundo(q => {
    seguirCamera(cam().yaw, q.dt);
    if (app.session.online) app.ui.radarWnd?.tick(q.dt, app.world.character, app.world.entities, app.combat.combat.targetId);
  }));
  sistemas.add('efeitos', noMundo(() => app.ui.abnormalWnd?.tick()));
  sistemas.add('zona', noMundo(q => {
    if (app.session.online) app.ui.zoneTitleWnd?.tick(q.dt, threeToL2(app.world.character.group.position, app.ui.zoneTitlePos));
  }));
  sistemas.add('recargas', noMundo(() => {
    app.ui.shortcutWnd?.tickCooldowns(app.combat.skillBar, audio);
    app.ui.skillWnd?.tickCooldowns(app.combat.skillBar);
  }));
  sistemas.add('controles', noMundo(() => {
    if (app.world.mobileControls?.active) app.world.mobileControls.tick(app.combat.skillBar);
  }));
  sistemas.add('baloes', () => app.ui.chatBubbleHUD?.update(app.view.camera, app.shell.canvas));
  sistemas.add('lojas', () => app.ui.storePlates?.update(app.view.camera, app.shell.canvas));
  sistemas.add('seguir', () => tela.quadro());

  function quadro(agora) {
    const dt = Math.min(0.1, (agora - antes) / 1000);
    antes = agora;
    const noMundo_ = !!(app.world.character && app.world.terrain && app.session.selfId != null);
    sistemas.run({ agora, dt, noMundo: noMundo_ });
    requestAnimationFrame(quadro);
  }

  return {
    iniciar() { antes = performance.now(); requestAnimationFrame(quadro); },
    /** O giro da câmera é do motor, salvo o que o dedo acabou de mudar aqui. */
    giroDoMotor(giro) {
      const c = cam();
      if (c.yaw !== vista.yaw) return;
      c.yaw = vista.yaw = giro;
    },
  };
}
