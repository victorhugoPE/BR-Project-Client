// bun-or-node.js — wrapper de execução para scripts do gateway
//
// Regra: usar Bun quando disponível, Node.js como fallback.
// Nunca hardcodar um runtime específico em scripts de teste/benchmark.
//
// Uso:
//   node bun-or-node.js <script.js> [args...]
//   bun bun-or-node.js <script.js> [args...]
//
// Detecção:
//   1. Variável de ambiente BRPC_RUNTIME (bun | node) — sobrescreve a detecção
//   2. Bun no PATH ou em ~/.bun/bin/bun.exe
//   3. Node no PATH
//
// Saída: código de saída do processo alvo.
//   Se nenhum runtime for encontrado, encerra com código 127 e imprime erro.
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');

const BUN_HOME = path.join(os.homedir(), '.bun', 'bin', 'bun' + (process.platform === 'win32' ? '.exe' : ''));
const BUN_PATHS = [process.platform === 'win32' ? 'bun.exe' : 'bun', BUN_HOME];
const NODE_CANDIDATES = [process.platform === 'win32' ? 'node.exe' : 'node'];

function findRuntime(preferred) {
  if (preferred === 'node') return findNode();
  if (preferred === 'bun') return findBun() || findNode();
  return findBun() || findNode();
}

function findBun() {
  for (const candidate of BUN_PATHS) {
    try {
      const res = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
      if (res.status === 0) return candidate;
    } catch (_) { /* not found */ }
  }
  return null;
}

function findNode() {
  for (const candidate of NODE_CANDIDATES) {
    try {
      const res = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
      if (res.status === 0) return candidate;
    } catch (_) { /* not found */ }
  }
  return null;
}

const argv = process.argv.slice(2);
if (argv.length === 0) {
  console.error('Uso: bun-or-node.js <script.js> [args...]');
  process.exit(2);
}

const [script, ...scriptArgs] = argv;

const preferred = process.env.BRPC_RUNTIME
  ? process.env.BRPC_RUNTIME.toLowerCase()
  : null;

const runtime = findRuntime(preferred);
if (!runtime) {
  console.error('erro: nenhum runtime encontrado (bun ou node)');
  process.exit(127);
}

const resolvedScript = path.resolve(script);
const res = spawnSync(runtime, [resolvedScript, ...scriptArgs], {
  stdio: 'inherit',
  encoding: 'utf8',
});

process.exit(res.status == null ? 1 : res.status);
