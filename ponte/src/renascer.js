// Tela de morte: além da cidade, os lugares que o servidor oferecer em `die.respawnOptions`.
// Sem o campo (gateway antigo) a tela fica como sempre foi.
const LUGARES = [['clanHall', 1, 'Sede do clã'], ['castle', 2, 'Castelo'], ['siegeFlag', 3, 'Acampamento do cerco']];

export function montarBotoes(doc, opcoes, renascer) {
  const cidade = doc.getElementById('respawn-btn');
  if (!cidade) return;
  cidade.dataset.original ??= cidade.textContent;
  for (const b of [...cidade.parentElement.querySelectorAll('.ponte-renascer')]) b.remove();
  const outros = opcoes ? LUGARES.filter(([campo]) => opcoes[campo] === true) : [];
  if (opcoes) cidade.dataset.tipo = '0';
  else delete cidade.dataset.tipo;
  cidade.textContent = outros.length ? 'Cidade' : cidade.dataset.original;
  // sem cidade só se houver outro lugar: a tela nunca fica sem botão
  cidade.style.display = opcoes?.village === false && outros.length ? 'none' : '';
  // em coluna: lado a lado, o primeiro botão cai debaixo do manche do celular
  const caixa = cidade.parentElement;
  Object.assign(caixa.style, outros.length ? { display: 'flex', flexDirection: 'column', gap: '8px' } : { display: '', flexDirection: '', gap: '' });
  const titulo = caixa.querySelectorAll('.death-title')[0];
  if (titulo) {
    titulo.dataset.original ??= titulo.textContent;
    titulo.textContent = outros.length ? 'Você morreu' : titulo.dataset.original;
    titulo.style.marginBottom = outros.length ? '4px' : '';
  }
  for (const [, tipo, nome] of outros) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'ponte-renascer';
    b.textContent = nome;
    b.style.cssText = 'padding:7px 26px;border-radius:6px;border:1px solid #c9a959;'
      + 'background:#241f14;color:#c9a959;font:inherit;cursor:pointer;';
    b.addEventListener('click', () => renascer(tipo));
    cidade.parentElement.appendChild(b);
  }
}
