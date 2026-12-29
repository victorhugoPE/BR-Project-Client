// Desenho da tela de entrada. A imagem tem profundidade: o vento, a paralaxe e as partículas são em 3D.
export default /* wgsl */`
struct Quadro {
  olho: vec4f, direita: vec4f, cima: vec4f, frente: vec4f,  // w: tan(campo/2), aspecto da imagem, segundos, alfa da chegada
  janela: vec4f,   // escala e centro do recorte da imagem na tela
  mouse: vec4f,    // paralaxe x e y, aspecto da tela, ponto de brilho em px
  sol: vec4f,      // lugar do sol na imagem; redução da imagem na tela (nível)
  // De onde se vê: a própria câmera da imagem ou, na passagem, outra a caminho.
  v_olho: vec4f, v_direita: vec4f, v_cima: vec4f, v_frente: vec4f,   // w: tan(campo/2), 1 na passagem, 1 se entra por cima da outra, quanto a deixa ver
  feixe: vec4f,    // cor e força dos raios de sol
  clarao: vec4f,   // cor e força do claro em volta do sol ou da lua
  hora: vec4f,     // quanto é noite nesta imagem e na cena toda
}
@group(0) @binding(0) var<uniform> q: Quadro;
@group(0) @binding(1) var am: sampler;
@group(0) @binding(2) var imagem: texture_2d<f32>;
@group(0) @binding(3) var mapa: texture_2d<f32>;      // profundidade, folha, água
@group(0) @binding(4) var feixes_a: texture_2d<f32>;
@group(0) @binding(5) var feixes_b: texture_2d<f32>;
const PI = 3.14159265;

fn h1(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
fn h2(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn ruido(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2f(1, 0)), u.x), mix(h2(i + vec2f(0, 1)), h2(i + vec2f(1, 1)), u.x), u.y);
}
fn longe(v: f32) -> f32 { return exp(v * 5.7037825); }   // 0..1 -> 1..300 m
fn raio(uv: vec2f) -> vec3f {
  let n = uv * 2.0 - 1.0;
  return normalize(q.frente.xyz + q.direita.xyz * n.x * q.olho.w * q.direita.w - q.cima.xyz * n.y * q.olho.w);
}
fn vento(p: vec3f, t: f32) -> vec3f {
  let r = length(p.xz); let s = clamp((r - 1.2) / 8.0, 0.0, 1.0) * clamp(p.y / 4.0, 0.0, 1.0);
  let rajada = 0.65 + 0.55 * ruido(p.xz * 0.12 + vec2f(-t * 0.35, t * 0.12));
  let a = sin(t * 0.72 + p.x * 0.22 + p.z * 0.17); let b = sin(t * 1.05 + p.x * 0.55 - p.z * 0.41); let c = sin(t * 1.65 + p.z * 0.9 + p.y * 0.7);
  return s * rajada * vec3f(0.050 * a + 0.024 * b + 0.010 * c, 0.024 * b + 0.009 * c, 0.030 * a + 0.018 * c);   // brisa leve (dono, 26/12)
}
fn na_imagem(d: vec3f, z: f32) -> vec2f {   // deslocamento no mundo -> na imagem
  return vec2f(dot(d, q.direita.xyz) / (q.olho.w * q.direita.w), -dot(d, q.cima.xyz) / q.olho.w) / (2.0 * z);
}

struct Fundo { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs_fundo(@builtin(vertex_index) i: u32) -> Fundo {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); var s: Fundo;
  s.p = vec4f(p * 2.0 - 1.0, 0.0, 1.0); s.uv = (vec2f(p.x, 1.0 - p.y) - 0.5) * q.janela.xy + q.janela.zw; return s;
}
fn da_vista(p: vec3f) -> vec3f {   // na imagem que a câmera a caminho veria, e a distância
  let d = p - q.v_olho.xyz; let z = dot(d, q.v_frente.xyz);
  return vec3f(vec2f(dot(d, q.v_direita.xyz) / (q.v_olho.w * q.direita.w), -dot(d, q.v_cima.xyz) / q.v_olho.w) / z * 0.5 + 0.5, z);
}
fn m(uv: vec2f) -> vec3f { return textureSampleLevel(mapa, am, uv, 0.0).rgb; }
fn cor(uv: vec2f) -> vec3f { return textureSampleLevel(imagem, am, uv, q.sol.z).rgb; }
// Na passagem: o ponto da imagem que a câmera a caminho vê naquele alvo. A conta parte de longe, do meio e de perto, porque na
// beira do tronco há mais de uma resposta; vale a mais próxima que confere ou, se nenhuma (o que a imagem não via), o fundo, com z baixo: ali quem mostra é a outra.
// O contorno do que está na frente, já na parte do fundo: tem a cor misturada dos dois.
fn contorno(uv: vec2f) -> f32 {
  let r = vec2f(0.0028 / q.direita.w, 0.0028); let z = longe(m(uv).r);
  let perto = min(min(longe(m(uv + vec2f(r.x, 0.0)).r), longe(m(uv - vec2f(r.x, 0.0)).r)), min(longe(m(uv + vec2f(0.0, r.y)).r), longe(m(uv - vec2f(0.0, r.y)).r)));
  return smoothstep(0.82, 0.62, perto / min(z, CEU)) * smoothstep(20.0, 14.0, perto);
}
// O céu fica logo atrás das copas distantes: a 300 m, cada folha recortada contra ele abriria um buraco.
const CEU = 38.0;
fn achar(alvo: vec2f) -> vec3f {
  let n = alvo * 2.0 - 1.0;
  let olhar = normalize(q.v_frente.xyz + q.v_direita.xyz * n.x * q.v_olho.w * q.direita.w - q.v_cima.xyz * n.y * q.v_olho.w);
  var partidas = array<f32, 3>(CEU, 13.0, 6.0); var melhor = vec3f(alvo, 0.0); var perto = 1e9; var fundo = 0.0;
  for (var i = 0u; i < 3u; i++) {
    var t = partidas[i]; var uv = vec2f(0.0); var p = vec3f(0.0);
    for (var k = 0u; k < 5u; k++) {
      uv = clamp(projeta(q.v_olho.xyz + olhar * t).xy, vec2f(0.0), vec2f(1.0));
      let z = min(longe(m(uv).r), CEU); p = q.olho.xyz + raio(uv) * z; t = distance(p, q.v_olho.xyz);
      if (perto >= 1e9 && z > fundo) { fundo = z; melhor = vec3f(uv, 0.0); }
    }
    let erro = distance(da_vista(p).xy * vec2f(q.direita.w, 1.0), alvo * vec2f(q.direita.w, 1.0));
    if (erro < 0.006 && t < perto) { melhor = vec3f(uv, 1.0 - smoothstep(0.002, 0.006, erro)); perto = t; }
  }
  return melhor;
}
@fragment fn fs_fundo(e: Fundo) -> @location(0) vec4f {
  let t = q.cima.w;
  // paralaxe: o que está perto anda mais que o fundo
  var uv = e.uv; var achado = 1.0; if (q.v_direita.w > 0.5) { let r = achar(uv); uv = r.xy; achado = r.z; }
  let na_imagem_uv = uv; let z0 = longe(m(uv).r); uv += q.mouse.xy * (1.0 / max(z0, 2.5) - 1.0 / 40.0);
  let d = m(uv); let z = longe(d.r); let p = q.olho.xyz + raio(uv) * z;
  var c: vec3f;
  let ve = na_imagem(vento(p, t), z);
  let folha = max(d.g, m(uv - ve).g);
  if (z > 200.0 && folha < 0.02) {
    // nuvens: duas passadas defasadas de um deslocamento curto; perto das folhas não se mexe
    let f = vec2f(0.010, -0.0012); let a = fract(t / 26.0); let b = fract(a + 0.5);
    let ua = uv - f * (a - 0.5); let ub = uv - f * (b - 0.5); let base = cor(uv); let ma = m(ua); let mb = m(ub); let aqui = smoothstep(0.93, 1.0, d.r);
    let ca = mix(base, cor(ua), aqui * smoothstep(0.93, 1.0, ma.r) * smoothstep(0.03, 0.0, ma.g)); let cb = mix(base, cor(ub), aqui * smoothstep(0.93, 1.0, mb.r) * smoothstep(0.03, 0.0, mb.g));
    c = mix(cb, ca, 1.0 - abs(a * 2.0 - 1.0));
  } else if (d.b > 0.15) {
    let k = vec2f(sin(p.x * 5.0 + t * 1.3) + sin(p.z * 7.3 - t * 1.7), sin(p.z * 9.0 + t * 1.9) + sin((p.x + p.z) * 5.7 - t * 1.1));
    let agua = smoothstep(0.35, 0.95, d.b); let base = cor(uv); let u2 = uv + k * vec2f(0.0011, 0.0016) * agua / (1.0 + z * 0.05);
    c = mix(base, cor(u2), agua * smoothstep(0.35, 0.85, m(u2).b));
    c += q.clarao.rgb * (1.0 - 0.55 * q.hora.x) * smoothstep(0.90, 1.0, ruido(p.xz * 9.0 + vec2f(t * 0.9, -t * 0.6))) * 0.35 * smoothstep(0.35, 0.8, c.g) * agua;
  } else {
    c = cor(uv - ve * smoothstep(0.02, 0.5, folha));
    if (folha > 0.05) {   // folha que vira e pisca ao sol
      let g = ruido(p.xy * 9.0 + p.z * 7.0 + vec2f(t * 0.30, 0.0)) * ruido(p.zy * 13.0 - vec2f(0.0, t * 0.42));
      let dourado = smoothstep(0.04, 0.24, c.r - c.b);   // só a folha brilha, não o céu entre elas
      c *= 1.0 + folha * dourado * (smoothstep(0.30, 0.75, g) * 0.20 - 0.02) * (1.0 - 0.4 * q.hora.x);
    } else if (p.y < 0.35 && z < 45.0) {   // manchas de sol andando no piso
      c *= 1.0 + 0.16 * (1.0 - q.hora.x) * (ruido(p.xz * 0.85 + vec2f(sin(t * 0.5), cos(t * 0.37)) * 0.35) - 0.5) * smoothstep(14.0, 4.0, length(p.xz - vec2f(3.0, 4.0)));
    }
  }
  // feixes: seis momentos traçados, em volta
  let a = textureSampleLevel(feixes_a, am, uv, 0.0).rgb; let b = textureSampleLevel(feixes_b, am, uv, 0.0).rgb;
  var v = array<f32, 6>(a.r, a.g, a.b, b.r, b.g, b.b); let f = fract(t / 21.0) * 6.0; let i = u32(f);
  let fe = pow(mix(v[i % 6u], v[(i + 1u) % 6u], smoothstep(0.0, 1.0, fract(f))), 1.7);   // fecha o vão entre os raios: riscos, não névoa
  let po = 0.86 + 0.14 * ruido(uv * vec2f(9.0, 5.0) + vec2f(t * 0.10, -t * 0.05));
  c = 1.0 - (1.0 - c) * (1.0 - min(q.feixe.rgb * q.feixe.w * fe * po * (0.92 + 0.08 * sin(t * 0.6)), vec3f(0.92)));
  let s = (uv - q.sol.xy) * vec2f(q.direita.w, 1.0); let br = exp(-dot(s, s) * 9.0) * q.clarao.w * (1.0 + 0.23 * sin(t * 0.8));
  c = 1.0 - (1.0 - c) * (1.0 - q.clarao.rgb * br);
  // Na passagem a vista de perto entra sem moldura dentro da de longe.
  let ate = min(min(na_imagem_uv.x, 1.0 - na_imagem_uv.x), min(na_imagem_uv.y, 1.0 - na_imagem_uv.y));
  var forca = q.frente.w;
  if (q.v_cima.w > 0.5) {   // fora da imagem não há o que esticar: ali é sempre a outra
    let falta = 1.0 - achado * (1.0 - contorno(na_imagem_uv));
    forca *= smoothstep(0.0, max(0.14 * q.v_frente.w, 0.004), ate) * (1.0 - falta * q.v_frente.w);
  }
  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)) * forca, forca);
}

struct Ponto { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) cor: vec4f, @location(2) @interpolate(flat) tipo: u32 }
fn projeta(p: vec3f) -> vec3f {   // imagem (uv) e distância
  let d = p - q.olho.xyz; let z = dot(d, q.frente.xyz);
  return vec3f(vec2f(dot(d, q.direita.xyz) / (q.olho.w * q.direita.w), -dot(d, q.cima.xyz) / q.olho.w) / z * 0.5 + 0.5, z);
}
fn canto(i: u32) -> vec2f { return vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0; }
fn escondido(uv: vec2f, dist: f32) -> f32 {
  let k = m(uv); return smoothstep(-0.5, 0.35, longe(k.r) - dist) * step(abs(uv.x - 0.5), 0.6);
}
fn na_tela(uv: vec2f, z: f32) -> vec2f {
  let u = uv - q.mouse.xy * (1.0 / max(z, 2.5) - 1.0 / 40.0); return ((u - q.janela.zw) / q.janela.xy) * vec2f(2.0, -2.0);
}
// Luzes: os números do Emitter23 original (vida 8 s, casca de 6 a 9 m, tamanho 0,07 a 0,18 m, três pulsos), e mais algumas.
@vertex fn vs_luz(@builtin(vertex_index) vi: u32, @builtin(instance_index) n: u32) -> Ponto {
  let i = f32(n); let vida = 8.0; let t = q.cima.w + h1(i + 0.3) * vida; let volta = floor(t / vida); let k = fract(t / vida); let s = i * 7.13 + volta * 3.77;
  var p: vec3f; let an = h1(s) * 2.0 * PI; let perto = n % 7u == 0u;
  if (n % 3u != 0u) { let r = mix(6.0, 9.0, h1(s + 1.0)); let e = mix(0.52, 0.87, h1(s + 2.0)); p = vec3f(sin(e) * cos(an) * r, cos(e) * r - 2.15, sin(e) * sin(an) * r); }
  else { let r = mix(1.2, 11.0, sqrt(h1(s + 1.0))); p = vec3f(cos(an) * r, mix(0.4, 5.5, h1(s + 2.0)), sin(an) * r); }
  if (perto) { p = mix(q.v_olho.xyz, p, mix(0.38, 0.68, h1(s + 6.0))); p.y = mix(0.3, 2.6, h1(s + 7.0)); }
  let v = (vec3f(h1(s + 3.0), h1(s + 4.0), h1(s + 5.0)) * 2.0 - 1.0) * vec3f(0.3, 0.06, 0.3) - vec3f(0.0, 0.10, 0.0);
  p += v * k * vida + vec3f(sin(t * 0.9 + s), sin(t * 0.7 + s * 2.0) * 0.6, cos(t * 0.8 + s)) * 0.12;
  let cresce = select(mix(1.0, 0.1, (k - 0.62) / 0.38), mix(0.1, 1.0, k / 0.62), k < 0.62);
  let pulso = 0.62 + 0.38 * cos(k * 3.0 * 2.0 * PI); let entra = smoothstep(0.0, 0.13, k) * smoothstep(1.0, 0.72, k);
  let o = da_vista(p); let na = projeta(p); let tam = mix(0.07, 0.18, h1(s + 8.0)) * cresce * 1.1; var s_: Ponto;
  let g = canto(vi); let meia = clamp(tam / (2.0 * o.z * q.v_olho.w), q.mouse.w, 0.021);
  s_.p = vec4f(na_tela(o.xy, o.z) + g * vec2f(meia / q.mouse.z, meia) * 2.0 / q.janela.y, 0.0, 1.0); s_.uv = g; s_.tipo = 0u;
  // De noite a árvore é encantada: entre as douradas há algumas azuladas, e todas brilham mais.
  let quente = mix(mix(vec3f(1.0, 0.80, 0.34), vec3f(1.0, 0.97, 0.82), h1(s + 9.0)), vec3f(0.50, 0.88, 1.0), q.hora.y * step(0.74, h1(s + 10.0)));
  s_.cor = vec4f(quente, entra * pulso * escondido(na.xy, na.z) * q.frente.w * select(1.0, 0.0, o.z < 0.6) * mix(1.0, 0.35, smoothstep(0.93, 1.0, m(na.xy).r)));
  return s_;
}
@vertex fn vs_folha(@builtin(vertex_index) vi: u32, @builtin(instance_index) n: u32) -> Ponto {
  let i = f32(n) + 400.0; let vida = mix(11.0, 17.0, h1(i)); let t = q.cima.w + h1(i + 0.7) * vida; let volta = floor(t / vida); let k = fract(t / vida); let s = i * 5.31 + volta * 2.93;
  let an = h1(s) * 2.0 * PI; let r = 9.5 * sqrt(h1(s + 1.0)); let alto = mix(4.5, 8.5, h1(s + 2.0));
  var p = vec3f(cos(an) * r, alto * (1.0 - k * 1.02), sin(an) * r);
  if (n % 4u == 0u) { p = mix(q.v_olho.xyz, p, 0.42); p.y = mix(5.0, 0.0, k); }
  p += vec3f(sin(t * 1.1 + s) * 0.55 + k * 1.3, 0.12 * sin(t * 2.2 + s), cos(t * 0.9 + s) * 0.5 - k * 0.8);
  let g1 = t * mix(1.2, 2.6, h1(s + 3.0)) + s; let g2 = t * mix(0.7, 1.6, h1(s + 4.0));
  let x = vec3f(cos(g1), sin(g1) * 0.55, sin(g2) * 0.6); let y = normalize(cross(x, vec3f(sin(g2), 0.35, cos(g1 * 0.7)))); let g = canto(vi); let tam = mix(0.055, 0.085, h1(s + 5.0));
  let mundo = p + normalize(x) * g.x * tam * 0.62 + y * g.y * tam; let o = da_vista(mundo); let c = projeta(p); var s_: Ponto;
  s_.p = vec4f(na_tela(o.xy, o.z), 0.0, 1.0); s_.uv = g; s_.tipo = 1u;
  let luz = 0.55 + 0.55 * abs(dot(normalize(cross(x, y)), normalize(vec3f(0.5, 0.75, 0.4))));
  let tom = mix(vec3f(0.93, 0.66, 0.14), mix(vec3f(0.80, 0.36, 0.10), vec3f(0.72, 0.74, 0.20), step(0.75, h1(s + 7.0))), step(0.55, h1(s + 6.0)));
  s_.cor = vec4f(tom * luz * mix(vec3f(1.0), vec3f(0.42, 0.44, 0.56), q.hora.y), smoothstep(0.0, 0.06, k) * smoothstep(1.0, 0.95, k) * escondido(c.xy, c.z) * q.frente.w * step(0.7, c.z)); return s_;
}
@fragment fn fs_ponto(e: Ponto) -> @location(0) vec4f {
  let w = fwidth(e.uv.x);
  if (e.tipo == 1u) {
    let v = e.uv.y * 0.5 + 0.5; let meia = sin(PI * pow(max(v, 0.0), 0.72)) * (1.0 - 0.18 * v);
    let a = smoothstep(meia, meia - 1.5 * w - 0.02, abs(e.uv.x)) * e.cor.a; return vec4f(e.cor.rgb * (1.0 - 0.25 * smoothstep(0.14, 0.0, abs(e.uv.x))) * a, a);
  }
  let r = length(e.uv); let raios = pow(max(0.0, 1.0 - abs(e.uv.x) * 9.0 * (0.25 + r)), 2.0) + pow(max(0.0, 1.0 - abs(e.uv.y) * 9.0 * (0.25 + r)), 2.0);
  let l = (exp(-r * r * 34.0) * 1.5 + exp(-r * r * 6.0) * 0.42 + raios * 0.30 * (1.0 - r)) * smoothstep(1.0, 0.7, r) * e.cor.a;
  return vec4f(mix(e.cor.rgb, vec3f(1.0), exp(-r * r * 60.0)) * l, 0.0);   // só soma luz
}
`;
