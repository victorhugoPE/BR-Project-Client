import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DADOS } from '../comum.mjs';
import { iniciar } from '../servidores.mjs';

test('sobe os dois, serve a pasta nova, responde o mock e fecha', { skip: !fs.existsSync(DADOS) }, async () => {
  const web = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'));
  fs.writeFileSync(path.join(web, 'index.html'), '<p>projeto novo</p>');
  const s = await iniciar({ web, portaArquivos: 8517, portaMock: 8518 });
  try {
    assert.match(await (await fetch(s.web)).text(), /projeto novo/);
    const ws = new WebSocket(s.ws);
    const resposta = await new Promise((ok, erro) => {
      ws.onopen = () => ws.send(JSON.stringify({ op: 'ping', t: 7 }));
      ws.onmessage = e => ok(JSON.parse(e.data));
      ws.onerror = erro;
    });
    ws.close();
    assert.deepEqual(resposta, { op: 'pong', t: 7 });
  } finally {
    await s.fechar();
    fs.rmSync(web, { recursive: true, force: true });
  }
  await assert.rejects(fetch(s.web));
});

test('recusa porta fora da faixa', async () => {
  await assert.rejects(iniciar({ portaArquivos: 8083 }), /fora de/);
});
