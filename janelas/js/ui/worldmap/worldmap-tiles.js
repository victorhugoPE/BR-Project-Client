// Mapa do mundo — carregador progressivo de pedaços KTX2.
//
// TileStore: fila com no máximo `maxInFlight` pedidos, cancelamento dos que saíram
// da lista, LRU com liberação do bitmap e nova tentativa sozinha depois de uma falha
// (3 s, 6 s, 12 s… até 30 s). O limite é em custo: 1 = pedaço de 1024 px (4 MB), então
// quatro de 512 px valem um. Não conhece DOM nem Worker: recebe um
// `loader(url, signal) -> Promise<{image, close()}>`.

import { readChunk } from './worldmap-pack.js';

const RETRY_MS = 3000, RETRY_MAX_MS = 30000;
const HARD_LIMIT = 1.5;      // enquanto o novo aparece, o limite pode passar até aqui

export function createTileStore({ loader, maxChunks = 32, maxInFlight = 4, retryMs = RETRY_MS, settleMs = 0,
  now = () => performance.now(), onLoad = () => {}, warn = (...a) => console.warn(...a) } = {}) {
  const cache = new Map();      // key -> {image, close, loadedAt, used, pinned, cost, meta}
  const flying = new Map();     // key -> AbortController
  const failed = new Map();     // key -> {at, n}
  const warned = new Set();     // mensagens já registradas
  let wanted = [];              // [{key, url, pinned, cost}] por prioridade
  let wantedKeys = new Set();
  let disposed = false, retryTimer = 0, evictTimer = 0;

  const free = (e) => { try { e.close?.(); } catch { /* já fechado */ } };
  const later = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
  const costNow = () => { let n = 0; for (const e of cache.values()) if (!e.pinned) n += e.cost; return n; };

  function evict(limit = maxChunks) {
    let n = costNow();
    if (n <= limit) return;
    const order = [...cache.entries()].filter(([, e]) => !e.pinned).sort((a, b) => a[1].used - b[1].used);
    for (const [key, e] of order) {
      if (n <= limit) break;
      if (wantedKeys.has(key)) continue;
      cache.delete(key); free(e); n -= e.cost;
    }
  }

  /** O pedaço grosso só sai depois que o nítido por cima terminou de aparecer. */
  function evictSettled() {
    if (!settleMs) { evict(); return; }
    evict(maxChunks * HARD_LIMIT);
    clearTimeout(evictTimer);
    evictTimer = later(() => evict(), settleMs);
  }

  async function start(item) {
    const ctl = new AbortController();
    flying.set(item.key, ctl);
    try {
      const img = await loader(item.url, ctl.signal);
      if (disposed || ctl.signal.aborted) { free(img); return; }
      const t = now();
      failed.delete(item.key);
      cache.set(item.key, { image: img.image, close: img.close, loadedAt: t, used: t, pinned: !!item.pinned, cost: item.cost ?? 1, meta: item.meta });
      evictSettled();
      onLoad(item.key);
    } catch (e) {
      if (!ctl.signal.aborted && !disposed) {
        const n = (failed.get(item.key)?.n || 0) + 1;
        failed.set(item.key, { n, at: now() + Math.min(retryMs * 2 ** (n - 1), Math.max(retryMs, RETRY_MAX_MS)) });
        const msg = String(e && e.message || e);
        if (n === 1 && !warned.has(msg)) { warned.add(msg); warn(`[worldmap] pedaço ${item.key} falhou: ${msg}`); }
      }
    } finally {
      if (flying.get(item.key) === ctl) flying.delete(item.key);
      if (!disposed) pump();
    }
  }

  function pump() {
    const t = now();
    let next = Infinity;
    for (const item of wanted) {
      if (cache.has(item.key) || flying.has(item.key)) continue;
      const at = failed.get(item.key)?.at || 0;
      if (at > t) { next = Math.min(next, at); continue; }
      if (flying.size < maxInFlight) start(item);
    }
    clearTimeout(retryTimer);
    if (next < Infinity) retryTimer = later(pump, next - t + 5);   // tenta de novo mesmo com o jogador parado
  }

  function budget(list) {
    const out = [];
    let n = 0;
    for (const i of list) {
      n += i.cost ?? 1;
      if (n > maxChunks) break;
      out.push(i);
    }
    return out;
  }

  return {
    /** Define o que se quer, em ordem de prioridade; cancela o que ficou de fora. */
    want(list) {
      wanted = [...list.filter(i => i.pinned), ...budget(list.filter(i => !i.pinned))];
      wantedKeys = new Set(wanted.map(i => i.key));
      for (const [key, ctl] of flying) if (!wantedKeys.has(key)) { ctl.abort(); flying.delete(key); }
      pump();
    },
    /** Pedaço carregado (marca uso para o LRU) ou null. */
    get(key) {
      const e = cache.get(key);
      if (e) e.used = now();
      return e || null;
    },
    has: (key) => cache.has(key),
    /** Tudo o que está carregado (para desenhar o que houver, do mais grosso ao mais fino). */
    entries: () => cache.values(),
    get size() { return cache.size; },
    get unpinnedSize() { let n = 0; for (const e of cache.values()) if (!e.pinned) n++; return n; },
    get cost() { return costNow(); },
    get inFlight() { return flying.size; },
    /** Libera tudo (celular fechando o mapa). */
    clear() {
      clearTimeout(retryTimer); clearTimeout(evictTimer);
      for (const ctl of flying.values()) ctl.abort();
      flying.clear();
      for (const e of cache.values()) free(e);
      cache.clear(); failed.clear(); wanted = []; wantedKeys = new Set();
    },
    dispose() { disposed = true; this.clear(); },
  };
}

/** Decodificador em Worker; cai para a thread principal se o Worker não subir. */
export function createDecoder({ workerUrl, basisPath, mainLoader }) {
  let worker = null, workerOk = true, nextId = 1;
  const jobs = new Map();

  function boot() {
    try {
      worker = new Worker(workerUrl, { type: 'module' });
    } catch { workerOk = false; return; }
    worker.onmessage = (ev) => {
      const m = ev.data, job = jobs.get(m.id);
      if (!job) { m.bitmap?.close(); return; }
      jobs.delete(m.id);
      if (m.error) job.reject(new Error(m.error));
      else job.resolve({ image: m.bitmap, close: () => m.bitmap.close() });
    };
    worker.onerror = () => {
      workerOk = false;
      const lost = [...jobs.values()];
      jobs.clear();
      worker.terminate(); worker = null;
      for (const j of lost) j.retry();
    };
  }

  function viaWorker(url, signal) {
    if (!worker) boot();
    if (!worker) return mainLoader(url, signal);
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const job = { resolve, reject, retry: () => mainLoader(url, signal).then(resolve, reject) };
      jobs.set(id, job);
      signal?.addEventListener('abort', () => {
        if (jobs.delete(id)) { worker?.postMessage({ id, cancel: true }); reject(new DOMException('abort', 'AbortError')); }
      }, { once: true });
      worker.postMessage({ id, url, basisPath });
    });
  }

  return {
    load: (url, signal) => (workerOk ? viaWorker(url, signal) : mainLoader(url, signal)),
    get usingWorker() { return workerOk && !!worker; },
    dispose() { worker?.terminate(); worker = null; for (const j of jobs.values()) j.reject(new Error('fim')); jobs.clear(); },
  };
}

let shared = null;
/** Decodificador único do cliente: mapa grande e radar usam o mesmo Worker. */
export function sharedDecoder() {
  shared ||= createDecoder({
    workerUrl: new URL('./worldmap-decoder.worker.js', import.meta.url),
    basisPath: new URL('../../../vendor/addons/libs/basis/', import.meta.url).href,
    mainLoader: mainThreadLoader,
  });
  return shared;
}

/** Plano B na thread principal (usa o mesmo transcoder do resto da UI). */
export async function mainThreadLoader(url, signal) {
  const { loadBasisTranscoder, transcodeKtx2ToRgba } = await import('../ktx2-rgba.js');
  if (signal?.aborted) throw new DOMException('abort', 'AbortError');
  const [basis, buffer] = await Promise.all([loadBasisTranscoder(), readChunk(url, signal)]);
  const { width, height, data } = transcodeKtx2ToRgba(basis, buffer);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer), width, height), 0, 0);
  return { image: canvas, close() { canvas.width = canvas.height = 0; } };
}
