// Efeitos: textura x cor da partícula, como o `fxShade` do cliente anterior. A cor sai por `saida`: no caminho
// sRGB a placa soma e mistura nos mesmos valores do canvas do cliente anterior; no linear, como no alvo da
// passada final dele.
struct Ambiente {
  luz: vec4f,
  neblina: vec4f,
}
@group(1) @binding(0) var mapas: texture_2d_array<f32>;
@group(1) @binding(1) var amostra: sampler;
@group(1) @binding(2) var<uniform> ambiente: Ambiente;

const CORTE = 0.00588;

fn linear(c: vec3f) -> vec3f {
  return pow(max(c, vec3f(0.0)), vec3f(2.2));
}

fn na_tela(c: vec3f) -> vec3f {
  return pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2));
}

/// Fumaça: a neblina do mundo entra depois da conversão, como o `fog_fragment` do three.
fn nevoado(cor: vec3f, nevoa: f32) -> vec3f {
  return mix(saida(cor), na_saida(ambiente.neblina.rgb), nevoa);
}

/// Luz translúcida dos mapas. O cliente original faz luz + fundo x (1 - luz) em valores de tela. Num
/// alvo linear isso não é uma mistura da placa: vale a reta que acerta a conta nos fundos 0,35 e
/// 0,8 de tela, entre os quais ficam quase todos. Sem ela a luz some de dia.
fn translucida(luz: vec3f) -> vec4f {
  let l = clamp(luz, vec3f(0.0), vec3f(1.0));
  if SAIDA_SRGB { return vec4f(l, dot(l, vec3f(1.0 / 3.0))); }
  let escuro = linear(l + 0.35 * (1.0 - l));
  let claro = linear(l + 0.8 * (1.0 - l));
  let d = linear(vec3f(0.35, 0.8, 0.0));
  let fica = (claro - escuro) / (d.y - d.x);
  return vec4f(max(escuro - fica * d.x, vec3f(0.0)), 1.0 - dot(fica, vec3f(1.0 / 3.0)));
}

fn tingir(tex: vec4f, cor: vec4f, marcado: u32) -> vec4f {
  // Bits de cima: quanto de neblina cobre a fumaça misturada por alfa.
  let estilo = marcado & 0xffu;
  let nevoa = f32(marcado >> 8u) / 255.0;
  var rgb = tex.rgb * linear(cor.rgb);
  if estilo == 0u {
    if tex.a < CORTE { discard; }
    return vec4f(saida(rgb), 1.0);
  }
  rgb *= step(CORTE, tex.a);
  if estilo == 1u {
    let alfa = clamp(tex.a * cor.a, 0.0, 1.0);
    return vec4f(nevoado(rgb * ambiente.luz.rgb, nevoa) * alfa, alfa);
  }
  // Fumaça "Brighten": branco misturado pela luz da própria textura.
  if estilo == 7u {
    let a = clamp(na_tela(rgb).g, 0.0, 1.0);
    return vec4f(nevoado(ambiente.luz.rgb, nevoa) * a, a);
  }
  if estilo == 8u { return translucida(na_tela(rgb)); }
  if estilo == 4u { return vec4f(saida(rgb), clamp(tex.a * cor.a, 0.0, 1.0)); }
  // Darken é fundo x (1 - fonte) nos valores de tela; num alvo linear o cliente anterior converte o fator.
  if estilo == 5u && !SAIDA_SRGB {
    return vec4f(1.0 - linear(vec3f(1.0) - clamp(na_tela(rgb), vec3f(0.0), vec3f(1.0))), 1.0);
  }
  // Somado, Modulate, Darken e Brighten: a conta é a da mistura do pipeline.
  return vec4f(saida(rgb), 1.0);
}

struct Saida {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) uv2: vec2f,
  @location(2) @interpolate(flat) camada: u32,
  @location(3) @interpolate(flat) estilo: u32,
  @location(4) cor: vec4f,
  @location(5) passagem: f32,
}
