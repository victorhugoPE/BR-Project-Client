@group(2) @binding(0) var difusa: texture_2d_array<f32>;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
  @location(1) luz: vec3f,
  @location(2) nev: vec4f,
  @location(4) mundo: vec3f,
  @location(3) metros: vec2f,   // x e y do L2: a água segue sem emenda no mapa vizinho
}

// Correnteza do cliente anterior (WATER_SCROLL), em ladrilhos por segundo.
const CORRENTEZA: vec2f = vec2f(0.011, 0.007);
const LADRILHO_M: f32 = 1.28;

@vertex
fn vs(@location(0) p: vec3f, @location(1) uv: vec2f) -> Saida {
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(p, 1.0);
  s.uv = uv + fract(g.tinta.w * CORRENTEZA);
  s.luz = luz_de(1.0, g.sol_dir.y) + luz_lampadas(p, vec3f(0.0, 1.0, 0.0));
  s.nev = neblina(p);
  s.metros = vec2f(p.x, -p.z);
  s.mundo = p;
  return s;
}

fn embaralhada(uv: vec2f, camada: u32) -> vec4f {
  let dx = dpdx(uv);
  let dy = dpdy(uv);
  let h = hexagonos(uv);
  var soma = vec4f(0.0);
  var peso = 0.0;
  for (var k = 0u; k < 3u; k++) {
    if (h.peso[k] <= 0.0) { continue; }
    let r = sorteio(h.celula[k]);
    // Pouco giro: a onda continua no mesmo rumo. Girando livre, a água ficava em redemoinhos.
    let d = normalize(vec2f(1.0, (r.y - 0.5) * 0.6));
    let giro = mat2x2f(d.x, d.y, -d.y, d.x);
    let t = textureSampleGrad(difusa, repetir_aniso, giro * uv + r * 7.0, camada, giro * dx, giro * dy);
    let p = h.peso[k] * (0.15 + brilho(t.rgb));
    soma += t * p;
    peso += p;
  }
  return soma / peso;
}

// Duas camadas da mesma textura, em tamanhos e rumos diferentes: nunca se alinham, e a água ondula.
// No computador cada uma é embaralhada por hexágonos; no celular são 2 leituras e o ruído.
fn agua_nova(m: vec2f) -> vec4f {
  let tempo = g.tinta.w;
  // Voltas de uns 12 m: mais curtas, torcem a onda em redemoinhos.
  let n = textureSample(ruidos, repetir, m / 1500.0 + tempo * vec2f(0.00005, 0.00004)).rgb - 0.5;
  let ladrilhos = m / LADRILHO_M;
  let torto = n.gb * 1.4;
  let fina = ladrilhos * 0.83 + tempo * CORRENTEZA + torto;
  // 0,37 do tamanho e girada uns 37 graus, contra a primeira.
  let larga = mat2x2f(0.296, 0.222, -0.222, 0.296) * ladrilhos - tempo * CORRENTEZA.yx * 0.6 - torto;
  var a: vec4f;
  var b: vec4f;
  if (capricho()) {
    a = embaralhada(fina, 0u);
    b = embaralhada(larga, 0u);
  } else {
    a = textureSample(difusa, repetir_aniso, fina, 0);
    b = textureSample(difusa, repetir_aniso, larga, 0);
  }
  // Somadas em volta da cor média: a média simples das duas apagaria a ondulação.
  let media = textureSampleLevel(difusa, repetir, vec2f(0.5), 0, 9.0);
  let t = media + (a - media) * 0.65 + (b - media) * 0.65;
  return vec4f(max(t.rgb, vec3f(0.0)) * (1.0 + n.r * vec3f(0.5, 0.35, 0.2)), t.a);
}

// A água do original (`WaterShader01`): 20 quadros de onda a 9 por segundo (aqui 10, um entrando no
// outro), que balançam 5% do ladrilho a cada 10 s, sobre um fundo verde-acinzentado (`base1`).
const LADRILHO_ORIGINAL_M: f32 = 2.56;
const ESCURO: f32 = 60.0 / 255.0;
const CLARO: f32 = 175.0 / 255.0;
// Brilho médio dos quadros, na faixa guardada.
const MEDIO: f32 = 0.28;
const FUNDO: vec3f = vec3f(0.169, 0.224, 0.235);

fn onda(uv: vec2f, k: u32, mistura: f32, embaralhar: bool) -> f32 {
  let j = (k + 1u) % textureNumLayers(difusa);
  if (embaralhar) { return mix(embaralhada(uv, k).r, embaralhada(uv, j).r, mistura); }
  return mix(textureSample(difusa, repetir_aniso, uv, k).r, textureSample(difusa, repetir_aniso, uv, j).r, mistura);
}

fn agua_original(e: Saida) -> vec4f {
  let tempo = g.tinta.w;
  let t = tempo * 4.5;
  let k = u32(t) % textureNumLayers(difusa);
  let balanco = 0.05 * sin(2.0 * PI * (tempo * 0.1 + vec2f(0.1, 0.1)));
  let n = textureSample(ruidos, repetir, e.metros / 1500.0 + tempo * vec2f(0.00005, 0.00004)).rgb - 0.5;
  let torto = n.gb * 0.7;
  let m = e.metros / LADRILHO_ORIGINAL_M;
  // A mesma onda em dois tamanhos e rumos: o ladrilho não aparece.
  let fina = m + balanco + tempo * CORRENTEZA + torto;
  let larga = mat2x2f(0.296, 0.222, -0.222, 0.296) * m - balanco.yx - tempo * CORRENTEZA.yx * 0.6 - torto;
  let a = onda(fina, k, fract(t), capricho());
  let b = onda(larga, (k + 5u) % textureNumLayers(difusa), fract(t), false);
  let alta = (a - MEDIO) + (b - MEDIO) * 0.9;
  let v = ESCURO + (CLARO - ESCURO) * clamp(MEDIO + alta, 0.0, 1.0);
  // `reflection` = ocean + máscara x (ocean x ocean + base1), em sRGB como no original.
  let tinta = v * vec3f(0.96, 1.0, 1.03) + 0.42 * (vec3f(v * v) + FUNDO);
  // Um pouco mais funda e azul-esverdeada que lá, para o céu refletido não a deixar cinza.
  var cor = de_srgb(tinta) * vec3f(0.50, 0.88, 0.96) * e.luz * mix(1.0, 0.45, g.foco.w);

  // O original espelha o céu; aqui a conta é só do céu, sem segunda imagem.
  let visto = normalize(e.mundo - camera.olho);
  // Pingos de chuva: anéis na água.
  var anel = vec3f(0.0);
  let da_camera = distance(e.mundo, camera.olho);
  if (g.chuva.z > 0.0 && da_camera < 22.0) {
    anel = (aneis(e.metros * 4.6) + aneis(e.metros * 7.3 + 13.7)) * (1.0 - smoothstep(9.0, 22.0, da_camera));
  }
  let normal = normalize(vec3f(alta * 0.30 + anel.x * 0.9, 1.0, alta * 0.22 + anel.y * 0.9));
  let volta = reflect(visto, normal);
  let rasante = pow(1.0 - clamp(dot(-visto, normal), 0.0, 1.0), 4.0);
  let ceu = mix(g.nev_cor.rgb, g.agua.rgb, sqrt(clamp(volta.y, 0.0, 1.0))) * vec3f(0.80, 0.97, 1.0);
  cor = mix(cor, ceu, 0.20 + 0.60 * rasante);
  cor += anel.z * (ceu * 0.6 + 0.03) + (anel.x + anel.y) * 0.10 * ceu;
  // O sol cintila nas ondas; de noite, a lua.
  let astro = pow(max(dot(volta, g.sol_dir.xyz), 0.0), mix(420.0, 90.0, g.foco.w));
  cor += mix(g.sol_cor.rgb * 0.30, vec3f(0.30, 0.36, 0.44), g.foco.w) * astro * clamp(0.4 + alta * 3.0, 0.0, 1.5) * (1.0 - g.chuva.x);
  return vec4f(cor + encanto(e.mundo) * 0.10, clamp(0.70 + 0.28 * rasante, 0.0, 1.0));
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  // Uniforme: o quadro inteiro segue o mesmo caminho.
  if (g.agua.w > 0.5) {
    let o = agua_original(e);
    return vec4f(fim(o.rgb, e.nev) * o.a, o.a);
  }
  var t: vec4f;
  if (g.luz.w > 0.5) { t = agua_nova(e.metros); } else { t = textureSample(difusa, repetir_aniso, e.uv, 0); }
  let a = 0.82 * clamp(t.a, 0.0, 1.0);
  var claro = t.rgb * e.luz;
  // De noite a água é escura: devolve o céu quando vista de lado, e a lua cintila nas ondas.
  if (g.foco.w > 0.0) {
    let brilho_medio = brilho(textureSampleLevel(difusa, repetir, vec2f(0.5), 0, 9.0).rgb);
    let onda = clamp(brilho(t.rgb) / max(brilho_medio, 0.01) - 1.0, -1.0, 1.0);
    let visto = normalize(e.mundo - camera.olho);
    let lado = pow(1.0 - clamp(-visto.y, 0.0, 1.0), 4.0);
    let n = normalize(vec3f(onda * 0.22, 1.0, onda * 0.16));
    let lua = pow(max(dot(reflect(visto, n), g.sol_dir.xyz), 0.0), 90.0);
    let escura = claro * 0.22 + g.nev_cor.rgb * lado * (0.6 + 0.4 * onda) + vec3f(0.30, 0.36, 0.44) * lua;
    claro = mix(claro, escura, g.foco.w);
  }
  let cor = fim(claro, e.nev);
  // Mistura pré-multiplicada, no espaço do alvo: a mesma do cliente anterior nos dois caminhos.
  return vec4f(cor * a, a);
}
