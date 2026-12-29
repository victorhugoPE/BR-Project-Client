
// A sombra do corpo: a malha achatada na direção do sol. As cópias (instâncias) se abrem em volta com força menor: a
// borda fica macia, mais larga quanto mais alta a parte que a faz.
struct Osso { l0: vec4f, l1: vec4f, l2: vec4f }
@group(1) @binding(1) var<storage, read> ossos: array<Osso>;
const POR_ANEL = 8u;
const ANEIS = 4u;

@vertex
fn vs(
  @location(0) posicao: vec3f,
  @location(1) normal: vec4f,
  @location(2) uv: vec2f,
  @location(3) indices: vec4u,
  @location(4) pesos: vec4f,
  @builtin(instance_index) copia: u32,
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
  let mundo = (cena.modelo * vec4f(dot(a, v), dot(b, v), dot(c, v), 1.0)).xyz;
  let sol = cena.direcao[0].xyz;
  var anel = 0u;
  var desvio = vec2f(0.0);
  if copia > 0u {
    anel = 1u + (copia - 1u) / POR_ANEL;
    let g = (f32(copia) + 0.5 * f32(anel)) * 6.2831853 / f32(POR_ANEL);
    desvio = vec2f(cos(g), sin(g)) * 0.026 * f32(anel);
  }
  let alto = max(mundo.y - PISO, 0.0);
  let inclinada = sol.xz / max(sol.y, 0.15) + desvio;
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(mundo.x - inclinada.x * alto, PISO, mundo.z - inclinada.y * alto, 1.0);
  s.alfa = 0.74 * cena.ceu.w * (1.0 - f32(anel) / f32(ANEIS + 1u)) * mix(1.0, 0.78, clamp(alto * 2.0, 0.0, 1.0));
  s.disco = vec2f(0.0);
  return s;
}
