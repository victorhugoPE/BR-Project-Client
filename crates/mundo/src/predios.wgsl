@group(2) @binding(0) var difusas: texture_2d_array<f32>;
@group(2) @binding(1) var luzes: texture_2d_array<f32>;

struct Saida {
  @builtin(position) posicao: vec4f,
  @location(0) uv: vec2f,
  @location(1) uv_luz: vec2f,
  @location(2) nev: vec4f,
  @location(3) @interpolate(flat) camada: u32,
  @location(4) @interpolate(flat) folha: u32,
  @location(5) @interpolate(flat) corte: f32,
  @location(6) mundo: vec3f,
  @location(7) @interpolate(flat) solta: u32,
}

@vertex
fn vs(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) uv_luz: vec2f,
      @location(3) dados: vec4u) -> Saida {
  var s: Saida;
  s.posicao = camera.vista_projecao * vec4f(p, 1.0);
  s.uv = uv;
  s.mundo = p;
  s.uv_luz = uv_luz;
  s.nev = neblina(p);
  s.camada = dados.x;
  s.folha = dados.y;
  s.corte = f32(dados.z) / 1000.0;
  s.solta = dados.w;
  return s;
}

fn sem_o_clarao(uv: vec2f, camada: u32, cor: vec3f) -> vec3f {
  let ultimo = f32(textureNumLevels(difusas) - 1u);
  let baixa = textureSampleLevel(difusas, repetir, uv, camada, ultimo - 2.0).rgb;
  return sem_clarao(cor, baixa, textureSampleLevel(difusas, repetir, uv, camada, ultimo).rgb);
}

// Calçada de pedra irregular: o desenho desliza de trecho em trecho, como no `piso.wgsl`.
fn pedra_solta(uv: vec2f, camada: u32, dx: vec2f, dy: vec2f) -> vec3f {
  let h = hexagonos(uv);
  var soma = vec3f(0.0);
  var peso = 0.0;
  for (var k = 0u; k < 3u; k++) {
    if (h.peso[k] <= 0.0) { continue; }
    let onde = uv + sorteio(h.celula[k]) * 7.0;
    let t = sem_o_clarao(onde, camada, textureSampleGrad(difusas, repetir_aniso, onde, camada, dx, dy).rgb);
    let p = h.peso[k] * h.peso[k] * h.peso[k] * (0.15 + brilho(t));
    soma += t * p;
    peso += p;
  }
  return soma / peso;
}

@fragment
fn fs(e: Saida) -> @location(0) vec4f {
  let texel = textureSample(difusas, repetir_aniso, e.uv, e.camada);
  let dx = dpdx(e.uv);
  let dy = dpdy(e.uv);
  let folha = select(e.folha, 0u, e.folha == 65535u);
  var lm = textureSample(luzes, prender, e.uv_luz, folha * 8u + u32(g.luz.x)).rgb;
  if (g.luz.z > 0.0) {
    lm = mix(lm, textureSample(luzes, prender, e.uv_luz, folha * 8u + u32(g.luz.y)).rgb, g.luz.z);
  }
  // O prédio não tem normal no vértice: vem da inclinação da face na tela.
  var n = normalize(cross(dpdx(e.mundo), dpdy(e.mundo)));
  if (texel.a < e.corte) { discard; }
  // Sem clareamento, GANHO_DA_LUZ é 2^2.2 / PI: o "modulate 2x" dividido por PI do MeshBasic do three.
  // Em muita cidade a luz gravada da madrugada é quase a do meio-dia; onde já é escura, fica.
  let gravada = mix(0.80, 0.26, smoothstep(0.03, 0.22, dot(lm, vec3f(0.2126, 0.7152, 0.0722))));
  var luz = select(lm * GANHO_DA_LUZ, vec3f(1.0), e.folha == 65535u) * mix(1.0, gravada, g.foco.w);
  // Com o céu fechado não há sol: a mancha clara gravada baixa mais que a sombra, e tudo fica por igual.
  if (MOLHADO && e.folha != 65535u) {
    let l = dot(lm, vec3f(0.2126, 0.7152, 0.0722));
    luz *= mix(vec3f(1.0), vec3f(0.92, 0.99, 1.08) * 0.92 * pow(min(1.0, 0.20 / max(l, 0.01)), 0.75), g.tempo_ruim.y * (1.0 - 0.9 * g.foco.w));
  }
  // O céu da noite não deixa a sombra virar buraco preto.
  luz += vec3f(0.05, 0.07, 0.09) * g.foco.w;
  if (dot(n, camera.olho - e.mundo) < 0.0) { n = -n; }
  // A luz gravada já tem sombra: não escurece de novo onde ela já está escura.
  let ns = dot(n, g.sol_dir.xyz);
  let aceso = smoothstep(0.02, 0.12, dot(lm, vec3f(0.2126, 0.7152, 0.0722)));
  if (e.folha != 65535u) {
    luz *= 1.0 - sombra_tira(e.mundo, n, ns) * aceso;
  }
  // Lâmpadas, chamas e magias do quadro (depois da sombra do sol, que não as apaga).
  if (g.lampada_pos[0].w > 0.0) {
    luz += luz_lampadas(e.mundo, n);
  }
  luz += encanto(e.mundo);
  var cor = texel.rgb;
  // Calçadas e pisos: sai o clarão do ladrilho e o tom varia, mais de leve que no campo.
  if (g.luz.w > 0.0) {
    let deitado = smoothstep(0.6, 0.9, n.y);
    if (deitado > 0.0) {
      if (e.solta == 1u && capricho()) {
        cor = pedra_solta(e.uv, e.camada, dx, dy);
      } else {
        cor = mix(cor, sem_o_clarao(e.uv, e.camada, cor), deitado);
      }
    }
    cor *= mix(vec3f(1.0), manchas(vec2f(e.mundo.x, -e.mundo.z)), 0.6 * deitado);
  }
  return vec4f(fim(molhar(e.mundo, n, cor, luz, 1.0), e.nev), 1.0);
}
