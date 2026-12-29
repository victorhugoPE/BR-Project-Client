// Sem celular: o mesmo caminho num Chrome do Mac, sem janela e mudo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { medir, resumo } from '../celular.mjs';

const PAGINA = `<!doctype html><meta charset="utf-8"><body><script>
const t = new Worker(URL.createObjectURL(new Blob([
  "setInterval(() => postMessage({ tipo: 'quadros', fps: 42, ms_cpu: 2, ms_gpu: null }), 200)"])));
const a = new AudioContext();
a.resume().then(() => setTimeout(() => console.error('audio ' + a.state), 300));
</script>`;

test('resumo dos números', () => {
  assert.deepEqual(resumo([3, 1, 2, null]), { n: 3, media: 2, p10: 1, mediana: 2, p95: 3, p99: 3, max: 3 });
  assert.equal(resumo([]), null);
});

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('mede quadros, recados do motor e erros, com o som parado', { skip: !fs.existsSync(chrome) }, async () => {
  const servidor = http.createServer((_q, r) => { r.setHeader('Content-Type', 'text/html'); r.end(PAGINA); });
  await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
  try {
    const r = await medir({ url: `http://localhost:${servidor.address().port}/`, desktop: true, segundos: 2, aquecer: 0 });
    assert.ok(r.pagina.fps > 5, `fps ${r.pagina.fps}`);
    assert.equal(r.motor.fps.mediana, 42);
    assert.equal(r.motor.msGpu, null);
    assert.ok(r.erros.includes('audio suspended'), r.erros.join('\n'));
    assert.equal(r.contextoSeguro, true);
  } finally {
    servidor.close();
  }
});
