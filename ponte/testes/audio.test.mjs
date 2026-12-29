// O tocador da página pelo PlaySound do servidor, como o `audio.js` do cliente anterior.
//   node --test ponte/testes/audio.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, mock, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ponte-audio-'));
const comandos = globalThis.__comandos = [];
let audio;

before(async () => {
  fs.mkdirSync(path.join(base, 'ponte'));
  fs.writeFileSync(path.join(base, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(base, 'ponte/som.js'),
    'export const criarSom = () => ({ comando: c => globalThis.__comandos.push(c) });\n');
  fs.copyFileSync(path.join(AQUI, '../../janelas/js/audio.js'), path.join(base, 'audio.js'));
  ({ audio } = await import(pathToFileURL(path.join(base, 'audio.js'))));
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

test('a fala do tutorial toca depois do atraso em segundos inteiros, só a última', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  comandos.length = 0;
  audio.playPacketSound({ soundType: 2, sound: 'Tutorial_Voice_001a', delay: 2999 });
  audio.playPacketSound({ soundType: 2, sound: 'tutorial_voice_002', delay: 2999 });
  mock.timers.tick(1999);
  assert.deepEqual(comandos, []);
  mock.timers.tick(1);
  assert.deepEqual(comandos, [{ c: 'voz', nome: 'tutorial_voice_002', unica: true }]);
  mock.timers.reset();
});

test('som de missão toca na hora; música e nome estranho não tocam, como no cliente anterior', () => {
  comandos.length = 0;
  audio.playPacketSound({ soundType: 0, sound: 'ItemSound.quest_accept' });
  assert.equal(comandos[0].som, 'itemsound.quest_accept');
  comandos.length = 0;
  assert.equal(audio.playPacketSound({ soundType: 1, sound: 'b01' }).status, 'unsupported');
  assert.equal(audio.playPacketSound({ soundType: 2, sound: 'outra_coisa' }).status, 'unsupported');
  assert.deepEqual(comandos, []);
});
