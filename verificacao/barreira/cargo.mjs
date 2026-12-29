// Regras que usam o cargo. Rodam uma de cada vez: duas compilações juntas não cabem na máquina.
import { rodar } from '../comum.mjs';

const WASM = 'wasm32-unknown-unknown';

async function cargo(raiz, args) {
  const r = await rodar('cargo', args, { cwd: raiz, env: { ...process.env, CARGO_TERM_COLOR: 'never' } });
  return r.codigo === 0 ? { problemas: [], texto: r.texto }
    : { problemas: [`cargo ${args.join(' ')} saiu com ${r.codigo}:\n${r.texto.trim().split('\n').slice(-40).join('\n')}`], texto: r.texto };
}

export const fmt = async raiz => (await cargo(raiz, ['fmt', '--all', '--check'])).problemas;
export const clippy = async raiz =>
  (await cargo(raiz, ['clippy', '-j', '4', '--workspace', '--all-targets', '--', '-D', 'warnings'])).problemas;
export const testes = async raiz => (await cargo(raiz, ['test', '-j', '4', '--workspace'])).problemas;
export const wasm = async raiz => (await cargo(raiz, ['check', '-j', '4', '--workspace', '--target', WASM])).problemas;

/** O WebGL também pode entrar ligado por uma dependência: confere os recursos já resolvidos. */
export async function recursos(raiz) {
  const r = await cargo(raiz, ['tree', '--workspace', '--target', WASM, '-e', 'features', '--prefix', 'none']);
  if (r.problemas.length) return r.problemas;
  const ligado = new RegExp(`^(wgpu[\\w-]*|naga) feature "${['web', 'gl'].join('')}"`, 'gm');
  return [...new Set(r.texto.match(ligado) ?? [])].map(l => `dependência liga WebGL: ${l}`);
}
