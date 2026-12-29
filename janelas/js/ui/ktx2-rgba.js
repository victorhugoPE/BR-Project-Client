// KTX2 -> RGBA8 for DOM/canvas UI art.
//
// The WebGL path (streamer/ktx2-runtime.js) transcodes to GPU formats that a
// 2D canvas cannot draw. UI sprites are small, so they are transcoded once on
// the main thread to RGBA32 (Basis TranscoderFormat 13, the same constant
// KTX2Loader uses as its last-resort target) with the vendored transcoder.

import { ktx2TranscoderPath } from '../streamer/ktx2-runtime.js';

const RGBA32 = 13;
let basisPromise = null;

/** Instantiate the vendored Basis transcoder (non-module script) once. */
export function loadBasisTranscoder({ fetchImpl = fetch.bind(globalThis), path = ktx2TranscoderPath() } = {}) {
  if (!basisPromise) {
    basisPromise = Promise.all([
      fetchImpl(`${path}basis_transcoder.js`).then(r => r.text()),
      fetchImpl(`${path}basis_transcoder.wasm`).then(r => r.arrayBuffer()),
    ]).then(([source, wasmBinary]) => new Promise((resolve, reject) => {
      // eslint-disable-next-line no-new-func
      const BASIS = new Function(`${source}\nreturn BASIS;`)();
      // a broken wasm aborts without onRuntimeInitialized: reject so the next call can retry
      const module = { wasmBinary, onAbort: e => reject(new Error(`basis: ${e}`)),
        onRuntimeInitialized: () => { module.initializeBasis(); resolve(module); } };
      const run = BASIS(module);
      (run?.ready || run)?.catch?.(reject);
    }));
    basisPromise.catch(() => { basisPromise = null; });
  }
  return basisPromise;
}

/** Level 0, layer 0, face 0 of a KTX2 file -> { width, height, data: RGBA8 }. */
export function transcodeKtx2ToRgba(basis, buffer) {
  const file = new basis.KTX2File(new Uint8Array(buffer));
  try {
    if (!file.isValid()) throw new Error('invalid KTX2');
    if (!file.startTranscoding()) throw new Error('KTX2 startTranscoding failed');
    const width = file.getWidth(), height = file.getHeight();
    const data = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
    if (!file.transcodeImage(data, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error('KTX2 transcodeImage failed');
    return { width, height, data };
  } finally {
    file.close();
    file.delete();
  }
}

/** Fetch a KTX2 and return it as a canvas (for drawImage blits). */
export async function loadKtx2Canvas(url, { fetchImpl = fetch.bind(globalThis) } = {}) {
  const [basis, buffer] = await Promise.all([
    loadBasisTranscoder({ fetchImpl }),
    fetchImpl(url).then(r => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.arrayBuffer();
    }),
  ]);
  const { width, height, data } = transcodeKtx2ToRgba(basis, buffer);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer), width, height), 0, 0);
  return canvas;
}
