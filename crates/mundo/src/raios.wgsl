struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) lugar: vec2f,   // de lado (-1 a 1) e ao comprido (0 na copa, 1 no chão)
  @location(1) @interpolate(flat) fase: f32,
  @location(2) forca: f32,
}

@vertex
fn vs(@builtin(vertex_index) i: u32, @location(0) topo: vec3f, @location(1) largura: f32,
      @location(2) pe: vec3f, @location(3) fase: f32, @location(4) forca: f32) -> Saida {
  var cantos = array<vec2f, 6>(vec2f(-1.0, 0.0), vec2f(1.0, 0.0), vec2f(-1.0, 1.0),
                              vec2f(-1.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let canto = cantos[i];
  let eixo = normalize(pe - topo);
  let meio = mix(topo, pe, canto.y);
  let ver = normalize(camera.olho - meio);
  let atravessado = cross(eixo, ver);
  let lado = atravessado / max(length(atravessado), 1e-3);
  let p = meio + lado * canto.x * largura * mix(0.7, 1.35, canto.y);
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(p, 1.0);
  s.lugar = canto;
  s.fase = fase;
  // Contra o sol a poeira brilha mais; olhando ao longo do feixe o plano se denunciaria.
  let contra = pow(max(dot(-ver, -eixo), 0.0), 3.0);
  let perto = smoothstep(0.6, 3.0, distance(camera.olho, meio));
  s.forca = forca * (0.7 + 0.6 * contra) * perto * smoothstep(0.08, 0.4, length(atravessado))
          * (1.0 - neblina(meio).a);
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let x = e.lugar.x;
  let t = e.lugar.y;
  let borda = 1.0 - x * x;
  let pontas = smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.55, 1.0, t));
  // Os galhos partem o feixe em fios, que andam devagar com o vento.
  let fios = 0.75 + 0.25 * sin(x * 5.0 + e.fase + g.tinta.w * 0.25) * sin(x * 11.0 - e.fase * 2.0);
  let respira = 0.8 + 0.2 * sin(g.tinta.w * 0.4 + e.fase);
  // No celular a mistura é em sRGB e clareia menos o escuro.
  let a = select(0.20, 0.34, SAIDA_SRGB) * e.forca * borda * borda * pontas * fios * respira;
  return vec4f(na_saida(vec3f(1.0, 0.86, 0.55)), a);
}
