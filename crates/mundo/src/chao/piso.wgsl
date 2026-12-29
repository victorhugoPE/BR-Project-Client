// O piso novo (aprovado pelo dono em 25/12): mesmas texturas, sem o ladrilho aparecer.
// PISO: 0 desligado, 1 leve (celular), 2 completo.

// 0 gira, 1 só desloca, 2 fixa, 3 desloca ao longo da parede.
fn jeito_de(c: u32) -> u32 { return azulejo.jeito[c / 4u][c % 4u]; }

fn deslocar(r: vec2f, jeito: u32) -> vec2f {
  return select(r * 7.0, vec2f(0.0, r.y * 7.0), jeito == 3u);
}

fn girar(r: vec2f, jeito: u32) -> vec2f {
  return select(vec2f(1.0, 0.0), normalize(r - 0.5 + vec2f(1e-4, 0.0)), jeito == 0u);
}

fn aplainar(c: u32, uv: vec2f, cor: vec3f) -> vec3f {
  let ultimo = f32(textureNumLevels(difusas) - 1u);
  let baixa = textureSampleLevel(difusas, repetir, uv, c, ultimo - 2.0).rgb;
  return sem_clarao(cor, baixa, textureSampleLevel(difusas, repetir, uv, c, ultimo).rgb);
}

// Hexágonos com deslocamento e giro sorteados, misturados por peso (Mikkelsen, JCGT 11/3, 2022).
// Só lê os que pesam: 1 leitura no meio do hexágono, até 3 nos cantos.
fn embaralhada(c: u32, uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  let jeito = jeito_de(c) & 3u;
  if (jeito == 2u) {
    let t = textureSampleGrad(difusas, repetir_aniso, uv, c, dx, dy);
    return vec4f(aplainar(c, uv, t.rgb), t.a);
  }
  let h = hexagonos(uv);
  var soma = vec4f(0.0);
  var peso = 0.0;
  for (var k = 0u; k < 3u; k++) {
    if (h.peso[k] <= 0.0) { continue; }
    let r = sorteio(h.celula[k]);
    let d = girar(r, jeito);
    let giro = mat2x2f(d.x, d.y, -d.y, d.x);
    let onde = giro * uv + deslocar(r, jeito);
    var t = textureSampleGrad(difusas, repetir_aniso, onde, c, giro * dx, giro * dy);
    if (jeito == 1u) { t = vec4f(aplainar(c, onde, t.rgb), t.a); }
    // O mais claro vence um pouco: a emenda não vira borrão. Na pedra ela é bem mais estreita.
    let w = select(h.peso[k], h.peso[k] * h.peso[k] * h.peso[k], jeito == 1u);
    let p = w * (0.15 + brilho(t.rgb));
    soma += t * p;
    peso += p;
  }
  return soma / peso;
}

// Quadrados do mundo (x, y, altura) -> os dois que a camada usa: de cima, ou de lado na encosta.
fn plano(c: u32, q: vec3f) -> vec2f {
  let eixo = (jeito_de(c) >> 2u) & 3u;
  if (eixo == 0u) { return q.xy; }
  return vec2f(q.z, select(q.x, q.y, eixo == 2u));
}

fn camada_do_piso(c: u32, q: vec3f, dx: vec3f, dy: vec3f) -> vec4f {
  let e = azulejo.escala[c & 15u].zw;
  return embaralhada(c, plano(c, q) * e, plano(c, dx) * e, plano(c, dy) * e);
}

// De cima para baixo, parando quando nada mais aparece: em quase todo ponto, uma camada só.
fn piso_novo(grade: vec2f, altura: f32, conj: vec4u) -> vec3f {
  let m = azulejo.origem.xy + grade * azulejo.origem.z;
  // Contado do centro do mundo: a textura segue sem emenda no mapa vizinho.
  let q = vec3f(m, altura) / azulejo.origem.z;
  let dx = dpdx(q);
  let dy = dpdy(q);
  // A mistura original é tudo ou nada: lida mais larga e com a borda tremida, vira transição.
  let treme = textureSample(ruidos, repetir, m * (1.9 / 128.0)).gb - 0.5;
  let reta = (jeito_de(0u) & 16u) != 0u;
  let uvp = uv_pintado(grade + select(treme * 0.7, vec2f(0.0), reta));
  let pontos = f32(textureDimensions(pesos).x);
  let passo = max(length(dx.xy), length(dy.xy)) * pontos / azulejo.origem.w;
  let nivel = max(select(log2(pontos / 512.0), 0.0, reta), log2(max(passo, 1e-4)));
  // Sem dar a volta: na divisa, o filtro pegava a beira oposta do mapa.
  let meio = 0.5 * exp2(nivel) / pontos;
  let dentro = clamp(uvp, vec2f(meio), vec2f(1.0 - meio));
  var paginas: array<u32, 4>;
  var lidos: array<vec4f, 4>;
  for (var j = 0u; j < P; j++) {
    paginas[j] = (conj.w >> (8u * j)) & 255u;
    lidos[j] = textureSampleLevel(pesos, repetir, dentro, paginas[j], nivel);
  }
  var cor = vec3f(0.0);
  var falta = 1.0;
  for (var k = N; k > 0u; k--) {
    let c = camada(conj, k - 1u);
    var p = 0.0;
    for (var j = 0u; j < P; j++) {
      if (paginas[j] == (c - 1u) / 4u) { p = lidos[j][(c - 1u) % 4u]; }
    }
    if (p < 0.02) { continue; }
    let t = camada_do_piso(c, q, dx, dy);
    if (p < 0.98 && !reta) {
      let media = textureSampleLevel(difusas, repetir, vec2f(0.5), c, 7.0).rgb;
      let relevo = clamp(brilho(t.rgb) / max(brilho(media), 0.01) - 1.0, -1.0, 1.0);
      // Mistura pintada com meio-tom fica macia; a de tudo ou nada ganha um recorte natural.
      let macia = clamp(p + 1.4 * p * (1.0 - p) * relevo, 0.0, 1.0);
      let recortada = smoothstep(0.1, 0.9, p + 1.6 * p * (1.0 - p) * relevo);
      p = select(recortada, macia, (jeito_de(c) & 32u) != 0u);
    }
    p *= t.a;
    cor += falta * p * t.rgb;
    falta *= 1.0 - p;
    if (falta < 0.02) { return cor / (1.0 - falta); }
  }
  return cor + falta * camada_do_piso(0u, q, dx, dy).rgb;
}


// Celular (medido no moto g34, 26/12): embaralhar por hexágonos custava 7 ms por quadro. Aqui a
// textura só ondula devagar, em voltas de uns 5 m: a malha deixa de alinhar e as leituras são as do
// cliente, com a derivada da própria placa.
fn onda_leve(c: u32, q: vec3f, onda: vec3f) -> vec2f {
  let solta = select(1.0, 0.0, (jeito_de(c) & 3u) == 2u);
  return plano(c, q + onda * solta) * azulejo.escala[c & 15u].zw;
}

fn piso_leve(grade: vec2f, altura: f32, conj: vec4u) -> vec3f {
  let m = azulejo.origem.xy + grade * azulejo.origem.z;
  let n = textureSample(ruidos, repetir, m / 680.0).gb - 0.5;
  let q = vec3f(m, altura) / azulejo.origem.z;
  let onda = vec3f(n, n.x) * 1.7;
  let uvp = uv_pintado(grade);
  var paginas: array<u32, 4>;
  var lidos: array<vec4f, 4>;
  for (var j = 0u; j < P; j++) {
    paginas[j] = (conj.w >> (8u * j)) & 255u;
    lidos[j] = textureSampleBias(pesos, repetir, uvp, paginas[j], 1.0);
  }
  var cor = textureSample(difusas, repetir_aniso, onda_leve(0u, q, onda), 0).rgb;
  for (var i = 0u; i < N; i++) {
    let c = camada(conj, i);
    let uv = onda_leve(c, q, onda);
    var t = textureSample(difusas, repetir_aniso, uv, c);
    if (((jeito_de(c) + 3u) & 3u) < 2u) { t = vec4f(aplainar(c, uv, t.rgb), t.a); }
    var p = 0.0;
    for (var j = 0u; j < P; j++) {
      if (paginas[j] == (c - 1u) / 4u) { p = lidos[j][(c - 1u) % 4u]; }
    }
    cor = mix(cor, t.rgb, smoothstep(0.15, 0.85, p) * t.a);
  }
  return cor;
}
