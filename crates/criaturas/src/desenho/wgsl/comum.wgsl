struct Luz {
  ambiente: vec4f,
  ceu: vec4f,
  solo: vec4f,
  sol: vec4f,
  direcao: vec4f,
  nevoa_cor: vec4f,
  nevoa_linear: vec4f,
  atm: vec4f,
  atm_sol: vec4f,
  atm_cor_sol: vec4f,
  atm_borda: vec4f,
  pontual_pos: array<vec4f, 20>,   // w: alcance (0 encerra)
  pontual_cor: array<vec4f, 20>,   // w: queda
}
@group(1) @binding(0) var<uniform> luz: Luz;

// Névoa do cliente anterior (fog-atmos.js). `cor_base` preta para o material que soma. Com `SAIDA_SRGB` a cor
// já sai codificada.
fn neblina(cor: vec3f, mundo: vec3f, cor_base: vec3f) -> vec3f {
  var tom = cor_base;
  var fator = 0.0;
  var brilho = 0.0;
  let raio = mundo - camera.olho;
  let dist = length(raio);
  if luz.atm.w > 0.5 {
    let dir = raio / max(dist, 1e-4);
    let k = dir.y * luz.atm.y;
    let kd = k * dist;
    var integral = 1.0;
    if abs(kd) > 1e-3 { integral = (1.0 - exp(-kd)) / kd; }
    var od = luz.atm.x * exp(-(camera.olho.y - luz.atm.z) * luz.atm.y) * dist * integral;
    od *= max(dist - luz.atm_borda.z, 0.0) / max(dist, 1e-4);
    fator = min(1.0 - exp(-max(od, 0.0)), luz.atm_cor_sol.w);
    fator = max(fator, smoothstep(luz.atm_borda.x, luz.atm_borda.y, dist));
    brilho = pow(max(dot(dir, luz.atm_sol.xyz), 0.0), 8.0) * luz.atm_sol.w;
    tom = mix(cor_base, luz.atm_cor_sol.rgb, brilho);
  } else if luz.nevoa_linear.z > 0.5 {
    // Distância ao plano da câmera, como o `vFogDepth` do three.
    let profundidade = (camera.vista_projecao * vec4f(mundo, 1.0)).w;
    fator = smoothstep(luz.nevoa_linear.x, luz.nevoa_linear.y, profundidade);
  }
  if SAIDA_SRGB {
    // A mistura é sobre a cor codificada, e a cor do sol entra crua.
    let tinta = mix(codificar(cor_base), luz.atm_cor_sol.rgb, brilho);
    return mix(codificar(cor), tinta, fator);
  }
  return mix(cor, tom, fator);
}
