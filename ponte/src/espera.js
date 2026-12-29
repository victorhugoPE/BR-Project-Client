// Quem precisa esperar o motor terminar o mapa; `soltar` libera todos os que estão esperando.
export function criarEspera() {
  let fila = [];
  return {
    esperar: () => new Promise(ok => fila.push(ok)),
    soltar() {
      const soltos = fila;
      fila = [];
      for (const ok of soltos) ok();
    },
  };
}
