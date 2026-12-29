@group(1) @binding(0) var textura: texture_2d<f32>;
@group(1) @binding(1) var amostrador: sampler;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@location(0) p: vec3f, @location(1) uv: vec2f) -> Saida {
  return Saida(camera.vista_projecao * vec4f(p, 1.0), uv);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let cor = textureSample(textura, amostrador, e.uv);
  if (cor.a < 0.5) {
    discard;
  }
  return vec4f(acabamento(cor.rgb), cor.a);
}
