// Hexágonos sorteados, para a textura não mostrar o ladrilho: do piso e da água.

fn sorteio(q: vec2i) -> vec2f {
  var h = vec2u(bitcast<u32>(q.x), bitcast<u32>(q.y)) * vec2u(1597334673u, 3812015801u);
  let k = (h.x ^ h.y) * 1597334673u;
  h = vec2u(k, k * 3812015801u);
  return vec2f(h >> vec2u(8u)) / 16777216.0;
}

fn brilho(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

struct Hexagonos {
  celula: array<vec2i, 3>,
  peso: vec3f,   // soma perto de 1; 0 = não precisa ler
}

fn hexagonos(uv: vec2f) -> Hexagonos {
  let s = uv * 2.0;
  let q = vec2f(s.x - s.y * 0.57735027, s.y * 1.15470054);
  let i = vec2i(floor(q));
  let f = fract(q);
  let resto = 1.0 - f.x - f.y;
  var cel: array<vec2i, 3>;
  var w: vec3f;
  if (resto > 0.0) {
    cel = array(i, i + vec2i(0, 1), i + vec2i(1, 0));
    w = vec3f(resto, f.y, f.x);
  } else {
    cel = array(i + vec2i(1, 1), i + vec2i(1, 0), i + vec2i(0, 1));
    w = vec3f(-resto, 1.0 - f.y, 1.0 - f.x);
  }
  w = w * w * w * w;
  w /= w.x + w.y + w.z;
  w = max(w - 0.03, vec3f(0.0));
  return Hexagonos(cel, w);
}
