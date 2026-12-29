// Percebe que há versão nova publicada e oferece o botão. Nunca recarrega sozinho.
// O montar.mjs inclui este arquivo na página e escreve o id dela em <meta name="brpc-versao">.
// Antes de recarregar chama window.brpcAntesDeAtualizar(), se existir (o jogo guarda o que precisar).

export const INTERVALO_MINIMO = 60_000;
export const INTERVALO_MAXIMO = 10 * 60_000;
const ENTRE_CONFERENCIAS = 30_000;
const ESQUECER_TENTATIVAS = 10 * 60_000;
const MAXIMO_DE_RECARGAS = 2;
const CHAVE = 'brpc-atualizacao';

export const idNaPagina = html => /<meta name="brpc-versao" content="([0-9a-f]{16})">/.exec(html)?.[1] ?? null;

export const proximoIntervalo = (atual, mudou = false) =>
  (mudou ? INTERVALO_MINIMO : Math.min(atual * 2, INTERVALO_MAXIMO));

/** 'nada', 'avisar' ou 'desistir' (recarregou e continuou velho: cache ou servidor atrasado). */
export function decidir({ atual, publicada, tentativa = null, agora }) {
  if (!publicada || publicada === atual) return 'nada';
  const repetida = tentativa?.alvo === publicada && tentativa.vezes >= MAXIMO_DE_RECARGAS
    && agora - tentativa.quando < ESQUECER_TENTATIVAS;
  return repetida ? 'desistir' : 'avisar';
}

/** O aviso do cliente anterior (ui/update-notice.js): no alto, no meio, acima de tudo. Devolve como tirá-lo. */
export function mostrarAviso(aoClicar, doc = document) {
  const caixa = doc.createElement('div');
  caixa.id = 'brpc-versao-nova';
  caixa.setAttribute('role', 'status');
  caixa.style.cssText = 'position:fixed;left:50%;top:max(8px, env(safe-area-inset-top));transform:translateX(-50%);'
    + 'z-index:10060;display:flex;align-items:center;gap:8px;white-space:nowrap;padding:6px 10px;border-radius:6px;'
    + 'background:rgba(8,11,16,0.88);border:1px solid rgba(250,204,21,0.3);color:#e5e7eb;'
    + 'font:12px -apple-system,"Segoe UI",sans-serif;box-shadow:0 2px 10px rgba(0,0,0,0.5);';
  const texto = doc.createElement('span');
  texto.textContent = 'Nova versão disponível';
  const botao = doc.createElement('button');
  botao.type = 'button';
  botao.textContent = 'Atualizar';
  botao.style.cssText = 'cursor:pointer;padding:3px 10px;border-radius:4px;border:1px solid rgba(250,204,21,0.5);'
    + 'background:rgba(250,204,21,0.12);color:#fde047;font:inherit;font-weight:600;';
  botao.addEventListener('click', () => { botao.disabled = true; aoClicar(); });
  caixa.append(texto, botao);
  doc.body.appendChild(caixa);
  return () => caixa.remove();
}

export function criarVigia({
  atual,
  url = globalThis.location?.href,
  doc = globalThis.document,
  buscar = (...a) => fetch(...a),
  agora = () => Date.now(),
  agendar = (f, ms) => setTimeout(f, ms),
  cancelar = id => clearTimeout(id),
  armazem = globalThis.sessionStorage,
  mostrar = aoClicar => mostrarAviso(aoClicar, doc),
  recarregar = () => location.reload(),
  antes = () => globalThis.brpcAntesDeAtualizar?.(),
}) {
  let intervalo = INTERVALO_MINIMO;
  let ultima = -Infinity;
  let timer = null;
  let tirar = null;
  let alvo = null;
  let emCurso = false;

  const tentativa = () => { try { return JSON.parse(armazem?.getItem(CHAVE) ?? 'null'); } catch { return null; } };
  const guardar = valor => {
    try {
      if (valor) armazem?.setItem(CHAVE, JSON.stringify(valor));
      else armazem?.removeItem(CHAVE);
    } catch { /* navegação privada: fica sem a guarda, e o clique continua sendo do jogador */ }
  };

  async function atualizar() {
    const t = tentativa();
    guardar({ alvo, vezes: t?.alvo === alvo ? t.vezes + 1 : 1, quando: agora() });
    try { await antes(); } catch (e) { console.warn('antes de atualizar:', e); }
    recarregar();
  }

  async function publicada() {
    try {
      const r = await buscar(url, { cache: 'no-store' });
      return r.ok ? idNaPagina(await r.text()) : null;
    } catch {
      return null;
    }
  }

  function programar() {
    if (timer !== null) cancelar(timer);
    timer = agendar(() => {
      // escondida não pergunta; o visibilitychange cuida da volta
      if (doc.visibilityState === 'hidden') programar();
      else void conferir().then(programar);
    }, intervalo);
  }

  async function conferir() {
    if (emCurso) return;
    emCurso = true;
    ultima = agora();
    try {
      const id = await publicada();
      intervalo = proximoIntervalo(intervalo, !!id && id !== (alvo ?? atual));
      if (!id) return;
      alvo = id;
      const decisao = decidir({ atual, publicada: id, tentativa: tentativa(), agora: agora() });
      if (id === atual) guardar(null);
      if (decisao === 'avisar') tirar ??= mostrar(atualizar);
      else if (tirar) { tirar(); tirar = null; }
    } finally {
      emCurso = false;
    }
  }

  function iniciar() {
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState !== 'visible' || agora() - ultima < ENTRE_CONFERENCIAS) return;
      intervalo = INTERVALO_MINIMO;
      void conferir().then(programar);
    });
    ultima = agora();
    programar();
  }

  return { iniciar, conferir };
}

const atual = globalThis.document?.querySelector('meta[name="brpc-versao"]')?.content;
if (atual) {
  const vigia = criarVigia({ atual });
  vigia.iniciar();
  void vigia.conferir();
}
