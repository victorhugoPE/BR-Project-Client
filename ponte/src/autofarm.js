// O autofarm do BrProject no computador: quem manda é o servidor. Ligar e desligar usa o botão da
// página de configuração (`autofarm change_status`), que respeita as habilidades e a área escolhidas
// lá; o raio usa a página de opções. As páginas que respondem a esses pedidos não abrem na tela.
const PASSO = 100;
const MENOR = 100;
const TETO = 1400;             // MaxOpenRadius do servidor, até a página dizer outro
const LIGAR_MS = 4000;         // sem resposta ao ligar ou ao raio
const SEGUIDAS_MS = 800;       // na primeira vez vêm três páginas seguidas
const RESTO_MS = 1500;         // páginas que ainda chegam depois de ligar
const CLIQUES_MS = 500;        // junta a série de cliques num pedido só

const TITULO = 'Auto Farming';
const DO_AUTOFARM = /bypass\s+(?:-h\s+)?autofarm\b/i;
const AREAS = /autofarm\s+list_areas\s+OPEN\b/i;
const ESTADO = /autofarm\s+change_status["'][^>]*>\s*(ON|OFF)\b/i;
const AVISOS = [
  [/choose your area/i, 'Escolha primeiro a área do autofarm (botão Área).'],
  [/incompatible/i, 'A área escolhida não usa raio: ela já tem o próprio tamanho.'],
];

/** Raio, teto e recado da página de opções; null se não for ela. O raio de agora é o 1º da lista
 *  (o rótulo muda com o idioma da página). */
function lerOpcoes(html) {
  const lista = /<combobox[^>]*var=["']?Radius[^>]*list=["']?([\d;]+)/i.exec(html);
  if (!lista) return null;
  const raios = lista[1].split(';').filter(Boolean).map(Number);
  if (raios.length === 0) return null;
  return { raio: raios[0], teto: Math.max(...raios), aviso: AVISOS.find(([r]) => r.test(html))?.[1] ?? null };
}

const passo = (raio, sentido) => (sentido > 0 ? Math.floor(raio / PASSO) + 1 : Math.ceil(raio / PASSO) - 1) * PASSO;

export function criarAutofarm({
  enviar, mostrarPagina, avisar, aoMudar = () => {},
  agora = () => performance.now(), marcar = (f, ms) => setTimeout(f, ms), desmarcar = t => clearTimeout(t),
}) {
  let ligado = false, desejado = null, espera = null, ultima = null, restoAte = 0;
  let raio = null, teto = TETO, cliques = 0, mudou = false, perguntado = false, envio = null, pedidos = 0, semResposta = null;
  let perguntouAte = 0, titulo = null;

  function terminar() {
    desmarcar(espera);
    espera = null; desejado = null; ultima = null;
    restoAte = agora() + RESTO_MS;
  }
  function vencer() {
    const pagina = ultima;
    terminar();
    restoAte = 0;
    if (pagina) mostrarPagina(pagina);
    else avisar('O autofarm não respondeu. Tente de novo.');
    aoMudar();
  }
  function esperar(ms) { desmarcar(espera); espera = marcar(vencer, ms); }

  function alternar() {
    if (desejado !== null || !enviar('autofarm change_status')) return;
    desejado = !ligado;
    esperar(LIGAR_MS);
    aoMudar();
  }
  function estado(novo) {
    ligado = novo;
    if (desejado === novo) terminar();
    aoMudar();
  }

  function perguntarEstado() { if (desejado === null && enviar('autofarm index')) perguntouAte = agora() + LIGAR_MS; }

  function pedirRaio(comando) {
    if (!enviar(comando)) return false;
    pedidos += 1;
    desmarcar(semResposta);
    semResposta = marcar(() => {
      // morto, o servidor não responde: esquece os cliques, senão o raio mudaria sozinho mais tarde
      esquecerRaio();
      raio = null;
      if (mudou) avisar('O raio não mudou: o servidor não respondeu.');
      mudou = false;
      aoMudar();
    }, LIGAR_MS);
    return true;
  }
  function esquecerRaio() { desmarcar(semResposta); semResposta = null; pedidos = 0; cliques = 0; perguntado = false; }
  const perguntarRaio = () => pedirRaio('autofarm options');
  function aplicar(sentido) {
    for (let i = Math.abs(sentido); i > 0; i--) raio = Math.min(teto, Math.max(MENOR, passo(raio, sentido)));
    desmarcar(envio);
    envio = marcar(() => { envio = null; if (!pedirRaio(`autofarm options radius ${raio}`)) raio = null; aoMudar(); }, CLIQUES_MS);
    aoMudar();
  }
  function mudarRaio(sentido) {
    if (raio !== null) { aplicar(sentido); return; }
    // ainda não sei o raio de agora: pergunto e ando depois da resposta
    if (!perguntado && !perguntarRaio()) return;
    perguntado = true;
    cliques += sentido;
  }
  function opcoes(o) {
    const minha = pedidos > 0;
    const faltam = Math.max(0, pedidos - 1);
    teto = o.teto;
    const sentido = cliques;
    if (faltam === 0) esquecerRaio();
    pedidos = faltam;
    cliques = 0;
    perguntado = false;
    // enquanto há cliques por enviar, vale o número que o jogador está vendo
    if (envio === null) raio = o.raio;
    if (o.aviso) {
      // a pergunta da entrada é silenciosa; quem clicou recebe o motivo
      if (mudou) avisar(o.aviso);
    } else if (sentido !== 0) aplicar(sentido);
    aoMudar();
    return minha;
  }

  /** Fica com a página se ela responde a um pedido daqui. */
  function consumir(html) {
    if (!DO_AUTOFARM.test(html)) return false;
    const o = lerOpcoes(html);
    if (o) { const minha = opcoes(o); mudou = false; return minha; }
    const diz = ESTADO.exec(html)?.[1].toUpperCase();
    if (desejado === null) {
      if (diz) estado(diz === 'ON');
      if (diz && agora() < perguntouAte) { perguntouAte = 0; return true; }
      return agora() < restoAte && (diz !== undefined || AREAS.test(html));
    }
    // só o índice e a lista de áreas respondem ao ligar; o resto é o jogador navegando
    if (!diz && !AREAS.test(html)) return false;
    if (diz && (diz === 'ON') === desejado) { estado(desejado); return true; }
    // na primeira vez vêm duas, e a última é a que diz por que a área não serviu
    ultima = html;
    esperar(SEGUIDAS_MS);
    return true;
  }

  return {
    alternar, consumir, perguntarRaio,
    /** O jogador pediu uma página: a resposta é dele, não do botão de ligar. */
    abrir(comando) {
      if (desejado !== null) { terminar(); aoMudar(); }
      restoAte = perguntouAte = 0;
      enviar(comando);
    },
    /** Pergunta ao servidor se está ligado, sem abrir a página. */
    perguntarEstado,
    /** O título vira "Auto Farming" ao ligar e volta ao desligar, mas a ficha que o traz sai antes
     *  de o servidor marcar o farm: o título só avisa que é hora de perguntar. */
    aoVerTitulo(novo) {
      const mexeu = titulo !== null && novo !== titulo && (novo === TITULO || titulo === TITULO);
      titulo = novo ?? titulo;
      if (mexeu && desejado === null) marcar(perguntarEstado, SEGUIDAS_MS);
    },
    mudarRaio(sentido) { mudou = true; mudarRaio(sentido); },
    /** `team` da ficha: 2 (vermelho) é o autofarm ligado. */
    time(valor) { const novo = valor === 2; if (novo !== ligado) estado(novo); },
    /** Outro personagem entrou: nada do anterior vale. */
    zerar() {
      desmarcar(espera); desmarcar(envio); esquecerRaio();
      espera = envio = desejado = ultima = raio = null;
      ligado = mudou = false; restoAte = perguntouAte = 0; titulo = null; teto = TETO;
      aoMudar();
    },
    get ligado() { return ligado; },
    get esperando() { return desejado !== null; },
    get raio() { return raio; },
    get teto() { return teto; },
  };
}
