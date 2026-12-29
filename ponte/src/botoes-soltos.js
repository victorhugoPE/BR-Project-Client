// Peças do círculo do autofarm e do menu de baixo do computador.

export function elemento(doc, tag, classe, pai) {
  const e = doc.createElement(tag);
  e.className = classe;
  pai?.appendChild(e);
  return e;
}

/** `imagens`: [normal, aceso]; a acesa aparece com o ponteiro em cima. */
export function botao(doc, pai, { classe, rotulo, imagens = [], acao }) {
  const b = elemento(doc, 'button', classe, pai);
  b.type = 'button';
  rotular(b, rotulo);
  imagens.forEach((src, i) => {
    const img = elemento(doc, 'img', i ? 'aceso' : 'normal', b);
    img.src = src;
    img.alt = '';
    img.draggable = false;
  });
  // sem foco: senão a barra de espaço do jogo apertaria o botão de novo
  b.addEventListener('mousedown', e => e.preventDefault());
  b.addEventListener('click', e => { e.stopPropagation(); if (!b.disabled) acao(); });
  return b;
}

export function rotular(b, texto) {
  b.title = texto;
  b.setAttribute('aria-label', texto);
}

/** Troca a imagem só se mudou: repetir o endereço faz o navegador piscar. */
export function figura(img, src) {
  if (img.dataset.src === src) return;
  img.dataset.src = src;
  img.src = src;
}

/** Clique aqui não vira passo no mundo. */
export const isolar = e => { for (const n of ['pointerdown', 'wheel', 'dblclick']) e.addEventListener(n, ev => ev.stopPropagation()); };

export function estilo(doc, id, css) {
  if (doc.getElementById(id)) return;
  const s = doc.createElement('style');
  s.id = id;
  s.textContent = css;
  (doc.head ?? doc.body).appendChild(s);
}

export function ler(guarda, chave) {
  try { return guarda.getItem(chave); } catch { return null; }
}
export function gravar(guarda, chave, valor) {
  try { guarda.setItem(chave, valor); } catch { /* cheio ou bloqueado: vale até sair */ }
}
