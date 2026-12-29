// Computador: o menu do losango, no lugar da janela antiga do sistema. Abre em cima do botão, sem
// moldura, e fecha com um clique fora. Os atalhos (Alt+X) e as ações antigas continuam os mesmos.
import { arteDoMenu } from './arte-do-menu.js';
import { elemento, estilo, isolar } from './botoes-soltos.js';

const VAO = 20;   // px entre o menu e o losango (o verde fica no meio)

/** `itens`: { nome, rotulo, acao } ou null (a linha que separa). `ancora()` é o botão que o abre. */
export function criarMenuDoSistema(doc, itens, { ancora, janela = window }) {
  estilo(doc, 'estilo-menu-do-sistema', CSS);
  const root = elemento(doc, 'div', '', doc.body);
  root.id = 'menu-do-sistema';
  root.setAttribute('role', 'menu');
  root.style.display = 'none';
  isolar(root);
  for (const item of itens) {
    if (!item) { elemento(doc, 'div', 'divisa', root); continue; }
    const b = elemento(doc, 'button', 'item', root);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.setAttribute('aria-label', item.rotulo);
    const img = elemento(doc, 'img', '', b);
    img.src = arteDoMenu(item.nome);
    img.alt = '';
    elemento(doc, 'span', '', b).textContent = item.rotulo;
    b.addEventListener('mousedown', e => e.preventDefault());   // o teclado continua do jogo
    b.addEventListener('click', () => { toggle(false); item.acao(); });
  }

  const visivel = () => root.style.display !== 'none';
  function toggle(mostrar = !visivel()) {
    root.style.display = mostrar ? 'flex' : 'none';
    if (!mostrar) return;
    const r = ancora()?.getBoundingClientRect();
    if (!r?.width) return;
    root.style.right = `${Math.max(0, Math.round(janela.innerWidth - r.right))}px`;
    // com o menu de baixo levado para o alto da tela, abre para baixo
    const emCima = r.top - VAO >= root.offsetHeight;
    root.style.bottom = emCima ? `${Math.round(janela.innerHeight - r.top + VAO)}px` : 'auto';
    root.style.top = emCima ? 'auto' : `${Math.round(r.bottom + VAO)}px`;
  }
  // o próprio losango abre e fecha; qualquer outro lugar fecha
  doc.addEventListener('pointerdown', e => { if (visivel() && !root.contains(e.target) && !ancora()?.contains(e.target)) toggle(false); }, true);
  return { root, toggle, get visible() { return visivel(); } };
}

const CSS = `
#menu-do-sistema { position: fixed; z-index: calc(var(--z-desk-services) + 1); flex-direction: column; align-items: stretch; width: 132px; padding: 4px 0; box-sizing: border-box; user-select: none; isolation: isolate; animation: menu-abre .16s ease-out; }
/* a sombra no lugar da moldura: chega a zero antes da borda da caixa, sem corte à vista */
#menu-do-sistema::before { content: ''; position: absolute; inset: -44px -46px -34px -48px; z-index: -1; pointer-events: none;
  background: radial-gradient(closest-side, rgba(10, 10, 8, .76), rgba(10, 10, 8, .71) 30%, rgba(10, 10, 8, .53) 52%, rgba(10, 10, 8, .27) 72%, rgba(10, 10, 8, .09) 88%, transparent); }
#menu-do-sistema .item { display: flex; align-items: center; gap: 9px; height: 28px; padding: 0; border: 0; background: none; cursor: pointer; color: #e6dfd0; font: 450 11.5px/1 'Inter', sans-serif; letter-spacing: .2px; text-shadow: 0 1px 2px #000, 0 0 4px rgba(0, 0, 0, .85); text-align: left; transition: color .12s ease, transform .12s ease; }
#menu-do-sistema .item img { width: 20px; height: 20px; pointer-events: none; transition: filter .12s ease; }
#menu-do-sistema .item:hover { color: #ffe3a0; transform: translateX(-2px); }
#menu-do-sistema .item:hover img { filter: brightness(1.2) drop-shadow(0 0 4px rgba(240, 205, 130, .6)); }
#menu-do-sistema .item:active { transform: translateX(0); }
#menu-do-sistema .divisa { position: relative; height: 1px; margin: 5px 14px 6px -6px; background: linear-gradient(90deg, transparent, rgba(217, 184, 118, .7) 50%, transparent); }
#menu-do-sistema .divisa::after { content: ''; position: absolute; left: 50%; top: 50%; width: 5px; height: 5px; background: linear-gradient(135deg, #f7e3aa, #a8772a); border: 1px solid #17120c; transform: translate(-50%, -50%) rotate(45deg); }
@keyframes menu-abre { from { opacity: 0; transform: translateY(6px); } }
`;
