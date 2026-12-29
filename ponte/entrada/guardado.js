// O cenário de entrada fica no aparelho. `cenas.json` é a lista: pequena, pedida a cada visita. Cada arquivo leva no nome a marca do
// conteúdo, então o que já está guardado nunca muda; cenário novo é nome novo, e só ele é baixado. Sem rede, vale a última lista.
const NOME = 'brpc-entrada-v1', LISTA = 'cenas.json', ESPERA_MS = 2500;

export async function abrirGuardado(base) {
  let cofre = null;
  try { cofre = await globalThis.caches?.open(NOME) ?? null; } catch { /* navegação privada ou sem https: baixa como sempre */ }
  const baixar = async (n, opcoes) => { const r = await fetch(base + n, opcoes); if (!r.ok) throw new Error(`${n}: ${r.status}`); return r; };
  const guardar = async (n, r) => { try { await cofre?.put(base + n, r); } catch { /* aparelho cheio: fica sem guardar */ } };
  const guardado = async n => { try { return await cofre?.match(base + n) ?? null; } catch { return null; } };

  async function lista() {
    const antiga = await guardado(LISTA);
    try {
      const r = await baixar(LISTA, { cache: 'no-cache', ...(antiga && { signal: AbortSignal.timeout(ESPERA_MS) }) });
      const texto = await r.text(), fichas = JSON.parse(texto);
      await guardar(LISTA, new Response(texto, { headers: { 'content-type': 'application/json' } }));
      return fichas;
    } catch (e) { if (antiga) return antiga.json(); throw e; }
  }
  const emCurso = new Map();
  /** O arquivo, do aparelho se já estiver nele. */
  function arquivo(n) {
    if (!emCurso.has(n)) emCurso.set(n, (async () => {
      const g = await guardado(n); if (g) return g.blob();
      const r = await baixar(n); const b = await r.blob();
      await guardar(n, new Response(b, { headers: { 'content-type': b.type } })); return b;
    })().finally(() => emCurso.delete(n)));
    return emCurso.get(n);
  }
  /** Tira do aparelho o que a lista de hoje não usa mais. */
  async function limpar(nomes) {
    if (!cofre) return; const usados = new Set([LISTA, ...nomes].map(n => new URL(base + n).href));
    try { for (const p of await cofre.keys()) if (!usados.has(p.url)) await cofre.delete(p); } catch { /* fica para a próxima visita */ }
  }
  return { lista, arquivo, limpar };
}
