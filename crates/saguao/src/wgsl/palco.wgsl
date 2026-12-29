// Losango sob o personagem. Vértices 0..6: preenchimento; 6..54: 8 arestas de 1 ponto.
// Sem sombra de contato: o cliente anterior a desenha em lote (`ShadowBatch`) só na cena do jogo.
struct Cena {
  modelo: mat4x4f,
  ambiente: vec4f,
  ceu: vec4f,
  solo: vec4f,
  direcao: array<vec4f, 3>,
  cor: array<vec4f, 3>,
  peito: vec4f,
  peito_cor: vec4f,
  placa: vec4f,
}
@group(1) @binding(0) var<uniform> cena: Cena;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) @interpolate(flat) contorno: u32,
  @location(1) @interpolate(flat) alfa: f32,
}

fn canto(i: u32, r: f32) -> vec4f {
  var p = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(-1.0, 0.0), vec2f(0.0, -1.0));
  let c = p[i % 4u] * r * cena.placa.x;
  return camera.vista_projecao * vec4f(c.x, 0.002, c.y, 1.0);
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> Saida {
  var s: Saida;
  if i < 6u {
    var cantos = array<u32, 6>(0u, 1u, 2u, 0u, 2u, 3u);
    s.posicao = canto(cantos[i], 1.0);
    s.contorno = 0u;
    s.alfa = 0.6;
  } else {
    let j = i - 6u;
    let aresta = j / 6u;
    let fora = aresta >= 4u;
    let r = select(1.0, 0.58, fora);
    let a = canto(aresta % 4u, r);
    let b = canto(aresta % 4u + 1u, r);
    let alvo = cena.placa.yz;
    let dir = normalize((b.xy / b.w - a.xy / a.w) * alvo);
    let lado = vec2f(-dir.y, dir.x) / alvo;
    var ponta = array<u32, 6>(0u, 1u, 1u, 0u, 1u, 0u);
    var sinal = array<f32, 6>(-1.0, -1.0, 1.0, -1.0, 1.0, 1.0);
    let v = j % 6u;
    var p = a;
    if ponta[v] == 1u { p = b; }
    s.posicao = vec4f(p.xy + lado * sinal[v] * p.w, p.zw);
    s.contorno = 1u;
    s.alfa = select(0.75, 0.4, fora);
  }
  return s;
}

fn aces_do_three(cor: vec3f, exposicao: f32) -> vec3f {
  let entrada = mat3x3f(
    vec3f(0.59719, 0.07600, 0.02840),
    vec3f(0.35458, 0.90834, 0.13383),
    vec3f(0.04823, 0.01566, 0.83777));
  let saida = mat3x3f(
    vec3f(1.60475, -0.10208, -0.00327),
    vec3f(-0.53108, 1.10813, -0.07276),
    vec3f(-0.07367, -0.00605, 1.07602));
  let v = entrada * (cor * exposicao / 0.6);
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(saida * (a / b), vec3f(0.0), vec3f(1.0));
}

fn para_srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

fn de_srgb(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  // #14110c e #c9a55a: o three também passa o material liso pelo ACES.
  let base = select(vec3f(201.0, 165.0, 90.0), vec3f(20.0, 17.0, 12.0), e.contorno == 0u) / 255.0;
  let pronto = para_srgb(aces_do_three(de_srgb(base), cena.ambiente.w));
  let c = pronto * e.alfa;
  return vec4f(select(de_srgb(c), c, SAIDA_SRGB), e.alfa);
}
