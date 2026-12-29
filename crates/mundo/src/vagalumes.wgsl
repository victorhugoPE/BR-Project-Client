struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) canto: vec2f,
  @location(1) @interpolate(flat) cor: vec3f,
  @location(2) @interpolate(flat) forca: f32,
}

fn sorte(i: u32, n: u32) -> f32 {
  var h = (i * 0x9E3779B1u) ^ (n * 0x85EBCA77u);
  h ^= h >> 15u; h *= 0xC2B2AE3Du; h ^= h >> 13u;
  return f32(h) / 4294967295.0;
}

@vertex
fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Saida {
  var cantos = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
                              vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let canto = cantos[v];
  let t = g.tinta.w;
  let a = sorte(i, 1u);
  let b = sorte(i, 2u);
  let c = sorte(i, 3u);
  let d = sorte(i, 4u);
  var angulo = a * 2.0 * PI;
  var raio: f32;
  var alto: f32;
  var tamanho = 0.09 + 0.12 * d;
  var nasce = 1.0;
  let grupo = sorte(i, 5u);
  if (grupo < 0.50) {
    // Pólen de luz: solta-se da copa e desce rodando devagar.
    let queda = fract(b + t * (0.012 + 0.014 * c));
    alto = mix(11.8, 0.4, queda);
    raio = (2.5 + 8.5 * sqrt(c)) * mix(1.0, 1.35, queda);
    angulo += t * 0.05 * (d - 0.3) + queda * 2.0;
    nasce = smoothstep(0.0, 0.08, queda) * (1.0 - smoothstep(0.85, 1.0, queda));
  } else if (grupo < 0.74) {
    // Presas à copa, piscando.
    raio = 5.0 + 5.8 * sqrt(c);
    alto = 5.0 + 6.8 * b * (1.0 - 0.45 * c);
    tamanho *= 1.25;
  } else if (grupo < 0.86) {
    // Fadas: sobem em espiral em volta do tronco.
    let sobe = fract(b + t * 0.03);
    alto = 0.6 + 10.5 * sobe;
    raio = 3.2 + 6.0 * sobe * (1.0 - 0.4 * sobe);
    angulo += t * (0.35 + 0.25 * d);
    tamanho *= 1.6;
    nasce = smoothstep(0.0, 0.1, sobe) * (1.0 - smoothstep(0.8, 1.0, sobe));
  } else {
    // Vaga-lumes pela praça e pelas pontes.
    raio = 11.0 + 40.0 * sqrt(c);
    alto = 0.9 + 2.6 * b + 0.4 * sin(t * 0.5 + d * 40.0);
    angulo += 0.05 * sin(t * 0.2 + a * 30.0);
  }
  let vento = vec3f(sin(t * 0.43 + a * 50.0), sin(t * 0.61 + b * 50.0) * 0.5, cos(t * 0.37 + c * 50.0)) * 0.45;
  let p = g.encanto_centro.xyz + vec3f(cos(angulo) * raio, alto, sin(angulo) * raio) + vento;

  let olhar = camera.olho - p;
  let dist = length(olhar);
  let dir = olhar / max(dist, 1e-3);
  let lado = normalize(cross(vec3f(0.0, 1.0, 0.0), dir));
  let cima = cross(dir, lado);
  // De longe não fica menor que uns 2 pontos da tela.
  let r = max(tamanho, dist * 0.0032);
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(p + (lado * canto.x + cima * canto.y) * r, 1.0);
  s.canto = canto;
  let tom = sorte(i, 6u);
  s.cor = select(select(vec3f(0.62, 1.0, 0.50), vec3f(0.42, 0.90, 1.0), tom < 0.62),
                 vec3f(1.0, 0.80, 0.42), tom < 0.40);
  let pisca = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(t * (0.8 + 1.6 * d) + a * 60.0), 2.0);
  s.forca = g.encanto_centro.w * pisca * nasce * smoothstep(0.4, 1.6, dist)
          * min(1.0, tamanho / r + 0.5) * (1.0 - neblina(p).a);
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let r2 = dot(e.canto, e.canto);
  if (r2 >= 1.0) { discard; }
  // Miolo quase branco e um véu em volta.
  let miolo = exp(-r2 * 22.0);
  let veu = pow(1.0 - r2, 3.0) * 0.42;
  return vec4f(na_saida(mix(e.cor, vec3f(1.0), miolo * 0.7)), min((miolo + veu) * e.forca, 1.0));
}
