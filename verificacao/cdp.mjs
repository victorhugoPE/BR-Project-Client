// Conversa mínima com o DevTools do Chrome (o WebSocket já vem no Node).
export async function conectar(url) {
  const ws = new WebSocket(url);
  await new Promise((ok, erro) => { ws.onopen = ok; ws.onerror = () => erro(new Error(`sem conexão com ${url}`)); });
  const espera = new Map(), ouvintes = [];
  let id = 0;
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) { espera.get(m.id)?.(m); espera.delete(m.id); }
    else for (const f of ouvintes) f(m);
  };
  function mandar(method, params = {}, sessionId) {
    const n = ++id;
    return new Promise((ok, erro) => {
      const prazo = setTimeout(() => { espera.delete(n); erro(new Error(`${method}: sem resposta`)); }, 20000);
      espera.set(n, m => { clearTimeout(prazo); if (m.error) erro(new Error(`${method}: ${m.error.message}`)); else ok(m.result); });
      ws.send(JSON.stringify({ id: n, method, params, sessionId }));
    });
  }
  return {
    mandar,
    ouvir: f => ouvintes.push(f),
    async avaliar(expression) {
      const r = await mandar('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    fechar: () => ws.close(),
  };
}
