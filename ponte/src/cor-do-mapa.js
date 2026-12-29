// O radar e o mapa grande acompanham a luz do mundo (dono, 26/12): de dia como sempre foram, dourados no fim da tarde e, de noite, com o
// mesmo luar da cena (menos cor, azulado, sem virar um buraco preto). A tinta entra logo depois da imagem do mapa e antes de
// tudo o que se lê: ícones, nomes, pontos e setas ficam como são. Os períodos são os do login (`hora.js`).
import { gameClock } from '../gameclock.js';
import { periodo } from '../entrada/hora.js';

/** cinza: quanto da cor se perde (0 a 1); vezes: multiplica a imagem; veu: luz que sobra no escuro, somada no fim. */
export const CORES = {
  dia: { cinza: 0, vezes: [255, 255, 255], veu: [0, 0, 0] },
  tarde: { cinza: 0, vezes: [255, 230, 196], veu: [8, 3, 0] },
  noite: { cinza: .3, vezes: [146, 166, 212], veu: [3, 6, 14] },
};

const entre = (a, b, t) => a + (b - a) * t;
/** A cor de uma hora do jogo, passando aos poucos de um período ao outro. */
export function corDaHora(hora) {
  const { de, para, quanto } = periodo(hora), a = CORES[de], b = CORES[para ?? de];
  const tres = c => a[c].map((v, i) => Math.round(entre(v, b[c][i], quanto)));
  return { cinza: Math.round(entre(a.cinza, b.cinza, quanto) * 200) / 200, vezes: tres('vezes'), veu: tres('veu') };
}
const agora = () => corDaHora(gameClock.hour());

/** Pinta por cima da imagem já desenhada, de (0, 0) a (largura, altura) nas medidas do `ctx`. */
export function pintarHora(ctx, largura, altura, cor = agora()) {
  if (!cor.cinza && cor.vezes.every(v => v === 255)) return;   // de dia nada muda, nem custa
  const passo = (modo, [r, g, b], alfa = 1) => { ctx.globalCompositeOperation = modo; ctx.globalAlpha = alfa; ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.fillRect(0, 0, largura, altura); };
  ctx.save();
  if (cor.cinza) passo('saturation', [128, 128, 128], cor.cinza);
  passo('multiply', cor.vezes);
  if (cor.veu.some(Boolean)) passo('lighter', cor.veu);
  ctx.restore();
}

const vistas = new WeakMap();
/** O mapa grande só se redesenha quando algo muda: a hora também é algo que muda. */
export function horaMudou(quem) {
  const chave = JSON.stringify(agora()); if (vistas.get(quem) === chave) return false;
  vistas.set(quem, chave); return true;
}
