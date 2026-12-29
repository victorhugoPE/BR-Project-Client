// Ponte: tudo da tela de seleção é o do cliente anterior, menos o palco 3D (sem pedestal nem modelo).
// Falta no motor: desenhar o personagem escolhido na tela, com giro e aproximação.
import { STAGE_SHIFT, STAGE_YAW } from './cs-common-base.js';
import { saguao, fichaDe } from '../ponte/saguao.js';
export * from './cs-common-base.js';

export function createStage(opcoes) {
  return saguao() ? palcoDoMotor(opcoes) : palcoSemModelo(opcoes);
}

/** O motor desenha o personagem no canvas da tela; o nome vai onde ele disser. */
function palcoDoMotor({ root, canvas, nameTag }) {
  const figuras = [];
  let visivel = false, lugar = null;
  const nomear = () => {
    nameTag.style.display = visivel && lugar ? 'block' : 'none';
    if (lugar) { nameTag.style.left = `${lugar[0]}px`; nameTag.style.top = `${lugar[1]}px`; }
  };
  // o "Carregando…" da tela espera o modelo do motor
  const aviso = root.querySelector('.cs-loading');
  const tela = saguao().novaTela(canvas, 'palco', {
    nome: r => { lugar = r.lugar; nomear(); },
    palco: ({ situacao }) => {
      // Sem personagem pronto a tela não tem o que mostrar; com a placa de vídeo caída, no Android ela fica branca.
      tela.mostrarTela(situacao === 'pronto');
      if (!aviso) return;
      aviso.style.display = situacao === 'pronto' ? 'none' : 'flex';
      aviso.classList.toggle('is-error', situacao === 'erro');
      aviso.querySelector('.cs-loading-text').textContent =
        situacao === 'erro' ? 'Não foi possível carregar o personagem.' : 'Carregando…';
    },
  });
  const layout = () => {
    const s = Math.max(0.5, Math.min(1.15, Math.min(window.innerWidth / 1100, window.innerHeight / 620)));
    root.style.setProperty('--cs-s', String(s));
    root.style.setProperty('--cs-shift', `${STAGE_SHIFT * s}px`);
  };
  window.addEventListener('resize', layout);
  layout();
  // Com o cenário de entrada na tela (ponte/entrada), ele está de pé na praça: a câmera, o sol e a aproximação são os da imagem.
  const lugarNoMundo = globalThis.brpcCenario, largar = lugarNoMundo?.ouvir(c => tela.cenario(c));
  const gestos = new AbortController();
  if (lugarNoMundo) {
    root.classList.add('cs-na-praca');
    const dedos = new Map(); let vao = 0;
    const abertura = () => { const [a, b] = [...dedos.values()]; return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
    const opcoes = { signal: gestos.signal };
    canvas.addEventListener('wheel', e => lugarNoMundo.aproximar(-e.deltaY * .0012), { ...opcoes, passive: true });
    canvas.addEventListener('pointerdown', e => { dedos.set(e.pointerId, { x: e.clientX, y: e.clientY }); vao = abertura(); }, opcoes);
    canvas.addEventListener('pointermove', e => {
      if (!dedos.has(e.pointerId)) return;
      dedos.set(e.pointerId, { x: e.clientX, y: e.clientY }); const agora = abertura();
      if (agora && vao) lugarNoMundo.aproximar((agora - vao) / (window.innerHeight * .45)); vao = agora;
    }, opcoes);
    for (const f of ['pointerup', 'pointercancel']) canvas.addEventListener(f, e => { dedos.delete(e.pointerId); vao = abertura(); }, opcoes);
  }
  return {
    scene: { add(g) { figuras.push(g); }, remove() {} }, camera: {}, plate: { visible: false }, layout,
    setHeight() {}, resetView() { lugarNoMundo?.repor(); }, setNameVisible(v) { visivel = v; nomear(); },
    get yaw() { return STAGE_YAW; },
    step() {
      const g = figuras.find(f => f.visible)?.userData.personagem;
      tela.mostrar(g ? fichaDe(g.modelId, g.vestes, g.rosto) : null);
    },
    dispose() { window.removeEventListener('resize', layout); largar?.(); gestos.abort(); tela.fechar(); },
  };
}

function palcoSemModelo({ root, nameTag }) {
  let visivel = false;
  const escala = () => Math.max(0.5, Math.min(1.15, Math.min(window.innerWidth / 1100, window.innerHeight / 620)));
  // onde o nome cai no cliente anterior: no meio do palco, pouco acima da cabeça do modelo
  const nomear = () => {
    nameTag.style.display = visivel ? 'block' : 'none';
    nameTag.style.left = `${window.innerWidth / 2 + STAGE_SHIFT * escala()}px`;
    nameTag.style.top = `${window.innerHeight * 0.0807}px`;
  };
  const layout = () => {
    const s = escala();
    root.style.setProperty('--cs-s', String(s));
    root.style.setProperty('--cs-shift', `${STAGE_SHIFT * s}px`);
    nomear();
  };
  window.addEventListener('resize', layout);
  layout();
  return {
    scene: { add() {}, remove() {} }, camera: {}, plate: { visible: false }, layout,
    setHeight: nomear, resetView() {}, setNameVisible(v) { visivel = v; nomear(); },
    get yaw() { return STAGE_YAW; },
    step() {},
    dispose() { window.removeEventListener('resize', layout); },
  };
}
