// O chão molhado da garoa e da chuva. `g.chuva`: quanto molhou, poças, anéis dos pingos, e 1 quando o
// mapa de sombra já olha de cima: aí ele diz o que está debaixo de telhado, e lá fica seco.
// Chão, prédios e objetos sólidos só levam isto com o tempo ruim (`tempo.rs`); no seco, `seco.wgsl`.
const MOLHADO: bool = true;

fn ceu_aberto(p: vec3f, n: vec3f) -> f32 {
  if (g.chuva.w < 0.5 || sombra.forca.w < 0.5) { return 1.0; }
  return mix(smoothstep(0.15, 0.75, sombra_luz(sombra_parada, p, n)), 1.0, sombra_sumico(p));
}

fn sorte_da_gota(q: vec3f) -> vec4f {
  var v = fract(q.xyzx * vec4f(0.1031, 0.1030, 0.0973, 0.1099));
  v += dot(v, v.wzxy + 33.33);
  return fract((v.xxyz + v.yzzw) * v.zywx);
}

// Anéis que os pingos abrem: um por quadradinho, cada um na sua hora. xy: inclinação; z: o toque da gota.
fn aneis(q: vec2f) -> vec3f {
  let casa = floor(q);
  let fase = sorte_da_gota(vec3f(casa, 7.0));
  let t = g.tinta.w * (1.1 + 0.7 * fase.y) + fase.x * 9.0;
  let s = sorte_da_gota(vec3f(casa, floor(t)));
  if (s.z > g.chuva.z) { return vec3f(0.0); }
  let idade = fract(t);
  let d = q - casa - (0.28 + 0.44 * s.xy);
  let r = length(d);
  let frente = r - idade * 0.42;
  let onda = sin(frente * 62.0) * exp(-frente * frente * 420.0) * (1.0 - idade) * (1.0 - idade);
  return vec3f(d / max(r, 0.01) * onda, smoothstep(0.075, 0.0, r) * smoothstep(0.16, 0.0, idade));
}

// Luz das lâmpadas espelhada no molhado: o que faz a rua brilhar de noite. O reflexo é um risco comprido
// na direção de quem olha, mais fino na poça que na pedra só úmida.
fn lampadas_no_molhado(p: vec3f, volta: vec3f, poca: f32) -> vec3f {
  var soma = vec3f(0.0);
  let lado = normalize(vec3f(volta.z, 0.0, -volta.x) + vec3f(1e-5, 0.0, 0.0));
  let fino = mix(26.0, 210.0, poca);
  let alto = mix(3.5, 14.0, poca);
  for (var i = 0u; i < 32u; i++) {
    let alcance = g.lampada_pos[i].w;
    if (alcance <= 0.0) { break; }
    let d = g.lampada_pos[i].xyz - p;
    let r = length(d);
    let k = clamp(1.0 - pow(r / alcance, 4.0), 0.0, 1.0);
    if (k <= 0.0) { continue; }
    let u = d / max(r, 0.001);
    let de_lado = dot(u, lado);
    let na_altura = u.y - volta.y;
    let risco = exp(-de_lado * de_lado * fino - na_altura * na_altura * alto) * step(0.0, dot(u.xz, volta.xz));
    soma += g.lampada_cor[i].rgb * risco * k * k / max(r, 0.6);
  }
  return soma;
}

/// Cor do ponto com a água por cima. `chao`: 1 pedra e terra, onde junta poça; 0 onde só escorre.
fn molhar(p: vec3f, n: vec3f, albedo: vec3f, luz: vec3f, chao: f32) -> vec3f {
  if (g.chuva.x <= 0.0) { return albedo * luz; }
  let w = g.chuva.x * ceu_aberto(p, n) * smoothstep(-0.5, 0.6, n.y);
  if (w <= 0.01) { return albedo * luz; }
  let v = p - camera.olho;
  let dist = length(v);
  let visto = v / max(dist, 1e-3);
  let m = vec2f(p.x, -p.z);
  let largo = textureSampleLevel(ruidos, repetir, m / 38.0, 0.0);
  let medio = textureSampleLevel(ruidos, repetir, m / 17.0 + 0.37, 0.0);
  // O grão da pedra tremula o reflexo; ao longe ele se perde.
  let miudo = (textureSampleLevel(ruidos, repetir, m / 5.0, 0.0).gb + textureSampleLevel(ruidos, repetir, m / 2.1 + 0.6, 0.0).bg - 1.0) / (1.0 + dist * 0.12);
  // A água se junta nos baixios e nas juntas da pedra (o escuro da textura), só no que é plano.
  let claro = dot(albedo, vec3f(0.30, 0.59, 0.11));
  let relevo = largo.r * 0.62 + medio.g * 0.24 + medio.r * 0.14 + (0.16 - min(claro, 0.32)) * 0.30;
  let limite = mix(1.02, 0.572, g.chuva.y);
  let plano = smoothstep(0.965, 0.992, n.y) * chao * (1.0 - smoothstep(22.0, 45.0, dist));
  // Beira macia: a pedra vai sumindo debaixo da água.
  let poca = smoothstep(limite - 0.01, limite + 0.10, relevo) * plano * smoothstep(0.55, 1.0, w);
  var anel = vec3f(0.0);
  if (g.chuva.z > 0.0 && dist < 13.0 && n.y > 0.8) {
    let longe = 1.0 - smoothstep(6.0, 13.0, dist);
    anel = aneis(m * 9.0);
    if (capricho()) { anel += aneis(m * 13.1 + 31.7); }
    anel *= longe;
  }
  // Molhada, a superfície escurece (a água enche os poros) e passa a espelhar.
  let encharcado = albedo * mix(1.0, 0.76, w) * mix(1.0, 0.80, poca);
  let aspera = normalize(n + vec3f(miudo.x, 0.0, miudo.y) * 0.16);
  let lisa = normalize(vec3f(anel.x * 0.85, 1.0, anel.y * 0.85));
  let normal = normalize(mix(aspera, lisa, poca));
  let volta = reflect(visto, normal);
  let rasante = pow(1.0 - clamp(dot(-visto, normal), 0.0, 1.0), 3.0);
  let ceu = mix(g.nev_cor.rgb, g.agua.rgb, sqrt(clamp(volta.y, 0.0, 1.0)));
  let espelha = mix(w * chao * (0.015 + 0.30 * min(rasante, 0.6)), 0.09 + 0.62 * rasante, poca);
  var cor = encharcado * luz * (1.0 - espelha) + ceu * espelha;
  if (g.lampada_pos[0].w > 0.0) {
    cor += lampadas_no_molhado(p, volta, poca) * mix(0.09 * w * chao, 0.24, poca);
  }
  // O respingo: um ponto claro onde a gota bate.
  return cor + anel.z * w * (ceu * 0.30 + luz * 0.06) * mix(0.45, 1.0, poca);
}
