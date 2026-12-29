struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) mundo: vec2f,
}

@vertex
fn vs(@location(0) p: vec3f) -> Saida {
  return Saida(camera.vista_projecao * vec4f(p, 1.0), p.xz);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  // Linha de 1 m com borda suavizada pela largura do pixel no chão.
  let largura = fwidth(e.mundo);
  let d = abs(fract(e.mundo - 0.5) - 0.5) / max(largura, vec2f(1e-5));
  let linha = 1.0 - clamp(min(d.x, d.y), 0.0, 1.0);
  let cor = mix(vec3f(0.06, 0.08, 0.06), vec3f(0.35, 0.4, 0.35), linha);
  return vec4f(acabamento(cor), 1.0);
}
