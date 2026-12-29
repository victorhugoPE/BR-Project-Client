// As duas tarefas do motor usam o mesmo wasm: esta, a do jogo (desenha e joga), e a `pesado`,
// criada aqui (baixa, decifra, descomprime e lê os arquivos).
import init, { iniciar, recado, recado_com_tela, da_carga, iniciar_pesado, pedido_pesado } from './app.js';

// `?perf=1`: a placa não dá contagem, então conta-se na porta de saída do WebGPU (nesta tarefa, a
// que desenha) e a soma vai junto do recado `perf`.
const medindo = self.name !== 'pesado' && new URL(import.meta.url).searchParams.get('perf') === '1';
const contadores = medindo ? contar() : null;
let memoria = null;
const comContadores = json => {
  if (!medindo || !json.startsWith('{') || !json.includes('"tipo":"perf"')) return json;
  const recado = JSON.parse(json);
  if (recado.tipo !== 'perf') return json;
  recado.contadores = { ...contadores, wasm_mb: memoria && Math.round(memoria.buffer.byteLength / 1048576) };
  contadores.desenhos = contadores.triangulos = 0;
  return JSON.stringify(recado);
};

function contar() {
  const c = { desenhos: 0, triangulos: 0, texturas: 0, buffers: 0, programas: 0 };
  const envolver = (classe, nome, antes) => {
    const original = self[classe]?.prototype[nome];
    if (!original) return;
    self[classe].prototype[nome] = function (...args) {
      antes.apply(this, args);
      return original.apply(this, args);
    };
  };
  const desenho = (vertices, instancias = 1) => {
    c.desenhos++;
    c.triangulos += Math.floor(vertices / 3) * instancias;
  };
  for (const classe of ['GPURenderPassEncoder', 'GPURenderBundleEncoder']) {
    envolver(classe, 'draw', desenho);
    envolver(classe, 'drawIndexed', desenho);
  }
  envolver('GPUDevice', 'createTexture', () => { c.texturas++; });
  envolver('GPUDevice', 'createBuffer', () => { c.buffers++; });
  envolver('GPUDevice', 'createRenderPipeline', () => { c.programas++; });
  // `destroy` repetido não pode descontar duas vezes.
  const soltos = new WeakSet();
  for (const [classe, chave] of [['GPUTexture', 'texturas'], ['GPUBuffer', 'buffers']]) {
    envolver(classe, 'destroy', function () {
      if (soltos.has(this)) return;
      soltos.add(this);
      c[chave]--;
    });
  }
  return c;
}

const enviar = json => self.postMessage(comContadores(json));
const falhou = () => enviar(JSON.stringify({ tipo: 'erro', mensagem: 'Não foi possível carregar o jogo. Recarregue a página.' }));
// O wasm é compilado uma vez só: a página manda o módulo (`?modulo=pagina`, ponte/partida.js) ou
// esta tarefa compila, e a `pesado` recebe o mesmo. `null`: cada uma carrega do jeito do `init`.
let receberModulo = null;
// Publicado, o motor é `.bin` (publicar/motor.mjs) e chega como octet-stream, que o compileStreaming
// recusa: vai dentro de uma resposta que se diz wasm, ainda em streaming.
const comoWasm = r => (r.headers?.get('content-type')?.startsWith('application/wasm') ? r
  : new Response(r.body, { status: r.status, headers: { 'content-type': 'application/wasm' } }));
const modulo = self.name === 'pesado' || new URL(import.meta.url).searchParams.get('modulo') === 'pagina'
  ? new Promise(ok => { receberModulo = ok; })
  : Promise.resolve().then(() => WebAssembly.compileStreaming(fetch(new URL('app_bg.wasm', import.meta.url)).then(comoWasm))).catch(() => null);
const eModulo = data => typeof data === 'object' && data !== null && 'modulo' in data;
const pronto = modulo.then(m => init(m ? { module_or_path: m } : undefined)).then(saida => { memoria = saida?.memory ?? null; return saida; }).catch(e => {
  if (self.name !== 'pesado') falhou();
  throw e;
});

if (self.name === 'pesado') {
  let comecou = false;
  self.onmessageerror = () => receberModulo(null);   // módulo que não atravessou
  self.onmessage = async ({ data }) => {
    if (eModulo(data)) return receberModulo(data.modulo);
    await pronto;
    if (comecou) return pedido_pesado(data);
    comecou = true;
    await iniciar_pesado(data, (meta, blocos) => self.postMessage({ meta, blocos }, blocos));
  };
} else {
  // `?pesado=0` no endereço deste arquivo põe a carga nesta tarefa (só para comparar);
  // `?pesado=falha` finge o navegador que recusa a segunda tarefa (teste).
  const modo = new URL(import.meta.url).searchParams.get('pesado');
  const pedirCarga = modo === '0' ? undefined : abrirCarga(modo === 'falha' ? './sem-tarefa.js' : './trabalho.js');
  // `iniciar` só cria o jogo depois de devolver a promessa: recado que chegasse antes (as opções
  // salvas do jogador) se perdia. Tudo espera o motor montado, na ordem de chegada.
  let montado = pronto;
  self.onmessage = async ({ data }) => {
    if (eModulo(data)) return receberModulo?.(data.modulo);
    if (data.tela) {
      montado = pronto.then(() => iniciar(data.tela, data.largura, data.altura, enviar, pedirCarga));
      return montado;
    }
    await montado;
    if (typeof data === 'string') recado(data);
    // `telaNova` do saguão: o recado em JSON e a tela transferida ao lado.
    else recado_com_tela(data.recado, data.canvas);
  };
}

// A carga na tarefa `pesado`. Onde o navegador não a abre (há os que recusam um Worker dentro de
// outro), a mesma carga roda nesta: os pedidos feitos até ali são repetidos aqui, na ordem.
function abrirCarga(arquivo) {
  const antes = [];
  let respondeu = false;
  let caiu = false;
  let comecou = false;
  let carga = null;
  // Depois da queda: o primeiro pedido é a configuração.
  let aqui = null;
  const nesta = json => {
    if (comecou) return pedido_pesado(json);
    comecou = true;
    iniciar_pesado(json, (meta, blocos) => queueMicrotask(() => da_carga(meta, blocos)));
  };
  const cair = async () => {
    if (respondeu) return falhou();
    if (caiu) return;
    caiu = true;
    carga?.terminate();
    carga = null;
    await pronto;
    antes.splice(0).forEach(nesta);
    aqui = nesta;
  };
  try {
    carga = new Worker(new URL(arquivo, import.meta.url), { type: 'module', name: 'pesado' });
    carga.onmessage = async ({ data }) => {
      respondeu = true;
      antes.length = 0;
      await pronto;
      da_carga(data.meta, data.blocos);
    };
    carga.onerror = cair;
    const nova = carga;
    modulo.then(m => nova.postMessage({ modulo: m }));
  } catch {
    cair();
  }
  return json => {
    if (aqui) return aqui(json);
    if (!respondeu) antes.push(json);
    carga?.postMessage(json);
  };
}
