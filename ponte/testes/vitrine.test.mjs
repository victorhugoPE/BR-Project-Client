// O boneco do inventário do celular recebe o arrasto, mesmo com o contêiner do cliente anterior capturando
// o dedo em volta dele.   node --test ponte/testes/vitrine.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PONTE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ponte-vitrine-'));
after(() => fs.rmSync(base, { recursive: true, force: true }));
for (const [de, para] of [['../janelas/js/ui/character-showcase-viewport.js', 'js/ui/vitrine.js'],
  ['src/saguao.js', 'js/ponte/saguao.js'], ['src/aviso.js', 'js/ponte/aviso.js'], ['src/tela-nova.js', 'js/ponte/tela-nova.js']]) {
  fs.mkdirSync(path.dirname(path.join(base, para)), { recursive: true });
  fs.copyFileSync(path.join(PONTE, de), path.join(base, para));
}
fs.writeFileSync(path.join(base, 'package.json'), '{"type":"module"}');

// Elemento de mentira com a captura de ponteiro e a subida do evento do navegador.
function elemento(mundo) {
  const ouvintes = {};
  return {
    style: {}, clientWidth: 300, clientHeight: 400, pai: null,
    addEventListener(tipo, f) { (ouvintes[tipo] ??= []).push(f); },
    appendChild(filho) { filho.pai = this; },
    setPointerCapture(id) { mundo.capturas.set(id, this); },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    transferControlToOffscreen: () => ({}),
    remove() {},
    disparar(tipo, extra) {
      let parado = false;
      const e = { ...extra, preventDefault() {}, stopPropagation() { parado = true; } };
      for (let n = mundo.capturas.get(e.pointerId) ?? this; n && !parado; n = n.pai) n.receber(tipo, e);
    },
    receber(tipo, e) { for (const f of ouvintes[tipo] ?? []) f(e); },
  };
}

test('arrastar sobre o boneco chega ao motor', async () => {
  const mundo = { capturas: new Map() };
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.document = { createElement: () => elemento(mundo) };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const { ligarSaguao } = await import(pathToFileURL(path.join(base, 'js/ponte/saguao.js')).href);
  const { CharacterShowcaseViewport } = await import(pathToFileURL(path.join(base, 'js/ui/vitrine.js')).href);
  const recados = [];
  ligarSaguao({ ouvir() {}, mandarSaguao: r => recados.push(r) });

  const conteiner = elemento(mundo);
  // cliente anterior ui/inventorywnd.js: o contêiner captura todo dedo que sobe até ele
  conteiner.addEventListener('pointerdown', e => conteiner.setPointerCapture(e.pointerId));
  const vitrine = new CharacterShowcaseViewport(conteiner);
  const dedo = { pointerId: 1, pointerType: 'touch', button: 0, clientY: 100 };
  vitrine.canvas.disparar('pointerdown', { ...dedo, clientX: 100 });
  vitrine.canvas.disparar('pointermove', { ...dedo, clientX: 220 });
  vitrine.canvas.disparar('pointerup', { ...dedo, clientX: 220 });

  assert.deepEqual(recados.filter(r => r.tipo === 'toque').map(r => [r.fase, r.x]),
    [['baixou', 100], ['moveu', 220], ['soltou', 220]]);
});
