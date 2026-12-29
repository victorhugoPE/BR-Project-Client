// Sombra de contato: o degradê radial do ShadowProjector, opacidade 0,65.
@group(2) @binding(0) var<uniform> sombra: Sombra;
@group(2) @binding(1) var sombra_mapa: texture_depth_2d_array;
@group(2) @binding(2) var sombra_parada: texture_depth_2d_array;
@group(2) @binding(3) var sombra_comparar: sampler_comparison;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
  @location(1) mundo: vec3f,
  @location(2) fica: f32,   // força do escurecimento sob os pés
}

// Quanto a beira da mancha conta como mais perto do olho (m): as ondulações do chão e os degraus não
// a cortam. No meio é zero, para não cobrir os pés.
const FOLGA_NA_BEIRA: f32 = 0.10;

@vertex
fn vs(@builtin(vertex_index) i: u32, @location(0) centro: vec3f, @location(1) tamanho: f32, @location(2) declive: vec2f) -> Saida {
  var cantos = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(0.5, 0.5), vec2f(-0.5, 0.5));
  // Quatro triângulos em volta do meio.
  let volta = i / 3u;
  var c = vec2f(0.0);
  if (i % 3u != 0u) { c = cantos[(volta + i % 3u - 1u) % 4u]; }
  var s: Saida;
  // Com a sombra de verdade a mancha não sai: fica menor e mais suave, o contato dos pés.
  let cheia = sombra_mancha(centro + vec3f(0.0, 0.02, 0.0));
  let lado = tamanho * mix(0.6, 1.0, cheia);
  let plano = c * lado;
  // Deitada no declive do chão.
  s.mundo = centro + vec3f(plano.x, 0.015 + dot(declive, plano), plano.y);
  s.posicao = camera.vista_projecao * vec4f(s.mundo, 1.0);
  let perto = s.mundo + normalize(camera.olho - s.mundo) * FOLGA_NA_BEIRA * length(c) * 2.0;
  let q = camera.vista_projecao * vec4f(perto, 1.0);
  s.posicao.z = q.z / q.w * s.posicao.w;
  s.uv = c * 2.0;
  s.fica = mix(0.75, 1.0, cheia);
  return s;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let d = length(e.uv);
  var a = 0.0;
  if d < 0.5 {
    a = mix(0.65, 0.35, d / 0.5);
  } else if d < 0.85 {
    a = mix(0.35, 0.08, (d - 0.5) / 0.35);
  } else if d < 1.0 {
    a = mix(0.08, 0.0, (d - 0.85) / 0.15);
  }
  let cor = neblina(vec3f(0.0), e.mundo, luz.nevoa_cor.rgb);
  let alfa = a * 0.65 * e.fica;
  if SAIDA_SRGB { return vec4f(cor, alfa); }
  return vec4f(acabamento(cor * luz.ambiente.w), alfa);
}
