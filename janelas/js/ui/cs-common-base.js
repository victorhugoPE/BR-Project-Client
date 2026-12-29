// Peças compartilhadas das telas de seleção e de criação de personagem
// (charselect-screen.js / charcreate-screen.js): helpers de DOM, janela com
// cantoneiras douradas, aviso de retrato no celular e o palco 3D (renderer
// próprio, luzes de estúdio, placa em losango, nome flutuante, gestos).
import * as THREE from 'three';

// Sem resposta do gateway: reabilita os botões após este tempo.
export const REQUEST_TIMEOUT_MS = 12000;
// Deslocamento horizontal (px de design) do 3D: (coluna esquerda - coluna direita) / 2.
export const STAGE_SHIFT = 67;
export const STAGE_YAW = 0.35;       // levemente de 3/4, como na referência
// Gestos no palco 3D: rotação (rad por px arrastado) e zoom (0 = corpo inteiro, 1 = busto).
const ROTATE_PER_PX = 0.01;
const DRAG_THRESHOLD_PX = 4;
const WHEEL_ZOOM_STEP = 0.0012;      // por unidade de deltaY
const ZOOM_CLOSE_DIST = 0.38;        // distância do busto = 38% da distância de corpo inteiro
const ZOOM_CLOSE_FOCUS = 0.78;       // altura (fração da altura do modelo) mirada no zoom máximo
const ZOOM_LERP = 10;                // suavização (1/s)

export const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export const isTouchDevice = () => ('ontouchstart' in window) || (navigator.maxTouchPoints > 0)
  || new URLSearchParams(location.search).get('mobile') === '1';

// Celular em pé: mesmo aviso do jogo (#mobile-portrait-warning, CSS em style.css).
// Fica no DOM de propósito: o MobileControls reaproveita o elemento ao entrar no mundo.
export function ensureLandscapeOnTouch() {
  if (!isTouchDevice()) return;
  if (!document.getElementById('mobile-portrait-warning')) {
    const warn = document.createElement('div');
    warn.id = 'mobile-portrait-warning';
    warn.innerHTML = '<div class="phone-rotate-icon">📱🔄</div>'
      + '<div class="phone-rotate-text">Gire o celular para o modo horizontal (Widescreen)</div>';
    document.body.appendChild(warn);
  }
  // Só funciona em tela cheia e em alguns navegadores: nunca pode lançar.
  try { screen.orientation?.lock?.('landscape')?.catch?.(() => {}); } catch { /* ignora */ }
}

let classNamesPromise = null;   // {classId: nome} de /ui/classnames.json (tabela completa 0–88)
export function loadClassNames() {
  if (!classNamesPromise) {
    classNamesPromise = fetch('/ui/classnames.json')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const map = {};
        for (const [id, c] of Object.entries((d && d.classes) || {})) map[id] = c.name;
        return map;
      })
      .catch(() => ({}));
  }
  return classNamesPromise;
}

// Moldura de janela: título com losangos + cantoneiras douradas.
export function makeWindow(cls, title) {
  const w = el('div', `cs-wnd ${cls}`);
  for (let i = 0; i < 4; i++) w.appendChild(el('i', 'cs-corner'));
  const head = el('div', 'cs-title');
  head.appendChild(el('span', 'cs-title-text', `◆ ${title} ◆`));
  w.appendChild(head);
  return { w, head };
}

// Placa em losango sob o personagem (unidade: meia-diagonal = 1).
function buildPlate() {
  const group = new THREE.Group();
  const diamond = (r) => [new THREE.Vector3(r, 0, 0), new THREE.Vector3(0, 0, r),
    new THREE.Vector3(-r, 0, 0), new THREE.Vector3(0, 0, -r)];
  const shape = new THREE.Shape([new THREE.Vector2(1, 0), new THREE.Vector2(0, 1),
    new THREE.Vector2(-1, 0), new THREE.Vector2(0, -1)]);
  const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape),
    new THREE.MeshBasicMaterial({ color: 0x14110c, transparent: true, opacity: 0.6, depthWrite: false }));
  fill.rotation.x = -Math.PI / 2;
  group.add(fill);
  const outline = (r, opacity) => new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(diamond(r)),
    new THREE.LineBasicMaterial({ color: 0xc9a55a, transparent: true, opacity }));
  group.add(outline(1, 0.75), outline(0.58, 0.4));
  group.position.y = 0.002;
  return group;
}

// Fundo + canvas + nome flutuante + indicador "Carregando…" dentro de `root`.
// Devolve os elementos para o chamador controlar.
export function buildStageDom(root) {
  root.appendChild(el('div', 'cs-bg'));
  const canvas = el('canvas', 'cs-stage');
  root.appendChild(canvas);
  const nameTag = el('div', 'cs-nametag');
  const loading = el('div', 'cs-loading');
  loading.append(el('div', 'cs-spinner'), el('div', 'cs-loading-text', 'Carregando…'));
  root.append(nameTag, loading);
  return { canvas, nameTag, loading };
}

// Palco 3D. O chamador adiciona o grupo do personagem em `scene`, informa a
// altura com setHeight(), chama step(dt) a cada quadro e dispose() ao fechar.
export function createStage({ root, canvas, nameTag }) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 30);
  scene.add(new THREE.AmbientLight(0xe2e8f0, 1.3));
  scene.add(new THREE.HemisphereLight(0xfffbeb, 0x1e293b, 1.0));
  const key = new THREE.DirectionalLight(0xffe9b8, 2.0); key.position.set(1.5, 2.8, 2.0); scene.add(key);
  const rim = new THREE.DirectionalLight(0x8fb4d8, 1.2); rim.position.set(-1.8, 2.0, -1.8); scene.add(rim);
  const fillL = new THREE.DirectionalLight(0xffffff, 0.9); fillL.position.set(0, 1.0, 2.5); scene.add(fillL);
  const plate = buildPlate();
  scene.add(plate);

  let currentH = 0.42;         // altura do modelo atual (enquadramento)
  let zoomTarget = 0, zoomCur = 0, userYaw = 0;
  let nameVisible = false;

  // Enquadra o corpo ocupando ~56% da altura da tela, com o centro a 41% do topo.
  // zoomCur segue zoomTarget (lerp); 0 = enquadramento de corpo inteiro, 1 = busto.
  function frame() {
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const t = Math.tan(fov / 2);
    const pitch = 0.22;
    const d0 = currentH / (1.12 * t);
    const ty0 = currentH / 2 - 0.18 * d0 * t;
    const d = d0 * THREE.MathUtils.lerp(1, ZOOM_CLOSE_DIST, zoomCur);
    const ty = THREE.MathUtils.lerp(ty0, currentH * ZOOM_CLOSE_FOCUS, zoomCur);
    camera.position.set(0, ty + d * Math.sin(pitch), d * Math.cos(pitch));
    camera.lookAt(0, ty, 0);
    plate.scale.setScalar(currentH * 0.36);
    camera.updateMatrixWorld();
  }

  function layout() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // Painéis são desenhados em ~1100x620; encolhem em telas menores (celular deitado).
    const s = Math.max(0.5, Math.min(1.15, Math.min(w / 1100, h / 620)));
    root.style.setProperty('--cs-s', String(s));
    // Centra o 3D no espaço entre a coluna esquerda e os botões da direita.
    camera.setViewOffset(w, h, -STAGE_SHIFT * s, 0, w, h);
    root.style.setProperty('--cs-shift', `${STAGE_SHIFT * s}px`);
    frame();
    updateNameTag();
  }

  // visible: há um modelo pronto para o nome flutuar acima dele.
  function setNameVisible(v) { nameVisible = v; updateNameTag(); }
  function updateNameTag() {
    if (!nameVisible) { nameTag.style.display = 'none'; return; }
    const v = new THREE.Vector3(0, currentH * 1.07, 0).project(camera);
    nameTag.style.display = 'block';
    nameTag.style.left = `${(v.x * 0.5 + 0.5) * window.innerWidth}px`;  // view offset já está na projeção
    nameTag.style.top = `${(-v.y * 0.5 + 0.5) * window.innerHeight}px`;
  }

  // Novo personagem no palco: reseta rotação e zoom e reenquadra.
  function setHeight(h) { currentH = h; userYaw = 0; zoomTarget = 0; zoomCur = 0; frame(); updateNameTag(); }
  function resetView() { userYaw = 0; zoomTarget = 0; zoomCur = 0; }

  // Gestos no palco (só o canvas; painéis e botões ficam por cima e têm seus próprios eventos).
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const pointers = new Map();     // pointerId -> {x, y}
  let dragMoved = 0, pinchDist = 0;
  const pinchSpan = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignora */ }
    if (pointers.size === 2) pinchDist = pinchSpan();
    dragMoved = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size >= 2) {
      const span = pinchSpan();
      if (pinchDist > 0) zoomTarget = clamp01(zoomTarget + (span - pinchDist) / (window.innerHeight * 0.45));
      pinchDist = span;
      return;
    }
    dragMoved += Math.abs(dx);
    if (dragMoved >= DRAG_THRESHOLD_PX) userYaw += dx * ROTATE_PER_PX;
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) pinchDist = 0;   // sobrou um dedo: vira rotação, sem salto
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomTarget = clamp01(zoomTarget - e.deltaY * WHEEL_ZOOM_STEP);
  }, { passive: false });

  window.addEventListener('resize', layout);

  return {
    scene, camera, plate, layout,
    setHeight, resetView, setNameVisible,
    get yaw() { return STAGE_YAW + userYaw; },
    // Avança o zoom suavizado e desenha um quadro.
    step(dt) {
      if (Math.abs(zoomTarget - zoomCur) > 0.0005) {
        zoomCur += (zoomTarget - zoomCur) * (1 - Math.exp(-ZOOM_LERP * dt));
        frame();
        updateNameTag();
      }
      renderer.render(scene, camera);
    },
    dispose() {
      window.removeEventListener('resize', layout);
      plate.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
