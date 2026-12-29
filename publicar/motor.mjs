// Publicado, o motor sai como `.bin`: a borda guarda por extensão, e `.wasm` ela não guarda. O
// servidor de arquivos entrega `.bin` como octet-stream, que o compileStreaming recusa; a página
// o embrulha numa resposta que se diz wasm (web/trabalho.js faz o mesmo na tarefa).
const DE = 'app_bg.wasm';
const PARA = 'app_bg.bin';
const PEDIDO_DA_PAGINA = `fetch(new URL('${PARA}', url))`;
const COMO_WASM = `.then(r => new Response(r.body, { status: r.status, headers: { 'content-type': 'application/wasm' } }))`;

export function motorEmBin(arquivos, pagina) {
  const ehMotor = rel => (rel === DE || rel.endsWith(`/${DE}`)) && !rel.startsWith('vendor/');
  if (![...arquivos.keys()].some(ehMotor)) return { arquivos, pagina };
  const trocar = texto => texto.replaceAll(DE, PARA);
  let nova = trocar(pagina);
  if (nova.includes('compileStreaming(')) {
    if (!nova.includes(PEDIDO_DA_PAGINA)) throw new Error('a página usa compileStreaming de um jeito que o motor.mjs não conhece (ponte/partida.js mudou?)');
    nova = nova.replace(PEDIDO_DA_PAGINA, () => `${PEDIDO_DA_PAGINA}${COMO_WASM}`);
  }
  return {
    pagina: nova,
    arquivos: new Map([...arquivos].map(([rel, corpo]) => (ehMotor(rel) ? [rel.slice(0, -DE.length) + PARA, corpo]
      : [rel, /\.js$/.test(rel) && !rel.startsWith('vendor/') ? Buffer.from(trocar(corpo.toString('utf8'))) : corpo]))),
  };
}
