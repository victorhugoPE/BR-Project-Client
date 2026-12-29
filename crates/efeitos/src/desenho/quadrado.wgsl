@vertex
fn vs(
  @builtin(vertex_index) v: u32,
  @location(0) centro: vec3f, @location(1) camada: u32,
  @location(2) direita: vec3f, @location(3) passagem: f32,
  @location(4) cima: vec3f, @location(5) estilo: u32,
  @location(6) celula: vec4f, @location(7) proxima: vec2f, @location(8) cor: vec4f,
) -> Saida {
  var cantos = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
                               vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  let c = cantos[v];
  let p = centro + direita * (c.x * 2.0 - 1.0) + cima * (c.y * 2.0 - 1.0);
  return Saida(camera.vista_projecao * vec4f(p, 1.0), celula.xy + c * celula.zw,
               proxima + c * celula.zw, camada, estilo, cor, passagem);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  var tex = textureSample(mapas, amostra, e.uv, e.camada);
  let outra = textureSample(mapas, amostra, e.uv2, e.camada);
  tex = mix(tex, outra, e.passagem);
  return tingir(tex, e.cor, e.estilo);
}
