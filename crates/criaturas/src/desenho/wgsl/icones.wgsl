struct Tela { largura: f32, altura: f32, atlas_largura: f32, atlas_altura: f32 }
@group(1) @binding(0) var<uniform> tela: Tela;
@group(1) @binding(1) var imagem: texture_2d<f32>;
@group(1) @binding(2) var amostrador: sampler;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) texel: vec2f,
}

@vertex
fn vs(
  @builtin(vertex_index) i: u32,
  @location(0) retangulo: vec4f,
  @location(1) recorte: vec4f,
) -> Saida {
  var cantos = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
    vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  let c = cantos[i];
  let p = retangulo.xy + c * retangulo.zw;
  var s: Saida;
  s.posicao = vec4f(p.x / tela.largura * 2.0 - 1.0, 1.0 - p.y / tela.altura * 2.0, 1.0, 1.0);
  s.texel = recorte.xy + c * recorte.zw;
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let t = textureSample(imagem, amostrador, e.texel / vec2f(textureDimensions(imagem)));
  return vec4f(na_saida(t.rgb), t.a);
}
