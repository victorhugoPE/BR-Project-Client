
// O escuro do contato, junto aos pés.
@vertex
fn vs(@builtin(vertex_index) i: u32) -> Saida {
  var cantos = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let q = cantos[i];
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(q.x * cena.placa.x * 1.15, PISO, q.y * cena.placa.x * 0.95, 1.0);
  s.alfa = 0.66;
  s.disco = q;
  return s;
}
