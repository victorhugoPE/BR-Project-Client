// Quando a placa de vídeo cai, a tela entregue ao motor morre com ela: o navegador não mostra mais nada ali (no Android ela
// fica branca). A saída é outra tela no mesmo lugar. A antiga continua por cima, invisível, porque os toques e as medidas são dela.

/** Uma tela para o lugar de `canvas` e da substituta anterior dela, `antes`; já na página. */
export function trocarTela(canvas, antes) {
  const nova = document.createElement('canvas');
  nova.className = canvas.className;
  nova.setAttribute('aria-hidden', 'true');
  nova.style.cssText = canvas.style.cssText;
  Object.assign(nova.style, { opacity: '', visibility: '', pointerEvents: 'none' });
  // o estilo de `#view` é pelo id, que não se repete
  if (canvas.id === 'view') Object.assign(nova.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', display: 'block' });
  canvas.style.opacity = '0';
  if (antes && antes !== canvas) antes.remove();
  canvas.before(nova);
  return nova;
}
