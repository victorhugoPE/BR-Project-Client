// Regras que só leem arquivos. Cada uma devolve a lista de problemas (vazia = passou).
import fs from 'node:fs';
import path from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { rodar } from '../comum.mjs';

export const MAX_BYTES = 1024 * 1024;
export const MAX_LINHAS = 800;
const EXT_DO_JOGO = new Set(['.ktx2', '.utx', '.unr', '.ukx', '.usx', '.uax', '.ugx', '.u', '.gltf', '.glb',
  '.bin', '.u16', '.chunk', '.zst', '.dds', '.tga', '.wav', '.ogg', '.mp3']);
const EXT_CODIGO = new Set(['.rs', '.mjs', '.js', '.ts', '.wgsl', '.toml', '.html', '.css', '.json', '.sh', '.py']);
const EXT_LINHAS = new Set(['.rs', '.mjs', '.js', '.ts', '.wgsl', '.toml', '.html', '.css', '.sh', '.py']);

// Montadas em pedaços para este arquivo não acusar a si mesmo.
const nome = (...p) => p.join('');
const WEBGL = [
  new RegExp(nome('getContext\\(\\s*[\'"`](?:web', 'gl2?|experimental-web', 'gl)'), 'i'),
  new RegExp(nome('\\bWeb', 'Gl2?(?:Rendering)', 'Context\\b'), 'i'),
  new RegExp(nome('\\bWeb', 'GLRenderer\\b')),
];
const WEBGL_EM_TOML = new RegExp(nome('["\']web', 'gl["\']'), 'i');
const SEGREDOS = [
  ['chave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['chave AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['token do GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/],
  ['chave de API', /\b(?:sk-[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{35}|xox[abpr]-[A-Za-z0-9-]{20,})/],
  ['senha escrita no código', /\b(?:password|passwd|senha|secret|api_?key|token)\b["']?\s*[:=]\s*["'](?!password["'])[^"'\s${}<>]{8,}["']/i],
];

/** Arquivos que o git guarda ou guardaria (rastreados + novos não ignorados). */
export async function listarArquivos(raiz) {
  const r = await rodar('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: raiz });
  if (r.codigo !== 0) throw new Error(`git ls-files falhou em ${raiz}: ${r.texto.trim()}`);
  const vistos = new Set(r.texto.split('\0').filter(Boolean));
  return [...vistos].flatMap(rel => {
    const info = fs.lstatSync(path.join(raiz, rel), { throwIfNoEntry: false });
    return info?.isFile() ? [{ rel, ext: path.extname(rel).toLowerCase(), bytes: info.size }] : [];
  });
}

/** Tira comentários e textos do Rust, mantendo as linhas. */
export function soCodigoRust(fonte) {
  return fonte.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\.|[^'\\\n])'/g,
    trecho => trecho.replace(/[^\n]/g, ' '));
}

const linhaDe = (texto, indice) => texto.slice(0, indice).split('\n').length;

function procurar(problemas, rel, texto, regex, motivo) {
  const achado = regex.exec(texto);
  if (achado) problemas.push(`${rel}:${linhaDe(texto, achado.index)}: ${motivo}`);
}

export function proibidos(raiz, arquivos) {
  const p = [];
  for (const { rel, ext, bytes } of arquivos) {
    if (EXT_DO_JOGO.has(ext)) p.push(`${rel}: arquivo do jogo não entra no repositório`);
    if (bytes > MAX_BYTES) p.push(`${rel}: ${(bytes / MAX_BYTES).toFixed(1)} MB (limite 1 MB)`);
    if (/(^|\/)\.env(\.|$)/.test(rel)) p.push(`${rel}: arquivo .env não entra`);
    if (bytes > MAX_BYTES) continue;
    const texto = fs.readFileSync(path.join(raiz, rel), 'utf8');
    // Herdados: arquivos grandes, e senhas inventadas nos testes.
    const herdado = /^(gateway|janelas|servidor)\//.test(rel);
    if (!/^(gateway|servidor)\/test\//.test(rel)) for (const [motivo, regex] of SEGREDOS) procurar(p, rel, texto, regex, `segredo (${motivo})`);
    if (!EXT_CODIGO.has(ext) || herdado) continue;
    const linhas = texto.split('\n').length - (texto.endsWith('\n') ? 1 : 0);
    if (EXT_LINHAS.has(ext) && linhas > MAX_LINHAS) p.push(`${rel}: ${linhas} linhas (limite ${MAX_LINHAS})`);
    for (const regex of WEBGL) procurar(p, rel, texto, regex, 'uso de WebGL');
    if (ext === '.toml') procurar(p, rel, texto, WEBGL_EM_TOML, 'recurso WebGL ligado');
    if (ext === '.rs') procurar(p, rel, soCodigoRust(texto), /\bunsafe\b|\ballow\s*\(\s*unsafe_code/, 'código unsafe');
  }
  return p;
}

export function origens(raiz) {
  const arquivo = path.join(raiz, 'CREDITOS.md');
  if (!fs.existsSync(arquivo)) return ['CREDITOS.md não existe'];
  const linhas = fs.readFileSync(arquivo, 'utf8').split('\n').filter(l => l.trim().startsWith('|'));
  const p = [];
  for (const linha of linhas.slice(2)) {       // cabeçalho e separador
    const celula = linha.split('|')[1]?.trim() ?? '';
    const nomes = celula.split(/,|<br>/).map(s => s.replace(/`/g, '').trim()).filter(Boolean);
    if (!nomes.length) p.push(`CREDITOS.md: linha sem arquivo: ${linha.trim()}`);
    for (const rel of nomes) {
      const existe = rel.includes('*') ? fs.globSync(rel, { cwd: raiz }).length > 0 : fs.existsSync(path.join(raiz, rel));
      if (!existe) p.push(`CREDITOS.md: "${rel}" não existe`);
    }
  }
  return p;
}

/**
 * Limite do download do wasm (tamanho em brotli, que é o que o navegador baixa).
 * Sem compilação: nada a medir. Primeira compilação: grava o limite em limites.json.
 */
export function tamanho(raiz) {
  const config = path.join(raiz, 'verificacao/limites.json');
  if (!fs.existsSync(config)) return { problemas: ['verificacao/limites.json não existe'], nota: '' };
  const limites = JSON.parse(fs.readFileSync(config, 'utf8'));
  const { pastas, margem, limiteBrotliBytes } = limites.wasm;
  for (const pasta of pastas) {
    const achados = fs.existsSync(path.join(raiz, pasta)) ? fs.globSync('**/*.wasm', { cwd: path.join(raiz, pasta) })
      .filter(f => !/(^|\/)(deps|build)\//.test(f)) : [];
    if (!achados.length) continue;
    const bytes = achados.reduce((n, f) => n + brotliCompressSync(fs.readFileSync(path.join(raiz, pasta, f))).length, 0);
    const kb = n => `${(n / 1024).toFixed(0)} KB`;
    if (limiteBrotliBytes == null) {
      limites.wasm.limiteBrotliBytes = Math.ceil(bytes * margem);
      fs.writeFileSync(config, `${JSON.stringify(limites, null, 2)}\n`);
      return { problemas: [], nota: `${kb(bytes)} em ${pasta}; limite gravado: ${kb(limites.wasm.limiteBrotliBytes)}` };
    }
    const problemas = bytes > limiteBrotliBytes
      ? [`wasm de ${pasta}: ${kb(bytes)} em brotli, limite ${kb(limiteBrotliBytes)}`] : [];
    return { problemas, nota: `${kb(bytes)} de ${kb(limiteBrotliBytes)} (${pasta})` };
  }
  return { problemas: [], nota: 'sem compilação do wasm; nada medido' };
}
