// Placar do duelo (DuelManager do cliente original): HP, MP e CP do rival; no duelo de grupo,
// de todos os que o servidor mandar. Usa o desenho do painel da olimpíada (css/79-stadium.css).
const barra = (doc, tipo, valor, maximo) => {
  const g = doc.createElement('div');
  g.className = `ar-stadium-gauge ar-stadium-gauge--${tipo}`;
  const cheio = doc.createElement('i');
  cheio.style.width = `${maximo > 0 ? Math.max(0, Math.min(100, valor / maximo * 100)) : 0}%`;
  if (tipo === 'mp') cheio.style.background = '#2f62b3';
  const texto = doc.createElement('span');
  texto.textContent = `${tipo.toUpperCase()} ${valor} / ${maximo}`;
  g.append(cheio, texto);
  return g;
};

export function criarPlacarDeDuelo(net, { doc = document, pai = doc.body, eu = () => null } = {}) {
  const todos = new Map();   // objId -> último recado
  const raiz = doc.createElement('div');
  raiz.id = 'ponte-duelo';
  raiz.className = 'ar-stadium ar-stadium-oly';
  raiz.style.display = 'none';
  raiz.style.flexWrap = 'wrap';
  raiz.style.justifyContent = 'center';
  raiz.style.width = 'max-content';
  raiz.style.maxWidth = '600px';
  pai.appendChild(raiz);

  const desenhar = () => {
    raiz.replaceChildren(...[...todos.values()].map(f => {
      const cartao = doc.createElement('div');
      cartao.className = 'ar-stadium-fighter';
      if (todos.size > 2) cartao.style.width = '140px';
      const cabeca = doc.createElement('div');
      cabeca.className = 'ar-stadium-fighter-head';
      const nome = doc.createElement('b');
      nome.textContent = f.name;   // nome de jogador: nunca como HTML
      const nivel = doc.createElement('span');
      nivel.textContent = `Nv ${f.level}`;
      cabeca.append(nome, nivel);
      cartao.append(cabeca, barra(doc, 'cp', f.curCp, f.maxCp), barra(doc, 'hp', f.curHp, f.maxHp), barra(doc, 'mp', f.curMp, f.maxMp));
      return cartao;
    }));
    raiz.style.display = todos.size ? 'flex' : 'none';
  };
  const limpar = () => { todos.clear(); desenhar(); };

  net.on('duelUpdateUserInfo', m => {
    if (m.objId === eu()) return;
    todos.set(m.objId, m);
    desenhar();
  });
  // o servidor manda `duelReady` antes do primeiro placar
  for (const op of ['duelReady', 'duelEnd', 'close', 'open']) net.on(op, limpar);
  return { raiz, limpar };
}
