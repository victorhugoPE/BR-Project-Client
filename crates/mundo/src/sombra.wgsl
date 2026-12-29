// Prédios e objetos parados, só com profundidade, da vista da luz (grupo 0).
@group(0) @binding(0) var<uniform> vista_da_luz: mat4x4f;
@group(1) @binding(0) var difusas: texture_2d_array<f32>;
@group(1) @binding(1) var repetir: sampler;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) camada: u32,
  @location(2) @interpolate(flat) corte: f32,
}

@vertex
fn vs_predio(@location(0) p: vec3f, @location(1) uv: vec2f, @location(3) dados: vec4u) -> Saida {
  return Saida(vista_da_luz * vec4f(p, 1.0), uv, dados.x, f32(dados.z) / 1000.0);
}

// Sem o vento: o mapa é guardado.
@vertex
fn vs_objeto(@location(0) pos: vec3f, @location(2) uv: vec2f, @location(3) camada: vec2u,
             @location(4) c0: vec3f, @location(5) c1: vec3f, @location(6) c2: vec3f,
             @location(7) c3: vec3f) -> Saida {
  let p = mat3x3f(c0, c1, c2) * pos + c3;
  return Saida(vista_da_luz * vec4f(p, 1.0), uv, camada.x, f32(camada.y) / 1000.0);
}

// O furo da textura deixa a luz passar.
@fragment
fn fs_recorte(e: Saida) {
  if (textureSample(difusas, repetir, e.uv, e.camada).a < e.corte) { discard; }
}

// A folha não afina no mapa: o mesmo reforço nos níveis menores do desenho.
@fragment
fn fs_folha(e: Saida) {
  let tam = vec2f(textureDimensions(difusas));
  let dx = dpdx(e.uv * tam);
  let dy = dpdy(e.uv * tam);
  let nivel = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  if (textureSample(difusas, repetir, e.uv, e.camada).a * (1.0 + nivel * 0.25) < 0.5) { discard; }
}
