// A hora do mundo é a do login: a do servidor. O jogo antigo guarda no mesmo endereço a escolha dele, que tem de sair ilesa.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { montar } from '../montar.mjs';

test('a janela de opções abre na hora do servidor e devolve a escolha do jogo antigo ao gravar', t => {
  const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'hora-')); t.after(() => fs.rmSync(saida, { recursive: true, force: true }));
  montar({ saida });
  const codigo = fs.readFileSync(path.join(saida, 'js/ui/optionwnd.js'), 'utf8');
  const [, abrir] = /this\.settings = this\._loadSettings\(\);\n([\s\S]*?)\n    this\.w =/.exec(codigo), [, gravar] = /_persist\(\) \{\s*try \{\s*([^\n]+)/.exec(codigo);
  let gravado; const eu = { defaults: {}, settings: { atmoMode: 'client', x: 1 } };
  new Function(abrir).call(eu); assert.equal(eu.settings.atmoMode, 'server'); assert.equal(eu.defaults.atmoMode, 'server');
  new Function('localStorage', 'STORE_KEY', gravar).call(eu, { setItem: (_, v) => { gravado = JSON.parse(v); } }, 'k');
  assert.deepEqual(gravado, { atmoMode: 'client', x: 1 });
});
