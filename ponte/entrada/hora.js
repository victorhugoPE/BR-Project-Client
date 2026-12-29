// A hora do jogo antes de entrar nele. O servidor a tira do relógio dele: 18h à meia-noite de lá, seis vezes mais depressa
// (`GameTimeController`). Falta só o fuso dele, que se aprende no primeiro aviso de hora (`aprender`, chamado pelo mundo) e fica
// guardado no aparelho.
const DIA = 1440, CHAVE = 'brpc.horaDoServidor', RITMO = 6;
const volta = (v, n) => ((v % n) + n) % n;
/** Minutos do jogo à meia-noite de Londres, para um servidor em Brasília (18h + 6 x 3h). */
const PADRAO = 0;

const bruto = agora => agora / 60000 * RITMO;

export function lerDesvio(guarda = globalThis.localStorage) {
  try { const v = parseFloat(guarda.getItem(CHAVE)); return Number.isFinite(v) ? volta(v, DIA) : PADRAO; } catch { return PADRAO; }
}
/** O aviso do servidor: tantos minutos desde a meia-noite do jogo. */
export function aprender(minutos, agora = Date.now(), guarda = globalThis.localStorage) {
  if (!Number.isFinite(minutos)) return;
  try { guarda.setItem(CHAVE, volta(minutos - bruto(agora), DIA).toFixed(1)); } catch { /* sem armazenamento: vale o padrão */ }
}
export const horaDoJogo = (agora = Date.now(), desvio = lerDesvio()) => volta(desvio + bruto(agora), DIA) / 60;

// Quando um período dá lugar ao outro, em horas do jogo: [começa, termina, de, para].
const TROCAS = [[5, 7, 'noite', 'dia'], [17, 19.5, 'dia', 'tarde'], [22, 24, 'tarde', 'noite']];
/** O período da hora e, na troca, o seguinte e quanto dele já se vê (0 a 1). */
export function periodo(hora) {
  let atual = 'noite';
  for (const [a, b, de, para] of TROCAS) {
    if (hora < a) break;
    if (hora < b) { const t = (hora - a) / (b - a); return { de, para, quanto: t * t * (3 - 2 * t) }; }
    atual = para;
  }
  return { de: atual, para: null, quanto: 0 };
}
/** O que mais se vê agora. */
export const principal = ({ de, para, quanto }) => (quanto > .5 ? para : de);
