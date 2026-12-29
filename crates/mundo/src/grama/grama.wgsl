struct Camada {
  dados: vec4f,     // começo e fim do sumiço (m), corte do alfa, 0
}
@group(2) @binding(0) var difusa: texture_2d_array<f32>;
@group(2) @binding(1) var<uniform> camada: Camada;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
  @location(1) luz: vec3f,
  @location(2) nev: vec4f,
  @location(3) some: f32,
  @location(4) mundo: vec3f,
  @location(5) normal: vec3f,
  @location(6) parte_do_ceu: vec3f,
}

fn sumico(d: f32) -> f32 {
  return 1.0 - clamp((d - camada.dados.x) / (camada.dados.y - camada.dados.x), 0.0, 1.0);
}

@vertex
fn vs(@location(0) pos: vec3f, @location(1) uv: vec2f,
      @location(2) origem: vec3f, @location(3) giro: f32,
      @location(4) escala: vec3f, @location(5) normal: vec3f) -> Saida {
  var local = pos;
  let t = g.tinta.w;
  let alto = max(pos.y, 0.0);
  local.x += sin(t * 1.6 + origem.x * 0.9 + origem.z * 0.6) * 0.06 * alto;
  local.z += cos(t * 1.2 + origem.z * 0.8) * 0.04 * alto;
  let l = local * escala;
  let c = cos(giro);
  let s_ = sin(giro);
  let p = origem + vec3f(c * l.x + s_ * l.z, l.y, -s_ * l.x + c * l.z);
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(p, 1.0);
  s.uv = uv;
  // O cliente anterior ilumina o tufo com a normal do chão e metade da força.
  s.luz = (luz_de(normal.y, dot(normal, g.sol_dir.xyz)) + luz_lampadas(p, normal)) * 0.5;
  s.mundo = p;
  s.normal = normal;
  s.parte_do_ceu = fracao_do_ceu(s.luz * 2.0, normal.y, dot(normal, g.sol_dir.xyz));
  s.nev = neblina(p);
  let da_camera = sumico(distance(origem, camera.olho));
  s.some = sumico(distance(origem, g.foco.xyz)) * max(da_camera, 0.75);
  // Fora do alcance: triângulo descartado antes de rasterizar.
  if (s.some <= 0.0) { s.posicao = vec4f(2.0, 2.0, 2.0, 1.0); }
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let t = textureSample(difusa, repetir_aniso, e.uv, 0);
  let a = t.a * e.some;
  if (a <= camada.dados.z) { discard; }
  // Só recebe. Por ponto, depois do recorte: por vértice a sombra fina de um ser passava
  // entre os tufos.
  // O tufo fica de pé: leva a sombra inteira mesmo com o chão quase de lado para o sol.
  let tira = sombra_tira(e.mundo, e.normal, 1.0);
  return vec4f(fim(t.rgb * mix(1.0, 0.70, g.chuva.x) * e.luz * (1.0 - e.parte_do_ceu * tira), e.nev), a);
}
