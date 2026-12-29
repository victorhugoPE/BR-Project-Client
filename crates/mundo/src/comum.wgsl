struct Globais {
  inv_vp: mat4x4f,
  sol_dir: vec4f,       // w: 0 celular (sem passada final no cliente anterior), 1 computador, 2 com todo o capricho
  sol_cor: vec4f,       // w: o dourado da árvore da aldeia dos elfos
  ambiente: vec4f,
  hemi_ceu: vec4f,
  hemi_chao: vec4f,
  tinta: vec4f,         // w: tempo
  nev: vec4f,           // densidade, queda, altura base, masmorra
  nev_sol: vec4f,       // direção, força
  nev_cor_sol: vec4f,   // cor, opacidade máxima
  nev_borda: vec4f,     // começo, fim, limpo, fim do nível fino do chão
  nev_cor: vec4f,
  folha: vec4f,         // luz das folhas no mundo; w: depurar amostras
  foco: vec4f,          // w: quanto é noite (0 de dia e na masmorra)
  luz: vec4f,           // variante atual, próxima, mistura; w: piso novo ligado
  agua: vec4f,          // zênite do céu; w: a água tem os quadros do original
  encanto: vec4f,       // aldeia dos elfos: x e z do centro, força geral (y) e raio (0 apagada)
  encanto_centro: vec4f,   // o mesmo centro; w: força dos vaga-lumes
  chuva: vec4f,         // molhado, poças, anéis; w: 1 com a sombra vinda de cima (`molhado.wgsl`)
  tempo_ruim: vec4f,    // x: quanto o céu está fechado; y: o mesmo na luz gravada dos prédios
  lampada_pos: array<vec4f, 32>,   // w: alcance (0 apagada; as usadas vêm primeiro)
  lampada_cor: array<vec4f, 32>,   // w: queda com a distância
}
@group(1) @binding(0) var<uniform> g: Globais;
@group(1) @binding(1) var repetir: sampler;
@group(1) @binding(2) var repetir_aniso: sampler;
@group(1) @binding(3) var prender: sampler;
@group(1) @binding(4) var<uniform> sombra: Sombra;
@group(1) @binding(5) var sombra_mapa: texture_depth_2d_array;
@group(1) @binding(6) var sombra_parada: texture_depth_2d_array;
@group(1) @binding(7) var sombra_comparar: sampler_comparison;
@group(1) @binding(8) var ruidos: texture_2d<f32>;   // `ruido.rs`: repete a cada 256 m

// Manchas largas de tom no piso (m: x e y do L2, em metros), iguais de um mapa para o outro.
fn manchas(m: vec2f) -> vec3f {
  return 1.0 + (textureSample(ruidos, repetir, m / 256.0).r - 0.5) * vec3f(0.55, 0.45, 0.35);
}

// O clarão de cada ladrilho (o meio mais claro que a borda) é o que faz a calçada virar xadrez de
// longe. `baixa`: a textura borrada a poucos pontos; `media`: a um só. O desenho das pedras fica.
// Diferença grande é desenho de propósito (mosaico, faixa, canteiro) e não se mexe.
fn sem_clarao(cor: vec3f, baixa: vec3f, media: vec3f) -> vec3f {
  let razao = media / max(baixa, vec3f(0.004));
  let desvio = max(abs(razao.r - 1.0), max(abs(razao.g - 1.0), abs(razao.b - 1.0)));
  return cor * mix(razao, vec3f(1.0), smoothstep(0.25, 0.5, desvio));
}

const PI: f32 = 3.14159265;

fn de_srgb(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}

fn computador() -> bool { return g.sol_dir.w > 0.5; }
// Nível Avançado do computador: as leituras a mais do chão, da água e da chuva.
fn capricho() -> bool { return g.sol_dir.w > 1.5; }

// Lambert do three r160: albedo / PI x irradiância.
fn luz_de(ny: f32, ns: f32) -> vec3f {
  let hemi = mix(g.hemi_chao.rgb, g.hemi_ceu.rgb, ny * 0.5 + 0.5);
  return (g.ambiente.rgb + hemi + g.sol_cor.rgb * max(ns, 0.0)) / PI;
}

fn luz_lampadas(p: vec3f, n: vec3f) -> vec3f {
  var soma = vec3f(0.0);
  for (var i = 0u; i < 32u; i++) {
    let alcance = g.lampada_pos[i].w;
    if (alcance <= 0.0) { break; }
    let d = g.lampada_pos[i].xyz - p;
    let r = length(d);
    let k = clamp(1.0 - pow(r / alcance, 4.0), 0.0, 1.0);
    let queda = k * k / max(pow(r, g.lampada_cor[i].w), 0.01);
    soma += g.lampada_cor[i].rgb * max(dot(n, d / max(r, 0.001)), 0.0) * queda;
  }
  return soma / PI;
}

// A aldeia dos elfos tem luz própria, do entardecer à manhã: clara em volta dela toda, dourada perto da árvore.
fn encanto(p: vec3f) -> vec3f {
  if (g.encanto.w <= 0.0) { return vec3f(0.0); }
  let d = p - g.encanto.xyz;
  let longe = length(d.xz) / g.encanto.w;
  if (longe >= 1.0) { return vec3f(0.0); }
  let geral = 1.0 - smoothstep(0.55, 1.0, longe);
  let arvore = exp(-dot(d.xz, d.xz) / 260.0);
  return g.encanto.y * vec3f(0.17, 0.24, 0.25) * geral + g.sol_cor.w * vec3f(0.62, 0.48, 0.20) * arvore;
}

// Quanto de `total` (luz de um ponto) vem do céu; o resto é das lâmpadas.
fn fracao_do_ceu(total: vec3f, ny: f32, ns: f32) -> vec3f {
  return min(luz_de(ny, ns) / max(total, vec3f(1e-4)), vec3f(1.0));
}

// Neblina calculada no vértice. rgb: cor já no espaço em que `fim` mistura; a: quanto.
fn neblina(p: vec3f) -> vec4f {
  if (g.nev.w > 0.5) {
    // Masmorra: neblina reta do three pela profundidade da vista, sem atmosfera.
    let fundo = (camera.vista_projecao * vec4f(p, 1.0)).w;
    let quanto = smoothstep(g.nev_borda.x, g.nev_borda.y, fundo);
    if (!SAIDA_SRGB) { return vec4f(g.nev_cor.rgb, quanto); }
    return vec4f(codificar(g.nev_cor.rgb), quanto);
  }
  let raio = p - camera.olho;
  let dist = length(raio);
  let dir = raio / max(dist, 1e-4);
  let h = camera.olho.y - g.nev.z;
  let k = dir.y * g.nev.y;
  var od = g.nev.x * exp(-h * g.nev.y) * dist;
  if (abs(k * dist) > 1e-3) { od *= (1.0 - exp(-k * dist)) / (k * dist); }
  od *= max(dist - g.nev_borda.z, 0.0) / max(dist, 1e-4);
  var f = min(1.0 - exp(-max(od, 0.0)), g.nev_cor_sol.a);
  f = max(f, smoothstep(g.nev_borda.x, g.nev_borda.y, dist));
  let brilho = pow(max(dot(dir, g.nev_sol.xyz), 0.0), 8.0) * g.nev_sol.w;
  if (!SAIDA_SRGB) { return vec4f(mix(g.nev_cor.rgb, g.nev_cor_sol.rgb, brilho), f); }
  // No cliente anterior sem passada final a mistura é em sRGB, e a cor do sol entra crua.
  return vec4f(mix(codificar(g.nev_cor.rgb), g.nev_cor_sol.rgb, brilho), f);
}

// De noite o olho quase não vê cor: o que está no escuro vira azul-acinzentado com o mesmo brilho, e
// só o que uma luz acende guarda a cor (`dia.rs`, `luar`, faz a mesma conta).
fn luar(cor: vec3f) -> vec3f {
  let l = dot(cor, vec3f(0.2126, 0.7152, 0.0722));
  let quanto = g.foco.w * mix(0.55, 0.15, smoothstep(0.08, 0.35, l));
  // Com o céu fechado as cores também se apagam, para um cinza frio.
  let chuvoso = mix(cor, l * vec3f(0.90, 1.0, 1.14), 0.44 * g.tempo_ruim.x * (1.0 - g.foco.w));
  return mix(chuvoso, l * vec3f(0.62, 1.0, 1.85), quanto);
}

// O que o cliente anterior faz depois do material. Medido nele em execução (ACES e névoa de horizonte estão
// desligados nas opções): só corta em 1; no computador o brilho é a passada final (`placa::Pos`).
fn fim(cor: vec3f, nev: vec4f) -> vec3f { return sem_luar(luar(cor), nev); }
// Para o que tem luz própria (fogo): o luar tiraria a cor dele.
fn sem_luar(visto: vec3f, nev: vec4f) -> vec3f {
  if (SAIDA_SRGB) { return mix(codificar(visto), nev.rgb, nev.a); }
  return acabamento(clamp(mix(visto, nev.rgb, nev.a), vec3f(0.0), vec3f(1.0)));
}
