import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarVigia, decidir, idNaPagina, proximoIntervalo, INTERVALO_MINIMO, INTERVALO_MAXIMO } from '../pagina/versao.js';

const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const pagina = id => `<head><meta name="brpc-versao" content="${id}"><meta name="brpc-anterior" content=""></head>`;

test('lê o id da página e ignora o que não é uma', () => {
  assert.equal(idNaPagina(pagina(A)), A);
  assert.equal(idNaPagina('<html>404</html>'), null);
  assert.equal(idNaPagina(pagina('')), null);
});

test('intervalo dobra até o teto e volta quando muda', () => {
  assert.equal(proximoIntervalo(INTERVALO_MINIMO), INTERVALO_MINIMO * 2);
  assert.equal(proximoIntervalo(INTERVALO_MAXIMO), INTERVALO_MAXIMO);
  assert.equal(proximoIntervalo(INTERVALO_MAXIMO, true), INTERVALO_MINIMO);
});

test('avisa, some ao voltar e desiste depois de duas recargas sem efeito', () => {
  const agora = 1_000_000;
  assert.equal(decidir({ atual: A, publicada: A, agora }), 'nada');
  assert.equal(decidir({ atual: A, publicada: null, agora }), 'nada');
  assert.equal(decidir({ atual: A, publicada: B, agora }), 'avisar');
  const tentativa = n => ({ alvo: B, vezes: n, quando: agora - 1000 });
  assert.equal(decidir({ atual: A, publicada: B, tentativa: tentativa(1), agora }), 'avisar');
  assert.equal(decidir({ atual: A, publicada: B, tentativa: tentativa(2), agora }), 'desistir');
  assert.equal(decidir({ atual: A, publicada: B, tentativa: tentativa(2), agora: agora + 3600_000 }), 'avisar');
});

function montagem({ respostas, guardado = new Map() }) {
  const eventos = [];
  const temporizadores = [];
  const doc = { visibilityState: 'visible', addEventListener: (_, f) => { doc.visivel = f; } };
  let relogio = 1_000_000;
  const vigia = criarVigia({
    atual: A,
    doc,
    agora: () => relogio,
    buscar: async () => {
      const r = respostas.shift();
      if (r instanceof Error) throw r;
      return { ok: true, text: async () => pagina(r) };
    },
    agendar: (f, ms) => temporizadores.push({ f, ms }) - 1,
    cancelar: () => {},
    armazem: { getItem: k => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v), removeItem: k => guardado.delete(k) },
    mostrar: clicar => { eventos.push('aviso'); eventos.clicar = clicar; return () => eventos.push('sumiu'); },
    recarregar: () => eventos.push('recarregou'),
  });
  return { vigia, eventos, temporizadores, doc, guardado, passar: ms => { relogio += ms; } };
}

test('só recarrega no clique, e avisa uma vez só', async () => {
  const m = montagem({ respostas: [B, B] });
  await m.vigia.conferir();
  await m.vigia.conferir();
  assert.deepEqual([...m.eventos], ['aviso']);
  await m.eventos.clicar();
  assert.deepEqual([...m.eventos], ['aviso', 'recarregou']);
});

test('volta da versão anterior tira o aviso; falha de rede não muda nada e espaça', async () => {
  const m = montagem({ respostas: [B, new Error('sem rede'), A] });
  m.vigia.iniciar();
  await m.vigia.conferir();
  await m.vigia.conferir();
  assert.deepEqual([...m.eventos], ['aviso']);
  await m.vigia.conferir();
  assert.deepEqual([...m.eventos], ['aviso', 'sumiu']);
  assert.ok(m.temporizadores.at(-1).ms >= INTERVALO_MINIMO);
});

test('aba que volta a ficar visível confere, sem repetir em menos de 30 s', async () => {
  const m = montagem({ respostas: [A, B] });
  m.vigia.iniciar();
  await m.vigia.conferir();
  m.doc.visivel();
  await new Promise(r => setImmediate(r));
  assert.deepEqual([...m.eventos], []);
  m.passar(31_000);
  m.doc.visivel();
  await new Promise(r => setImmediate(r));
  assert.deepEqual([...m.eventos], ['aviso']);
});

test('não entra em laço: depois de duas recargas que voltam na versão velha, para de oferecer', async () => {
  const guardado = new Map();
  for (let i = 0; i < 2; i += 1) {
    const m = montagem({ respostas: [B], guardado });
    await m.vigia.conferir();
    await m.eventos.clicar();
  }
  const m = montagem({ respostas: [B], guardado });
  await m.vigia.conferir();
  assert.deepEqual([...m.eventos], []);
});
