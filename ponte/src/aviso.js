// Acesso a algo que a ponte não fornece: aparece uma vez no console e a página segue.
const ditos = new Set();

export function avisarUmaVez(texto) {
  if (ditos.has(texto)) return;
  ditos.add(texto);
  console.warn(`[ponte] ${texto}`);
}

function nada(nome) {
  return function () { avisarUmaVez(`${nome}() não existe`); };
}

/** `alvo` com os acessos desconhecidos relatados. `calados`: campos que podem faltar de propósito. */
export function vigiar(nome, alvo = {}, calados = []) {
  const ausentes = new Set(calados);
  return new Proxy(alvo, {
    get(o, p) {
      if (p in o || typeof p === 'symbol' || p === 'then' || ausentes.has(p)) return o[p];
      avisarUmaVez(`${nome}.${p} não existe`);
      return nada(`${nome}.${p}`);
    },
  });
}
