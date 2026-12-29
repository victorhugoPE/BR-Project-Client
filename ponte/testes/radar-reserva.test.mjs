// O mapa antigo do radar só desce quando o novo falha.   node --test ponte/testes/radar-reserva.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const fonte = new URL('../../saida/web-janelas/js/ui/radarwnd.js', import.meta.url);

test('só o desenho da reserva pede as peças, e uma vez', { skip: !fs.existsSync(fonte) }, () => {
  const js = fs.readFileSync(fonte, 'utf8'), carga = js.slice(js.indexOf('  async _load() {'), js.indexOf('  async _loadPlaces()'));
  assert.ok(!carga.includes('worldmapPieces'));
  const corpo = js.match(/\n {4}if \(!this\._pieces\) \{[^\n]+\n[^\n]+return;/)[0];
  let pedidos = 0;
  const desenhar = new Function('worldmapPieces', `${corpo.replace(/return;$/, "return 'vazio';")} return 'desenha';`);
  const radar = { _geo: {} }, pecas = () => { pedidos += 1; return Promise.resolve([{}]); };
  assert.equal(desenhar.call(radar, pecas), 'vazio');
  assert.equal(desenhar.call(radar, pecas), 'vazio');
  assert.equal(pedidos, 1);
  return Promise.resolve().then(() => { assert.equal(desenhar.call(radar, pecas), 'desenha'); assert.equal(pedidos, 1); });
});
