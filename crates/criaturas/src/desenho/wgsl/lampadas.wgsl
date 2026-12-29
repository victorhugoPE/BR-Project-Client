// Tocha, braseiros e lampiões (`mundo/src/comum.wgsl`, `luz_lampadas`): o difuso sai dividido
// por PI, o brilho à parte.
struct Pontual { difuso: vec3f, reflexo: vec3f }
fn luz_pontual(p: vec3f, n: vec3f, v: vec3f, nv: f32) -> Pontual {
  var s = Pontual(vec3f(0.0), vec3f(0.0));
  for (var i = 0u; i < 20u; i++) {
    let alcance = luz.pontual_pos[i].w;
    if alcance <= 0.0 { break; }
    let d = luz.pontual_pos[i].xyz - p;
    let r = length(d);
    let k = clamp(1.0 - pow(r / alcance, 4.0), 0.0, 1.0);
    let queda = k * k / max(pow(r, luz.pontual_cor[i].w), 0.01);
    let l = d / max(r, 0.001);
    let nl = max(dot(n, l), 0.0);
    let chega = luz.pontual_cor[i].rgb * nl * queda;
    s.difuso += chega;
    if nl > 0.0 { s.reflexo += chega * brilho(n, v, l, nl, nv); }
  }
  s.difuso *= 0.3183099;
  return s;
}
