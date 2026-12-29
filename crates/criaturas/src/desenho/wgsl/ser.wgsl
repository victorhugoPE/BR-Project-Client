struct Osso { l0: vec4f, l1: vec4f, l2: vec4f }
@group(1) @binding(1) var<storage, read> ossos: array<Osso>;
@group(1) @binding(2) var amostrador: sampler;

@group(3) @binding(0) var<uniform> sombra: Sombra;
@group(3) @binding(1) var sombra_mapa: texture_depth_2d_array;
@group(3) @binding(2) var sombra_parada: texture_depth_2d_array;
@group(3) @binding(3) var sombra_comparar: sampler_comparison;

struct Material { cor: vec4f, corte: f32, soma: f32, translucido: f32, fosco: f32, emissivo: vec4f }
@group(2) @binding(0) var mapa: texture_2d<f32>;
@group(2) @binding(1) var<uniform> material: Material;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) normal: vec3f,
  @location(1) uv: vec2f,
  @location(2) mundo: vec3f,
  @location(3) @interpolate(flat) tinta: vec4f,
  @location(4) @interpolate(flat) destaque: u32,
  @location(5) @interpolate(flat) espelhado: u32,
}

@vertex
fn vs(
  @location(0) posicao: vec3f,
  @location(1) normal: vec4f,
  @location(2) uv: vec2f,
  @location(3) indices: vec4u,
  @location(4) pesos: vec4f,
  @location(5) i0: vec4f,
  @location(6) i1: vec4f,
  @location(7) i2: vec4f,
  @location(8) inverso_escala2: vec3f,
  @location(9) base: u32,
  @location(10) tinta: vec4f,
  @location(11) destaque: u32,
) -> Saida {
  var a = vec4f(0.0);
  var b = vec4f(0.0);
  var c = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let p = pesos[i];
    if p == 0.0 { continue; }
    var o = ossos[0];
    // Modelo rígido usa a identidade da vaga zero, seja qual for o índice do vértice.
    if base != 0u { o = ossos[base + indices[i]]; }
    a += o.l0 * p;
    b += o.l1 * p;
    c += o.l2 * p;
  }
  let v = vec4f(posicao, 1.0);
  let local = vec4f(dot(a, v), dot(b, v), dot(c, v), 1.0);
  let nl = vec3f(dot(a.xyz, normal.xyz), dot(b.xyz, normal.xyz), dot(c.xyz, normal.xyz)) * inverso_escala2;
  let mundo = vec3f(dot(i0, local), dot(i1, local), dot(i2, local));
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(mundo, 1.0);
  s.normal = vec3f(dot(i0.xyz, nl), dot(i1.xyz, nl), dot(i2.xyz, nl));
  s.uv = uv;
  s.mundo = mundo;
  s.tinta = tinta;
  s.destaque = destaque;
  // Escala negativa (portas espelhadas) troca o lado da frente.
  s.espelhado = u32(dot(i0.xyz, cross(i1.xyz, i2.xyz)) < 0.0);
  return s;
}

// Brilho GGX de `MeshStandardMaterial` com metal 0 e rugosidade 0,9 para uma luz vinda de `l`.
fn brilho(n: vec3f, v: vec3f, l: vec3f, nl: f32, nv: f32) -> f32 {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let a2 = 0.6561; // alfa = rugosidade ao quadrado = 0,81
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let visivel = 0.5 / max(nl * sqrt(a2 + (1.0 - a2) * nv * nv) + nv * sqrt(a2 + (1.0 - a2) * nl * nl), 1e-4);
  let fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return (a2 * 0.3183099 / (d * d)) * visivel * fresnel;
}

@fragment
fn fs(e: Saida, @builtin(front_facing) frente: bool) -> @location(0) vec4f {
  let t = textureSample(mapa, amostrador, e.uv) * material.cor;
  // Como o `alphaTest` do three, que já vê a opacidade do invisível.
  if t.a * e.tinta.a < material.corte { discard; }
  // Material de uma face (`emissivo.w`): o avesso não se vê.
  if material.emissivo.w > 0.5 && frente == (e.espelhado != 0u) { discard; }
  var n = normalize(e.normal);
  if !frente { n = -n; }
  // MeshStandardMaterial com metal 0 e rugosidade 0,9: difuso de Lambert mais o brilho
  // GGX do sol, pequeno mas visível nas partes escuras.
  let hemisferio = mix(luz.solo.rgb, luz.ceu.rgb, n.y * 0.5 + 0.5);
  let nl = max(dot(n, luz.direcao.xyz), 0.0);
  // A sombra tira só da luz do céu; as lâmpadas e as magias (`pontual`) ficam inteiras.
  let aberto = vec3f(1.0) - sombra_tira(e.mundo + n * 0.02, n, dot(n, luz.direcao.xyz));
  let incide = (luz.ambiente.rgb + hemisferio + luz.sol.rgb * nl) * aberto;
  let v = normalize(camera.olho - e.mundo);
  let nv = max(dot(n, v), 0.0);
  let pontual = luz_pontual(e.mundo, n, v, nv);
  var cor = t.rgb * e.tinta.rgb * (incide * 0.3183099 + pontual.difuso);
  let reflexo = luz.sol.rgb * aberto * nl * brilho(n, v, luz.direcao.xyz, nl, nv) + pontual.reflexo;
  cor += reflexo * (1.0 - material.fosco);
  // Sob o mouse o brilho próprio vira #ffc131 a 0,75 (`actor-highlight.js`).
  cor += select(material.emissivo.rgb, vec3f(0.75, 0.39985, 0.02290), e.destaque != 0u);
  let fundo = select(luz.nevoa_cor.rgb, vec3f(0.0), material.soma > 0.5);
  cor = neblina(cor, e.mundo, fundo);
  if !SAIDA_SRGB { cor = acabamento(cor * luz.ambiente.w); }
  // Só o translúcido usa o alfa da textura: nos outros ele é máscara de brilho e
  // sairia no alvo (e, no recorte, viraria cobertura do MSAA).
  return vec4f(cor, select(1.0, t.a, material.translucido > 0.5) * e.tinta.a);
}
