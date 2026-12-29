// Só o que as peças novas usam do DOM, para testar sem navegador.
export function no(tag = 'div') {
  const e = {
    tag, id: '', className: '', textContent: '', children: [], parentElement: null, dataset: {}, style: {}, ouvintes: {},
    appendChild(f) { f.remove?.(); f.parentElement = e; e.children.push(f); return f; },
    append(...fs) { fs.forEach(f => e.appendChild(f)); },
    replaceChildren(...fs) { e.children = []; e.append(...fs); },
    remove() { const p = e.parentElement; if (p) p.children.splice(p.children.indexOf(e), 1); e.parentElement = null; },
    setAttribute(n, v) { e[n] = v; },
    addEventListener(n, f) { e.ouvintes[n] = f; },
    clicar() { e.ouvintes.click?.({ stopPropagation() {}, preventDefault() {} }); },
    querySelectorAll(sel) { return todos(e).filter(f => f.className.split(' ').includes(sel.slice(1))); },
  };
  // como no navegador, escrever cssText troca o estilo inteiro
  Object.defineProperty(e.style, 'cssText', { set(t) {
    for (const k of Object.keys(e.style)) delete e.style[k];
    for (const par of t.split(';')) {
      const [n, ...v] = par.split(':');
      if (v.length) e.style[n.trim().replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v.join(':').trim();
    }
  }, configurable: true });
  return e;
}
export const todos = e => [e, ...e.children.flatMap(todos)];
export const documento = () => {
  const body = no('body');
  return { body, createElement: no, getElementById: id => todos(body).find(e => e.id === id) ?? null };
};
