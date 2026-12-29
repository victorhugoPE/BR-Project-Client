// Motor de mentira: fala as mesmas mensagens do motor em Rust (pagina.rs), tem a conexão com o
// gateway e pinta uma cor lisa. Só para testar as janelas enquanto o motor não existe.
const COR = '#243447';
let tela = null, ctx = null, ws = null, largura = 1, altura = 1;
let eu = null, meuId = null, giro = 0, mapa = '', seguidos = [];
const seres = new Map();        // id -> { x, y, z, rumo }
let manche = { x: 0, y: 0 }, apertou = null, arrasto = null;

const enviar = recado => self.postMessage(JSON.stringify(recado));
const tileDe = (x, y) => `${20 + Math.floor(x / 32768)}_${18 + Math.floor(y / 32768)}`;

function pintar() {
  if (!ctx) return;
  ctx.fillStyle = COR;
  ctx.fillRect(0, 0, largura, altura);
}

/** Vista de cima, o personagem no meio: basta para balões, placas e toques. */
function naTela(s) {
  const escala = altura / 900;
  return { x: largura / 2 + (s.x - eu.x) * escala, y: altura / 2 + (s.y - eu.y) * escala };
}

const pedir = (op, campos = {}) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ op, ...campos })); };

function lugar(msg, x = msg.x, y = msg.y, z = msg.z) {
  if (x == null || y == null) return;
  if (msg.id === meuId) { eu = { id: meuId, x, y, z: z ?? eu?.z ?? 0, rumo: msg.heading ?? eu?.rumo ?? 0 }; return; }
  const s = seres.get(msg.id);
  if (s) Object.assign(s, { x, y, z: z ?? s.z, rumo: msg.heading ?? s.rumo });
}

function acompanhar(texto) {
  let m;
  try { m = JSON.parse(texto); } catch { return; }
  switch (m.op) {
    case 'session': retomada({ token: m.token, slot: m.slot | 0 }); break;
    case 'disconnect': if (m.reason === 'duplicate' || m.reason === 'logout') retomada(null); break;
    case 'enterWorld': {
      const c = m.char || {};
      meuId = c.id;
      eu = { id: c.id, x: c.x || 0, y: c.y || 0, z: c.z || 0, rumo: c.heading || 0 };
      seres.clear();
      carregar();
      break;
    }
    case 'addNpc': case 'addPlayer': case 'addDrop':
      seres.set(m.id, { x: m.x || 0, y: m.y || 0, z: m.z || 0, rumo: m.heading || 0 });
      break;
    case 'remove': seres.delete(m.id); break;
    case 'move': lugar(m, m.tx, m.ty, m.tz); break;
    case 'validate': case 'stopMove': lugar(m); break;
    case 'teleport': {
      const antes = mapa;
      lugar(m);
      if (m.id === meuId && tileDe(m.x, m.y) !== antes) carregar();
      break;
    }
    default: break;
  }
}

function carregar() {
  enviar({ tipo: 'carregando', parte: 0.5 });
  setTimeout(() => enviar({ tipo: 'carregando', parte: 1 }), 300);
}

const retomada = chave => enviar({ tipo: 'retomada', retomada: chave });

function conectar({ url, aparelho, retomada: chave }) {
  desconectar();
  enviar({ tipo: 'conexao', estado: 'abrindo' });
  const meu = new WebSocket(url);
  ws = meu;
  meu.onopen = () => {
    if (ws !== meu) return;
    // com chave, o motor entra sozinho: `resume` no lugar do login (a chave vale uma vez)
    if (chave) pedir('resume', { token: chave.token, deviceId: aparelho });
    enviar({ tipo: 'conexao', estado: 'aberta' });
  };
  meu.onclose = () => {
    if (ws !== meu) return;
    ws = null;
    meuId = null; eu = null; seres.clear();
    enviar({ tipo: 'conexao', estado: 'fechada' });
  };
  meu.onmessage = ({ data }) => {
    if (ws !== meu) return;
    enviar({ tipo: 'servidor', texto: data });
    acompanhar(data);
  };
}

function desconectar() {
  const velho = ws;
  ws = null;
  meuId = null; eu = null; seres.clear();
  if (velho) { velho.onopen = velho.onclose = velho.onmessage = null; velho.close(); }
}

function tocar(x, y) {
  if (!eu) return;
  let achou = null, perto = 30 * altura / 412;
  for (const [id, s] of seres) {
    const p = naTela(s);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < perto) { achou = id; perto = d; }
  }
  if (achou != null) pedir('target', { id: achou });
  else pedir('moveTo', { x: Math.round(eu.x + (x - largura / 2) * 900 / altura), y: Math.round(eu.y + (y - altura / 2) * 900 / altura), z: eu.z });
  enviar({ tipo: 'tocou', id: achou });
}

const RECADOS = {
  tamanho(r) { largura = tela.width = r.largura; altura = tela.height = r.altura; pintar(); },
  visivel() {},
  conectar,
  desconectar,
  enviar: r => { if (ws?.readyState === 1) ws.send(r.texto); },
  ponteiro(r) {
    // botão 0 clica; 1 e 2 giram a câmera
    if (r.fase === 'baixou') { if (r.botao === 0) apertou = r; else arrasto = r; }
    if (r.fase === 'moveu' && arrasto?.id === r.id) { giro += (r.x - arrasto.x) * 0.005; arrasto = r; }
    else if (r.fase === 'moveu' && !r.toque && apertou?.id !== r.id) {
      // passando por cima: um cursor por faixa da tela, para a prova
      enviar({ tipo: 'cursor', qual: ['atacar', 'interagir', 'pegar', 'nenhum'][Math.min(3, Math.floor(4 * r.x / largura))] });
    }
    if (r.fase === 'soltou' && r.botao === 0 && apertou && Math.hypot(r.x - apertou.x, r.y - apertou.y) < 12) tocar(r.x, r.y);
    if (r.fase === 'soltou' || r.fase === 'cancelou') {
      if (apertou?.id === r.id) apertou = null;
      if (arrasto?.id === r.id) arrasto = null;
    }
  },
  roda() {}, tecla() {}, alvo() {}, opcao() {}, pularCena() {}, pararDeObservar() {},
  // a metade de cima da tela é "parede": a mira continua
  habilidadeNoChao: r => enviar({ tipo: 'miraNoChao', habilidade: r.habilidade, acertou: r.y > altura / 2 }),
  direcional(r) { manche = r; },
  saguao({ recado: r }) { saguao(r); },
  seguirNaTela(r) { seguidos = r.ids; },
};

// Telas do saguão: uma cor lisa com um boneco no lugar do personagem.
const telas = new Map();   // id -> { canvas, medida }
function saguao(r, canvas) {
  if (r.tipo === 'telaNova') telas.set(r.tela, { canvas, largura: r.largura, altura: r.altura });
  const t = telas.get(r.tela);
  if (!t) return;
  if (r.tipo === 'telaFechada') { telas.delete(r.tela); return; }
  if (r.tipo === 'telaTamanho') Object.assign(t, { largura: r.largura, altura: r.altura });
  if (r.tipo !== 'mostrar') return;
  const w = t.canvas.width = Math.max(1, Math.round(t.largura)), h = t.canvas.height = Math.max(1, Math.round(t.altura));
  const c = t.canvas.getContext('2d');
  c.clearRect(0, 0, w, h);
  if (!r.ficha) return;
  c.fillStyle = 'rgba(201,165,90,.6)';
  c.fillRect(w / 2 - h * 0.08, h * 0.3, h * 0.16, h * 0.5);
  c.beginPath();
  c.arc(w / 2, h * 0.24, h * 0.06, 0, Math.PI * 2);
  c.fill();
  enviar({ tipo: 'saguao', recado: { tipo: 'palco', tela: r.tela, situacao: 'pronto' } });
  enviar({ tipo: 'saguao', recado: { tipo: 'nome', tela: r.tela, lugar: [w / 2, h * 0.13] } });
}

self.onmessage = ({ data }) => {
  if (data?.recado) { saguao(JSON.parse(data.recado).recado, data.canvas); return; }
  if (typeof data !== 'string') {
    tela = data.tela;
    ctx = tela.getContext('2d');
    largura = tela.width = data.largura;
    altura = tela.height = data.altura;
    pintar();
    enviar({ tipo: 'pronto', placa: 'motor de mentira', comprimidas: [] });
    return;
  }
  const r = JSON.parse(data);
  const f = RECADOS[r.tipo];
  if (f) f(r);
  else enviar({ tipo: 'erro', mensagem: `recado desconhecido: ${r.tipo}` });
};

setInterval(() => {
  if (!eu) return;
  if (manche.x || manche.y) {
    pedir('moveTo', { x: Math.round(eu.x + manche.x * 120), y: Math.round(eu.y + manche.y * 120), z: eu.z });
  }
  mapa = tileDe(eu.x, eu.y);
  enviar({ tipo: 'situacao', eu, giro_camera: giro, mapa, seres: [...seres].map(([id, s]) => ({ id, ...s })) });
  if (!seguidos.length) return;
  enviar({ tipo: 'posicoes', itens: seguidos.map(id => {
    const s = id === meuId ? eu : seres.get(id);
    if (!s) return { id, x: 0, y: 0, distancia: 0, visivel: false };
    const p = naTela(s);
    return { id, ...p, y: p.y - 40, distancia: 9, visivel: p.x >= 0 && p.x <= largura && p.y >= 0 && p.y <= altura };
  }) });
}, 100);
