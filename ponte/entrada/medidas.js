const cabe = (v, t) => Math.min(1 - t / 2, Math.max(t / 2, v));
const entre = (a, b, t) => a + (b - a) * t;

/** Recorte da imagem que cobre a tela sem esticar: [largura, altura, centro x, centro y], em frações da imagem.
 *  Em pé, a tela vê uma fatia: o centro anda para o tronco. */
export function recorte(tela, imagem, avanco = 1) {
  const l = Math.min(1, tela / imagem) * avanco, a = Math.min(1, imagem / tela) * avanco;
  const foco = tela < 1 ? .66 : .5 + .10 * (1 - Math.min(1, tela / imagem));
  return [l, a, cabe(foco, l), cabe(.47, a)];
}

/** Recorte da praça: os pés do personagem caem sempre no mesmo lugar da tela, acima do botão Iniciar.
 *  `perto` (0 a 1): da figura inteira ao busto. `baixa`: celular deitado, onde o botão toma mais da altura. */
export function recorteDoPersonagem(tela, imagem, pe, busto, perto = 0, baixa = false) {
  const piso = baixa ? .765 : .80, k = entre(baixa ? .92 : 1, .42, perto), l = Math.min(1, tela / imagem) * k, a = Math.min(1, imagem / tela) * k;
  return [l, a, cabe(pe[0] - .05 * l, l), cabe(entre(pe[1] - (piso - .5) * a, busto[1] + .04 * a, perto), a)];
}

const log = (a, b, t) => Math.exp(entre(Math.log(a), Math.log(b), t));
const ponto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unir = (a, b, t) => a.map((v, i) => entre(v, b[i], t));
const inteiro = v => { const n = Math.hypot(...v); return v.map(c => c / n); };

/** A câmera a caminho de uma vista para a outra: anda em linha reta e fecha a lente no mesmo passo o tempo todo. */
export function cameraEntre(a, b, t) {
  if (t <= 0) return a; if (t >= 1) return b;
  const frente = inteiro(unir(a.frente, b.frente, t)), direita = inteiro([frente[2], 0, -frente[0]]), [dx, , dz] = direita, [fx, fy, fz] = frente;
  return { olho: unir(a.olho, b.olho, t), frente, direita, cima: [dz * fy, dx * fz - dz * fx, -dx * fy], tan: log(a.tan, b.tan, t) };
}
export const recorteEntre = (a, b, t) => [log(a[0], b[0], t), log(a[1], b[1], t), entre(a[2], b[2], t), entre(a[3], b[3], t)];

/** A câmera `v` nas medidas do personagem (`quem`), que são as da vista final `fim`, com ela olhando para -Z.
 *  O palco só inclina a câmera; o pouco que `v` está virada para o lado vai no recorte. */
export function cameraDoPersonagem(v, fim, quem, recorte, aspecto) {
  const d = v.olho.map((c, i) => c - fim.olho[i]), reta = inteiro([fim.frente[0], 0, fim.frente[2]]);
  const lado = ponto(v.frente, fim.direita) / ponto(v.frente, reta) / (2 * v.tan * aspecto);
  return {
    olho: [quem.olho[0] + ponto(d, fim.direita), quem.olho[1] + d[1], quem.olho[2] - ponto(d, reta)],
    inclinacao: Math.asin(v.frente[1]), tan: v.tan, recorte: [recorte[0], recorte[1], recorte[2] + lado, recorte[3]],
  };
}

/** A imagem parada, no mesmo recorte, como fundo de CSS. */
export function fundoParado([l, a, x, y]) {
  const lugar = (c, t) => (t >= 1 ? 50 : (c - t / 2) / (1 - t) * 100);
  return { backgroundSize: `${100 / l}% ${100 / a}%`, backgroundPosition: `${lugar(x, l)}% ${lugar(y, a)}%` };
}

/** Deixa passar no máximo `porSegundo` quadros, sem perder o compasso da tela. */
export function ritmo(porSegundo) {
  const espaco = 1000 / porSegundo; let proximo = 0;
  return agora => {
    if (agora + 1 < proximo) return false;
    proximo = Math.max(proximo + espaco, agora - espaco); if (proximo < agora) proximo = agora + espaco - 1;
    return true;
  };
}
