import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { apagarCompilacaoVelha, fecharNavegador } from '../comum.mjs';

const nova = nome => fs.mkdtempSync(path.join(os.tmpdir(), nome));
test('a compilação só é apagada quando passa do limite e é mesmo do cargo', t => {
  const alvo = nova('alvo-'); t.after(() => fs.rmSync(alvo, { recursive: true, force: true }));
  const velho = path.join(alvo, 'debug/velho'), wasm = path.join(alvo, 'wasm32-unknown-unknown');
  fs.mkdirSync(path.dirname(velho)); fs.mkdirSync(wasm); fs.writeFileSync(velho, Buffer.alloc(3 << 20));
  assert.equal(apagarCompilacaoVelha(alvo, 0.001), 0, 'sem a marca do cargo não mexe'); assert.ok(fs.existsSync(velho));
  fs.writeFileSync(path.join(alvo, 'CACHEDIR.TAG'), '');
  assert.equal(apagarCompilacaoVelha(alvo, 1), 0); assert.ok(fs.existsSync(velho));
  assert.ok(apagarCompilacaoVelha(alvo, 0.001) > 0); assert.ok(!fs.existsSync(velho)); assert.ok(fs.existsSync(wasm));
});
test('fechar o navegador apaga o perfil descartável, e só ele', async t => {
  for (const [nome, some] of [['puppeteer_dev_prova-', true], ['meu-perfil-', false]]) {
    const perfil = nova(nome); t.after(() => fs.rmSync(perfil, { recursive: true, force: true }));
    const processo = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', '--', `--user-data-dir=${perfil}`]);
    await fecharNavegador({ process: () => processo });
    assert.notEqual(processo.signalCode, null); assert.equal(fs.existsSync(perfil), !some);
  }
});
