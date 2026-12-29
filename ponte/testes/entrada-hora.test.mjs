import test from 'node:test';
import assert from 'node:assert/strict';
import { aprender, horaDoJogo, lerDesvio, periodo, principal } from '../entrada/hora.js';
import { abrirGuardado } from '../entrada/guardado.js';

const guarda = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
// `DayPart.bf` do servidor: (18h + minutos do dia de lá x 6) mod 24h.
const doServidor = (agora, fuso) => { const m = Math.floor(agora / 60000) + fuso * 60; return (1080 + ((m % 1440) + 1440) % 1440 * 6) % 1440; };

test('a conta bate com a do servidor em qualquer fuso, depois de um aviso dele', () => {
  const base = Date.UTC(2026, 11, 26, 15, 7);
  for (const fuso of [-5, -3, 0, 1, 2, 3]) {
    const g = guarda(); aprender(doServidor(base, fuso), base, g);
    for (const min of [0, 13, 61, 240, 1440, 5000]) {
      const t = base + min * 60000;
      assert.ok(Math.abs(horaDoJogo(t, lerDesvio(g)) - doServidor(t, fuso) / 60) < .02, `fuso ${fuso}, ${min} min`);
    }
  }
});
test('sem aviso vale um servidor em Brasília', () => {
  const t = Date.UTC(2026, 11, 26, 3, 0);
  assert.equal(horaDoJogo(t, lerDesvio(guarda())), doServidor(t, -3) / 60);
});
test('aviso estragado e aparelho sem armazenamento não quebram', () => {
  const g = guarda(); aprender(NaN, 0, g); assert.equal(g.getItem('brpc.horaDoServidor'), null);
  aprender(10, 0, null); assert.equal(lerDesvio(null), 0);
});
test('cada hora tem o seu período, e as trocas são contínuas', () => {
  const nomes = [[0, 'noite'], [4.9, 'noite'], [7, 'dia'], [12, 'dia'], [20, 'tarde'], [21.9, 'tarde'], [23.99, 'noite']];
  for (const [h, n] of nomes) assert.equal(principal(periodo(h)), n, String(h));
  const forca = (h, n) => { const p = periodo(h); return p.para === n ? p.quanto : p.de === n ? 1 - p.quanto : 0; };
  for (let h = 0; h < 24; h += .05) for (const n of ['dia', 'tarde', 'noite']) assert.ok(Math.abs(forca(h, n) - forca((h + .05) % 24, n)) < .06, `${n} às ${h}`);
});

function mundo(arquivos) {
  const cofre = new Map(), pedidos = [], url = p => (typeof p === 'string' ? p : p.url);
  globalThis.caches = { open: async () => ({ match: async u => cofre.get(u)?.clone(), put: async (u, r) => { cofre.set(u, r); }, keys: async () => [...cofre.keys()].map(u => ({ url: u })), delete: async p => cofre.delete(url(p)) }) };
  globalThis.fetch = async u => { pedidos.push(u.split('/').at(-1)); const a = arquivos[u.split('/').at(-1)]; if (a === undefined) throw new TypeError('sem rede'); return new Response(a); };
  return { cofre, pedidos };
}
const BASE = 'https://x.test/e/';
test('na segunda visita só a lista é pedida; arquivo novo desce e o velho sai do aparelho', async () => {
  const site = { 'cenas.json': '{"v":1}', 'a.1.webp': 'velha', 'b.1.webp': 'fica' }, { cofre, pedidos } = mundo(site);
  let d = await abrirGuardado(BASE); await d.lista(); await Promise.all([d.arquivo('a.1.webp'), d.arquivo('a.1.webp'), d.arquivo('b.1.webp')]);
  assert.deepEqual(pedidos.splice(0), ['cenas.json', 'a.1.webp', 'b.1.webp']);
  d = await abrirGuardado(BASE); await d.lista(); assert.equal(await (await d.arquivo('a.1.webp')).text(), 'velha');
  assert.deepEqual(pedidos.splice(0), ['cenas.json']);
  Object.assign(site, { 'cenas.json': '{"v":2}', 'a.2.webp': 'nova' });
  d = await abrirGuardado(BASE); assert.equal((await d.lista()).v, 2); await d.arquivo('a.2.webp'); await d.arquivo('b.1.webp'); await d.limpar(['a.2.webp', 'b.1.webp']);
  assert.deepEqual(pedidos.splice(0), ['cenas.json', 'a.2.webp']);
  assert.deepEqual([...cofre.keys()].map(u => u.split('/').at(-1)).sort(), ['a.2.webp', 'b.1.webp', 'cenas.json']);
});
test('sem rede vale o que está no aparelho; sem os dois, o erro aparece', async () => {
  const site = { 'cenas.json': '{"v":1}' }; mundo(site);
  await (await abrirGuardado(BASE)).lista(); delete site['cenas.json'];
  assert.equal((await (await abrirGuardado(BASE)).lista()).v, 1);
  mundo({}); await assert.rejects((await abrirGuardado(BASE)).lista());
});
