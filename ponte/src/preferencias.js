// As preferências do jogador (lugar das janelas, propriedades delas e vídeo) seguem a conta: o
// gateway guarda (prefsGet, prefsSet) e qualquer navegador recebe ao entrar. As telas continuam
// lendo e gravando no navegador, como sempre; aqui só se copia de um lado para o outro. Com um
// gateway que não conhece o pedido, nada chega e tudo vale só neste navegador.
import { gravar, ler } from './botoes-soltos.js';

export const JANELAS = 'brpc.wndpos';
export const OPCOES = 'brpc_options';
export const TAMANHO_DO_CHAT = 'brpc.chatTamanho';
const GANHOS = 'brpc.ganhos';             // lugar da lista de ganhos (ganhos.js)
// só entra aqui o que a tela sabe reler na hora (conta.js)
const GERAIS = [JANELAS, GANHOS, OPCOES, TAMANHO_DO_CHAT, 'brpc.radarSize', 'brpc.menu.recolhido', 'brpc.chatKeyMode', 'brpc.wheels.v1', 'brpc.camInvert'];
const DO_PERSONAGEM = ['brpc.barras.', 'brpc.autofarm.', 'brpc.mochila.', 'brpc.roda.macros.'];
const TELA = 'brpc.tela';                  // o tamanho da tela em que as posições foram postas
const PENDENTE = 'brpc.prefs.pendente.';   // + conta e perfil: mudança que o servidor ainda não confirmou
const OLHAR_MS = 1500;
const REPETIR_MS = 10000;
const SOBRA = 40;                         // px de janela que nunca saem da tela

const ePosicao = chave => chave === JANELAS || chave === GANHOS || chave.startsWith('brpc.autofarm.');
const igual = (a, b) => a.w === b.w && a.h === b.h;

/** Lugar salvo numa tela de outro tamanho: o que estava na metade da direita (ou de baixo) continua
 *  à mesma distância daquela borda. */
export function reancorar(dados, de, para) {
  if (igual(de, para)) return dados;
  const eixo = (v, antes, agora) => (Number.isFinite(v) ? Math.max(0, Math.min(agora - SOBRA, Math.round(v > antes / 2 ? v + agora - antes : v))) : v);
  const mudar = (texto, f) => { try { return JSON.stringify(f(JSON.parse(texto))); } catch { return texto; } };
  return Object.fromEntries(Object.entries(dados).map(([chave, texto]) => {
    if (chave === JANELAS) return [chave, mudar(texto, j => Object.fromEntries(Object.entries(j).map(([n, p]) => [n, { left: eixo(p.left, de.w, para.w), top: eixo(p.top, de.h, para.h) }])))];
    if (ePosicao(chave)) return [chave, mudar(texto, l => ({ ...l, x: eixo(l.x, de.w, para.w), y: eixo(l.y, de.h, para.h) }))];
    return [chave, texto];
  }));
}

const lerJSON = texto => { try { return JSON.parse(texto); } catch { return null; } };

/**
 * `aplicar(tudo)` põe na tela o que está gravado (`tudo`: chegou da conta; senão só as posições).
 * O navegador é dividido por todas as abas, que podem ter contas diferentes: cada aba só manda o que
 * mudou nela (`nossos`), nunca o que outra gravou (evento `storage`).
 */
export function ligarPreferencias(net, { perfil, nome, aplicar, aoLigar = () => {}, guarda = localStorage, janela = window,
  repetir = (f, ms) => setInterval(f, ms), agora = () => performance.now() }) {
  const medir = () => ({ w: janela.innerWidth, h: janela.innerHeight });
  let tela = medir();
  let conta = null;            // null: o servidor não respondeu nesta conexão
  let personagens = [];
  let nossos = new Map();      // o que esta aba tem como seu; null é "não existe"
  const alheios = new Map();
  let vistos = new Map();      // mudança vista uma vez: só vale na segunda, depois do evento `storage`
  // as posições como o jogador as pôs, e a tela em que estava: é isto que vai para a conta
  let base = { tela, valores: {} };
  let salvo = null, noAr = null, numero = 0;

  const chaves = () => [...GERAIS, ...new Set([...personagens, nome()].filter(Boolean))].flatMap(k => (GERAIS.includes(k) ? [k] : DO_PERSONAGEM.map(p => p + k)));
  const apagar = k => { try { guarda.removeItem(k); } catch { /* bloqueado */ } };
  const por = (k, v) => { nossos.set(k, v); alheios.delete(k); if (v === null) apagar(k); else gravar(guarda, k, v); };
  function firmarPosicoes() {
    base = { tela, valores: Object.fromEntries([...nossos].filter(([k, v]) => ePosicao(k) && v !== null)) };
    gravar(guarda, TELA, `${tela.w}x${tela.h}`);
  }

  function olhar(jaVale = false) {
    const novos = new Map();
    let mexeu = false;
    for (const k of chaves()) {
      const v = ler(guarda, k);
      if (v === (nossos.get(k) ?? null) || (alheios.has(k) && alheios.get(k) === v)) continue;
      if (!jaVale && !(vistos.has(k) && vistos.get(k) === v)) { novos.set(k, v); continue; }
      nossos.set(k, v);
      mexeu ||= ePosicao(k);
    }
    vistos = novos;
    if (mexeu) firmarPosicoes();
  }

  function mandar(jaVale = false) {
    olhar(jaVale);
    if (conta === null) return;
    const data = Object.fromEntries(chaves().map(k => [k, ePosicao(k) ? base.valores[k] : nossos.get(k)]).filter(([, v]) => v != null));
    const texto = JSON.stringify({ screen: base.tela, data });
    if (texto === salvo || (noAr?.texto === texto && agora() - noAr.em < REPETIR_MS)) return;
    gravar(guarda, PENDENTE + conta, texto);
    numero += 1;
    noAr = { texto, n: numero, em: agora() };
    net.send('prefsSet', { profile: perfil, screen: base.tela, data, n: numero });
  }

  function receber({ screen, data }) {
    const conhecidas = new Set(chaves());
    const dados = Object.fromEntries(Object.entries(data).filter(([k, v]) => conhecidas.has(k) && typeof v === 'string'));
    base = { tela: screen, valores: Object.fromEntries(Object.entries(dados).filter(([k]) => ePosicao(k))) };
    gravar(guarda, TELA, `${tela.w}x${tela.h}`);
    const daqui = reancorar(dados, screen, tela);
    for (const k of conhecidas) por(k, daqui[k] ?? null);
    vistos.clear();
    aplicar(true);
  }

  net.on('auth_ok', msg => {
    personagens = (msg.chars ?? []).map(c => c.name);
    conta = null;
    net.send('prefsGet', { profile: perfil });
  });
  net.on('close', () => { conta = null; });
  net.on('prefs', msg => {
    if (msg.profile !== perfil) return;
    aoLigar();
    conta = `${msg.account}.${perfil}`;
    salvo = noAr = null;
    // o que não chegou a ser confirmado da última vez é mais novo que a cópia do servidor
    const perdido = lerJSON(ler(guarda, PENDENTE + conta));
    if (perdido?.screen && perdido.data) receber(perdido);
    else if (msg.data) { receber(msg); salvo = JSON.stringify({ screen: msg.screen, data: msg.data }); }
    else mandar(true);         // conta nova aqui: sobe o que este navegador já tinha
  });
  net.on('prefsSaved', msg => {
    if (msg.profile !== perfil || msg.n !== noAr?.n) return;
    salvo = noAr.texto;
    if (ler(guarda, PENDENTE + conta) === salvo) apagar(PENDENTE + conta);
    noAr = null;
  });

  janela.addEventListener('storage', e => { if (e.key) alheios.set(e.key, e.newValue); });
  janela.addEventListener('pagehide', () => mandar(true));
  if (perfil === 'pc') {
    janela.addEventListener('resize', () => {
      const nova = medir();
      if (igual(nova, tela)) return;
      olhar(true);
      tela = nova;
      for (const [k, v] of Object.entries(reancorar(base.valores, base.tela, tela))) por(k, v);
      gravar(guarda, TELA, `${tela.w}x${tela.h}`);
      aplicar(false);
    });
  }
  repetir(() => mandar(), OLHAR_MS);

  // o que ficou da última visita, talvez com a janela do navegador de outro tamanho
  const [w, h] = (ler(guarda, TELA) ?? '').split('x').map(Number);
  olhar(true);
  if (perfil === 'pc' && w > 0 && h > 0 && !igual({ w, h }, tela)) {
    base = { tela: { w, h }, valores: base.valores };
    for (const [k, v] of Object.entries(reancorar(base.valores, base.tela, tela))) por(k, v);
    aplicar(false);
  }
}
