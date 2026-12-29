// Texto na tela: cores e sombra do CSS do cliente anterior, na camada de cima (lá é DOM por cima do jogo).
@group(1) @binding(0) var atlas: texture_2d<f32>;
@group(1) @binding(1) var amostra: sampler;

struct Saida {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) cor: vec4f,
}

@vertex
fn vs(
  @builtin(vertex_index) v: u32,
  @location(0) caixa: vec4f, @location(1) recorte: vec4f, @location(2) cor: vec4f,
) -> Saida {
  var cantos = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
                               vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  let c = cantos[v];
  // Z invertido: 1 passa na frente de tudo.
  return Saida(vec4f(caixa.xy + c * caixa.zw, 1.0, 1.0), recorte.xy + c * recorte.zw, cor);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let t = textureSample(atlas, amostra, e.uv).rg;
  let letra = t.r * e.cor.a;
  let sombra = t.g * e.cor.a;
  // `e.cor` já está em valores de tela, e o alvo mistura neles.
  return vec4f(e.cor.rgb * letra, letra + sombra * (1.0 - letra));
}
