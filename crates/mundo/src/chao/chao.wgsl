struct Azulejo {
  origem: vec4f,                 // x0, y0 (metros L2), passo, grade das misturas
  escala: array<vec4f, 16>,      // 1/uescala, 1/vescala; z, w: as do mapa original
  jeito: array<vec4u, 4>,        // por camada: `escalas.rs`, `empacotar`
  conjuntos: array<vec4u, 64>,   // camadas e páginas de cada conjunto
}
@group(2) @binding(0) var difusas: texture_2d_array<f32>;
@group(2) @binding(1) var pesos: texture_2d_array<f32>;
@group(2) @binding(2) var assado: texture_2d_array<f32>;
@group(3) @binding(0) var<uniform> azulejo: Azulejo;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) grade: vec2f,
  @location(1) luz: vec3f,
  @location(2) nev: vec4f,
  @location(3) @interpolate(flat) conjunto: u32,
  @location(4) mundo: vec3f,
  @location(5) normal: vec3f,
  @location(6) parte_do_ceu: vec3f,   // quanto da luz do ponto não é de lâmpada
}

@vertex
fn vs(@location(0) grade: vec2u, @location(1) altura: f32, @location(2) normal: vec4f,
      @builtin(instance_index) conjunto: u32) -> Saida {
  let q = vec2f(grade);
  var p = vec3f(azulejo.origem.x + q.x * azulejo.origem.z, altura,
                -(azulejo.origem.y + q.y * azulejo.origem.z));
  // Saia: até `nev_borda.w` todo pedaço é do nível fino, sem fresta a tapar.
  if (distance(p, camera.olho) > g.nev_borda.w) { p.y -= normal.w * 12.7; }
  let n = normalize(normal.xyz);
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(p, 1.0);
  s.grade = q;
  s.luz = luz_de(n.y, dot(n, g.sol_dir.xyz)) + luz_lampadas(p, n) + encanto(p);
  s.nev = neblina(p);
  s.conjunto = conjunto;
  s.mundo = p;
  s.normal = n;
  s.parte_do_ceu = fracao_do_ceu(s.luz, n.y, dot(n, g.sol_dir.xyz));
  return s;
}

// Onde o ponto da grade cai no que foi pintado para o mapa, como o cliente
// (`UTerrainSector::GenerateTriangles`): meio quadrado adiante, e nos 16 últimos encolhe para
// acabar em 255,5. O cliente lê em `grade / 256`, e lá os caminhos saem meio quadrado do lugar.
// O mesmo em `preparo.rs`, `pintado`.
fn uv_pintado(grade: vec2f) -> vec2f {
  let w = azulejo.origem.w;
  return (grade + 0.5 - max(grade - (w - 16.0), vec2f(0.0)) / 16.0) / w;
}

fn camada(conj: vec4u, i: u32) -> u32 {
  return (conj[i / 4u] >> (8u * (i % 4u))) & 255u;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  // MODO: 0 misturas, 1 chão já misturado, 2 só neblina.
  if (g.folha.w > 0.5) {
    var n = 0.0;
    if (MODO == 0u) { n = f32(1u + N + P); }
    if (MODO == 1u) { n = 1.0; }
    let v = vec3f(n / 32.0, 1.0, 0.0);
    return vec4f(select(de_srgb(v), v, SAIDA_SRGB), 1.0);
  }
  if (MODO == 2u) { return vec4f(fim(vec3f(0.0), e.nev), 1.0); }
  var cor: vec3f;
  if (MODO == 1u) {
    cor = textureSample(assado, repetir_aniso, uv_pintado(e.grade), 0).rgb;
  } else if (PISO == 1u) {
    cor = piso_leve(e.grade, e.mundo.y, azulejo.conjuntos[e.conjunto]);
  } else if (PISO == 2u) {
    cor = piso_novo(e.grade, e.mundo.y, azulejo.conjuntos[e.conjunto]);
  } else {
    let conj = azulejo.conjuntos[e.conjunto];
    let uvp = uv_pintado(e.grade);
    var lidos: array<vec4f, 4>;
    var paginas: array<u32, 4>;
    for (var j = 0u; j < P; j++) {
      paginas[j] = (conj.w >> (8u * j)) & 255u;
      lidos[j] = textureSample(pesos, repetir, uvp, paginas[j]);
    }
    cor = textureSample(difusas, repetir_aniso, e.grade * azulejo.escala[0].xy, 0).rgb;
    for (var i = 0u; i < N; i++) {
      let c = camada(conj, i);
      let t = textureSample(difusas, repetir_aniso, e.grade * azulejo.escala[c & 15u].xy, c);
      var peso = 0.0;
      for (var j = 0u; j < P; j++) {
        if (paginas[j] == (c - 1u) / 4u) { peso = lidos[j][(c - 1u) % 4u]; }
      }
      cor = mix(cor, t.rgb, peso * t.a);
    }
  }
  if (PISO > 0u) { cor *= manchas(azulejo.origem.xy + e.grade * azulejo.origem.z); }
  cor *= 1.0 - e.parte_do_ceu * sombra_tira(e.mundo, e.normal, dot(e.normal, g.sol_dir.xyz));
  return vec4f(fim(molhar(e.mundo, normalize(e.normal), cor, e.luz, 0.55), e.nev), 1.0);
}
