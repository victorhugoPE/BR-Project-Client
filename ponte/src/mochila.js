// A ordem da mochila por personagem, como o cliente original (InventoryWnd.uc: SaveItemOrder,
// LoadItemOrder e OrderItem): guarda os ids dos itens; o que é novo vai para o começo.
export function ordenar(ordem, itens, guardada) {
  const filas = new Map();
  for (const oid of ordem) {
    const id = itens.get(oid)?.itemId;
    if (!filas.has(id)) filas.set(id, []);
    filas.get(id).push(oid);
  }
  const conhecidos = new Set(guardada);
  const novos = ordem.filter(oid => !conhecidos.has(itens.get(oid)?.itemId));
  const lembrados = guardada.map(id => filas.get(id)?.shift()).filter(oid => oid !== undefined);
  const saida = new Set([...novos, ...lembrados]);
  return [...saida, ...ordem.filter(oid => !saida.has(oid))];
}

export function lerOrdem(texto) {
  try {
    const d = JSON.parse(texto);
    return Array.isArray(d) && d.every(Number.isInteger) ? d : null;
  } catch { return null; }
}

export function lembrarOrdem(mochila, { nome, guarda = localStorage }) {
  const chave = () => (nome() ? `brpc.mochila.${nome()}` : null);
  const ler = () => {
    try { return chave() ? lerOrdem(guarda.getItem(chave())) : null; } catch { return null; }
  };
  mochila.guardarOrdem = () => {
    if (!chave()) return;
    const ids = mochila.order.map(oid => mochila.items.get(oid)).filter(it => it && !it.equipped).map(it => it.itemId);
    try { guarda.setItem(chave(), JSON.stringify(ids)); } catch { /* cheio */ }
  };
  mochila.ordemAoChegar = () => {
    const guardada = ler();
    if (guardada) mochila.order = ordenar(mochila.order, mochila.items, guardada);
  };
  // só acompanha quem já arrumou alguma vez
  mochila.ordemMudou = () => { if (ler()) mochila.guardarOrdem(); };
}
