// O minimapa do canto gira com a câmera, como no Royale (dono, 27/12): para cima é sempre para onde a câmera olha. Só a imagem gira; as
// marcas vão para o lugar girado e ficam em pé. O mapa grande continua com o norte para cima.
const MACIEZ = 7;              // 1/s: mola sem balanço; o mapa arranca e para devagar, uns 0,6 s depois da câmera (dono, 27/12: "muito abrupto")
const PASSO = 0.002;           // rad (e rad/s, vezes 10): abaixo disso não se vê
export const ENTRE_QUADROS_S = 1 / 60;

/** `giro`: quanto a imagem, de norte para cima, roda na tela. */
export const mapaQueGira = { giro: 0, ritmo: 0, virou: false };

/** O caminho mais curto entre dois ângulos. */
export const maisCurto = a => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;

/** Um passo atrás da câmera (giro 0 olha para o norte e cresce para o leste, como a seta do personagem). */
export function seguirCamera(yaw, dt, mapa = mapaQueGira) {
  const falta = Number.isFinite(yaw) ? maisCurto(-yaw - mapa.giro) : 0, t = Math.min(dt, 0.1), ritmo = mapa.ritmo ?? 0;
  mapa.virou = Math.abs(falta) >= PASSO || Math.abs(ritmo) >= PASSO * 10;
  if (!mapa.virou) { mapa.ritmo = 0; return; }
  // mola com amortecimento crítico, pela conta exata: igual em qualquer número de quadros por segundo
  const k = Math.exp(-MACIEZ * t), resto = (falta + (MACIEZ * falta - ritmo) * t) * k;
  mapa.giro = maisCurto(mapa.giro + falta - resto);
  mapa.ritmo = (ritmo - (ritmo - MACIEZ * falta) * MACIEZ * t) * k;
}

/** O ponto do mundo já virado com o mapa: o resto da conta do radar não muda. */
export function girado(p, centro, { giro } = mapaQueGira) {
  const c = Math.cos(giro), s = Math.sin(giro), x = p.x - centro.x, y = p.y - centro.y;
  return { x: centro.x + x * c - y * s, y: centro.y + x * s + y * c };
}

/** Meio lado, no mundo, do quadrado sem giro que cobre a vista girada. */
export const alcanceGirado = (raio, { giro } = mapaQueGira) => raio * (Math.abs(Math.cos(giro)) + Math.abs(Math.sin(giro)));

/** O quadrante aparece na vista girada? No zoom mais longe isso poupa os dos cantos, que não cabem na memória do radar. */
export function apareceGirado(r, centro, raio, mapa = mapaQueGira) {
  const cantos = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]].map(([x, y]) => girado({ x, y }, centro, mapa));
  return Math.max(...cantos.map(p => p.x)) > centro.x - raio && Math.min(...cantos.map(p => p.x)) < centro.x + raio
    && Math.max(...cantos.map(p => p.y)) > centro.y - raio && Math.min(...cantos.map(p => p.y)) < centro.y + raio;
}

/** Meio pixel a mais em cada quadrante: girado, a emenda deixaria ver a cor do mar. */
export const comFolga = ({ a, b }) => ({ a, b: { x: b.x + 0.5, y: b.y + 0.5 } });

/** Onde o norte toca a borda de um quadrado de meio lado `meio`, a partir do centro. */
export function norte(meio, { giro } = mapaQueGira) {
  const x = Math.sin(giro), y = -Math.cos(giro), k = meio / Math.max(Math.abs(x), Math.abs(y));
  return { x: x * k, y: y * k };
}

/** Computador: o losango do N corre pela moldura; embaixo entra um pouco, para não tapar o nome da região. */
export function porNorte(el, lado) {
  const n = norte(lado / 2);
  el.style.left = `${lado / 2 + n.x}px`; el.style.top = `${Math.min(lado / 2 + n.y, lado - 6)}px`;
  el.style.transform = 'translate(-50%, -50%) rotate(45deg)';
}
/** Celular: não há moldura, o N vai dentro do mapa. */
export function desenharNorte(ctx, lado) {
  const n = norte(lado / 2 - 7);
  ctx.save();
  ctx.font = '700 9px Georgia, "Times New Roman", serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(8,10,14,0.9)';
  ctx.strokeText('N', lado / 2 + n.x, lado / 2 + n.y);
  ctx.fillStyle = '#f7e08a'; ctx.fillText('N', lado / 2 + n.x, lado / 2 + n.y);
  ctx.restore();
}
