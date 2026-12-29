fn girar(q: vec4f, v: vec3f) -> vec3f {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

@vertex
fn vs(
  @location(0) vert: vec3f, @location(1) uv: vec2f,
  @location(2) centro: vec3f, @location(3) camada: u32, @location(4) quat: vec4f,
  @location(5) escala: vec3f, @location(6) estilo: u32, @location(7) cor: vec4f,
) -> Saida {
  let p = girar(quat, vert * escala) + centro;
  // As texturas dos sprites vêm de baixo para cima; as UVs das malhas contam do topo.
  let t = vec2f(uv.x, 1.0 - uv.y);
  return Saida(camera.vista_projecao * vec4f(p, 1.0), t, t, camada, estilo, cor, 0.0);
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  return tingir(textureSample(mapas, amostra, e.uv, e.camada), e.cor, e.estilo);
}
