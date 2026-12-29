struct Valores {
  brilho: vec4f,   // limiar, joelho, força (0 desliga), vinheta (0 desliga)
  outros: vec4f,   // fxaa, pontilhado, limiar do fxaa
  tom: vec4f,      // aces, exposição, contraste, saturação
}
@group(0) @binding(0) var imagem: texture_2d<f32>;
@group(0) @binding(1) var amostrador: sampler;
@group(0) @binding(2) var<uniform> v: Valores;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  return vec4f(p, 0.0, 1.0);
}

fn ler(uv: vec2f) -> vec3f { return textureSampleLevel(imagem, amostrador, uv, 0.0).rgb; }
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.299, 0.587, 0.114)); }

// Quanto de `c` passa do limiar (joelho macio), já como fração da cor.
fn acima(c: vec3f) -> vec3f {
  let br = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let macio = clamp((br - v.brilho.x + v.brilho.y) / max(2.0 * v.brilho.y, 1e-4), 0.0, 1.0);
  let k = max(br - v.brilho.x, 0.0) + macio * macio * v.brilho.y;
  return select(vec3f(0.0), c * (k / max(br, 1e-3)), br > 0.001);
}

fn para_srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}
fn de_srgb(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}

@fragment
fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let passo = 1.0 / vec2f(textureDimensions(imagem));
  let uv = p.xy * passo;
  var cor = ler(uv);
  if (v.outros.x > 0.5) {
    let m = luma(cor);
    let n = luma(ler(uv + vec2f(0.0, passo.y)));
    let s = luma(ler(uv - vec2f(0.0, passo.y)));
    // No cliente anterior a imagem é espelhada nesta passada: o oeste dele é o leste daqui.
    let o = luma(ler(uv + vec2f(passo.x, 0.0)));
    let l = luma(ler(uv - vec2f(passo.x, 0.0)));
    let faixa = max(max(n, s), max(o, l)) - min(min(n, s), min(o, l));
    let dir = vec2f(-(n - s), o - l);
    if (faixa >= max(v.outros.z, m * 0.125) && dot(dir, dir) > 0.0) {
      let d = normalize(dir) * passo * 0.5 * vec2f(-1.0, -1.0);
      cor = (ler(uv + d) + ler(uv - d)) * 0.5;
    }
  }
  if (v.brilho.z > 0.0) {
    var soma = acima(cor) * 0.25;
    var cantos = array<vec2f, 8>(
      vec2f(-2.0, -2.0), vec2f(2.0, -2.0), vec2f(-2.0, 2.0), vec2f(2.0, 2.0),
      vec2f(0.0, -3.5), vec2f(0.0, 3.5), vec2f(-3.5, 0.0), vec2f(3.5, 0.0));
    for (var i = 0u; i < 8u; i++) {
      soma += acima(ler(uv + cantos[i] * passo)) * 0.09375;
    }
    cor += soma * v.brilho.z;
  }
  if (v.tom.x > 0.5) {
    let x = cor * v.tom.y;
    cor = clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
    cor = pow(cor, vec3f(v.tom.z));
    cor = mix(vec3f(dot(cor, vec3f(0.2126, 0.7152, 0.0722))), cor, v.tom.w);
  }
  cor = clamp(cor, vec3f(0.0), vec3f(1.0));
  if (v.outros.y > 0.5) {
    let ruido = fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
    let s = para_srgb(cor) + (ruido - 0.5) * 0.95 / 255.0;
    cor = de_srgb(clamp(s, vec3f(0.0), vec3f(1.0)));
  }
  if (v.brilho.w > 0.0) {
    let t = vec2f(textureDimensions(imagem));
    let longe = length((uv - 0.5) * vec2f(t.x / t.y, 1.0));
    // smoothstep(0.9, 0.55): 1 no meio, 0 nos cantos, em valores de tela.
    let k = 1.0 - smoothstep(0.55, 0.9, longe);
    cor = de_srgb(para_srgb(cor) * mix(1.0 - v.brilho.w, 1.0, k));
  }
  return vec4f(cor, 1.0);
}
