import test from 'node:test';
import assert from 'node:assert/strict';
import { classificar, criarNivel, CHAVE } from '../src/nivel.js';

const g34 = { modelo: 'moto g34 5G', fabricante: 'qualcomm', arquitetura: 'adreno-6xx', memoria: 4, nucleos: 8 };
const forte = { modelo: 'SM-S931B', fabricante: 'qualcomm', arquitetura: 'adreno-8xx', memoria: 8, nucleos: 8 };
const guarda = (inicial = {}) => {
  const m = new Map(Object.entries(inicial));
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};
const criar = (sinais, { g = guarda(), sim = true, endereco = '' } = {}) => {
  const mandados = [], perguntas = [];
  const n = criarNivel({ sinais, guarda: g, endereco, aplicar: v => mandados.push(v), confirmar: async p => { perguntas.push(p); return sim; } });
  return { n, mandados, perguntas, g };
};

test('o g34 e os equivalentes abrem em Lite; os fortes, em Avançado; o resto, em Médio', () => {
  assert.equal(classificar(g34), 'lite');
  assert.equal(classificar({ ...g34, memoria: 8 }), 'lite', 'o g34 de 8 GB tem a mesma placa');
  assert.equal(classificar({ modelo: 'SM-A155M', arquitetura: 'valhall', memoria: 8, nucleos: 8 }), 'lite');
  assert.equal(classificar({ modelo: 'desconhecido', arquitetura: 'adreno-6xx', memoria: 4, nucleos: 8 }), 'lite');
  assert.equal(classificar({ modelo: 'SM-A556E', arquitetura: 'adreno-6xx', memoria: 8, nucleos: 8 }), 'medio');
  assert.equal(classificar(forte), 'avancado');
  assert.equal(classificar({ iphone: true, fabricante: 'apple', nucleos: 6 }), 'medio', 'o iPhone não diz o modelo: a medida é que sobe');
  assert.equal(classificar({}), 'medio');
});

test('no computador: placa integrada antiga em Lite, integrada nova em Médio, o resto como sempre foi', () => {
  const pc = (fabricante, arquitetura, memoria = 8) => classificar({ computador: true, fabricante, arquitetura, memoria });
  assert.equal(pc('intel', 'gen-9'), 'lite');
  assert.equal(pc('intel', 'gen-12lp'), 'medio');
  assert.equal(pc('amd', 'gcn-5'), 'medio');
  assert.equal(pc('nvidia', 'kepler'), 'medio');
  assert.equal(pc('nvidia', 'ampere', 4), 'lite', 'pouca memória');
  for (const [f, a] of [['nvidia', 'ampere'], ['amd', 'rdna-3'], ['apple', 'metal-3'], ['intel', 'xe-2hpg'], ['', '']]) assert.equal(pc(f, a), 'avancado', `${f} ${a}`);
});

test('computador que não aguenta desce sozinho', () => {
  const { n } = criar({ computador: true });
  assert.equal(n.atual, 'avancado');
  jogar(n, 40, { fps: 24, gpu: null });
  assert.equal(n.atual, 'medio');
});

test('automático de fábrica; no g34 já manda Lite', () => {
  const { n, mandados } = criar(g34);
  assert.equal(n.escolha, 'auto');
  assert.equal(n.atual, 'lite');
  assert.deepEqual(mandados, ['lite']);
});

test('subir acima do aparelho avisa, e o jogador pode continuar assim mesmo', async () => {
  const { n, mandados, perguntas, g } = criar(g34);
  assert.equal(await n.escolher('avancado'), true);
  assert.equal(perguntas.length, 1);
  assert.match(perguntas[0].text, /mais lento/);
  assert.equal(n.atual, 'avancado');
  assert.deepEqual(mandados, ['lite', 'avancado']);
  assert.equal(g.getItem(CHAVE), 'avancado');
});

test('quem desiste do aviso fica como estava', async () => {
  const { n, mandados, g } = criar(g34, { sim: false });
  assert.equal(await n.escolher('medio'), false);
  assert.deepEqual([n.escolha, n.atual, mandados.length, g.getItem(CHAVE)], ['auto', 'lite', 1, null]);
});

test('descer num celular forte é livre e sem aviso', async () => {
  const { n, perguntas } = criar(forte);
  assert.equal(await n.escolher('medio'), true);
  assert.equal(n.atual, 'medio');
  assert.equal(perguntas.length, 0);
});

test('a escolha fica neste aparelho e volta ao abrir', () => {
  const { n } = criar(g34, { g: guarda({ [CHAVE]: 'medio' }) });
  assert.deepEqual([n.escolha, n.atual], ['medio', 'medio']);
  assert.equal(criar(g34, { g: guarda({ [CHAVE]: 'lixo' }) }).n.escolha, 'auto');
});

const jogar = (n, segundos, quadro) => { for (let i = 0; i < segundos * 2; i++) n.medida({ ms: 500, ...quadro }); };

test('no automático a medida corrige: desce quem não aguenta, sobe quem sobra', () => {
  const a = criar({ iphone: true, fabricante: 'apple' });
  jogar(a.n, 40, { fps: 60, gpu: null });
  assert.equal(a.n.atual, 'avancado');
  const b = criar({ modelo: 'x', arquitetura: 'valhall', memoria: 8, nucleos: 8 });
  jogar(b.n, 40, { fps: 27, gpu: 30 });
  assert.equal(b.n.atual, 'lite');
  assert.equal(criar({ modelo: 'x', arquitetura: 'valhall', memoria: 8, nucleos: 8 }, { g: b.g }).n.atual, 'lite', 'lembra na próxima vez');
});

test('a medida não mexe na escolha do jogador nem fica indo e voltando', async () => {
  const { n } = criar(forte);
  await n.escolher('avancado');
  jogar(n, 60, { fps: 20, gpu: 45 });
  assert.equal(n.atual, 'avancado');
  const c = criar(forte);
  jogar(c.n, 40, { fps: 25, gpu: 38 });
  assert.equal(c.n.atual, 'medio');
  jogar(c.n, 120, { fps: 60, gpu: 5 });
  assert.equal(c.n.atual, 'medio', 'quem já desceu não sobe sozinho');
});

test('uma travada curta não muda o nível', () => {
  const { n } = criar(forte);
  jogar(n, 5, { fps: 12, gpu: 80 });
  jogar(n, 20, { fps: 60, gpu: 14 });
  assert.equal(n.atual, 'avancado');
});

test('o endereço manda no teste e não fica guardado', () => {
  const { n, g } = criar(forte, { endereco: '?nivel=lite' });
  assert.equal(n.atual, 'lite');
  assert.equal(g.getItem(CHAVE), null);
});
