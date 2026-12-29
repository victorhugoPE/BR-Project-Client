// Toda opção `brpc.*` que a página manda precisa existir, com o mesmo nome, no motor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ler = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const nomes = (texto, padrao) => new Set([...texto.matchAll(padrao)].map(m => m[1]));

test('o motor conhece todas as opções brpc.* que a página manda', () => {
  const pagina = ler('ponte/src/principal.js') + ler('ponte/src/mundo.js');
  const mandadas = nomes(pagina, /(?:opcao\(|chave: )'(brpc\.\w+)'/g);
  const motor = ['crates/app/src/opcoes.rs', 'crates/app/src/web/motor.rs', 'crates/regras/src/jogo/entrada.rs'].map(ler).join('\n');
  const conhecidas = nomes(motor, /"(\w+\.\w+)"/g);
  assert.ok(mandadas.size >= 6, 'nenhuma opção achada na página');
  assert.deepEqual([...mandadas].filter(n => !conhecidas.has(n)), []);
});
