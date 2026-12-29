// Todos os nomes num desenho só: um retângulo por letra, em pixels da tela.
struct Tela { largura: f32, altura: f32, atlas_largura: f32, atlas_altura: f32 }
@group(1) @binding(0) var<uniform> tela: Tela;
@group(1) @binding(1) var atlas: texture_2d<f32>;
@group(1) @binding(2) var amostrador: sampler;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
  @location(1) cor: vec4f,
  @location(2) @interpolate(flat) contorno: u32,
}

@vertex
fn vs(
  @builtin(vertex_index) i: u32,
  @location(0) retangulo: vec4f,
  @location(1) recorte: vec4f,
  @location(2) cor: vec4f,
  @location(3) contorno: u32,
) -> Saida {
  var cantos = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
    vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  let c = cantos[i];
  let p = retangulo.xy + c * retangulo.zw;
  var s: Saida;
  // z = 1 é o plano de perto em Z invertido: o nome fica sempre por cima.
  s.posicao = vec4f(p.x / tela.largura * 2.0 - 1.0, 1.0 - p.y / tela.altura * 2.0, 1.0, 1.0);
  s.uv = (recorte.xy + c * recorte.zw) / vec2f(tela.atlas_largura, tela.atlas_altura);
  s.cor = cor;
  s.contorno = contorno;
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let t = textureSample(atlas, amostrador, e.uv);
  // O alvo mistura em valores de tela, como o CSS: a cobertura do canvas vale direto.
  if e.contorno == 1u { return vec4f(0.0, 0.0, 0.0, t.g); }
  return vec4f(na_saida(e.cor.rgb), t.r * e.cor.a);
}
