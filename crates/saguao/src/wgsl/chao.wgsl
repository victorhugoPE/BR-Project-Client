// O que o personagem deixa no piso da paisagem: comum a `sombra.wgsl` e `contato.wgsl`. A mistura é pelo máximo, para
// onde duas partes se cobrem não escurecer em dobro.
struct Cena {
  modelo: mat4x4f,
  ambiente: vec4f,
  ceu: vec4f,
  solo: vec4f,
  direcao: array<vec4f, 3>,
  cor: array<vec4f, 3>,
  peito: vec4f,
  peito_cor: vec4f,
  placa: vec4f,
}
@group(1) @binding(0) var<uniform> cena: Cena;

struct Saida { @builtin(position) posicao: vec4f, @location(0) alfa: f32, @location(1) disco: vec2f }
const PISO = 0.0015;

fn de_srgb(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let r = 1.0 - clamp(dot(e.disco, e.disco), 0.0, 1.0);
  let alfa = e.alfa * r * r;
  let c = mix(vec3f(0.10, 0.062, 0.034), vec3f(0.028, 0.036, 0.062), cena.solo.w) * alfa;   // marrom do piso à sombra, não preto
  return vec4f(select(de_srgb(c), c, SAIDA_SRGB), alfa);
}
