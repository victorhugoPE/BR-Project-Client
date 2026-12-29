struct Ceu {
  zenite: vec4f, horizonte: vec4f, brilho: vec4f, nuvem: vec4f, nuvem_escura: vec4f, cor_sol: vec4f,
  nevoa: vec4f,
  sol: vec4f, lua: vec4f, lua_direita: vec4f, lua_cima: vec4f,
  estrelas: mat3x3f,
  desvio_a: vec4f, desvio_b: vec4f, desvio_c: vec4f,   // c: cirros.xy, cobertura, força dos cirros
  a: vec4f,   // noite, sol visível, lua visível, fase
  b: vec4f,   // por do sol, nublado, livre, tempo
  c: vec4f,   // mistura da névoa, faixa, véu, celular
}
@group(2) @binding(0) var<uniform> ceu: Ceu;
@group(2) @binding(1) var ruido: texture_2d_array<f32>;
@group(2) @binding(2) var lua_tex: texture_2d_array<f32>;

const RAIO_LUA: f32 = 0.032;
const RAIO_SOL: f32 = 0.020;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) ndc: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> Saida {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  var s: Saida;
  // Z invertido: 0 é o infinito, só aparece onde nada foi desenhado.
  s.posicao = vec4f(p, 0.0, 1.0);
  s.ndc = p;
  return s;
}

fn hash13(q: vec3f) -> f32 {
  var p3 = fract(q * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
fn hash33(q: vec3f) -> vec3f {
  var p3 = fract(q * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

fn estrelas(sd: vec3f, celular: bool) -> vec3f {
  let p = sd * select(210.0, 150.0, celular);
  let c = floor(p);
  let h = hash13(c);
  if (h > select(0.12, 0.10, celular)) { return vec3f(0.0); }
  let j = hash33(c) * 0.6 + 0.2;
  let d = length(fract(p) - j);
  let b = 0.25 + 0.75 * pow(hash13(c + 17.0), 5.0);
  let tw = 0.7 + 0.3 * sin(ceu.b.w * (1.5 + h * 40.0) + h * 300.0);
  let s = (1.0 - smoothstep(0.0, 0.28, d)) * b * tw;
  return mix(vec3f(0.70, 0.80, 1.0), vec3f(1.0, 0.86, 0.68), hash13(c + 5.0)) * s * 2.2;
}

fn r(uv: vec2f) -> vec4f {
  // O cliente anterior carrega o ruído de cabeça para baixo (flipY do three).
  return textureSample(ruido, repetir, vec2f(uv.x, -uv.y), 0);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let celular = ceu.c.w > 0.5;
  let longe = g.inv_vp * vec4f(e.ndc, 0.5, 1.0);
  let d = normalize(longe.xyz / longe.w - camera.olho);
  let h = d.y;
  let hp = max(h, 0.0);
  let sol_dir = ceu.sol.xyz;
  let sol_vis = ceu.a.y;
  let nublado = ceu.b.y;
  let veu = ceu.c.z;

  var col = mix(ceu.horizonte.rgb, ceu.zenite.rgb, pow(hp, 0.5));
  let sxz = normalize(sol_dir.xz + vec2f(1e-5));
  let az = dot(normalize(d.xz + vec2f(1e-5)), sxz);
  let baixo = 1.0 - smoothstep(0.0, 0.38, hp);
  col = mix(col, ceu.brilho.rgb, ceu.b.x * pow(clamp(az * 0.5 + 0.5, 0.0, 1.0), 3.0) * baixo * 0.8);
  let cs = dot(d, sol_dir);
  let cs01 = max(cs, 0.0);
  col += ceu.brilho.rgb * (pow(cs01, 6.0) * 0.18 + pow(cs01, 64.0) * 0.45) * sol_vis * (1.0 - nublado * 0.85);

  // As leituras de textura vêm antes dos desvios (fluxo uniforme).
  let uv = d.xz / (hp + 0.07);
  let massa = r(uv * 0.42 + ceu.desvio_a.xy).r;
  let fofo = r(uv * 1.10 + ceu.desvio_a.zw).g;
  var det = 0.5;
  var campo = massa;
  var para_o_sol = massa;
  if (!celular) {
    det = r(uv * 3.70 + ceu.desvio_b.xy).b;
    campo = r(uv * 0.06 + ceu.desvio_b.zw).r;
    para_o_sol = r((uv + sxz * 0.12) * 0.42 + ceu.desvio_a.xy).r;
  }
  var cuv = d.xz / (hp + 0.14);
  cuv = vec2f(cuv.x * 0.8 - cuv.y * 0.6, cuv.x * 0.6 + cuv.y * 0.8) * 0.16;
  let ci = r(cuv * vec2f(1.0, 0.35) + ceu.desvio_c.xy).a;
  let m = vec2f(dot(d, ceu.lua_direita.xyz), dot(d, ceu.lua_cima.xyz)) / RAIO_LUA;
  var limpo = 1.0;
  var noite = vec3f(0.0);
  if (ceu.a.x > 0.01) {
    noite += estrelas(ceu.estrelas * d, celular);
    noite *= ceu.a.x * smoothstep(-0.02, 0.12, h);
  }
  if (ceu.a.z > 0.01) {
    let cm = dot(d, ceu.lua.xyz);
    col += vec3f(0.55, 0.62, 0.8) * pow(max(cm, 0.0), 180.0) * 0.12 * ceu.a.z;
    let r2 = dot(m, m);
    if (cm > 0.995 && r2 < 1.0) {
      let n = vec3f(m, sqrt(1.0 - r2));
      let ph = ceu.a.w * 6.2831853;
      let l = vec3f(sin(ph), 0.0, -cos(ph));
      let lit = smoothstep(-0.08, 0.12, dot(n, l));
      // Só o disco lê a textura da lua.
      let lua = textureSampleLevel(lua_tex, prender, vec2f(m.x, -m.y) * 0.5 + 0.5, 0, 0.0);
      let cor_lua = lua.rgb * lua.rgb * (lit * 1.9 + 0.05) * (0.75 + 0.25 * n.z);
      noite = mix(noite, cor_lua, lua.a * ceu.a.z);
    }
  }
  if (sol_vis > 0.01) {
    let disco = smoothstep(cos(RAIO_SOL * 1.25), cos(RAIO_SOL), cs);
    col += ceu.cor_sol.rgb * disco * 6.0 * sol_vis * (1.0 - 0.7 * veu);
  }

  var dens = 0.0;
  var nuvem = vec3f(0.0);
  if (h > -0.02) {
    let n = massa * 0.52 + fofo * 0.36 + det * 0.12;
    let cov = clamp(ceu.desvio_c.z + (campo - 0.5) * 0.45, 0.0, 1.0);
    let lo = 1.0 - cov;
    dens = smoothstep(lo, lo + 0.18 + 0.12 * nublado, n) * smoothstep(-0.02, 0.10, h);
    dens = max(dens, smoothstep(0.55, 1.0, nublado) * 0.88 * smoothstep(-0.02, 0.06, h));
    var sombra = mix(1.05, 0.62, dens);
    if (!celular) { sombra = clamp(0.78 + (massa - para_o_sol) * 2.4 - dens * 0.25, 0.3, 1.15); }
    nuvem = mix(ceu.nuvem_escura.rgb, ceu.nuvem.rgb, sombra);
    nuvem += ceu.brilho.rgb * pow(cs01, 10.0) * (1.0 - dens) * 0.9 * sol_vis;
    nuvem = mix(nuvem, ceu.horizonte.rgb, (1.0 - smoothstep(0.0, 0.30, hp)) * 0.55);
    let cd = smoothstep(0.58, 0.95, ci) * ceu.desvio_c.w * smoothstep(0.0, 0.15, h) * (1.0 - dens);
    col = mix(col, ceu.nuvem.rgb * 0.95 + ceu.brilho.rgb * 0.15, cd * 0.45);
    limpo = (1.0 - dens) * (1.0 - cd * 0.6);
  }
  col += noite * limpo * (1.0 - nublado);
  col = mix(col, nuvem, dens);

  col = mix(col, ceu.nevoa.rgb, (1.0 - smoothstep(-0.03, ceu.c.y + 0.12 * nublado, h)) * ceu.c.x);
  col = mix(col, ceu.nevoa.rgb, veu * (1.0 - 0.3 * hp));
  if (computador()) { return vec4f(fim(col, vec4f(0.0)), 1.0); }
  return vec4f(saida(luar(col)), 1.0);
}
