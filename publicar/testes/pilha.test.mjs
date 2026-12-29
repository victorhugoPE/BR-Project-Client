import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ler } from '../ler-pilha.mjs';
import { montar } from '../montar.mjs';

test('pilha que aponta para o pacote volta ao arquivo e à linha de origem', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pilha-'));
  try {
    const de = path.join(tmp, 'web');
    const gravar = (rel, t) => { fs.mkdirSync(path.dirname(path.join(de, rel)), { recursive: true }); fs.writeFileSync(path.join(de, rel), t); };
    gravar('index.html', '<head></head><body><script type="module" src="js/main.js"></script></body>');
    gravar('janelas.json', '{}');
    gravar('js/main.js', "import './ui/quebra.js';\n");
    gravar('js/ui/quebra.js', '// um\n// dois\nthrow new Error("aqui");\n');
    const releases = path.join(tmp, 'releases');
    const { versao, dir } = montar({ de, saida: releases });
    const linhas = fs.readFileSync(path.join(dir, 'publico', 'a', versao, 'js', 'main.js'), 'utf8').split('\n');
    const linha = linhas.findIndex(l => l.includes('throw new Error')) + 1;
    const coluna = linhas[linha - 1].indexOf('throw') + 1;
    const saida = ler(`at https://x/rs/a/${versao}/js/main.js:${linha}:${coluna}`, { releases });
    assert.match(saida, new RegExp(`versão ${versao}`));
    assert.match(saida, /js\/ui\/quebra\.js:3:1/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
