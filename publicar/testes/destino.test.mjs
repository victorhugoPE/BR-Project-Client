import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { instalar, manter, noAr, voltar } from '../destino.mjs';
import { ler } from '../ler-pilha.mjs';
import { montar } from '../montar.mjs';
import { lerArgumentos, preparar, principal } from '../publicar.mjs';
import { comandos, validar } from '../remoto.mjs';

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'publicar-'));
after(() => fs.rmSync(raiz, { recursive: true, force: true }));
let n = 0;
const nova = nome => path.join(raiz, `${nome}-${n += 1}`);

function versao(marca) {
  const de = nova('web');
  fs.mkdirSync(de);
  fs.writeFileSync(path.join(de, 'index.html'), '<html><head></head><body><script type="module" src="./pagina.js"></script></body></html>');
  fs.writeFileSync(path.join(de, 'pagina.js'), `import './fixo.js';\nconsole.log('${marca}');`);
  fs.writeFileSync(path.join(de, 'fixo.js'), 'export const x = 1;');
  return montar({ de, saida: path.join(raiz, 'releases') });
}
const existe = (pasta, release) => JSON.parse(fs.readFileSync(path.join(release.dir, 'manifesto.json'))).arquivos
  .every(a => fs.existsSync(path.join(pasta, a.saida)));

test('publica, mantém a anterior, volta uma vez e a segunda exige o id', () => {
  const [a, b] = [versao('a'), versao('b')];
  const pasta = nova('destino');
  instalar(a.dir, pasta);
  instalar(b.dir, pasta);
  assert.deepEqual(noAr(pasta), { atual: b.versao, anterior: a.versao });
  assert.ok(existe(pasta, a) && existe(pasta, b));
  assert.equal(voltar(pasta).versao, a.versao);
  assert.equal(noAr(pasta).atual, a.versao);
  assert.throws(() => voltar(pasta), /diga o id/);
  assert.equal(voltar(pasta, b.versao).versao, b.versao);
});

test('interrompida no meio, quem joga não vê nada e a próxima tentativa completa', () => {
  const [a, b] = [versao('c'), versao('d')];
  const pasta = nova('destino');
  instalar(a.dir, pasta);
  const antes = fs.readFileSync(path.join(pasta, 'index.html'));
  assert.throws(() => instalar(b.dir, pasta, { aoCopiar: () => { throw new Error('caiu'); } }), /caiu/);
  assert.deepEqual(fs.readFileSync(path.join(pasta, 'index.html')), antes);
  assert.ok(existe(pasta, a));
  fs.writeFileSync(path.join(pasta, '.trava'), '999999');   // trava de um processo morto
  instalar(b.dir, pasta);
  assert.equal(noAr(pasta).atual, b.versao);
});

test('trava de processo vivo recusa', () => {
  const pasta = nova('destino');
  fs.mkdirSync(pasta);
  fs.writeFileSync(path.join(pasta, '.trava'), String(process.ppid));
  assert.throws(() => instalar(versao('e').dir, pasta), /em andamento/);
});

test('guarda as 5 últimas, as de menos de 48 h, a atual e a anterior', () => {
  const hora = 3600_000;
  const lista = Array.from({ length: 9 }, (_, i) => ({ versao: String(i), publicadoEm: (100 - i) * 24 * hora }));
  const ids = manter(lista, { atual: '7', anterior: '8' }, 101 * 24 * hora).map(v => v.versao);
  assert.deepEqual(ids, ['0', '1', '2', '3', '4', '7', '8']);
});

test('a limpeza apaga só o que nenhuma versão guardada usa', () => {
  const pasta = nova('destino');
  const todas = Array.from({ length: 8 }, (_, i) => versao(`v${i}`));
  todas.forEach((v, i) => instalar(v.dir, pasta, { agora: (i + 1) * 100 * 3600_000 }));
  assert.equal(existe(pasta, todas[0]), false);
  for (const v of todas.slice(-5)) assert.ok(existe(pasta, v));
});

test('barreira fechada não publica', () => {
  const pasta = nova('destino');
  const v = versao('f');
  assert.throws(() => preparar({ montarVersao: () => v, barreira: () => false }), /barreira fechada/);
  assert.throws(() => principal(['--local', pasta], { montarVersao: () => v, barreira: () => false }), /barreira fechada/);
  assert.equal(fs.existsSync(pasta), false);
});

test('destino: um só; o remoto não anda sem a flag nem sem o arquivo de configuração', () => {
  assert.throws(() => lerArgumentos([]), /destino/);
  assert.throws(() => lerArgumentos(['--local', 'x', '--remoto']), /destino/);
  let executou = 0;
  const executar = () => { executou += 1; };
  assert.throws(() => principal(['--remoto'], { configuracao: path.join(raiz, 'nao-ha.json'), executar }), /falta/);
  assert.equal(executou, 0);
});

test('comandos remotos levam só o público e recusam texto que um shell interpretaria', () => {
  const config = { host: 'u@maquina.invalid', pasta: 'C:/jogo/rs', temporaria: 'C:/tmp' };
  const lista = comandos(config, 'instalar', { release: '/x/0123456789abcdef', aqui: '/x/publicar' });
  const tudo = lista.map(([c, a]) => `${c} ${a.join(' ')}`).join('\n');
  assert.ok(tudo.includes('publico') && !tudo.includes('privado'));
  assert.throws(() => validar({ ...config, pasta: 'C:/a" & del *' }), /inválida/);
  assert.throws(() => validar({ ...config, host: '-oProxyCommand=x' }), /usuario@maquina/);
  assert.throws(() => comandos(config, 'voltar', { id: '1; rm', aqui: '/x' }), /id inválido/);
});

test('lê a pilha: nome da função do wasm e o nosso arquivo', () => {
  const v = versao('g');
  fs.writeFileSync(path.join(v.dir, 'privado', 'funcoes.json'), JSON.stringify({ 42: 'app::web::quadro' }));
  const manifesto = JSON.parse(fs.readFileSync(path.join(v.dir, 'manifesto.json')));
  const js = manifesto.arquivos.find(a => a.origem === 'pagina.js').saida;
  const pilha = `at http://x/rs/${js}:2:1\nat wasm://wasm/00ab:wasm-function[42]:0x1f`;
  const saida = ler(pilha, { releases: path.join(raiz, 'releases') });
  assert.match(saida, new RegExp(v.versao));
  assert.match(saida, /pagina\.js:2:1/);
  assert.match(saida, /app::web::quadro \[wasm-function\[42\]:0x1f\]/);
});

test('o arquivo do destino roda sozinho, como no remoto', () => {
  const pasta = nova('destino');
  const v = versao('h');
  const cli = new URL('../destino.mjs', import.meta.url).pathname;
  execFileSync(process.execPath, [cli, 'instalar', v.dir, pasta]);
  assert.match(execFileSync(process.execPath, [cli, 'listar', pasta]).toString(), new RegExp(`${v.versao}.*no ar`));
});

test('a idade para limpar conta de quando a versão foi substituída, não publicada', () => {
  const hora = 3600_000;
  const pasta = nova('destino');
  const todas = Array.from({ length: 8 }, (_, i) => versao(`w${i}`));
  // A primeira fica 100 dias no ar; depois saem 7 em poucas horas.
  instalar(todas[0].dir, pasta, { agora: hora });
  todas.slice(1).forEach((v, i) => instalar(v.dir, pasta, { agora: (2400 + i) * hora }));
  assert.ok(existe(pasta, todas[0]), 'quem abriu antes da troca ainda pede os arquivos');
  const outra = versao('w8');
  instalar(outra.dir, pasta, { agora: (2400 + 49) * hora });
  assert.equal(existe(pasta, todas[0]), false);
});

test('voltar também marca quando a versão saiu do ar', () => {
  const [a, b] = [versao('x0'), versao('x1')];
  const pasta = nova('destino');
  instalar(a.dir, pasta, { agora: 1 });
  instalar(b.dir, pasta, { agora: 2 });
  voltar(pasta, undefined, { agora: 3 });
  const meta = v => JSON.parse(fs.readFileSync(path.join(pasta, 'versoes', `${v.versao}.json`)));
  assert.equal(meta(b).substituidaEm, 3);
  assert.equal(meta(a).substituidaEm, undefined);
});

test('o scp vai sem aspas (OpenSSH 9 usa SFTP) e caminho com espaço é recusado', () => {
  const config = { host: 'u@maquina.invalid', pasta: 'C:/jogo/rs', temporaria: 'C:\\tmp' };
  const lista = comandos(config, 'instalar', { release: '/x/0123456789abcdef', aqui: '/x/publicar' });
  const alvos = lista.filter(([c]) => c === 'scp').map(([, a]) => a.at(-1));
  assert.deepEqual(alvos, ['u@maquina.invalid:C:/tmp/brpc-publicar/', 'u@maquina.invalid:C:/tmp/brpc-publicar/']);
  // Um pacote só, sem a pasta privado/, e aberto antes de instalar.
  const [, pacote] = lista.find(([c]) => c === 'tar');
  assert.deepEqual(pacote.slice(-2), ['publico', 'manifesto.json']);
  const la = lista.filter(([c]) => c === 'ssh').map(([, a]) => a.slice(3).join(' '));
  assert.ok(la.findIndex(c => c.startsWith('tar -xzf')) < la.findIndex(c => c.includes('instalar')));
  for (const nome of ['pasta', 'temporaria']) {
    assert.throws(() => validar({ ...config, [nome]: 'C:/meu jogo/rs' }), /inválida/);
  }
});

test('pasta errada: index.html de outro (sem versoes/) é recusado e nada é escrito', () => {
  const pasta = nova('raiz-');
  fs.mkdirSync(pasta);
  fs.writeFileSync(path.join(pasta, 'index.html'), '<html>jogo no ar</html>');
  assert.throws(() => instalar(versao('z0').dir, pasta), /não é uma pasta desta ferramenta/);
  assert.deepEqual(fs.readdirSync(pasta), ['index.html']);
  assert.equal(fs.readFileSync(path.join(pasta, 'index.html'), 'utf8'), '<html>jogo no ar</html>');
});

test('a fumaça testa o artefato montado que será enviado; reprovada, nada é publicado', () => {
  const pasta = nova('destino');
  const v = versao('fumaca');
  const vistos = [];
  const deps = { montarVersao: () => v, barreira: () => true };
  assert.throws(() => principal(['--local', pasta], { ...deps, fumaca: dir => { vistos.push(dir); return false; } }), /fumaça reprovou/);
  assert.equal(fs.existsSync(pasta), false);
  principal(['--local', pasta], { ...deps, fumaca: dir => { vistos.push(dir); return true; } });
  assert.deepEqual(vistos, [v.dir, v.dir]);
});

test('reconhece a versão no ar mesmo com outro prefixo na página', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'raiz-'));
  after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  fs.writeFileSync(path.join(pasta, 'index.html'), '<meta name="antigo-versao" content="0123456789abcdef">\n<meta name="antigo-anterior" content="">');
  assert.equal(noAr(pasta).atual, '0123456789abcdef');
});
