@group(2) @binding(0) var difusas: texture_2d_array<f32>;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
  @location(1) luz_n: vec2f,     // normal para cima, normal para o sol
  @location(2) normal: vec3f,
  @location(3) nev: vec4f,
  @location(4) @interpolate(flat) camada: u32,
  @location(5) @interpolate(flat) corte: f32,
  @location(6) mundo: vec3f,
}

@vertex
fn vs(@location(0) pos: vec3f, @location(1) normal: vec4f, @location(2) uv: vec2f,
      @location(3) camada: vec2u,
      @location(4) c0: vec3f, @location(5) c1: vec3f, @location(6) c2: vec3f,
      @location(7) c3: vec3f) -> Saida {
  var local = pos;
  if (CLASSE == 1u) {
    // Vento do cliente anterior (a altura é a do vértice: local nas instâncias, do mundo nas malhas juntas).
    let t = g.tinta.w;
    let h = clamp(pos.y * 0.12, 0.0, 1.0);
    local.x += sin(t * 0.85 + pos.x * 0.15 + pos.z * 0.15) * 0.28 * h;
    local.z += cos(t * 0.65 + pos.y * 0.08) * 0.18 * h;
  }
  let m = mat3x3f(c0, c1, c2);
  let p = m * local + c3;
  let n = normalize(m * (normal.xyz / vec3f(dot(c0, c0), dot(c1, c1), dot(c2, c2))));
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(p, 1.0);
  s.uv = uv;
  // Queda d'água que desliza (`preparo.rs`, `correnteza`).
  if (CLASSE == 3u) { s.uv.x += fract(g.tinta.w * f32(camada.y) / 1000.0); }
  s.normal = n;
  s.mundo = p;
  if (CLASSE == 1u) {
    s.luz_n = vec2f(0.0, dot(n, g.folha.xyz));
  } else {
    s.luz_n = vec2f(n.y, dot(n, g.sol_dir.xyz));
  }
  s.nev = neblina(p);
  s.camada = camada.x;
  s.corte = f32(camada.y) / 1000.0;
  return s;
}

// Os quadros da cachoeira a 20 por segundo, um entrando no outro. No original ela só clareia o que
// está atrás (`OB_Brighten`): o preto da textura é ar. A conta de lá é em sRGB, daí o alfa codificado.
fn cachoeira(e: Saida, lado: f32) -> vec4f {
  let quantos = textureNumLayers(difusas);
  let t = g.tinta.w * 20.0;
  let k = u32(t) % quantos;
  let a = textureSample(difusas, repetir_aniso, e.uv, select(e.camada, k, quantos == 8u)).rgb;
  let b = textureSample(difusas, repetir_aniso, e.uv, select(e.camada, (k + 1u) % quantos, quantos == 8u)).rgb;
  let c = mix(a, b, fract(t));
  let alfa = codificar(vec3f(max(c.r, max(c.g, c.b)))).r;
  let luz = min(luz_de(0.3, max(e.luz_n.y * lado, 0.35)) + luz_lampadas(e.mundo, normalize(e.normal) * lado), vec3f(1.3));
  return vec4f(fim(c / max(alfa, 1e-3) * luz, e.nev) * alfa, alfa);
}

@fragment
fn fs(e: Saida, @builtin(front_facing) frente: bool) -> @location(0) vec4f {
  if (CLASSE == 5u) { return cachoeira(e, select(-1.0, 1.0, frente)); }
  var uv = e.uv;
  if (CLASSE == 4u && e.corte <= 60.0) {   // as línguas do fogo se mexem; cada um no seu compasso
    let t = g.tinta.w * 7.0 + e.mundo.x * 3.1 + e.mundo.z * 2.3;
    uv.x += (sin(t + e.mundo.y * 21.0) + 0.6 * sin(t * 1.7 - e.mundo.y * 34.0)) * 0.016;
  }
  let texel = textureSample(difusas, repetir_aniso, uv, e.camada);
  var alfa = 1.0;
  var cor: vec3f;
  let lado = select(-1.0, 1.0, frente);
  if (CLASSE == 1u) {
    // Cobertura por alfa com reforço nos níveis menores (folha não afina ao longe).
    let tam = vec2f(textureDimensions(difusas));
    let dx = dpdx(e.uv * tam);
    let dy = dpdy(e.uv * tam);
    let nivel = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
    let a = texel.a * (1.0 + nivel * 0.25);
    alfa = clamp((a - 0.5) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0);
    if (alfa <= 0.0) { discard; }
    let d = e.luz_n.y * lado;
    // A folha é fina: lê o mapa um passo à frente, do lado do sol, para não se sombrear sozinha.
    let tira = sombra_tira(e.mundo + g.sol_dir.xyz * 1.5, g.sol_dir.xyz, 1.0);
    let claro = (0.55 + (max(d, 0.0) + max(-d, 0.0) * 0.65) * 0.45) * (vec3f(1.0) - tira * 0.6);
    // Copas acesas por dentro na aldeia dos elfos.
    cor = texel.rgb * (claro * g.tinta.rgb + encanto(e.mundo) * 1.5);
    // Folha molhada: mais escura, com um brilho de céu na que está virada para cima.
    cor = mix(cor, cor * 0.70 + g.nev_cor.rgb * 0.07 * max(e.normal.y * lado, 0.0), g.chuva.x);
  } else {
    if (CLASSE == 2u && texel.a < e.corte) { discard; }
    var luz = luz_de(e.luz_n.x * lado, e.luz_n.y * lado);
    luz += encanto(e.mundo);
    // Por ponto: parede e piso das casas têm poucos vértices.
    if (g.lampada_pos[0].w > 0.0) {
      luz += luz_lampadas(e.mundo, normalize(e.normal) * lado);
    }
    cor = max(texel.rgb * luz, texel.rgb * 0.46 * g.tinta.rgb);
    // Depois do piso, para a sombra não sumir nele.
    cor *= 1.0 - fracao_do_ceu(luz, e.luz_n.x * lado, e.luz_n.y * lado)
      * sombra_tira(e.mundo, normalize(e.normal) * lado, e.luz_n.y * lado);
    if (CLASSE == 0u && MOLHADO && g.chuva.x > 0.0) {
      let virada = normalize(e.normal) * lado;
      cor = molhar(e.mundo, virada, texel.rgb, cor / max(texel.rgb, vec3f(0.004)), 1.0);
    }
    // Vidro auto-iluminado do original (`vitrais.rs`): o alfa é a máscara.
    if (CLASSE == 0u && e.corte > 60.0) { 
      // De noite a janela é a vela de dentro: quente e mais clara que a textura.
      let aceso = texel.rgb * mix(vec3f(1.0), vec3f(2.3, 1.55, 0.85), g.foco.w);
      cor = mix(cor, max(cor, aceso), texel.a);
    }
    if (CLASSE >= 3u) { alfa = texel.a; }
    // Feixe de caverna: luz pura. O original soma no espaço da tela; num alvo linear a mesma conta
    // sobre pedra escura pede umas 3,7 vezes mais.
    if (CLASSE == 4u && e.corte > 60.0) {
      return vec4f(fim(texel.rgb * select(3.7, 1.0, SAIDA_SRGB), vec4f(0.0)), alfa * (1.0 - e.nev.a));
    }
  }
  if (CLASSE == 4u) {   // fogo: brilha sozinho, e de noite mais que tudo em volta
    let quente = texel.rgb * mix(vec3f(1.0), select(vec3f(1.9, 1.05, 0.5), vec3f(1.15, 0.92, 0.65), SAIDA_SRGB), g.foco.w);
    return vec4f(sem_luar(max(cor, quente), e.nev), alfa);
  }
  return vec4f(fim(cor, e.nev), alfa);
}
