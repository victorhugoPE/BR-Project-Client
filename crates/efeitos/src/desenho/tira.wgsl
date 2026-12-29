// As setas do anel do alvo, de outro tamanho: outro vetor de texturas.
@group(2) @binding(0) var mapas2: texture_2d_array<f32>;

@vertex
fn vs(
  @location(0) p: vec3f, @location(1) camada: u32, @location(2) uv: vec2f,
  @location(3) estilo: u32, @location(4) cor: vec4f,
) -> Saida {
  return Saida(camera.vista_projecao * vec4f(p, 1.0), uv, uv, camada, estilo, cor, 0.0);
}

// Anel do alvo (`target-ring.js`): 0xffcc33 em linear, anel e setas somados antes de codificar.
const DOURADO = vec3f(1.0, 0.603827, 0.0331048);

fn brilho(c: vec3f, uv: vec2f) -> f32 {
  if any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) { return 0.0; }
  return max(c.r, max(c.g, c.b));
}

fn girar_uv(p: vec2f, r: vec2f) -> vec2f {
  return vec2f(r.x * p.x - r.y * p.y, r.y * p.x + r.x * p.y);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  // As derivadas vêm antes do desvio: a segunda textura do anel é lida dentro dele.
  let dx = dpdx(e.uv);
  let dy = dpdy(e.uv);
  let tex = textureSample(mapas, amostra, e.uv, e.camada);
  if e.estilo != 8u {
    return tingir(tex, e.cor, e.estilo);
  }
  // `cor`: cosseno e seno do giro das setas sobre o do anel, camada delas, opacidade.
  let q = e.uv - 0.5;
  let r = e.cor.xy;
  let uv2 = girar_uv(q, r) + 0.5;
  let t2 = textureSampleGrad(mapas2, amostra, uv2, i32(round(e.cor.z)), girar_uv(dx, r), girar_uv(dy, r));
  let lum = brilho(tex.rgb, e.uv) + brilho(t2.rgb, uv2);
  let borda = 1.0 - smoothstep(0.47, 0.5, length(q));
  return vec4f(saida(DOURADO * min(lum, 1.0) * borda * e.cor.a), 1.0);
}
