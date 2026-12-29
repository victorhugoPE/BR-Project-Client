struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) cor: vec3f,
}

@vertex
fn vs(
  @location(0) p: vec3f,
  @location(1) normal: vec3f,
  @location(2) base: vec3f,
  @location(3) altura: f32,
  @location(4) cor: vec4f,
) -> Saida {
  let mundo = base + p * vec3f(0.8, altura, 0.8);
  // Luz parada: conta por vértice, nada por pixel.
  let sol = max(dot(normal, normalize(vec3f(0.4, 0.8, 0.3))), 0.0);
  return Saida(camera.vista_projecao * vec4f(mundo, 1.0), acabamento(cor.rgb * (0.25 + 1.1 * sol)));
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  return vec4f(e.cor, 1.0);
}
