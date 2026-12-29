// Vai embutido no começo da página (ponte/montar.mjs): a tarefa do motor nasce e o wasm desce
// junto com os módulos das janelas, em vez de só depois deles. O que se anuncia no HTML não
// serve a uma tarefa (ela pediria tudo de novo), por isso é ela mesma que nasce aqui.
// ponte/src/motor.js assume a tarefa.
(() => {
  if (window.BRPC_MOTOR) return;   // motor trocado por fora (provas)
  const url = new URL(document.querySelector('meta[name="brpc-motor"]').content, document.baseURI);
  if (new URLSearchParams(location.search).get('perf') === '1') url.searchParams.set('perf', '1');
  url.searchParams.set('modulo', 'pagina');   // o wasm compilado vai daqui
  const worker = new Worker(url, { type: 'module' });
  const antes = [];   // o que a tarefa disser antes de as janelas existirem
  worker.onmessage = e => antes.push(['onmessage', e]);
  worker.onerror = e => antes.push(['onerror', e]);
  const mandar = modulo => worker.postMessage({ modulo });
  // `null`: a tarefa baixa do jeito dela
  WebAssembly.compileStreaming(fetch(new URL('app_bg.wasm', url))).then(mandar, () => mandar(null));
  window.brpcMotorAdiantado = { worker, antes };
})();
