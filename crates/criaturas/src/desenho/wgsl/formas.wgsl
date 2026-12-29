struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) cor: vec4f,
}

@vertex
fn vs(
  @location(0) pos: vec3f,
  @location(1) lado: vec2f,
  @location(2) cor: vec4f,
  @location(3) topo: u32,
) -> Saida {
  let frente = normalize(pos - camera.olho);
  let direita = normalize(cross(frente, vec3f(0.0, 1.0, 0.0)));
  let cima = cross(direita, frente);
  var s: Saida;
  // A câmera espelha a imagem: a direita da tela é o avesso da do mundo.
  s.posicao = camera.vista_projecao * vec4f(pos - direita * lado.x + cima * lado.y, 1.0);
  // z = w é o plano de perto em Z invertido.
  if topo == 1u { s.posicao.z = s.posicao.w; }
  s.cor = cor;
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  return vec4f(na_saida(e.cor.rgb), e.cor.a);
}
