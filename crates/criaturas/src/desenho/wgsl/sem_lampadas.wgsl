// O par de `lampadas.wgsl` para quando nenhuma luz alcança a cena: desviar da conta com um `if` não
// alivia a placa do celular (moto g34, 28/12: 41 quadros por segundo contra 48).
struct Pontual { difuso: vec3f, reflexo: vec3f }
fn luz_pontual(p: vec3f, n: vec3f, v: vec3f, nv: f32) -> Pontual {
  return Pontual(vec3f(0.0), vec3f(0.0));
}
