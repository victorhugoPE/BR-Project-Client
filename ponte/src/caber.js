// No celular, `css/20-window-frame.css` limita a janela à altura da tela e corta o que sobra, com os
// botões de confirmar junto. Aqui o corpo passa a rolar e a faixa de baixo sai dele, presa à vista.
import { isMobileMode } from '../ui/mobile-layout.js';

export const FOLGA = 20;   // a mesma do CSS: `100dvh - 20px`

/** Alturas do corpo que rola e do rodapé preso; `null` quando a janela já cabe inteira. */
export function dividir({ telaH, barra, corpo, corte, fim, folga = FOLGA }) {
  const livre = telaH - folga;
  if (barra + corpo <= livre) return null;
  const rodape = Math.min(corpo, fim + 8) - corte;
  return { corpo: Math.min(corte, livre - barra - rodape - 2), rodape };
}

const num = v => parseFloat(v) || 0;

/**
 * @param janela  a `L2Window` (root, bar, body)
 * @param botao   () => o botão de confirmar; a faixa presa começa `sobra` acima dele
 */
export function ajustarAoCelular(janela, botao, { sobra = 6, telaH = () => window.innerHeight,
  movel = isMobileMode, doc = document } = {}) {
  const { root, bar, body } = janela;
  const alturaNatural = body.style.height;
  let rodape = null;

  const desfazer = () => {
    if (!rodape) return;
    for (const el of [...rodape.children]) {
      el.style.top = el.dataset.topo;
      body.appendChild(el);
    }
    rodape.remove();
    rodape = null;
    body.style.height = alturaNatural;
    body.style.overflowY = body.style.overflowX = body.style.overscrollBehavior = '';
  };

  return function ajustar() {
    // O teclado do celular também redimensiona: mover o campo focado o fecharia.
    if (doc.activeElement?.tagName === 'INPUT' && root.contains(doc.activeElement)) {
      doc.activeElement.addEventListener('focusout', () => setTimeout(ajustar), { once: true });
      return;
    }
    desfazer();
    const ok = botao();
    if (!ok || root.style.display === 'none' || !movel()) return;
    const corte = num(ok.style.top) - sobra;
    const presos = [...body.children].filter(el => el !== janela.backdrop && el.style.top && num(el.style.top) >= corte);
    const fim = Math.max(...presos.map(el => num(el.style.top) + (num(el.style.height) || 16)));
    const d = dividir({ telaH: telaH(), barra: num(bar.style.height), corpo: num(alturaNatural), corte, fim });
    if (!d) return;
    rodape = doc.createElement('div');
    rodape.className = 'ponte-rodape';
    rodape.style.cssText = `position:relative;height:${d.rodape}px;border-top:1px solid rgba(201,165,90,0.35);`;
    for (const el of presos) {
      el.dataset.topo = el.style.top;
      el.style.top = `${num(el.style.top) - corte}px`;
      rodape.appendChild(el);
    }
    root.appendChild(rodape);
    body.style.height = `${d.corpo}px`;
    body.style.overflowY = 'auto';
    body.style.overflowX = 'hidden';
    body.style.overscrollBehavior = 'contain';
    // o cliente anterior centraliza pela altura cortada e a grava: vale a nova
    root.style.height = '';
    const total = num(bar.style.height) + d.corpo + d.rodape + 2;
    root.style.top = `${Math.max(2, Math.round((telaH() - total) / 2))}px`;
  };
}

/** Ajusta ao abrir e ao girar ou redimensionar a tela (depois do layout do cliente anterior). */
export function vigiarAltura(janela, botao, opcoes) {
  if (!janela) return;
  const ajustar = ajustarAoCelular(janela, botao, opcoes);
  let antes = janela.root.style.display;
  new MutationObserver(() => {
    const agora = janela.root.style.display;
    if (agora === antes) return;
    antes = agora;
    ajustar();
  }).observe(janela.root, { attributes: true, attributeFilter: ['style'] });
  window.addEventListener('resize', ajustar);
  ajustar();
}
