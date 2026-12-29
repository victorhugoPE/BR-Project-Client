// MeshStandardMaterial do three r160 (metal 0, rugosidade 0,9) com as luzes dos palcos.
struct Cena {
  modelo: mat4x4f,
  ambiente: vec4f,          // w: exposição
  ceu: vec4f,
  solo: vec4f,
  direcao: array<vec4f, 3>,
  cor: array<vec4f, 3>,
  peito: vec4f,             // posição; w: alcance (0 desliga)
  peito_cor: vec4f,         // w: queda
  placa: vec4f,             // escala, largura e altura do alvo em pontos
}
struct Osso { l0: vec4f, l1: vec4f, l2: vec4f }
struct Material { cor: vec4f, corte: f32, transparente: f32, a: f32, b: f32 }

@group(1) @binding(0) var<uniform> cena: Cena;
@group(1) @binding(1) var<storage, read> ossos: array<Osso>;
@group(2) @binding(0) var mapa: texture_2d<f32>;
@group(2) @binding(1) var<uniform> material: Material;
@group(2) @binding(2) var amostrador: sampler;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) normal: vec3f,
  @location(1) uv: vec2f,
  @location(2) mundo: vec3f,
}

@vertex
fn vs(
  @location(0) posicao: vec3f,
  @location(1) normal: vec4f,
  @location(2) uv: vec2f,
  @location(3) indices: vec4u,
  @location(4) pesos: vec4f,
) -> Saida {
  var a = vec4f(0.0);
  var b = vec4f(0.0);
  var c = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let p = pesos[i];
    if p == 0.0 { continue; }
    let o = ossos[indices[i]];
    a += o.l0 * p;
    b += o.l1 * p;
    c += o.l2 * p;
  }
  let v = vec4f(posicao, 1.0);
  let local = vec4f(dot(a, v), dot(b, v), dot(c, v), 1.0);
  let n = vec3f(dot(a.xyz, normal.xyz), dot(b.xyz, normal.xyz), dot(c.xyz, normal.xyz));
  let mundo = (cena.modelo * local).xyz;
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(mundo, 1.0);
  s.normal = (cena.modelo * vec4f(n, 0.0)).xyz;
  s.uv = uv;
  s.mundo = mundo;
  return s;
}

const PI: f32 = 3.14159265;

fn aces_do_three(cor: vec3f, exposicao: f32) -> vec3f {
  let entrada = mat3x3f(
    vec3f(0.59719, 0.07600, 0.02840),
    vec3f(0.35458, 0.90834, 0.13383),
    vec3f(0.04823, 0.01566, 0.83777));
  let saida = mat3x3f(
    vec3f(1.60475, -0.10208, -0.00327),
    vec3f(-0.53108, 1.10813, -0.07276),
    vec3f(-0.07367, -0.00605, 1.07602));
  let v = entrada * (cor * exposicao / 0.6);
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(saida * (a / b), vec3f(0.0), vec3f(1.0));
}

// Luz de um lado só: difuso de Lambert mais GGX (Smith correlacionado, Schlick 0,04).
fn direta(n: vec3f, v: vec3f, l: vec3f, cor_da_luz: vec3f, difusa: vec3f, rugosidade: f32) -> vec3f {
  let nl = clamp(dot(n, l), 0.0, 1.0);
  let h = normalize(l + v);
  let nv = clamp(dot(n, v), 0.0, 1.0);
  let nh = clamp(dot(n, h), 0.0, 1.0);
  let vh = clamp(dot(v, h), 0.0, 1.0);
  let alfa = rugosidade * rugosidade;
  let a2 = alfa * alfa;
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let visivel = 0.5 / max(nl * sqrt(a2 + (1.0 - a2) * nv * nv) + nv * sqrt(a2 + (1.0 - a2) * nl * nl), 1e-6);
  let fresnel = 0.04 + 0.96 * pow(1.0 - vh, 5.0);
  return cor_da_luz * nl * (difusa / PI + vec3f(fresnel * visivel * a2 / (PI * d * d)));
}

fn para_srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

fn de_srgb(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}

@fragment
fn fs(e: Saida, @builtin(front_facing) frente: bool) -> @location(0) vec4f {
  let t = textureSample(mapa, amostrador, e.uv) * material.cor;
  // Sem o espelho do mundo a placa chama a face de trás de frente.
  var n = normalize(e.normal);
  let dn = max(abs(dpdx(n)), abs(dpdy(n)));
  if frente { n = -n; }
  if t.a < material.corte { discard; }
  let rugosidade = min(0.9 + max(dn.x, max(dn.y, dn.z)), 1.0);
  let v = normalize(camera.olho - e.mundo);
  let hemisferio = mix(cena.solo.rgb, cena.ceu.rgb, n.y * 0.5 + 0.5);
  var cor = t.rgb / PI * (cena.ambiente.rgb + hemisferio);
  for (var i = 0; i < 3; i++) {
    cor += direta(n, v, cena.direcao[i].xyz, cena.cor[i].rgb, t.rgb, rugosidade);
  }
  if cena.peito.w > 0.0 {
    let raio = cena.peito.xyz - e.mundo;
    let d = length(raio);
    let r = d / cena.peito.w;
    let janela = clamp(1.0 - r * r * r * r, 0.0, 1.0);
    let atenua = janela * janela / max(pow(d, cena.peito_cor.w), 0.01);
    cor += direta(n, v, raio / max(d, 1e-5), cena.peito_cor.rgb * atenua, t.rgb, rugosidade);
  }
  let pronto = aces_do_three(cor, cena.ambiente.w);
  if material.transparente > 0.5 {
    // O canvas do three mistura em sRGB: o produto pelo alfa é feito lá.
    let c = para_srgb(pronto) * t.a;
    return vec4f(select(de_srgb(c), c, SAIDA_SRGB), t.a);
  }
  return vec4f(na_saida(pronto), 1.0);
}
