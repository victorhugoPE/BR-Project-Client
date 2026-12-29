struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) canto: vec2f,
  @location(1) cor: vec3f,
}

@vertex
fn vs(@builtin(vertex_index) i: u32, @location(0) pos: vec3f, @location(1) cor: vec3f,
      @location(2) tamanho: f32) -> Saida {
  var cantos = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
                              vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let canto = cantos[i];
  let dir = normalize(camera.olho - pos);
  let lado = normalize(cross(vec3f(0.0, 1.0, 0.0), dir));
  let cima = cross(dir, lado);
  var s: Saida;
  // O `size` de 0,7 m do `Points` do three ignora a abertura da lente.
  let lente = length(vec3f(camera.vista_projecao[0][1], camera.vista_projecao[1][1],
                           camera.vista_projecao[2][1]));
  s.posicao = camera.vista_projecao * vec4f(pos + (lado * canto.x + cima * canto.y) * (tamanho / lente), 1.0);
  s.canto = canto;
  s.cor = cor;
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  // Miolo quase branco e um véu que some aos poucos, sem borda: disco cheio parecia uma bola.
  let r2 = dot(e.canto, e.canto);
  if (r2 >= 1.0) { discard; }
  let miolo = exp(-r2 * 70.0);
  let veu = 0.34 * exp(-r2 * 9.0) + 0.10 * (1.0 - r2);
  return vec4f(na_saida(mix(e.cor, vec3f(1.0), miolo * 0.8)), min(miolo + veu * (1.0 - r2), 1.0));
}
