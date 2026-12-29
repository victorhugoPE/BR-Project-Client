// Computador: o círculo flutuante do autofarm. O centro liga e desliga, com o mesmo efeito do
// centro da roda do celular; em volta, as páginas de configuração do BrProject; embaixo, o raio.
import { arte } from './arte-do-autofarm.js';
import { botao, elemento, estilo, figura, gravar, isolar, ler, rotular } from './botoes-soltos.js';

const ESCALA = 0.9;      // o dono pediu 10% menor
const LADO_X = 192;      // medidas do desenho, antes da escala
const LADO_Y = 190;
export const LARGURA = Math.round(LADO_X * ESCALA);
export const ALTURA = Math.round(LADO_Y * ESCALA);
const X = 88;            // o centro da espada
const Y = 94;
const DA_DIREITA = 301;  // onde o dono deixou: acima do menu de baixo
const DE_BAIXO = 267;
const ARRASTO = 4;       // px antes de o clique virar arrasto

// em volta do centro: ângulo em graus (0 = direita) e distância
const PERTO = 57;
const SATELITES = [
  { nome: 'configurar', rotulo: 'Configurar autofarm', angulo: -142, longe: 49, comando: 'autofarm index' },
  { nome: 'tempo', rotulo: 'Tempo de autofarm', angulo: -88, longe: PERTO, comando: 'autofarm timer' },
  { nome: 'alvos', rotulo: 'Alvos', angulo: -44, longe: PERTO, comando: 'autofarm targets page 1' },
  { nome: 'habilidades', rotulo: 'Habilidades', angulo: 0, longe: PERTO, comando: 'autofarm skills page 1 0' },
  { nome: 'area', rotulo: 'Área de caça', angulo: 44, longe: PERTO, comando: 'autofarm list_areas' },
];

/** Lugar guardado, sempre dentro da tela de agora. */
export function lerLugar(texto, { innerWidth, innerHeight }) {
  let d = null;
  try { d = JSON.parse(texto); } catch { /* estragado: vale o padrão */ }
  const cabe = (v, padrao, max) => Math.round(Math.min(Math.max(0, Number.isFinite(v) ? v : padrao), Math.max(0, max)));
  return {
    x: cabe(d?.x, innerWidth - DA_DIREITA, innerWidth - LARGURA),
    y: cabe(d?.y, innerHeight - DE_BAIXO, innerHeight - ALTURA),
    recolhido: d?.recolhido === true,
  };
}

export function criarCirculo(doc, farm, { abrir, nome = () => null, guarda = localStorage, janela = window }) {
  estilo(doc, 'estilo-circulo-autofarm', CSS);
  const raiz = elemento(doc, 'div', '', doc.body);
  raiz.id = 'circulo-autofarm';
  isolar(raiz);
  const chave = () => `brpc.autofarm.${nome() ?? ''}`;
  let lugar = lerLugar(ler(guarda, chave()), janela);
  const mudar = novo => { lugar = { ...lugar, ...novo }; gravar(guarda, chave(), JSON.stringify(lugar)); pintar(); };

  const mesa = elemento(doc, 'div', 'mesa', raiz);
  for (const { nome: n, rotulo, angulo, longe, comando } of SATELITES) {
    const b = botao(doc, mesa, { classe: `satelite ${n}`, rotulo, imagens: [arte(n), arte(`${n}_aceso`)], acao: () => abrir(comando) });
    b.style.left = `${Math.round(X + Math.cos(angulo * Math.PI / 180) * longe)}px`;
    b.style.top = `${Math.round(Y + Math.sin(angulo * Math.PI / 180) * longe)}px`;
  }

  const centro = botao(doc, raiz, { classe: 'centro', rotulo: 'Ligar autofarm', acao: () => { onda(); farm.alternar(); } });
  for (const camada of ['aura', 'disco', 'energia', 'aro', 'anel', 'espada']) elemento(doc, 'span', camada, centro);
  function onda() {
    const o = elemento(doc, 'span', 'onda', centro);
    o.addEventListener('animationend', () => o.remove());
  }

  const recolher = botao(doc, raiz, { classe: 'recolher', rotulo: 'Recolher', imagens: [arte('menos')], acao: () => mudar({ recolhido: !lugar.recolhido }) });

  const regua = elemento(doc, 'div', 'raio', mesa);
  const menos = botao(doc, regua, { classe: 'passo', rotulo: 'Diminuir raio', imagens: [arte('raio_menos')], acao: () => farm.mudarRaio(-1) });
  const valor = elemento(doc, 'span', 'valor', regua);
  valor.title = 'Raio do autofarm';
  const mais = botao(doc, regua, { classe: 'passo', rotulo: 'Aumentar raio', imagens: [arte('raio_mais')], acao: () => farm.mudarRaio(1) });

  function pintar() {
    raiz.className = [farm.ligado && 'ligado', farm.esperando && 'esperando', lugar.recolhido && 'recolhido'].filter(Boolean).join(' ');
    raiz.style.left = `${lugar.x}px`;
    raiz.style.top = `${lugar.y}px`;
    rotular(centro, farm.ligado ? 'Desligar autofarm' : 'Ligar autofarm');
    rotular(recolher, lugar.recolhido ? 'Mostrar botões' : 'Recolher');
    figura(recolher.children[0], arte(lugar.recolhido ? 'mais' : 'menos'));
    valor.textContent = farm.raio === null ? '—' : String(farm.raio);
    menos.disabled = farm.raio !== null && farm.raio <= 100;
    mais.disabled = farm.raio !== null && farm.raio >= farm.teto;
  }

  // arrastar por qualquer parte; o clique que termina um arrasto não aperta nada
  let pega = null;
  let arrastou = false;
  const soltar = () => { if (pega && arrastou) mudar({}); pega = null; };
  raiz.addEventListener('pointerdown', e => {
    arrastou = false;
    if (e.button === 0) pega = { id: e.pointerId, x: e.clientX, y: e.clientY, de: lugar };
  });
  // na janela, e não no círculo: um arrasto rápido sai dele já no primeiro passo
  janela.addEventListener('pointermove', e => {
    if (!pega || e.pointerId !== pega.id) return;
    if (!(e.buttons & 1)) { soltar(); return; }   // soltou fora do círculo
    const dx = e.clientX - pega.x, dy = e.clientY - pega.y;
    if (!arrastou && Math.hypot(dx, dy) < ARRASTO) return;
    arrastou = true;
    lugar = { ...lugar, ...lerLugar(JSON.stringify({ ...lugar, x: pega.de.x + dx, y: pega.de.y + dy }), janela) };
    pintar();
  });
  janela.addEventListener('pointerup', soltar);
  janela.addEventListener('pointercancel', soltar);
  raiz.addEventListener('click', e => { if (arrastou) { e.stopPropagation(); e.preventDefault(); arrastou = false; } }, true);
  janela.addEventListener('resize', () => { lugar = lerLugar(JSON.stringify(lugar), janela); pintar(); });

  pintar();
  return {
    raiz, pintar,
    voltar() { try { guarda.removeItem(chave()); } catch { /* bloqueado */ } this.restaurar(); },
    /** O personagem entrou: o lugar é o dele. */
    restaurar() { lugar = lerLugar(ler(guarda, chave()), janela); pintar(); },
  };
}

// Camada: acima do mundo e abaixo das janelas, que começam em 12 (js/ui/wndmgr.js).
const CSS = `
#circulo-autofarm { position: fixed; width: ${LADO_X}px; height: ${LADO_Y}px; transform: scale(${ESCALA}); transform-origin: 0 0; z-index: var(--z-world-overlays); user-select: none; touch-action: none; pointer-events: none; }
body.mobile-mode #circulo-autofarm { display: none; }
#circulo-autofarm button { position: absolute; display: grid; place-items: center; padding: 0; border: 0; background: none; cursor: pointer; pointer-events: auto; }
#circulo-autofarm img { display: block; grid-area: 1 / 1; width: 100%; height: 100%; pointer-events: none; }
#circulo-autofarm .aceso { opacity: 0; transition: opacity .15s ease; }
#circulo-autofarm button:hover .aceso { opacity: 1; }
/* em repouso fica translúcido, para não brigar com o jogo; com o ponteiro perto, aparece inteiro */
#circulo-autofarm .mesa { position: absolute; inset: 0; opacity: .7; transition: opacity .18s ease, transform .18s ease, visibility .18s; transform-origin: ${X}px ${Y}px; }
/* os fios dourados em arco e a faixa escura entre eles */
#circulo-autofarm .mesa::before { content: ''; position: absolute; left: ${X - 98}px; top: ${Y - 98}px; width: 196px; height: 196px; background: url("${arte('fios')}") center / 100% no-repeat; }
#circulo-autofarm:hover .mesa { opacity: 1; }
#circulo-autofarm.recolhido .mesa { opacity: 0; transform: scale(.75); visibility: hidden; }
#circulo-autofarm .satelite { width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%; transition: transform .15s ease;
  background: url("${arte('aro_fino')}") center / 100% no-repeat, radial-gradient(circle, rgba(16, 14, 11, .42) 0 66%, transparent 69%); }
#circulo-autofarm .satelite img { width: 22px; height: 22px; }
#circulo-autofarm .satelite.configurar { width: 28px; height: 28px; margin: -14px 0 0 -14px; }
#circulo-autofarm .satelite.configurar img { width: 21px; height: 21px; }
#circulo-autofarm .satelite:hover { transform: scale(1.1); background-color: rgba(16, 14, 11, .5); }
#circulo-autofarm .satelite:active { transform: scale(.95); }
#circulo-autofarm .centro { left: ${X - 36}px; top: ${Y - 36}px; width: 72px; height: 72px; border-radius: 50%; opacity: .88; transition: opacity .18s ease; }
#circulo-autofarm:hover .centro, #circulo-autofarm.ligado .centro { opacity: 1; }
#circulo-autofarm .recolher { opacity: .62; transition: opacity .18s ease; }
#circulo-autofarm:hover .recolher { opacity: 1; }
#circulo-autofarm .centro span { position: absolute; border-radius: 50%; pointer-events: none; }
#circulo-autofarm .disco { inset: 0; opacity: .9; background: url("${arte('disco')}") center / 100% no-repeat; }
#circulo-autofarm .espada { inset: 0; border-radius: 0 !important; background: url("${arte('espada')}") center / 100% no-repeat; transition: transform .12s ease; }
#circulo-autofarm .centro:hover .espada { filter: brightness(1.15); }
#circulo-autofarm .centro:active .espada { transform: scale(.93); }
#circulo-autofarm .aro { inset: 0; background: url("${arte('aro')}") center / 100% no-repeat; }
#circulo-autofarm .aro::after { content: ''; position: absolute; inset: -16px; border-radius: 50%; border: 1px solid rgba(217, 194, 144, .35); opacity: 0; transition: opacity .18s ease; }
#circulo-autofarm.recolhido .aro::after { opacity: 1; }
/* ligado: energia azul no disco, aura que respira, anel que gira e onda do toque, como na roda do celular */
#circulo-autofarm .energia { inset: 11px; opacity: 0; transition: opacity .3s ease;
  background: radial-gradient(circle, transparent 30%, rgba(4, 12, 26, .75) 100%), radial-gradient(circle at 50% 50%, rgba(120, 205, 255, .55), transparent 55%), conic-gradient(#0b2a52, #1f6fb8 20%, #0b2a52 38%, #2f86cf 55%, #0b2a52 72%, #1a5c9e 88%, #0b2a52); }
#circulo-autofarm.ligado .energia { opacity: 1; animation: vstore-ring 6s linear infinite reverse; }
#circulo-autofarm .aura { inset: -15px; opacity: 0; background: radial-gradient(circle closest-side, transparent 66%, rgba(90, 175, 255, .32) 74%, rgba(80, 170, 255, 0)); }
#circulo-autofarm.ligado .aura { animation: autofarm-aura 2.4s ease-in-out infinite; }
#circulo-autofarm .anel { inset: -3px; opacity: 0; transition: opacity .25s ease;
  background: conic-gradient(from 0deg, rgba(120, 200, 255, .3) 0deg, rgba(190, 232, 255, 1) 60deg, rgba(120, 200, 255, .3) 120deg, rgba(120, 200, 255, .3) 180deg, rgba(190, 232, 255, 1) 240deg, rgba(120, 200, 255, .3) 300deg);
  -webkit-mask: radial-gradient(circle closest-side, transparent 90%, #000 92.5%, #000 97%, transparent 99%); mask: radial-gradient(circle closest-side, transparent 90%, #000 92.5%, #000 97%, transparent 99%); }
#circulo-autofarm.esperando .anel { opacity: .45; animation: vstore-ring 3s linear infinite; }
#circulo-autofarm.ligado .anel { opacity: 1; animation: vstore-ring 3s linear infinite; }
#circulo-autofarm .onda { inset: 0; border: 3px solid rgba(140, 210, 255, .85); box-shadow: 0 0 12px rgba(80, 170, 255, .9); animation: autofarm-onda .45s ease-out forwards; }
#circulo-autofarm .recolher { left: ${X - 52 - 14}px; top: ${Y + 8}px; width: 28px; height: 28px; }
#circulo-autofarm .recolher:hover { filter: brightness(1.3); }
#circulo-autofarm .raio { position: absolute; left: ${X - 41}px; top: ${Y + 61}px; width: 82px; height: 20px; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; pointer-events: auto; border: 1px solid rgba(217, 194, 144, .4); border-radius: 10px; background: rgba(16, 14, 11, .42); }
#circulo-autofarm .raio .passo { position: static; width: 20px; height: 18px; }
#circulo-autofarm .raio .passo img { width: 16px; height: 16px; opacity: .8; }
#circulo-autofarm .raio .passo:hover:not(:disabled) img { opacity: 1; filter: drop-shadow(0 0 3px #f0c33c); }
#circulo-autofarm .raio .passo:disabled { opacity: .35; cursor: default; }
#circulo-autofarm .valor { color: #efe4c6; font: 600 12px/1 'Inter', sans-serif; font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px #000, 0 0 4px #000; }
@keyframes autofarm-aura { 0%, 100% { opacity: .5; transform: scale(.97); } 50% { opacity: 1; transform: scale(1.05); } }
@keyframes autofarm-onda { from { opacity: 1; transform: scale(.95); } to { opacity: 0; transform: scale(1.4); } }
`;
