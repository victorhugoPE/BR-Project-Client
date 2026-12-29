// Fichas dos itens que só o BrProject tem (ferramentas/gerar_itens_extra.py). Entram por baixo das
// do cliente anterior: as que ele já tem não mudam. Sem o arquivo, tudo como antes.
export const ENDERECO = '/rs/dados/itens/extra.json';
let pedido = null;
const juntas = new WeakMap();

export async function comItensExtras(base, buscar = url => fetch(url)) {
  const ficha = await base;
  pedido ??= Promise.resolve().then(() => buscar(ENDERECO)).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const extra = await pedido;
  if (!ficha || !extra) return ficha;
  if (!juntas.has(ficha)) juntas.set(ficha, { ...extra, ...ficha });
  return juntas.get(ficha);
}

export const esquecer = () => { pedido = null; };
