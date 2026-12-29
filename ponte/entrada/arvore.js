// O cenário de entrada, vivo, por trás de tudo até o mundo abrir. Duas vistas do mesmo lugar: a árvore central da aldeia
// élfica (login e servidores) e a praça ao pé dela, onde o personagem fica de pé (seleção e criação). É uma camada só, que
// atravessa as telas sem recarregar; sai, e devolve a placa ao jogo, quando nenhuma delas está aberta. Sem WebGPU, ou em
// pausa desde o começo, ficam as imagens paradas, no mesmo recorte.
import { abrirPintor } from './pintor.js';
import { abrirGuardado } from './guardado.js';
import { horaDoJogo, periodo, principal } from './hora.js';
import { cameraDoPersonagem, cameraEntre, fundoParado, recorte, recorteDoPersonagem, recorteEntre, ritmo } from './medidas.js';

const DADOS = new URL(document.querySelector('meta[name="brpc-entrada"]')?.content ?? '/rs/dados/entrada/', location.href).href;
const CHAVE = 'brpc.loginPausado';
const tela = document.getElementById('login-screen');
const PERSONAGENS = '#charsel-overlay, #charcreate-overlay';
const noLogin = () => !!document.getElementById('login-screen') && !document.querySelector(PERSONAGENS);
const aberta = () => noLogin() || !!document.querySelector(PERSONAGENS);
const lembrado = () => { try { return localStorage.getItem(CHAVE); } catch { return null; } };
const lembrar = v => { try { localStorage.setItem(CHAVE, v ? '1' : '0'); } catch { /* sem armazenamento: vale só nesta visita */ } };
const QUEDAS = 3;   // vezes em que o cenário volta depois de perder a placa de vídeo
const PASSAGEM_S = 2.2;   // do login ao personagem: a câmera chega perto, sem trocar de cena
const REVER_A_HORA_MS = 5000;
// `?hour=`, como no jogo: a hora fica parada nela.
const horaFixa = parseFloat(new URLSearchParams(location.search).get('hour'));
const horaAgora = () => (Number.isFinite(horaFixa) ? ((horaFixa % 24) + 24) % 24 : horaDoJogo());
/** A ficha da cena com as imagens e o sol de um período; o dia é a própria ficha. */
const doPeriodo = (ficha, p) => { const f = ficha.periodos?.[p]; return f ? { ...ficha, ...f, camera: { ...ficha.camera, sol_na_imagem: f.sol_na_imagem } } : ficha; };
document.documentElement.dataset.hora = principal(periodo(horaAgora()));   // o céu de trás, antes da imagem
const suave = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

// Desenhos de linha fina: folhas no lugar das barras da pausa, uma flor-corneta no lugar do alto-falante.
const TRACO = 'fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const FOLHA_EM_PE = x => `<path d="M${x} 6C${x + 1.7} 9.500 ${x + 1.7} 14.500 ${x} 18C${x - 1.7} 14.500 ${x - 1.7} 9.500 ${x} 6Z"/>`;
const CORNETA = '<path d="M4.500 12C7.500 11.800 10 10 12.200 6.800C11.600 10.200 11.600 13.800 12.200 17.200C10 14 7.500 12.200 4.500 12Z"/>';
function som() {
  const b = document.getElementById('login-mute');
  const por = (classe, corpo) => { const v = b?.querySelector(classe); if (v) v.outerHTML = `<svg class="${classe.slice(1)}" viewBox="0 0 24 24" ${TRACO}>${corpo}</svg>`; };
  por('.lm-on', `${CORNETA}<path d="M14.800 9.400C16.100 10.900 16.100 13.100 14.800 14.600M17.200 7.400C19.600 10 19.600 14 17.200 16.600"/>`);
  por('.lm-off', `${CORNETA}<path d="M15 9.800L19.400 14.200M19.400 9.800L15 14.200"/>`);
}

function botao(estado, mudar) {
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'login-pausa'; b.className = 'login-mute login-pausa';
  b.innerHTML = `<svg viewBox="0 0 24 24" ${TRACO}><g class="lp-pausa">${FOLHA_EM_PE(9.4)}${FOLHA_EM_PE(14.6)}</g><path class="lp-toca" d="M9 6.200C10.600 8.800 13.400 11 16.800 12C13.400 13 10.600 15.200 9 17.800C9.700 14 9.700 10 9 6.200Z"/></svg>`;
  const mostrar = () => { b.classList.toggle('esta-parado', estado.parado); const t = estado.parado ? 'Animar o fundo' : 'Pausar a animação'; b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-pressed', String(estado.parado)); };
  b.addEventListener('click', () => { estado.parado = !estado.parado; lembrar(estado.parado); mostrar(); mudar(); });
  mostrar(); tela.append(b);
}

/** A camada vai direto no body: no login, a página esconde tudo o que não é a tela de login nem canvas. */
function camada() {
  const canvas = document.createElement('canvas');
  canvas.id = 'entrada-viva'; canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas); document.documentElement.classList.add('com-entrada');
  return canvas;
}

/** Quem volta do jogo para a seleção recarrega a página e não passa pelo login: espera a tela abrir. */
const abrir = () => new Promise(ok => {
  if (!document.documentElement.classList.contains('brpc-resuming')) { ok(); return; }
  const olho = new MutationObserver(() => { if (document.querySelector('#charsel-overlay, #charcreate-overlay')) { olho.disconnect(); ok(); } });
  olho.observe(document.body, { childList: true });
});

// O palco do personagem (ponte/substitutos/js/ui/cs-common.js) ouve daqui a câmera da imagem. Existe desde já: quem volta do
// jogo para trocar de personagem abre a seleção antes de o cenário estar pronto, e o palco ficava com a câmera do cliente anterior.
const ouvintes = new Set(), palco = { cenario: null, aproximar() {}, repor() {} };
const mostrarPersonagem = v => document.documentElement.style.setProperty('--ent-praca', v.toFixed(3));
if (tela) {
  mostrarPersonagem(0);
  globalThis.brpcCenario = {
    ouvir(f) { ouvintes.add(f); if (palco.cenario) f(palco.cenario()); return () => ouvintes.delete(f); },
    aproximar: quanto => palco.aproximar(quanto), repor: () => palco.repor(),
  };
}

async function ligar() {
  if (!tela) return;
  await abrir();
  let canvas = camada(); const celular = matchMedia('(pointer: coarse)').matches;
  let vivo = true, tocar = () => {}, pintor = null;
  // Nenhuma das telas aberta: o mundo vem aí. A folga cobre a troca de uma tela por outra.
  const encerrar = () => {
    if (!vivo) return; vivo = false; vigia.disconnect(); fim.abort(); pintor?.fechar();
    canvas.remove(); document.documentElement.classList.remove('com-entrada'); delete globalThis.brpcCenario;
  };
  const vigia = new MutationObserver(() => { tocar(); if (!aberta()) setTimeout(() => { if (!aberta()) encerrar(); }, 60); });
  const fim = new AbortController(), ouvir = (alvo, evento, f) => alvo.addEventListener(evento, f, { signal: fim.signal, passive: true });
  vigia.observe(document.body, { childList: true });

  const guardado = lembrado(), estado = { parado: guardado === null ? matchMedia('(prefers-reduced-motion: reduce)').matches : guardado === '1' };
  botao(estado, () => { if (!pintor) abrirPlaca(); tocar(); }); som();
  const deposito = await abrirGuardado(DADOS), fichas = await deposito.lista(); if (!vivo) return;
  const cenas = {};   // o que já está na placa: cenas.entrada.tarde...
  let luz = periodo(horaAgora());

  // --- a vista
  const alvo = [0, 0], vista = [0, 0], quem = fichas.selecao.personagem;
  let quedas = 0, ida = noLogin() ? 0 : 1, perto = 0, pertoAlvo = 0, tempo = 0, chegada = 0, antes = 0, rodando = false, quadros = 0, ultimo = '';
  const proporcao = () => Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight);
  const praca = () => recorteDoPersonagem(proporcao(), fichas.selecao.aspecto, quem.pe, quem.busto, perto, canvas.clientHeight < 600);
  // O avanço da câmera: parte e chega devagar.
  const avanco = () => ida * ida * ida * (ida * (ida * 6 - 15) + 10);
  // No login a câmera respira devagar e avança um pouco na chegada.
  const doLogin = () => recorte(proporcao(), fichas.entrada.aspecto, 1 - .055 * (1 - Math.pow(1 - Math.min(1, tempo / 7), 3)));
  const vistaAgora = k => ({ camera: cameraEntre(fichas.entrada.camera, fichas.selecao.camera, k), recorte: recorteEntre(doLogin(), praca(), k) });
  const quantoDe = q => (luz.de === q ? 1 - luz.quanto : 0) + (luz.para === q ? luz.quanto : 0);
  const temCena = n => !!cenas[n]?.[luz.de];
  const cenario = () => {
    const base = { olho: quem.olho, inclinacao: quem.inclinacao, tan: quem.tan, aspecto: quem.aspecto, sol: fichas.selecao.periodos?.[principal(luz)]?.sol ?? quem.sol, tarde: quantoDe('tarde'), noite: quantoDe('noite'), recorte: praca() };
    if (ida >= 1 || !temCena('entrada')) return base;   // a caminho, o personagem é visto da mesma câmera que o chão dele
    const v = vistaAgora(avanco());
    return { ...base, ...cameraDoPersonagem(v.camera, fichas.selecao.camera, quem, v.recorte, quem.aspecto) };
  };
  palco.cenario = cenario;
  palco.aproximar = quanto => { pertoAlvo = Math.min(1, Math.max(0, pertoAlvo + quanto)); tocar(); };
  palco.repor = () => { pertoAlvo = 0; tocar(); };
  let paineis = 0;
  const mostrarPaineis = v => { paineis = noLogin() ? 0 : Math.max(paineis, v); document.documentElement.style.setProperty('--ent-paineis', paineis.toFixed(3)); };
  // O personagem já está lá desde o começo da aproximação.
  const avisar = () => { const c = cenario(), chave = `${c.recorte} ${luz.de} ${luz.quanto.toFixed(2)}`; if (chave !== ultimo) { ultimo = chave; for (const f of ouvintes) f(c); } };
  const parada = () => {   // sem placa: a imagem no CSS
    mostrarPersonagem(noLogin() ? 0 : 1); mostrarPaineis(1);
    const f = doPeriodo(noLogin() ? fichas.entrada : fichas.selecao, principal(luz)), r = noLogin() ? recorte(proporcao(), f.aspecto) : praca();
    Object.assign(canvas.style, fundoParado(r)); fundoDe(celular ? f.imagem_menor : f.imagem);
  };
  let fundo = '', endereco = '';
  async function fundoDe(nome) {
    if (fundo === nome) { canvas.style.backgroundImage = endereco && `url('${endereco}')`; return; }
    fundo = nome; const b = await deposito.arquivo(nome).catch(() => null); if (!b || !vivo || fundo !== nome) return;
    if (endereco) URL.revokeObjectURL(endereco); endereco = URL.createObjectURL(b); canvas.style.backgroundImage = `url('${endereco}')`;
  }

  async function abrirPlaca() {
    if (pintor !== null || !navigator.gpu) return; pintor = undefined;   // abrindo
    try {
      const p = await abrirPintor(canvas, { arquivo: deposito.arquivo, celular }); if (!p) return;
      if (!vivo) { p.fechar(); return; }
      pintor = p;
      p.perdida.then(() => {   // placa perdida com a tela aberta: um canvas novo mostra a imagem parada, e o cenário tenta voltar
        if (!vivo) return;
        const novo = canvas.cloneNode(); canvas.replaceWith(novo); canvas = novo;
        for (const n of Object.keys(cenas)) delete cenas[n];
        pintor = undefined; ida = noLogin() ? 0 : 1; parada(); avisar();
        if (++quedas <= QUEDAS) setTimeout(() => { if (vivo) { pintor = null; abrirPlaca().then(() => tocar()); } }, 400 * quedas);
      });
      await carregarPeriodos(); guardarOResto();
    } catch (e) { if (vivo) console.warn('[entrada] fica a imagem parada:', e?.message ?? e); }
  }

  // Só ficam na placa os períodos que estão na tela: um, ou dois durante a troca.
  let carregando = false;
  async function carregarPeriodos() {
    if (carregando || !pintor) return; carregando = true; const p = pintor;
    try {
      const precisa = [luz.de, luz.para].filter(Boolean);
      for (const n of noLogin() || cenas.entrada ? ['entrada', 'selecao'] : ['selecao']) for (const q of precisa) {
        if (cenas[n]?.[q]) continue;
        const c = await p.carregar(doPeriodo(fichas[n], q), q);
        if (!vivo || p !== pintor) return;
        if (n === 'entrada' && saiuDoLogin) c.soltar(); else { (cenas[n] ??= {})[q] = c; tocar(); }
      }
      for (const n of Object.keys(cenas)) for (const q of Object.keys(cenas[n])) if (!precisa.includes(q)) { cenas[n][q].soltar(); delete cenas[n][q]; }
    } finally { carregando = false; }
    if (vivo && pintor && pintor !== p) await carregarPeriodos();   // a placa caiu e voltou no meio
  }
  // Com a tela pronta, os outros períodos descem para o aparelho sem pressa; na próxima visita tudo sai dele.
  async function guardarOResto() {
    const nomes = Object.values(fichas).flatMap(f => [f, ...Object.values(f.periodos ?? {})].flatMap(q => [celular ? q.imagem_menor : q.imagem, q.mapa, ...(q.feixes ?? [])])).filter(Boolean);
    for (const n of new Set(nomes)) { if (!vivo) return; await deposito.arquivo(n).catch(() => null); }
    await deposito.limpar(Object.values(fichas).flatMap(f => [f, ...Object.values(f.periodos ?? {})].flatMap(q => [q.imagem, q.imagem_menor, q.mapa, ...(q.feixes ?? [])])).filter(Boolean));
  }
  let saiuDoLogin = false, vistaEm = 0;
  function verAHora(agora) {
    if (agora - vistaEm < REVER_A_HORA_MS) return; vistaEm = agora;
    const nova = periodo(horaAgora()); if (nova.de === luz.de && nova.para === luz.para && nova.quanto === luz.quanto) return;
    // O período que acabou só sai quando o seguinte já está na placa.
    const pronta = !pintor || Object.keys(cenas).every(n => cenas[n][nova.de]); if (nova.de !== luz.de && !pronta) { luz = { ...luz, para: nova.de, quanto: 1 }; } else luz = nova;
    carregarPeriodos().catch(e => console.warn('[entrada] período:', e?.message ?? e));
  }

  const passo = ritmo(celular ? 30 : 60);
  function quadro(agora) {
    if (!vivo) return;
    const destino = noLogin() ? 0 : 1, mexendo = Math.abs(destino - ida) > .001 || Math.abs(pertoAlvo - perto) > .001;
    if (document.hidden || (estado.parado && !mexendo && chegada >= 1)) { rodando = false; return; }
    requestAnimationFrame(quadro);
    if (!passo(agora)) return;
    const dt = Math.min(.1, (agora - antes) / 1000); antes = agora; quadros++;
    if (!estado.parado) tempo += dt;
    // A passagem para a praça só começa com ela carregada; até lá, a árvore continua.
    if (temCena('selecao') || !pintor) ida += Math.sign(destino - ida) * Math.min(Math.abs(destino - ida), dt / PASSAGEM_S);
    perto += (pertoAlvo - perto) * (1 - Math.exp(-10 * dt)); if (Math.abs(pertoAlvo - perto) < .0005) perto = pertoAlvo;
    for (const i of [0, 1]) vista[i] += (alvo[i] - vista[i]) * Math.min(1, dt * 2.2);
    verAHora(agora); avisar();
    if (!pintor || !(temCena('entrada') || temCena('selecao'))) { parada(); chegada = 1; return; }
    chegada = Math.min(1, chegada + dt / 1.2);
    const camadas = [], k = avanco(), troca = temCena('entrada') ? suave(.10, .60, k) : 1;
    mostrarPersonagem(temCena('selecao') ? suave(.02, .20, k) : 0); mostrarPaineis(temCena('selecao') ? suave(.45, .90, k) : 1);
    // As duas imagens são do mesmo lugar: na passagem cada uma é vista da mesma câmera a caminho, então a de perto entra
    // por cima já no lugar certo, e o que se vê é só a aproximação.
    const caminho = temCena('entrada') && temCena('selecao') && k > 0 && k < 1 ? vistaAgora(k) : null, vaga = 1 - k;
    // Na troca de período, a imagem do seguinte vai por cima da atual, no mesmo lugar.
    const por = (n, c) => {
      const depois = luz.para && cenas[n][luz.para];
      camadas.push({ ...c, cena: cenas[n][luz.de], pontos: depois ? false : c.pontos });
      if (depois) camadas.push({ ...c, cena: depois, forca: c.forca * luz.quanto });
    };
    if (temCena('entrada') && k < 1) {
      const mouse = [(vista[0] * .05 + .045 * Math.sin(tempo * .13)) * vaga, (vista[1] * .022 + .014 * Math.sin(tempo * .17)) * vaga];
      por('entrada', { recorte: caminho?.recorte ?? doLogin(), vista: caminho?.camera, forca: chegada, mouse, pontos: troca < .5 });
      if (caminho && troca > 0) por('selecao', { recorte: caminho.recorte, vista: caminho.camera, forca: troca, mouse, solta: 1 - suave(.80, .97, k), pontos: troca >= .5 });
    } else if (temCena('selecao') && ida > 0) {
      // Com o personagem, a câmera não se mexe sozinha: os pés escorregariam no piso.
      por('selecao', { recorte: praca(), forca: chegada, mouse: [0, 0] });
    }
    if (camadas.length) pintor.desenhar(camadas, tempo, Math.min(devicePixelRatio || 1, celular ? 1.25 : 2), quantoDe('noite'));
    if (k >= 1 && cenas.entrada) { saiuDoLogin = true; for (const c of Object.values(cenas.entrada)) c.soltar(); delete cenas.entrada; }   // não se volta ao login sem recarregar
  }
  tocar = () => { if (rodando || !vivo || document.hidden) return; rodando = true; antes = performance.now(); requestAnimationFrame(quadro); };
  if (!celular) ouvir(window, 'pointermove', e => { alvo[0] = e.clientX / innerWidth * 2 - 1; alvo[1] = e.clientY / innerHeight * 2 - 1; });
  ouvir(window, 'resize', () => { chegada = Math.min(chegada, .999); tocar(); }); ouvir(document, 'visibilitychange', tocar);
  globalThis.__entrada = { quadros: () => quadros, tempo: v => { if (v !== undefined) tempo = v; return tempo; }, vista: () => ({ ida, perto, cenas: Object.keys(cenas), luz, hora: horaAgora() }) };
  parada(); avisar(); if (!estado.parado) abrirPlaca();
  tocar();
}
ligar().catch(e => { mostrarPersonagem(1); console.warn('[entrada] fica a imagem parada:', e?.message ?? e); });
