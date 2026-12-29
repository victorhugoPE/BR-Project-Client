// Cada teste planta UM erro numa cópia temporária e prova que a barreira recusa.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AQUI, PROJETO, rodar } from '../comum.mjs';

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'barreira-'));
const ALVO = path.join(BASE, 'alvo');      // uma só pasta de compilação para todas as cópias
after(() => fs.rmSync(BASE, { recursive: true, force: true }));

const LIMPO = 'pub fn soma(a: u32, b: u32) -> u32 {\n    a + b\n}\n';

/** Projeto mínimo com as mesmas regras de lint do de verdade. */
function copia(arquivos = {}) {
  const raiz = fs.mkdtempSync(path.join(BASE, 'caso-'));
  const lints = fs.readFileSync(path.join(PROJETO, 'Cargo.toml'), 'utf8')
    .match(/\[workspace\.lints\.rust\][\s\S]*?(?=\n\[profile)/)[0];
  const base = {
    'Cargo.toml': `[workspace]\nresolver = "3"\nmembers = ["peca"]\n\n${lints}\n`,
    'peca/Cargo.toml': '[package]\nname = "peca"\nversion = "0.1.0"\nedition = "2024"\n\n[lints]\nworkspace = true\n',
    'peca/src/lib.rs': LIMPO,
    'CREDITOS.md': '| Arquivo nosso | De onde veio |\n|---|---|\n| `peca/src/lib.rs` | escrito aqui |\n',
    '.gitignore': 'web/pkg/\n',
    'verificacao/limites.json': '{"wasm":{"pastas":["web/pkg"],"margem":1.1,"limiteBrotliBytes":null}}\n',
  };
  for (const [rel, conteudo] of Object.entries({ ...base, ...arquivos })) {
    fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
    fs.writeFileSync(path.join(raiz, rel), conteudo);
  }
  execFileSync('git', ['init', '-q'], { cwd: raiz });
  return raiz;
}

async function barreira(raiz, ...extra) {
  const env = { ...process.env, CARGO_TARGET_DIR: ALVO };
  delete env.NODE_TEST_CONTEXT;
  return rodar(process.execPath, [path.join(AQUI, 'barreira.mjs'), '--raiz', raiz, ...extra], { env });
}

async function recusa(regra, arquivos, trecho) {
  const r = await barreira(copia(arquivos), '--so', regra);
  assert.equal(r.codigo, 1, r.texto);
  assert.match(r.texto, new RegExp(`FALHOU\\s+${regra}`), r.texto);
  assert.match(r.texto, trecho, r.texto);
}

test('cópia limpa passa em todas as regras', async () => {
  const r = await barreira(copia(), '--sem-testes-proprios');
  assert.equal(r.codigo, 0, r.texto);
  for (const regra of ['proibidos', 'origens', 'fmt', 'clippy', 'testes', 'wasm', 'recursos', 'tamanho']) {
    assert.match(r.texto, new RegExp(`passou\\s+${regra}`), r.texto);
  }
});

test('recusa código mal formatado', () => recusa('fmt', { 'peca/src/lib.rs': 'pub fn  um()->u32{1}\n' }, /cargo fmt/));

test('recusa aviso do clippy', () => recusa('clippy',
  { 'peca/src/lib.rs': 'pub fn um(v: Option<u32>) -> u32 {\n    v.unwrap()\n}\n' }, /unwrap/));

test('recusa teste que falha', () => recusa('testes',
  { 'peca/src/lib.rs': `${LIMPO}\n#[test]\nfn errado() {\n    assert_eq!(soma(1, 1), 3);\n}\n` }, /errado/));

test('recusa o que não compila para wasm32', () => recusa('wasm', { 'peca/src/lib.rs':
  '#[cfg(target_arch = "wasm32")]\ncompile_error!("sem wasm");\n' }, /sem wasm/));

const junta = (...p) => p.join('');   // este arquivo também passa pela barreira

test('recusa recurso WebGL no Cargo.toml', () => recusa('proibidos',
  { 'extra/Cargo.toml': junta('[dependencies]\nwgpu = { version = "29", features = ["web', 'gl"] }\n') }, /WebGL/));

test('recusa contexto WebGL', () => recusa('proibidos',
  { 'web/a.js': junta('const c = tela.getContext("web', 'gl2");\n') }, /WebGL/));

test('recusa WebGL ligado por dependência', () => recusa('recursos', {
  'peca/Cargo.toml': junta('[package]\nname = "peca"\nversion = "0.1.0"\nedition = "2024"\n\n',
    '[dependencies]\nwgpu = { path = "../wgpu", features = ["web', 'gl"] }\n\n[lints]\nworkspace = true\n'),
  'Cargo.toml': '[workspace]\nresolver = "3"\nmembers = ["peca"]\nexclude = ["wgpu"]\n[workspace.lints.rust]\n',
  'wgpu/Cargo.toml': junta('[package]\nname = "wgpu"\nversion = "0.1.0"\nedition = "2024"\n\n[features]\nweb', 'gl = []\n'),
  'wgpu/src/lib.rs': '',
}, /dependência liga WebGL/));

test('recusa unsafe, mas não a palavra num comentário', async () => {
  await recusa('proibidos', { 'peca/src/x.rs': junta('pub fn f() {\n    un', 'safe {}\n}\n') }, /peca\/src\/x\.rs:2: código/);
  const r = await barreira(copia({ 'peca/src/x.rs': junta('// nada de un', 'safe aqui\n') }), '--so', 'proibidos');
  assert.equal(r.codigo, 0, r.texto);
});

test('recusa arquivo do jogo e arquivo grande', async () => {
  await recusa('proibidos', { 'web/chao.ktx2': 'x' }, /arquivo do jogo/);
  await recusa('proibidos', { 'docs/foto.png': 'x'.repeat(1024 * 1024 + 1) }, /limite 1 MB/);
});

test('recusa arquivo com mais de 800 linhas', () => recusa('proibidos',
  { 'peca/src/x.rs': '//\n'.repeat(801) }, /801 linhas/));

test('recusa segredos', async () => {
  await recusa('proibidos', { 'web/x.js': junta('const sen', 'ha = "naoDeviaEstarAqui";\n') }, /segredo/);
  await recusa('proibidos', { 'notas.txt': junta('AKIA', 'ABCDEFGHIJKLMNOP\n') }, /segredo/);
});

test('recusa CREDITOS apontando para arquivo que não existe', () => recusa('origens',
  { 'CREDITOS.md': '| Arquivo | De onde |\n|---|---|\n| `peca/src/sumiu.rs` | x |\n' }, /sumiu\.rs/));

test('tamanho: grava o limite na primeira compilação e recusa quando passa', async () => {
  const raiz = copia({ 'web/pkg/app.wasm': 'a'.repeat(100) });
  const primeira = await barreira(raiz, '--so', 'tamanho');
  assert.equal(primeira.codigo, 0, primeira.texto);
  const limite = JSON.parse(fs.readFileSync(path.join(raiz, 'verificacao/limites.json'))).wasm.limiteBrotliBytes;
  assert.ok(limite > 0);
  fs.writeFileSync(path.join(raiz, 'web/pkg/app.wasm'), Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 7919) % 251)));
  const segunda = await barreira(raiz, '--so', 'tamanho');
  assert.equal(segunda.codigo, 1, segunda.texto);
  assert.match(segunda.texto, /limite/);
});

test('recusa quando os testes da própria verificacao falham', () => recusa('verificacao', {
  'verificacao/testes/x.test.mjs': "import { test } from 'node:test';\ntest('quebrado', () => { throw new Error('plantado'); });\n",
}, /plantado/));
