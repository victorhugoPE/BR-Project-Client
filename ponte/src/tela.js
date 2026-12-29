// Onde as cabeças caem na tela. As janelas projetam um ponto do mundo com a "câmera";
// aqui a resposta é a posição que o motor mandou em `Posicoes` para o ser daquele ponto.
const ESQUECER_MS = 1000;
const FOV_H_RAD = 60 * Math.PI / 180;   // camera.js FOV_H_DEG

/** `sempre`: seres seguidos mesmo sem ninguém pedir. O número de dano não volta a aparecer se a
 *  posição faltar no primeiro quadro, então eu e o alvo já são seguidos antes do golpe. */
export function ligarTela(motor, tamanho, sempre = () => [], campoDeVisao = () => null) {
  const posicoes = new Map();   // id -> NaTela
  const pedidos = new Map();    // id -> quando foi pedido pela última vez
  let seguidos = '';

  motor.ouvir('posicoes', r => {
    posicoes.clear();   // o motor omite quem saiu
    for (const item of r.itens) posicoes.set(item.id, item);
  });

  return {
    /** Ponto do mundo -> coordenadas normalizadas, como o cliente anterior espera (imagem espelhada em x). */
    projetar(v) {
      const marca = v.seguir;
      if (!marca) return null;
      pedidos.set(marca.id, performance.now());
      const p = posicoes.get(marca.id);
      if (!p?.visivel) return null;
      const { largura, altura } = tamanho();
      const acima = v.base === undefined ? 0 : v.y - v.base - marca.altura;
      const metros = Math.max(1, p.distancia);   // o motor mede do olho à cabeça, em metros
      // a opção "Field of view" é vertical; sem ela vale o horizontal do original, como no motor
      const fov = campoDeVisao();
      const tanV = fov ? Math.tan(fov * Math.PI / 360) : Math.tan(FOV_H_RAD / 2) * altura / largura;
      const y = p.y - acima * (altura / 2) / (tanV * metros);
      return { x: 1 - 2 * p.x / largura, y: 1 - 2 * y / altura, z: 0 };
    },
    /** Uma vez por quadro: avisa o motor quando muda o conjunto de seres que interessa. */
    quadro() {
      const agora = performance.now();
      for (const id of sempre()) if (id != null) pedidos.set(id, agora);
      for (const [id, visto] of pedidos) {
        if (agora - visto > ESQUECER_MS) { pedidos.delete(id); posicoes.delete(id); }
      }
      const ids = [...pedidos.keys()].sort((a, b) => a - b);
      const chave = ids.join();
      if (chave === seguidos) return;
      seguidos = chave;
      motor.mandar({ tipo: 'seguirNaTela', ids });
    },
  };
}
