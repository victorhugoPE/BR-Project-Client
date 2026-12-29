// Message protocol of zstd-decode-worker.js, kept apart from the vendor import
// so it can be tested without a Worker.
//
// The message listener is installed BEFORE the decoder finishes initialising.
// The worker used to `await decoder.init()` at top level and add the listener
// afterwards; Chrome drops messages that reach a module worker while that
// await is pending, so the first decode (every tile's geodata .zst) never got
// an answer, timed out after 15 s and fell back to the raw geodata.bin.
const errorText = error => (error instanceof Error ? error.message : String(error));

export function installZstdWorker(scope, initDecoder) {
  const ready = Promise.resolve().then(initDecoder);
  ready.then(
    () => scope.postMessage({ type: 'ready' }),
    error => scope.postMessage({ type: 'init-error', error: errorText(error) }),
  );
  scope.addEventListener('message', async event => {
    const { id, compressed } = event.data || {};
    let decoder;
    try {
      decoder = await ready;
    } catch {
      scope.postMessage({ id, error: 'Zstd decoder initialization failed' });
      return;
    }
    try {
      const bytes = compressed instanceof Uint8Array ? compressed : new Uint8Array(compressed);
      scope.postMessage({ id, type: 'decode-start' });
      const raw = decoder.decode(bytes);
      const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
      scope.postMessage({ id, type: 'decode-done', raw: buffer }, [buffer]);
    } catch (error) {
      scope.postMessage({ id, error: errorText(error) });
    }
  });
}
