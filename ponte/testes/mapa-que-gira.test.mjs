// O minimapa gira com a câmera: para cima é para onde ela olha; as marcas acompanham.
import test from 'node:test';
import assert from 'node:assert/strict';
import { alcanceGirado, apareceGirado, girado, maisCurto, norte, seguirCamera } from '../src/mapa-que-gira.js';

const perto = (a, b, m = '') => assert.ok(Math.abs(a - b) < 1e-9, `${m} ${a} ${b}`), C = { x: 1000, y: 2000 };
const olhando = yaw => ({ giro: maisCurto(-yaw) });

test('o que está à frente da câmera fica em cima, seja qual for o lado', () => {
  for (const yaw of [0, 0.7, Math.PI / 2, 2.5, -2.1, Math.PI]) {
    const p = girado({ x: C.x + Math.sin(yaw) * 100, y: C.y - Math.cos(yaw) * 100 }, C, olhando(yaw));
    perto(p.x, C.x, `x ${yaw}`); perto(p.y, C.y - 100, `y ${yaw}`);
  }
});

test('olhando para o leste, o norte fica à esquerda e o sul à direita', () => {
  const n = norte(50, olhando(Math.PI / 2)); perto(n.x, -50); assert.ok(Math.abs(n.y) < 1e-9);
  const sul = girado({ x: C.x, y: C.y + 10 }, C, olhando(Math.PI / 2)); perto(sul.x, C.x + 10);
});

test('segue a câmera pelo caminho mais curto e para quando chega', () => {
  const m = { giro: maisCurto(-3.1), virou: false }; let andou = 0;
  for (let i = 0; i < 90; i++) { const antes = m.giro; seguirCamera(-3.1, 1 / 60, m); andou += Math.abs(maisCurto(m.giro - antes)); }
  assert.ok(andou < 0.1, `deu a volta: ${andou}`); assert.equal(m.virou, false);
  seguirCamera(NaN, 1 / 60, m); assert.ok(Number.isFinite(m.giro));
});

test('o giro arranca devagar, não passa do ponto e dá o mesmo em 30 ou 120 quadros por segundo', () => {
  const correr = fps => { const m = { giro: 0, ritmo: 0 }, v = []; for (let i = 0; i < fps * 1.5; i++) { seguirCamera(-1, 1 / fps, m); v.push(m.giro); } return v; };
  const v = correr(60);
  assert.ok(v[0] < 0.01, `pulou ${v[0]} no primeiro quadro`); assert.ok(v.every((x, i) => !i || x >= v[i - 1] - 1e-9) && Math.max(...v) <= 1 + 1e-9);
  assert.ok(v[29] > 0.8 && v[89] > 0.99, `lento: ${v[29]} ${v[89]}`);
  const [a, b] = [correr(30)[14], correr(120)[59]]; assert.ok(Math.abs(a - b) < 1e-6, `${a} ${b}`);
});

test('a vista girada fica coberta e nunca pede mais quadrantes do que cabem na memória', () => {
  const lado = 32768, m = { giro: Math.PI / 4 }; perto(alcanceGirado(100, m), 100 * Math.SQRT2);
  for (const [raio, cabem] of [[8192, 4], [14336, 8]]) for (let k = 0; k < 40; k++) {
    const g = { giro: k * 0.17 }, c = { x: (k * 0.137 % 1) * lado, y: (k * 0.311 % 1) * lado }, a = alcanceGirado(raio, g); let n = 0;
    for (let x = Math.floor((c.x - a) / lado); x <= Math.floor((c.x + a) / lado); x++) for (let y = Math.floor((c.y - a) / lado); y <= Math.floor((c.y + a) / lado); y++)
      if (apareceGirado({ x0: x * lado, y0: y * lado, x1: (x + 1) * lado, y1: (y + 1) * lado }, c, raio, g)) n++;
    assert.ok(n >= 1 && n <= cabem, `${n} quadrantes com raio ${raio}`);
  }
});
