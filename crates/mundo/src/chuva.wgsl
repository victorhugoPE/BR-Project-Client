struct Chuva {
  forma: vec4f,   // velocidade, comprimento, largura, opacidade
  vento: vec4f,   // x, z, balanço, tempo
  cor: vec4f,
  caixa: vec4f,   // lado e altura em volta da câmera
}
@group(2) @binding(0) var<uniform> chuva: Chuva;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) canto: vec2f,
  @location(1) some: f32,
  @location(2) luz: vec3f,
}

// A gota não brilha sozinha: mostra o céu de trás e a luz do lugar. Perto de um poste ela se acende.
fn luz_na_gota(p: vec3f) -> vec3f {
  var soma = vec3f(0.0);
  for (var i = 0u; i < 32u; i++) {
    let alcance = g.lampada_pos[i].w;
    if (alcance <= 0.0) { break; }
    let r = distance(g.lampada_pos[i].xyz, p);
    let k = clamp(1.0 - pow(r / alcance, 4.0), 0.0, 1.0);
    soma += g.lampada_cor[i].rgb * k * k / max(r * r, 0.5);
  }
  return soma;
}

// Quatro sorteios fixos por pingo.
fn sorteio(i: u32) -> vec4f {
  var v = vec4u(i, i ^ 0x68bc21ebu, i + 0x02e5be93u, i * 2654435761u) * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v = v ^ (v >> vec4u(16u));
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4f(v >> vec4u(8u)) / 16777216.0;
}

fn resto(x: f32, y: f32) -> f32 { return x - y * floor(x / y); }

@vertex
fn vs(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Saida {
  var cantos = array<vec2f, 6>(vec2f(-1.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
                               vec2f(-1.0, 0.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let c = cantos[k];
  let s = sorteio(i);
  let CAIXA = chuva.caixa.x;
  let ALTURA = chuva.caixa.y;
  let vel = chuva.forma.x * (0.75 + 0.5 * s.w);
  let y = resto(s.y * ALTURA - chuva.vento.w * vel, ALTURA);
  let idade = (ALTURA - y) / vel;
  let xz = s.xz * CAIXA + chuva.vento.xy * idade;
  let olho = camera.olho;
  var w = vec3f(olho.x + resto(xz.x - olho.x, CAIXA) - CAIXA * 0.5,
                olho.y + y - ALTURA * 0.45,
                olho.z + resto(xz.y - olho.z, CAIXA) - CAIXA * 0.5);
  // A gota fina vaga com o ar.
  let t = chuva.vento.w;
  w.x += chuva.vento.z * sin(t * (0.9 + s.x) + s.z * 40.0);
  w.z += chuva.vento.z * cos(t * (0.8 + s.z) + s.x * 40.0);
  let dir = normalize(vec3f(chuva.vento.x, -vel, chuva.vento.y));
  var p = w - dir * chuva.forma.y * (0.6 + 0.8 * s.w) * c.y;
  let lado = normalize(cross(dir, normalize(olho - p)));
  let dist = length(p - olho);
  p += lado * c.x * max(chuva.forma.z, dist * 0.00095);   // ao longe, ao menos ~1 ponto
  let r = length(w.xz - olho.xz) / (CAIXA * 0.5);
  var saida_: Saida;
  saida_.posicao = camera.vista_projecao * vec4f(p, 1.0);
  saida_.canto = c;
  saida_.luz = chuva.cor.rgb + luz_na_gota(w) * 0.30;
  saida_.some = (1.0 - smoothstep(0.6, 1.0, r)) * smoothstep(chuva.caixa.z, chuva.caixa.z * 2.6, dist) * (0.45 + 0.55 * s.w * s.w)
              * smoothstep(0.0, 0.1 * ALTURA, y) * (1.0 - smoothstep(0.9 * ALTURA, ALTURA, y));
  // Debaixo de telhado não chove.
  if (saida_.some > 0.0 && ceu_aberto(w, vec3f(0.0)) < 0.5) { saida_.posicao = vec4f(2.0, 2.0, 2.0, 1.0); }
  return saida_;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let ao_longo = smoothstep(0.0, 0.25, e.canto.y) * (1.0 - smoothstep(0.55, 1.0, e.canto.y));
  let beira = 1.0 - e.canto.x * e.canto.x;
  let a = chuva.forma.w * e.some * ao_longo * beira;
  let cor = e.luz;
  if (SAIDA_SRGB) { return vec4f(codificar(cor), a); }
  return vec4f(cor, a);
}
