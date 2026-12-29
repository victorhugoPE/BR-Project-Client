// Worker (module) do mapa do mundo: baixa um KTX2 (decifrando o pedaço do pacote),
// transcodifica (Basis vendorizado) para RGBA8 e devolve um ImageBitmap transferido. Nada pesado na thread principal.
// Mensagens: {id, url, basisPath} -> {id, bitmap, width, height} | {id, error}; {id, cancel:true}.

import { readChunk } from './worldmap-pack.js';

const RGBA32 = 13;
const pending = new Map();   // id -> AbortController
let basisPromise = null;

const ok = (r) => { if (!r.ok) throw new Error(`${r.url}: ${r.status}`); return r; };

function loadBasis(path) {
  if (!basisPromise) {
    basisPromise = Promise.all([
      fetch(`${path}basis_transcoder.js`).then(ok).then(r => r.text()),
      fetch(`${path}basis_transcoder.wasm`).then(ok).then(r => r.arrayBuffer()),
    ]).then(([source, wasmBinary]) => new Promise((resolve, reject) => {
      const BASIS = new Function(`${source}\nreturn BASIS;`)();
      // sem onAbort um wasm corrompido deixaria a promessa pendente para sempre
      const module = { wasmBinary, onAbort: (e) => reject(new Error(`basis: ${e}`)),
        onRuntimeInitialized: () => { module.initializeBasis(); resolve(module); } };
      const run = BASIS(module);
      (run?.ready || run)?.catch?.(reject);
    }));
    basisPromise.catch(() => { basisPromise = null; });
  }
  return basisPromise;
}

function transcode(basis, buffer) {
  const file = new basis.KTX2File(new Uint8Array(buffer));
  try {
    if (!file.isValid()) throw new Error('KTX2 inválido');
    if (!file.startTranscoding()) throw new Error('startTranscoding falhou');
    const width = file.getWidth(), height = file.getHeight();
    const data = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
    if (!file.transcodeImage(data, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error('transcodeImage falhou');
    return { width, height, data };
  } finally {
    file.close();
    file.delete();
  }
}

async function decode({ id, url, basisPath }) {
  const ctl = new AbortController();
  pending.set(id, ctl);
  try {
    const [basis, buffer] = await Promise.all([loadBasis(basisPath), readChunk(url, ctl.signal)]);
    if (ctl.signal.aborted) return;
    const { width, height, data } = transcode(basis, buffer);
    const image = new ImageData(new Uint8ClampedArray(data.buffer), width, height);
    const bitmap = await createImageBitmap(image, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    if (ctl.signal.aborted) { bitmap.close(); return; }
    self.postMessage({ id, bitmap, width, height }, [bitmap]);
  } catch (e) {
    if (!ctl.signal.aborted) self.postMessage({ id, error: String(e && e.message || e) });
  } finally {
    pending.delete(id);
  }
}

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.cancel) { pending.get(m.id)?.abort(); pending.delete(m.id); return; }
  decode(m);
};
