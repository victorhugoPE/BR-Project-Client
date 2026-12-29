// Quem inclui declara: `sombra: Sombra`, `sombra_mapa` e `sombra_parada`
// (texture_depth_2d_array) e `sombra_comparar` (sampler_comparison).
struct Sombra {
  matrizes: array<mat4x4f, 3>,
  foco: vec4f,      // pés do jogador; w: cascatas
  alcance: vec4f,   // começo e fim do sumiço, leituras, texel em uv
  recuo: vec4f,     // afastamento pela normal (m)
  forca: vec4f,     // quanto tira por canal; w: ligada
  centros: array<vec4f, 3>,   // jogador em uv; z: até onde a cascata vale (uv); w: metros por uv
  // Só com `SOMBRA_PASSA`: o mapa que está saindo, e x: quanto o novo já vale; y: camada dele; z: do antigo.
  antigas: array<mat4x4f, 3>,
  passagem: array<vec4f, 3>,
}

// 12 pontos bem espalhados num disco de raio 1.
const SOMBRA_DISCO = array<vec2f, 12>(
  vec2f(0.204, 0.0), vec2f(-0.261, 0.239), vec2f(0.040, -0.455), vec2f(0.329, 0.429),
  vec2f(-0.603, -0.107), vec2f(0.571, -0.363), vec2f(-0.191, 0.711), vec2f(-0.365, -0.701),
  vec2f(0.791, 0.289), vec2f(-0.815, 0.349), vec2f(0.376, -0.857), vec2f(0.302, 0.931));

struct PontoNoMapa {
  uv: vec2f,
  fundo: f32,
  longe: f32,   // distância ao jogador, 1 na beira da cascata
}

fn sombra_no_mapa(c: u32, p: vec3f) -> PontoNoMapa {
  let q = sombra.matrizes[c] * vec4f(p, 1.0);
  let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  let longe = length(uv - sombra.centros[c].xy) / sombra.centros[c].z;
  return PontoNoMapa(uv, q.z, select(longe, 9.0, q.z > 1.0));
}

// 1 iluminado, 0 na sombra. `raio` em uv.
fn sombra_ler(mapa: texture_depth_2d_array, c: u32, k: PontoNoMapa, raio: f32) -> f32 {
  if (sombra.alcance.z < 2.0) {
    return textureSampleCompareLevel(mapa, sombra_comparar, k.uv, c, k.fundo);
  }
  var soma = 0.0;
  for (var i = 0u; i < 12u; i++) {
    soma += textureSampleCompareLevel(mapa, sombra_comparar, k.uv + SOMBRA_DISCO[i] * raio, c, k.fundo);
  }
  return soma / 12.0;
}

// O mesmo, a caminho de um mapa guardado para o seguinte. As leituras são as mesmas doze: uma de cada
// vez vai do mapa antigo para o novo, então a borda não muda de largura nem se lê tudo dobrado.
fn sombra_ler_passando(mapa: texture_depth_2d_array, c: u32, k: PontoNoMapa, antes: vec3f, raio: f32) -> f32 {
  let passa = sombra.passagem[c];
  let novo = u32(passa.y);
  let velho = u32(passa.z);
  if (sombra.alcance.z < 2.0) {
    return mix(textureSampleCompareLevel(mapa, sombra_comparar, antes.xy, velho, antes.z),
      textureSampleCompareLevel(mapa, sombra_comparar, k.uv, novo, k.fundo), passa.x);
  }
  let agora = vec3f(k.uv, k.fundo);
  let vez = passa.x * 12.0;
  let feitas = u32(vez);
  var soma = 0.0;
  for (var i = 0u; i < feitas; i++) {
    soma += textureSampleCompareLevel(mapa, sombra_comparar, agora.xy + SOMBRA_DISCO[i] * raio, novo, agora.z);
  }
  for (var i = feitas; i < 12u; i++) {
    soma += textureSampleCompareLevel(mapa, sombra_comparar, antes.xy + SOMBRA_DISCO[i] * raio, velho, antes.z);
  }
  let resto = fract(vez);
  if (resto > 0.0) {
    let d = SOMBRA_DISCO[feitas] * raio;
    soma += resto * (textureSampleCompareLevel(mapa, sombra_comparar, agora.xy + d, novo, agora.z)
      - textureSampleCompareLevel(mapa, sombra_comparar, antes.xy + d, velho, antes.z));
  }
  return soma / 12.0;
}

// Quanto a borda se abre (m): nítida nos pés do jogador, macia ao longe. Borda mais fina que um
// ponto da tela cintila quando a câmera anda (dono, 25/12).
fn sombra_maciez(p: vec3f) -> f32 {
  return 0.012 + 0.0065 * distance(p, sombra.foco.xyz);
}

// Uma cascata, com a borda macia de pelo menos um texel e meio.
fn sombra_cascata(mapa: texture_depth_2d_array, c: u32, p: vec3f, n: vec3f, maciez: f32) -> vec2f {
  let varias = sombra.alcance.z >= 2.0;
  let recuo = select(sombra.recuo[c], max(sombra.recuo[c], maciez), varias);
  let k = sombra_no_mapa(c, p + n * recuo);
  let raio = max(maciez / sombra.centros[c].w, 1.5 * sombra.alcance.w);
  if (SOMBRA_PASSA) {
    let q = sombra.antigas[c] * vec4f(p + n * recuo, 1.0);
    let antes = vec3f(q.xy * vec2f(0.5, -0.5) + 0.5, q.z);
    return vec2f(sombra_ler_passando(mapa, c, k, antes, raio), k.longe);
  }
  return vec2f(sombra_ler(mapa, c, k, raio), k.longe);
}

// Cascata mais fina que alcança o ponto, passando aos poucos para a seguinte. A troca acompanha
// a distância ao jogador, não a beira do mapa, que pula quando ele é refeito.
fn sombra_luz(mapa: texture_depth_2d_array, p: vec3f, n: vec3f) -> f32 {
  let quantas = u32(sombra.foco.w);
  let maciez = sombra_maciez(p);
  for (var c = 0u; c < quantas; c++) {
    if (sombra_no_mapa(c, p).longe >= 1.0) { continue; }
    let perto = sombra_cascata(mapa, c, p, n, maciez);
    let troca = smoothstep(0.6, 1.0, perto.y);
    if (troca > 0.0 && c + 1u < quantas) {
      return mix(perto.x, sombra_cascata(mapa, c + 1u, p, n, maciez).x, troca);
    }
    return perto.x;
  }
  return 1.0;
}

fn sombra_sumico(p: vec3f) -> f32 {
  return smoothstep(sombra.alcance.x, sombra.alcance.y, distance(p.xz, sombra.foco.xz));
}

// Fração da luz do céu que a sombra tira no ponto; zero com a sombra desligada. `ns` é a normal
// para o sol: face de costas para ele já está escura e não perde de novo.
fn sombra_tira(p: vec3f, n: vec3f, ns: f32) -> vec3f {
  if (sombra.forca.w < 0.5) { return vec3f(0.0); }
  let some = sombra_sumico(p);
  let virado = smoothstep(0.0, 0.25, ns);
  if (some >= 1.0 || virado <= 0.0) { return vec3f(0.0); }
  return sombra.forca.rgb * ((1.0 - sombra_luz(sombra_mapa, p, n)) * (1.0 - some) * virado);
}

// Tamanho e força da mancha sob os pés: 0 onde a sombra de verdade desenha o ser, 1 sem ela
// (desligada, longe, sol no horizonte). Não olha se o chão está na sombra do cenário: debaixo de uma
// árvore a mancha pulsaria a cada passo (dono, 28/12).
fn sombra_mancha(pes: vec3f) -> f32 {
  if (sombra.forca.w < 0.5) { return 1.0; }
  // Nenhum ser no mapa (nível Lite): a pequena e suave para todos (dono, 28/12).
  if (sombra.recuo.w <= 0.0) { return 0.0; }
  // Além do alcance dos seres no mapa, a mancha volta.
  let longe = smoothstep(0.85, 1.0, distance(pes.xz, sombra.foco.xz) / sombra.recuo.w);
  let fraca = 1.0 - smoothstep(0.0, 0.1, max(sombra.forca.r, max(sombra.forca.g, sombra.forca.b)));
  return max(fraca, max(longe, sombra_sumico(pes)));
}
