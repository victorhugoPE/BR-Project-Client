// `?perf=1` com o motor em Rust: as mesmas linhas do cliente anterior (perf/perf-probe.js, frame-stats.js),
// a bateria automática e o painel. Vão para o mesmo banco (brpc_perf) pelo envio do cliente anterior; ficam
// também em `window.__perf`, e o botão "Salvar" baixa um arquivo.
import { PerfUploader } from '../perf/perf-uploader.js';
import { summarizeWindow, variantName } from '../perf/frame-stats.js';
import { RELEASE } from '../core/release-id.js';
import { threeToL2 } from '../coords.js';

const PASSO_MS = 14_000;          // 12 passos em menos de 3 min (dono, 26/12)
const AQUECE_MS = 3000;           // amostras logo depois de trocar de chave
const TRAVADA_MS = 250;
const ENVIO_MS = 10_000;
const ANDOU_L2 = 150;
// chaves do endereço -> nome na variante (o `props` pedido é o `statics` do cliente anterior)
const CHAVES = { grass: 'grass', props: 'statics', statics: 'statics', neighbors: 'neighbors', lights: 'lights', shadows: 'shadows', fx: 'fx', entities: 'entities', terrain: 'terrain', sky: 'sky', water: 'water', ground: 'ground' };
export const BATERIA = [
  {}, { ground: 0 }, { shadows: 0 }, { grass: 0 }, { statics: 0 }, { neighbors: 0 }, { water: 0 }, { terrain: 0 }, { fx: 0 }, { entities: 0 }, { norender: 1 }, {},
];

export function chavesDoEndereco(busca) {
  const q = new URLSearchParams(busca), chaves = {};
  for (const [nome, chave] of Object.entries(CHAVES)) if (q.get(nome) === '0') chaves[chave] = 0;
  if (q.get('norender') === '1') chaves.norender = 1;
  const escala = Number(q.get('scale'));
  if (escala >= 0.3 && escala < 1) chaves.scale = Math.round(escala * 100) / 100;
  return chaves;
}

const recado = chaves => ({
  tipo: 'perf',
  sem: Object.keys(chaves).filter(k => k !== 'scale'),
  ...(chaves.scale && { escala: chaves.scale }),
});

const uuid = () => globalThis.crypto?.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,
  c => (c ^ Math.random() * 16 >> c / 4).toString(16));

export function ligarPerf(app, motor, amb = globalThis) {
  const agora = () => amb.performance.now();
  const comeco = agora();
  const doc = amb.document;
  const session = {
    id: uuid(), client_release: doc?.querySelector('meta[name="brpc-versao"]')?.content || RELEASE,
    user_agent: amb.navigator.userAgent, gpu: '', mobile: !!app.assets.MOBILE_CLIENT,
    screen_w: amb.screen.width, screen_h: amb.screen.height, dpr: amb.devicePixelRatio,
    cores: amb.navigator.hardwareConcurrency ?? null, memory_gb: amb.navigator.deviceMemory ?? null,
    max_texture: null, info: { url: amb.location.search, motor: 'rust' },
  };
  const samples = [], events = [];
  const doEndereco = chavesDoEndereco(amb.location.search);
  let chaves = doEndereco, aqueceAte = comeco + AQUECE_MS, tile = null, bateria = null, fim = null;

  const envio = new PerfUploader({ session, fetchImpl: amb.fetch?.bind(amb), log: m => amb.console.warn(m) });
  const evento = (kind, data = null) => {
    const t = Math.round(agora() - comeco);
    events.push({ kind, data, t_ms: t });
    envio.addEvent(kind, data, t);
  };
  amb.setInterval?.(() => envio.drain(), ENVIO_MS);
  amb.addEventListener?.('pagehide', () => envio.flushOnExit());
  const trocar = (novas, motivo) => {
    chaves = novas;
    aqueceAte = agora() + AQUECE_MS;
    motor.mandar(recado(chaves));
    evento('variant', { variant: variantName(chaves), reason: motivo });
  };

  motor.mandar(recado(chaves));
  evento('session-start', { variant: variantName(chaves) });
  motor.ouvir('pronto', ({ placa }) => { session.gpu = placa; });

  motor.ouvir('perf', ({ tempos, cena, contadores = {} }) => {
    const t = agora();
    const oculta = doc?.visibilityState === 'hidden';
    if (cena.tile !== tile) {
      if (tile !== null) evento('tile', { from: tile, to: cena.tile });
      tile = cena.tile;
    }
    for (const ms of tempos.intervalos) if (ms > TRAVADA_MS && !oculta) evento('stall', { ms: Math.round(ms), tile });
    const quadros = Math.max(1, tempos.cpu.length);
    const media = v => (v == null ? null : Math.round(v / quadros));
    const tela = doc?.getElementById('view');
    const memoria = amb.performance.memory;
    const linha = {
      t_ms: Math.round(t - comeco - tempos.janela), variant: variantName(chaves),
      tile: cena.tile ?? null, x: cena.x ?? null, y: cena.y ?? null, z: cena.z ?? null,
      ...summarizeWindow({ intervals: tempos.intervalos, cpu: tempos.cpu, render: tempos.render, gpu: tempos.gpu, windowMs: tempos.janela }),
      // média por quadro da janela (o cliente anterior grava o último quadro dela)
      draw_calls: media(contadores.desenhos), triangles: media(contadores.triangulos),
      textures: contadores.texturas ?? null, geometries: null, programs: contadores.programas ?? null,
      point_lights: cena.point_lights ?? null, entities: app.world.entities.entities.size,
      heap_mb: memoria ? Math.round(memoria.usedJSHeapSize / 1048576) : null,
      pixel_ratio: tela?.clientWidth ? Math.round(cena.canvas_w / tela.clientWidth * 100) / 100 : null,
      canvas_w: cena.canvas_w, canvas_h: cena.canvas_h,
      extra: {
        motor: 'rust', escala: cena.escala, buffers: contadores.buffers ?? null, wasm_mb: contadores.wasm_mb ?? null,
        ...(cena.autofarm && { autofarm: true }),
        ...(t - tempos.janela < aqueceAte && { warmup: true }),
        ...(oculta && { hidden: true }),
        ...(bateria && { battery: bateria.passo }),
      },
    };
    if (bateria && cena.x != null) {
      bateria.origem ??= { x: cena.x, y: cena.y };
      if (Math.hypot(cena.x - bateria.origem.x, cena.y - bateria.origem.y) > ANDOU_L2) linha.extra.moved = true;
    }
    samples.push(linha);
    envio.addSample(linha);
    amb.console.log(`[perf] ${JSON.stringify(linha)}`);
    if (bateria && t - bateria.desde >= PASSO_MS) {
      bateria.passo++;
      Object.assign(bateria, { desde: t, origem: null });
      if (bateria.passo >= BATERIA.length) parar('done');
      else trocar(BATERIA[bateria.passo], 'battery');
    }
    painel?.();
  });

  function iniciar() {
    bateria = { passo: 0, desde: agora(), origem: null };
    fim = null;
    evento('battery-start');
    trocar(BATERIA[0], 'battery');
  }
  function parar(motivo = 'stopped') {
    if (!bateria) return;
    bateria = null;
    fim = motivo === 'done' ? 'completo' : 'interrompido';
    evento('battery-end', { reason: motivo });
    trocar(doEndereco, 'battery');
  }

  const medida = {
    session, samples, events, bateria: iniciar, parar, emBateria: () => !!bateria,
    arquivo: () => JSON.stringify({ session, samples, events }),
    salvar() {
      const a = doc.createElement('a');
      a.href = URL.createObjectURL(new Blob([medida.arquivo()], { type: 'application/json' }));
      a.download = `perf-${session.id.slice(0, 8)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    },
  };
  const painel = doc?.body ? montarPainel(doc, medida, () => ({ fim, passo: bateria?.passo, variante: variantName(chaves) })) : null;
  amb.__perf = medida;
  return medida;
}

function montarPainel(doc, medida, estado) {
  const raiz = doc.createElement('div');
  raiz.id = 'perf-hud';
  raiz.style.cssText = 'position:fixed;left:6px;top:64px;z-index:100000;font:11px/1.35 ui-monospace,monospace;'
    + 'color:#e8e2cf;background:rgba(8,10,14,.82);border:1px solid #c9a85c;border-radius:6px;padding:6px;max-width:250px';
  const texto = doc.createElement('pre');
  texto.style.cssText = 'margin:0 0 6px;white-space:pre-wrap';
  const botao = (rotulo, f) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = rotulo;
    b.style.cssText = 'min-height:34px;margin-right:4px;padding:6px 10px';
    b.addEventListener('click', f);
    return b;
  };
  const teste = botao('Iniciar teste', () => { medida.emBateria() ? medida.parar('user') : medida.bateria(); pintar(); });
  raiz.append(texto, teste, botao('Salvar', () => medida.salvar()));
  for (const e of ['pointerdown', 'pointerup', 'touchstart', 'click']) raiz.addEventListener(e, ev => ev.stopPropagation());
  doc.body.appendChild(raiz);
  function pintar() {
    const s = medida.samples.at(-1), e = estado();
    const linhas = s ? [
      `fps ${s.fps}  p95 ${s.frame_p95_ms ?? '-'}ms`,
      `cpu ${s.cpu_avg_ms ?? '-'}  desenho ${s.render_avg_ms ?? '-'}  gpu ${s.gpu_avg_ms ?? 'n/d'}`,
      `draw ${s.draw_calls ?? '-'}  tri ${s.triangles != null ? Math.round(s.triangles / 1000) + 'k' : '-'}  ent ${s.entities}`,
    ] : ['coletando…'];
    if (medida.emBateria()) linhas.push(`TESTE ${e.passo + 1}/${BATERIA.length}: ${e.variante} - fique PARADO`);
    else if (e.fim) linhas.push(`teste ${e.fim}`);
    linhas.push(`${medida.samples.length} amostras`);
    texto.textContent = linhas.join('\n');
    teste.textContent = medida.emBateria() ? 'Parar teste' : 'Iniciar teste';
  }
  pintar();
  return pintar;
}
