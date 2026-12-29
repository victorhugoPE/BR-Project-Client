// VertMeshEmitter: dois quadros do armazenamento, misturados pelo relógio da partícula.
@group(2) @binding(0) var<storage, read> quadros: array<vec4f>;

fn girar(q: vec4f, v: vec3f) -> vec3f {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

@vertex
fn vs(
  @location(0) vert: u32, @location(1) uv: vec2f,
  @location(2) centro: vec3f, @location(3) camada: u32, @location(4) quat: vec4f,
  @location(5) escala: vec3f, @location(6) estilo: u32, @location(7) cor: vec4f,
  @location(8) par: vec2u, @location(9) passo: f32,
) -> Saida {
  let local = mix(quadros[par.x + vert].xyz, quadros[par.y + vert].xyz, passo);
  let p = girar(quat, local * escala) + centro;
  let t = vec2f(uv.x, 1.0 - uv.y);
  return Saida(camera.vista_projecao * vec4f(p, 1.0), t, t, camada, estilo, cor, 0.0);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  return tingir(textureSample(mapas, amostra, e.uv, e.camada), e.cor, e.estilo);
}
