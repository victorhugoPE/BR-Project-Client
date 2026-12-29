struct Camera {
  vista_projecao: mat4x4f,
  olho: vec3f,
  tempo: f32,
  tom: vec4f,   // curva ligada, exposição, contraste, saturação
}
@group(0) @binding(0) var<uniform> camera: Camera;

// Ligada: o alvo é visto sem sRGB, o shader grava a cor já codificada e a placa soma e mistura
// nesses valores, como o canvas do cliente anterior sem passada final. Desligada: alvo sRGB, mistura linear.
override SAIDA_SRGB: bool = false;
// Ligada: a sombra sabe misturar dois mapas (`sombra.wgsl`). Fixa por placa, e não um uniforme: no
// Adreno o caminho que não se usa também gasta registradores.
override SOMBRA_PASSA: bool = false;

fn codificar(c: vec3f) -> vec3f {
  let p = max(c, vec3f(0.0));
  return select(1.055 * pow(p, vec3f(1.0 / 2.4)) - 0.055, p * 12.92, p <= vec3f(0.0031308));
}
// Cor linear sem acabamento (nomes, ícones, formas e o que já passou por ele).
fn na_saida(c: vec3f) -> vec3f {
  if (SAIDA_SRGB) { return codificar(c); }
  return c;
}
// Última linha de um shader de cor. A curva ACES só existe no caminho linear, como no cliente anterior, onde
// ela é da passada final.
fn saida(cor: vec3f) -> vec3f {
  if (SAIDA_SRGB) { return codificar(cor); }
  return acabamento(cor);
}

// O que o cliente anterior faz com a cor no fim. Por padrão só corta em 1 (é a imagem que os jogadores veem:
// ACES desligado nas opções); com a opção ligada, a curva ACES (Narkowicz), contraste e saturação
// da passada final do cliente anterior, aplicados por material. A gama é de `saida`.
fn acabamento(cor: vec3f) -> vec3f {
  var c = clamp(cor, vec3f(0.0), vec3f(1.0));
  if (camera.tom.x < 0.5) { return c; }
  let x = c * camera.tom.y;
  c = clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  c = pow(c, vec3f(camera.tom.z));
  return mix(vec3f(dot(c, vec3f(0.2126, 0.7152, 0.0722))), c, camera.tom.w);
}
