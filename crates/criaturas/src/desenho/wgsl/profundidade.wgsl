// Os corpos só com profundidade, da vista de uma luz. Mesma pele de `ser.wgsl`.
struct Osso { l0: vec4f, l1: vec4f, l2: vec4f }
@group(0) @binding(0) var<uniform> vista_da_luz: mat4x4f;
@group(1) @binding(1) var<storage, read> ossos: array<Osso>;
@group(1) @binding(2) var amostrador: sampler;

struct Material { cor: vec4f, corte: f32, soma: f32, translucido: f32, fosco: f32, emissivo: vec4f }
@group(2) @binding(0) var mapa: texture_2d<f32>;
@group(2) @binding(1) var<uniform> material: Material;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(
  @location(0) posicao: vec3f,
  @location(2) uv: vec2f,
  @location(3) indices: vec4u,
  @location(4) pesos: vec4f,
  @location(5) i0: vec4f,
  @location(6) i1: vec4f,
  @location(7) i2: vec4f,
  @location(9) base: u32,
) -> Saida {
  var a = vec4f(0.0);
  var b = vec4f(0.0);
  var c = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let p = pesos[i];
    if p == 0.0 { continue; }
    var o = ossos[0];
    if base != 0u { o = ossos[base + indices[i]]; }
    a += o.l0 * p;
    b += o.l1 * p;
    c += o.l2 * p;
  }
  let v = vec4f(posicao, 1.0);
  let local = vec4f(dot(a, v), dot(b, v), dot(c, v), 1.0);
  var s: Saida;
  s.posicao = vista_da_luz * vec4f(dot(i0, local), dot(i1, local), dot(i2, local), 1.0);
  s.uv = uv;
  return s;
}

// Só o material de recorte precisa: o furo da textura não faz sombra.
@fragment
fn fs(e: Saida) {
  if textureSample(mapa, amostrador, e.uv).a * material.cor.a < material.corte { discard; }
}
