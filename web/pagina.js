// Página provisória do motor: cria a tarefa do jogo, entrega o canvas, repassa toque, mouse,
// teclas e tamanho, guarda a identidade do aparelho e a chave de retomada como o cliente anterior, e mostra
// um painel mínimo para entrar. A `ponte/` substitui este arquivo (ver index.html).
import { criarSom } from './som.js';
const tela = document.getElementById('tela');
const medidas = document.getElementById('medidas');
const aviso = document.getElementById('aviso');
const painel = document.getElementById('painel');
const cortina = document.getElementById('cortina');
const progresso = document.getElementById('progresso');
const endereco = new URLSearchParams(location.search);

const SEM_WEBGPU = 'Este aparelho ou navegador não tem WebGPU. Atualize o Chrome (Android 12 ou mais novo) ou o Safari (iOS 26).';
const TECLAS_DO_MUNDO = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyF', 'Escape']);
const FASES = { pointerdown: 'baixou', pointermove: 'moveu', pointerup: 'soltou', pointercancel: 'cancelou' };

function avisar(mensagem) {
  aviso.textContent = mensagem;
  aviso.hidden = false;
}

// Como o cliente anterior: `?ws=`, o endereço guardado, a máquina local ou a mesma origem em /ws.
function gateway() {
  const escolhido = endereco.get('ws') || localStorage.getItem('brpc.wsUrl');
  if (escolhido) return escolhido;
  if (['localhost', '127.0.0.1'].includes(location.hostname)) return 'ws://127.0.0.1:8090';
  return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;
}

function aparelho() {
  let id = localStorage.getItem('brpc.deviceId');
  if (!id) {
    id = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('brpc.deviceId', id);
  }
  return id;
}

// A chave vale para esta aba (sobrevive ao F5) e é segredo: nada dela vai para o console.
const CHAVE = 'brpc.resume';
function lerRetomada() {
  try {
    const r = JSON.parse(sessionStorage.getItem(CHAVE) || 'null');
    return r && typeof r.token === 'string' && r.token ? { token: r.token, slot: r.slot | 0 } : null;
  } catch { return null; }
}

function tamanho() {
  const teto = matchMedia('(pointer: coarse)').matches ? 1.4 : 1.25;
  const dpr = Math.min(devicePixelRatio || 1, teto);
  return {
    largura: Math.max(1, Math.round(tela.clientWidth * dpr)),
    altura: Math.max(1, Math.round(tela.clientHeight * dpr)),
  };
}

function ligar() {
  const url = new URL('./trabalho.js', import.meta.url);
  if (endereco.has('pesado')) url.searchParams.set('pesado', endereco.get('pesado'));
  const trabalho = new Worker(url, { type: 'module' });
  const mandar = recado => trabalho.postMessage(JSON.stringify(recado));
  const enviar = (op, campos = {}) => mandar({ tipo: 'enviar', texto: JSON.stringify({ op, ...campos }) });
  let medido = tamanho();
  let retomando = lerRetomada();
  let credenciais = null;
  let esperandoPersonagem = false;
  let prontoInfo = '';
  let diagnostico = null;
  const som = criarSom();
  const jogo = { situacao: null, erros: [], enviar, mandar, entrou: false, tocou: null, carregando: null, conexao: 'fechada', pronto: false };
  window.__jogo = jogo;
  jogo.diagnostico = () => new Promise(ok => { diagnostico = ok; mandar({ tipo: 'diagnostico' }); });

  const conectar = () => {
    esperandoPersonagem = true;
    mandar({ tipo: 'conectar', url: gateway(), aparelho: aparelho(), ...(retomando && { retomada: retomando }) });
  };
  const mostrarPainel = () => { painel.hidden = false; };
  painel.addEventListener('submit', e => {
    e.preventDefault();
    const conta = document.getElementById('conta').value.trim();
    const senha = document.getElementById('senha');
    credenciais = conta && senha.value ? { account: conta, password: senha.value } : {};
    senha.value = '';   // a senha só existe até o `login` sair
    retomando = null;
    painel.hidden = true;
    conectar();
  });

  const doServidor = texto => {
    let m;
    try { m = JSON.parse(texto); } catch { return; }
    if (m.op === 'auth_ok' && esperandoPersonagem) {
      esperandoPersonagem = false;
      const slot = retomando?.slot ?? m.chars?.[0]?.slot ?? 0;
      retomando = null;
      enviar('enterChar', { slot });
    } else if (m.op === 'enterWorld') {
      jogo.entrou = true;
      // Trocar a conexão antiga avisa 'fechada' e reabre o painel por cima do jogo.
      painel.hidden = true;
    } else if (m.op === 'screenMessage') {
      avisar(m.text);
      setTimeout(() => { aviso.hidden = true; }, 3000);
    } else if (m.op === 'resume_failed' || m.op === 'login_fail') {
      sessionStorage.removeItem(CHAVE);
      retomando = null;
      avisar(m.op === 'login_fail' ? 'Conta ou senha recusadas.' : 'A sessão expirou. Entre de novo.');
      mostrarPainel();
    }
  };

  trabalho.onmessage = ({ data }) => {
    const r = JSON.parse(data);
    switch (r.tipo) {
      case 'pronto':
        aviso.hidden = true;
        prontoInfo = `${r.placa} [${r.comprimidas.join(' ')}]`;
        medidas.textContent = prontoInfo;
        // Vem de novo depois de a placa ser perdida: aí a sessão já está de pé.
        if (!jogo.pronto) { if (retomando) conectar(); else mostrarPainel(); }
        jogo.pronto = true;
        mandar({ tipo: 'opcao', chave: 'prefers-reduced-motion', valor: matchMedia('(prefers-reduced-motion: reduce)').matches });
        break;
      case 'conexao':
        jogo.conexao = r.estado;
        if (r.estado === 'aberta' && !retomando && credenciais) {
          enviar('login', { ...credenciais, deviceId: aparelho() });
          credenciais = null;
        }
        if (r.estado === 'fechada') { jogo.entrou = false; cortina.hidden = true; mostrarPainel(); }
        break;
      case 'servidor': doServidor(r.texto); break;
      case 'retomada':
        if (r.retomada) sessionStorage.setItem(CHAVE, JSON.stringify({ token: r.retomada.token, slot: r.retomada.slot }));
        else sessionStorage.removeItem(CHAVE);
        break;
      case 'carregando':
        jogo.carregando = r.parte;
        cortina.hidden = r.parte >= 1;
        // O aviso de falha de carga fica até o mundo chegar.
        if (r.parte >= 1) aviso.hidden = true;
        progresso.value = r.parte;
        break;
      case 'situacao': jogo.situacao = r; break;
      case 'tocou': jogo.tocou = r.id; break;
      case 'posicoes': jogo.posicoes = r.itens; break;
      case 'cursor':
        jogo.cursor = r.qual;
        tela.style.cursor = { atacar: 'crosshair', interagir: 'pointer', pegar: 'grab' }[r.qual] ?? '';
        break;
      case 'quadros': {
        const gpu = r.ms_gpu == null ? '--' : r.ms_gpu.toFixed(2);
        jogo.quadros = r;
        const onde = jogo.situacao?.eu ? `\n${jogo.situacao.mapa}  ${jogo.situacao.eu.x}, ${jogo.situacao.eu.y}, ${jogo.situacao.eu.z}` : '';
        medidas.textContent = `${prontoInfo}\n${medido.largura}x${medido.altura}  ${r.fps.toFixed(0)} FPS  CPU ${r.ms_cpu.toFixed(2)} ms  GPU ${gpu} ms${onde}`;
        break;
      }
      case 'erro':
        jogo.erros.push(r.mensagem);
        console.warn('[motor]', r.mensagem);
        avisar(r.mensagem);
        if (!/Tentando de novo/.test(r.mensagem)) setTimeout(() => { aviso.hidden = true; }, 6000);
        break;
      case 'sons': jogo.sons = (jogo.sons ?? 0) + r.comandos.length; r.comandos.forEach(c => som.comando(c)); break;
      case 'diagnostico': diagnostico?.(r); break;
      default: break;
    }
  };
  trabalho.onerror = e => avisar(`Não foi possível iniciar o jogo. Recarregue a página. (${e.message || 'worker'})`);

  const offscreen = tela.transferControlToOffscreen();
  trabalho.postMessage({ tela: offscreen, ...medido }, [offscreen]);

  // Dedo, mouse e roda, em pontos do quadro.
  const dedos = new Map();
  const ponto = e => {
    const r = tela.getBoundingClientRect();
    return { x: (e.clientX - r.left) * medido.largura / r.width, y: (e.clientY - r.top) * medido.altura / r.height };
  };
  for (const [evento, fase] of Object.entries(FASES)) {
    tela.addEventListener(evento, e => {
      if (fase === 'baixou') { dedos.set(e.pointerId, e.button); tela.setPointerCapture?.(e.pointerId); }
      // O mouse passando por cima também vai: é dele o cursor.
      if (fase === 'moveu' && !dedos.has(e.pointerId) && e.pointerType !== 'mouse') return;
      // Ao mover, o navegador não repete o botão: vale o de quando apertou.
      const botao = Math.max(0, dedos.get(e.pointerId) ?? e.button);
      if (fase === 'soltou' || fase === 'cancelou') dedos.delete(e.pointerId);
      mandar({ tipo: 'ponteiro', fase, id: e.pointerId, ...ponto(e), botao, toque: e.pointerType !== 'mouse' });
    });
  }
  tela.addEventListener('wheel', e => { e.preventDefault(); mandar({ tipo: 'roda', delta: e.deltaY }); }, { passive: false });
  tela.addEventListener('contextmenu', e => e.preventDefault());

  // Perdeu o foco: ninguém fica apertado.
  addEventListener('blur', () => {
    for (const [id, botao] of dedos) mandar({ tipo: 'ponteiro', fase: 'cancelou', id, x: 0, y: 0, botao, toque: false });
    dedos.clear();
  });

  const apertadas = new Set();
  const soltar = codigo => { if (apertadas.delete(codigo)) mandar({ tipo: 'tecla', codigo, apertada: false }); };
  addEventListener('keydown', e => {
    // Alt: nomes dos itens no chão.
    if ((e.code === 'AltLeft' || e.code === 'AltRight') && !e.repeat) {
      e.preventDefault();
      apertadas.add(e.code);
      mandar({ tipo: 'tecla', codigo: e.code, apertada: true });
      return;
    }
    if (!TECLAS_DO_MUNDO.has(e.code) || e.repeat || e.metaKey || e.altKey || e.ctrlKey || e.target?.matches?.('input')) return;
    apertadas.add(e.code);
    mandar({ tipo: 'tecla', codigo: e.code, apertada: true });
  });
  addEventListener('keyup', e => soltar(e.code));
  addEventListener('blur', () => [...apertadas].forEach(soltar));

  const medir = () => {
    medido = tamanho();
    mandar({ tipo: 'tamanho', ...medido });
    mandar({ tipo: 'densidade', dpr: medido.largura / (tela.clientWidth || medido.largura) });
  };
  medir();
  new ResizeObserver(medir).observe(tela);
  addEventListener('resize', medir); // troca de monitor muda só o DPR
  const visibilidade = () => mandar({ tipo: 'visivel', visivel: !document.hidden });
  document.addEventListener('visibilitychange', visibilidade);
  if (document.hidden) visibilidade();
}

if (!isSecureContext) avisar('Abra o jogo por https ou por localhost: fora disso o navegador desliga o WebGPU.');
else if (!navigator.gpu || !tela.transferControlToOffscreen) avisar(SEM_WEBGPU);
else ligar();
